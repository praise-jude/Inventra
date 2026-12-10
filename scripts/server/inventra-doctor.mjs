#!/usr/bin/env node
// Royal Inventra auto-repair ("doctor"). Runs every 2 minutes from
// inventra-doctor.timer on the Royalman server, as root, and right away when
// the admin control center asks (inventra-doctor.path watches for the
// request file).
//
// Works alongside the Royalman maintenance job, which already restarts
// inventra.service when it stops or stops answering /login. This one covers
// what only Inventra knows about:
//   1. Database link: the site answers but can't reach Supabase -> restart
//      the app (if Supabase itself is down: tell the owner, nothing to fix).
//   2. Broken pages after an update: key pages give server errors -> restart;
//      still broken -> switch back to the previous version automatically.
//   3. Public address: works on the server but not from the internet ->
//      restart the Cloudflare tunnel.
//   4. Memory: the app keeps growing -> restart it before it slows down.
//   5. Scheduled jobs: a failed job is re-run once if it is safe to repeat;
//      otherwise the owner is told.
//   6. Owner alerts (deleted sales, cash short...) that never went out are
//      sent; a burst of errors in the app's log is reported.
//   7. Housekeeping: old update files and logs are cleaned up.
// Every repair and every problem it can't fix goes to Telegram and to the
// history shown in Admin control center -> Auto-repair; so does the
// all-clear when a problem goes away. Each kind of repair can be switched
// off there (then it is reported instead of fixed). Restarts are
// rate-limited so a real fault can never cause a restart loop.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = "/opt/inventra";
const DIR = "/var/lib/inventra";
const STATE = `${DIR}/doctor.json`; // read by /admin/repairs
const REQUESTS = `${DIR}/requests`; // written by /admin/repairs (as the inventra user)
const SWITCHES = `${REQUESTS}/switches.json`;
const RUN_NOW = `${REQUESTS}/run-now`;
const DEPLOY_STATE = "/var/lib/royalman/inventra-deploy.json";
const LOCK = "/run/inventra-deploy.lock";
const LOCAL = "http://127.0.0.1:3500";
const PUBLIC = "https://www.royalinventra.com.ng";
const KEY_PAGES = ["/", "/login", "/download", "/api/health"];
const MEMORY_LIMIT_MB = 1600;
const RESTART_GAP_MIN = 30;
const ROLLBACK_WITHIN_H = 48;
const HISTORY_MAX = 300;
// Safe to run twice (each skips work already done). daily-report is not: a
// second run would email every owner again, so it is only reported.
const RETRY_JOBS = new Set(["billing-sweep", "api-platform", "debt-reminders"]);
const JOBS = ["billing-sweep", "api-platform", "daily-report", "debt-reminders"];

const parseEnv = (file) => {
  try {
    return Object.fromEntries(
      fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^"|"$/g, "")]),
    );
  } catch {
    return {};
  }
};
const appEnv = parseEnv(`${ROOT}/secrets/env.production`);
const tgEnv = parseEnv("/srv/royalman/app/dashboard/api/.env.production");

const sh = (cmd, args) => {
  try {
    return { ok: true, out: execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stdout || e.stderr || e.message).trim() };
  }
};
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return null;
  }
};
const writeJson = (f, v, mode = 0o644) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1), { mode });
  fs.renameSync(tmp, f);
  fs.chmodSync(f, mode);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
const minsSince = (t) => (t ? (Date.now() - new Date(t).getTime()) / 60_000 : Infinity);

// The admin page (inventra user) must be able to read the state and write requests.
fs.mkdirSync(REQUESTS, { recursive: true });
fs.chmodSync(DIR, 0o755);
sh("chown", ["inventra:inventra", REQUESTS]);
const requested = fs.existsSync(RUN_NOW);
fs.rmSync(RUN_NOW, { force: true });

// Switches: on unless the admin turned them off.
const switches = readJson(SWITCHES) ?? {};
const allowed = (k) => switches[k] !== false;

const st = readJson(STATE) ?? {};
st.count ??= {};
st.open ??= {};
st.cron ??= {};
st.history ??= [];
st.checks = {};
if (allowed("restart")) delete st.open["restart-off"];
const repairs = [];
const problems = [];
const cleared = [];

// One row per check on the admin page. status: ok | fixed | warn | bad | off
function report(key, title, status, detail) {
  st.checks[key] = { title, status, detail, at: now() };
}
function logRepair(text) {
  repairs.push(text);
}

async function status(url, timeoutMs = 10_000) {
  try {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": "inventra-doctor" } });
    return r.status;
  } catch {
    return 0;
  }
}

// Consecutive bad runs per check.
function streak(key, bad) {
  st.count[key] = bad ? (st.count[key] ?? 0) + 1 : 0;
  return st.count[key];
}
// A problem the owner has to know about: told once, then again every 6
// hours while it lasts, and an all-clear when it goes away.
function problem(key, text) {
  const o = st.open[key];
  const tell = !o || minsSince(o.toldAt) > 360;
  if (tell) problems.push(text);
  st.open[key] = { since: o?.since ?? now(), toldAt: tell ? now() : o.toldAt, text };
}
function fine(key, text) {
  if (st.open[key]) {
    cleared.push(text);
    delete st.open[key];
  }
}

const deployRunning = () => !sh("flock", ["-n", LOCK, "true"]).ok;

// Restart the website, at most once every 30 minutes. Returns true if done.
function restartApp(why) {
  if (!allowed("restart")) {
    problem("restart-off", `⚠️ Royal Inventra needs a restart (${why}) but automatic restarts are switched off in Admin → Auto-repair.`);
    return false;
  }
  if (minsSince(st.lastAppRestart) < RESTART_GAP_MIN) return false;
  const r = sh("systemctl", ["restart", "inventra"]);
  st.lastAppRestart = now();
  logRepair(`${r.ok ? "" : "FAILED: "}Restarted the website: ${why}`);
  return r.ok;
}

async function waitForLogin() {
  for (let i = 0; i < 12; i++) {
    await sleep(5_000);
    if ((await status(`${LOCAL}/login`)) === 200) return true;
  }
  return false;
}

// Puts the previous version back (the one deploy.sh kept as app.prev) and
// marks the broken commit as failed so the auto-deploy doesn't reinstall it.
async function rollBack(why) {
  if (!allowed("rollback")) return false;
  const ds = readJson(DEPLOY_STATE) ?? {};
  if (!fs.existsSync(`${ROOT}/app.prev`)) return false;
  if (!ds.liveAt || minsSince(ds.liveAt) > ROLLBACK_WITHIN_H * 60) return false;
  if (st.rolledBackFrom && st.rolledBackFrom === ds.live) return false;
  const r = sh("flock", ["-n", LOCK, "sh", "-c", `cd ${ROOT} && rm -rf app.bad && mv app app.bad && mv app.prev app && systemctl restart inventra`]);
  if (!r.ok) {
    problems.push(`Tried to switch back to the previous version but couldn't: ${r.out.slice(-200)}`);
    return false;
  }
  st.rolledBackFrom = ds.live;
  st.lastAppRestart = now();
  writeJson(DEPLOY_STATE, { ...ds, live: ds.previous ?? null, liveAt: now(), previous: null, failed: ds.live, failedAt: now(), error: `Switched back by auto-repair: ${why}` });
  const back = await waitForLogin();
  logRepair(
    `${back ? "" : "FAILED: "}Switched the website back to the previous version (${String(ds.previous ?? "?").slice(0, 7)}) because the new update (${String(ds.live ?? "?").slice(0, 7)}) broke it: ${why}. ` +
      "The broken update won't be reinstalled; the next change pushed to GitHub will be.",
  );
  return back;
}

// ---------------------------------------------------------------- checks

async function checkSiteAndDatabase() {
  if (deployRunning()) {
    for (const [k, t] of [["site", "Website answering"], ["database", "Database connection"], ["pages", "Key pages"]]) report(k, t, "ok", "An update is being installed right now; checked again in 2 minutes.");
    return;
  }
  const results = {};
  for (const p of KEY_PAGES) results[p] = await status(`${LOCAL}${p}`);
  const allDown = Object.values(results).every((s) => s === 0);
  if (allDown) {
    // Not answering at all: the Royalman maintenance job restarts it.
    // Only step in if that hasn't worked for 10 minutes.
    const n = streak("down", true);
    if (n >= 5) {
      const did = restartApp("it had stopped answering for 10 minutes");
      problem("down", "🔴 Royal Inventra is not answering on the server, even after a restart. Check: systemctl status inventra");
      report("site", "Website answering", did ? "fixed" : "bad", "Not answering. Restarted it.");
    } else {
      report("site", "Website answering", "warn", `Not answering (${n} check${n === 1 ? "" : "s"} in a row). The server's own watchdog restarts it; this steps in after 10 minutes.`);
    }
    return;
  }
  streak("down", false);
  fine("down", "✅ Royal Inventra is answering again.");
  report("site", "Website answering", "ok", "Answering on the server.");

  // Database link
  const dbBad = results["/api/health"] !== 200;
  let supabaseUp = true;
  if (dbBad) {
    const s = await status(`${appEnv.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/health`);
    supabaseUp = s > 0 && s < 500;
  }
  const dbStreak = streak("db", dbBad);
  if (dbBad && !supabaseUp) {
    if (dbStreak >= 2) problem("supabase", "⚠️ The database provider (Supabase) is not answering, so Royal Inventra can't load data. Nothing to repair on our side; I'll tell you when it's back.");
    report("database", "Database connection", "bad", "Supabase (the database provider) is not answering. Nothing to repair on our side; it's watched until it's back.");
  } else if (dbBad) {
    if (dbStreak >= 2 && restartApp("it could not reach the database although the database was fine") && (await waitForLogin())) {
      st.count.db = 0;
      report("database", "Database connection", "fixed", "The website had lost its database link. Restarted it.");
    } else {
      if (dbStreak >= 6) problem("db", "🔴 Royal Inventra can't reach its database, and restarting didn't help. Check the keys in /opt/inventra/secrets/env.production.");
      report("database", "Database connection", dbStreak >= 6 ? "bad" : "warn", `The website can't reach the database (${dbStreak} check${dbStreak === 1 ? "" : "s"} in a row).`);
    }
  } else {
    fine("supabase", "✅ The database provider is answering again.");
    fine("db", "✅ Royal Inventra is reaching its database again.");
    let ms = null;
    try {
      ms = (await (await fetch(`${LOCAL}/api/health`, { signal: AbortSignal.timeout(10_000) })).json()).ms;
    } catch {}
    report("database", "Database connection", "ok", ms != null ? `Connected (answer in ${ms} ms).` : "Connected.");
  }

  // Broken pages (server errors) while the database is fine
  const broken = KEY_PAGES.filter((p) => p !== "/api/health" && results[p] >= 500);
  const pageStreak = streak("pages", broken.length > 0 && !dbBad);
  const pagesTitle = "Key pages (home, login, download)";
  if (pageStreak >= 2) {
    const why = `${broken.join(", ")} gave server errors`;
    if (minsSince(st.lastAppRestart) >= RESTART_GAP_MIN && restartApp(why)) {
      report("pages", pagesTitle, "fixed", `${why}. Restarted the website.`);
    } else if (pageStreak >= 4 && (await rollBack(why))) {
      st.count.pages = 0;
      report("pages", pagesTitle, "fixed", `${why}. Switched back to the previous version.`);
    } else {
      if (pageStreak >= 4) problem("pages", `🔴 Royal Inventra pages are failing (${why}) and an automatic fix didn't work. Check: journalctl -u inventra -n 100`);
      report("pages", pagesTitle, "bad", `${why}.`);
    }
  } else if (broken.length) {
    report("pages", pagesTitle, "warn", `${broken.join(", ")} gave a server error once; checking again.`);
  } else {
    fine("pages", "✅ Royal Inventra pages are working again.");
    report("pages", pagesTitle, "ok", "All open normally.");
  }
}

async function checkPublicAddress() {
  const title = "Public address (www.royalinventra.com.ng)";
  if ((await status(`${LOCAL}/login`)) !== 200) {
    report("public", title, "warn", "Skipped: the website isn't answering on the server (see above).");
    return;
  }
  const s = await status(`${PUBLIC}/login`, 15_000);
  const bad = s !== 200;
  const n = streak("public", bad);
  if (!bad) {
    fine("public", "✅ www.royalinventra.com.ng is reachable from the internet again.");
    report("public", title, "ok", "Reachable from the internet through Cloudflare.");
    return;
  }
  if (n >= 2 && allowed("tunnel") && minsSince(st.lastTunnelRestart) >= RESTART_GAP_MIN) {
    const r = sh("systemctl", ["restart", "royalman-tunnel"]);
    st.lastTunnelRestart = now();
    logRepair(`${r.ok ? "" : "FAILED: "}Restarted the Cloudflare tunnel: www.royalinventra.com.ng answered ${s || "nothing"} from the internet while the site worked on the server`);
    report("public", title, "fixed", `Answered ${s || "nothing"} from the internet. Restarted the Cloudflare tunnel.`);
    return;
  }
  if (n >= 6) problem("public", `🔴 www.royalinventra.com.ng isn't reachable from the internet (answer: ${s || "none"}) although the site works on the server. Check Cloudflare → Zero Trust → Tunnels and the DNS records.`);
  report("public", title, n >= 6 ? "bad" : "warn", `Answered ${s || "nothing"} from the internet (${n} check${n === 1 ? "" : "s"} in a row).`);
}

function checkMemory() {
  const title = "Memory use";
  const pid = sh("systemctl", ["show", "inventra", "-p", "MainPID", "--value"]).out;
  if (!pid || pid === "0") {
    report("memory", title, "warn", "The website isn't running right now.");
    return;
  }
  // next start runs the real server as a child process: add up the tree.
  const rss = sh("ps", ["-o", "rss=", "--ppid", pid]).out.split(/\s+/).concat(sh("ps", ["-o", "rss=", "-p", pid]).out).map(Number).filter(Boolean);
  const mb = Math.round(rss.reduce((a, b) => a + b, 0) / 1024);
  if (mb > MEMORY_LIMIT_MB && !deployRunning()) {
    const did = restartApp(`it was using ${mb} MB of memory (limit ${MEMORY_LIMIT_MB} MB)`);
    report("memory", title, did ? "fixed" : "warn", `Was using ${mb} MB (limit ${MEMORY_LIMIT_MB} MB).${did ? " Restarted the website." : ""}`);
  } else {
    report("memory", title, "ok", `${mb} MB in use (restarts above ${MEMORY_LIMIT_MB} MB).`);
  }
}

function checkJobs() {
  const lines = [];
  let worst = "ok";
  const rank = { ok: 0, fixed: 1, warn: 2, bad: 3 };
  const bump = (s) => {
    if (rank[s] > rank[worst]) worst = s;
  };
  for (const job of JOBS) {
    const unit = `inventra-cron@${job}.service`;
    const [result, finished] = sh("systemctl", ["show", unit, "-p", "Result", "-p", "ExecMainExitTimestamp", "--value"]).out.split("\n");
    const c = (st.cron[job] ??= {});
    const neverRan = !finished || finished === "n/a";
    if (!neverRan && c.seen !== finished) {
      c.seen = finished;
      c.lastResult = result;
      if (result === "success") {
        fine(`job-${job}`, `✅ The scheduled job "${job}" ran fine again.`);
      } else if (RETRY_JOBS.has(job) && allowed("jobs") && minsSince(c.retriedAt) > 360) {
        c.retriedAt = now();
        const r = sh("systemctl", ["start", "--no-block", unit]);
        logRepair(`${r.ok ? "" : "FAILED: "}Re-ran the scheduled job "${job}" after it failed`);
      } else {
        problem(
          `job-${job}`,
          job === "daily-report"
            ? `⚠️ Tonight's daily report to business owners failed. It wasn't re-sent automatically (that could email owners twice). See: journalctl -u ${unit} -n 50`
            : `⚠️ The scheduled job "${job}" failed${RETRY_JOBS.has(job) ? " again after a retry" : ""}. See: journalctl -u ${unit} -n 50`,
        );
      }
    }
    if (neverRan) lines.push(`${job}: not run yet`);
    else if (c.lastResult === "success") lines.push(`${job}: last run OK`);
    else if (st.open[`job-${job}`]) {
      lines.push(`${job}: FAILED`);
      bump("bad");
    } else {
      lines.push(`${job}: failed, re-run`);
      bump("fixed");
    }
  }
  report("jobs", "Scheduled jobs", worst, lines.join(" · "));
}

// Payments into businesses' account numbers: ask Paystack directly every
// run, so a payment whose webhook got lost still shows up within 2 minutes.
async function syncPayments() {
  const title = "Payments check with Paystack";
  if (!appEnv.CRON_SECRET) return report("payments", title, "warn", "No cron secret found; can't check.");
  try {
    const r = await fetch(`${LOCAL}/api/cron/transfers-sync`, { headers: { authorization: `Bearer ${appEnv.CRON_SECRET}` }, signal: AbortSignal.timeout(120_000) });
    const body = r.ok ? await r.json() : null;
    if (!body) return report("payments", title, "warn", `Couldn't check (answer ${r.status}).`);
    if (body.added > 0) logRepair(`Found ${body.added} payment${body.added === 1 ? "" : "s"} at Paystack that its notice hadn't delivered, and recorded ${body.added === 1 ? "it" : "them"}`);
    report("payments", title, body.added > 0 ? "fixed" : "ok", body.added > 0 ? `Recorded ${body.added} missed payment${body.added === 1 ? "" : "s"}.` : `Up to date (${body.businesses} account number${body.businesses === 1 ? "" : "s"} checked).`);
  } catch {
    report("payments", title, "warn", "Couldn't check (the website didn't answer).");
  }
}

async function everyTenMinutes() {
  if (!requested && minsSince(st.lastSlow) < 10) {
    for (const k of ["alerts", "errors"]) if (st.lastChecks?.[k]) st.checks[k] = st.lastChecks[k];
    return;
  }
  st.lastSlow = now();

  // Owner alerts whose instant database ping didn't get through
  if (allowed("alerts")) {
    try {
      const r = await fetch(`${LOCAL}/api/alerts/dispatch`, { method: "POST", signal: AbortSignal.timeout(60_000) });
      const sent = r.ok ? (await r.json()).sent : 0;
      if (sent > 0) logRepair(`Sent ${sent} owner alert${sent === 1 ? "" : "s"} (deleted sale, big discount or cash short) that had got stuck`);
      report("alerts", "Owner alerts delivery", sent > 0 ? "fixed" : r.ok ? "ok" : "warn", sent > 0 ? `Sent ${sent} stuck alert${sent === 1 ? "" : "s"}.` : r.ok ? "Nothing stuck." : "Couldn't check.");
    } catch {
      report("alerts", "Owner alerts delivery", "warn", "Couldn't check (the website didn't answer).");
    }
  } else {
    report("alerts", "Owner alerts delivery", "off", "Switched off.");
  }

  // A burst of errors in the app's own log
  const log = sh("journalctl", ["-u", "inventra", "--since", "-10 min", "-o", "cat", "--no-pager"]).out.split("\n");
  const errors = log.filter((l) => /⨯|\bError\b|Unhandled/.test(l) && !/Dynamic server usage|NEXT_REDIRECT|NEXT_NOT_FOUND|Failed to find Server Action|older or newer deployment/.test(l));
  const hide = (l) => l.replace(/(eyJ|sk_|pk_)[\w.-]+/g, "[hidden]").slice(0, 300);
  if (errors.length >= 30) {
    problem("errors", `⚠️ Royal Inventra logged ${errors.length} errors in the last 10 minutes. Latest: ${hide(errors[errors.length - 1])}`);
    report("errors", "Error log", "bad", `${errors.length} errors in the last 10 minutes. Latest: ${hide(errors[errors.length - 1])}`);
  } else {
    if (errors.length < 5) fine("errors", "✅ Royal Inventra's error burst has stopped.");
    report("errors", "Error log", errors.length >= 5 ? "warn" : "ok", `${errors.length} error${errors.length === 1 ? "" : "s"} in the last 10 minutes${errors.length ? `. Latest: ${hide(errors[errors.length - 1])}` : "."}`);
  }
  st.lastChecks = { alerts: st.checks.alerts, errors: st.checks.errors };
}

function housekeepingDaily() {
  const title = "Cleanup of old files";
  if (!allowed("cleanup")) {
    report("cleanup", title, "off", "Switched off.");
    return;
  }
  if (minsSince(st.lastHousekeeping) < 24 * 60) {
    report("cleanup", title, "ok", `Last cleaned ${new Date(st.lastHousekeeping).toISOString().slice(0, 16).replace("T", " ")} UTC; runs daily.`);
    return;
  }
  st.lastHousekeeping = now();
  let removed = 0;
  const dir = `${ROOT}/releases`;
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith(".tgz")).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
    : [];
  for (const { f } of files.slice(8)) {
    fs.rmSync(path.join(dir, f), { force: true });
    removed++;
  }
  const bad = `${ROOT}/app.bad`;
  if (fs.existsSync(bad) && Date.now() - fs.statSync(bad).mtimeMs > 3 * 86_400_000) {
    fs.rmSync(bad, { recursive: true, force: true });
    removed++;
  }
  for (const f of ["build.log", "deploy.log", "install.log"]) {
    const p = `${ROOT}/${f}`;
    if (fs.existsSync(p) && fs.statSync(p).size > 20 * 1024 * 1024) {
      fs.writeFileSync(p, fs.readFileSync(p).subarray(-2 * 1024 * 1024));
      removed++;
    }
  }
  report("cleanup", title, "ok", removed ? `Cleaned up ${removed} old file${removed === 1 ? "" : "s"} today.` : "Nothing to clean today.");
}

// ---------------------------------------------------------------- run

async function telegram(text) {
  if (!tgEnv.TELEGRAM_BOT_TOKEN || !tgEnv.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${tgEnv.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: tgEnv.TELEGRAM_CHAT_ID, text }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {});
}

for (const step of [checkSiteAndDatabase, checkPublicAddress, checkMemory, checkJobs, syncPayments, everyTenMinutes, housekeepingDaily]) {
  try {
    await step();
  } catch (err) {
    console.error(`[inventra-doctor] ${step.name} failed:`, err);
  }
}

const at = now();
st.history = [
  ...repairs.map((text) => ({ at, kind: "repair", text })),
  ...problems.map((text) => ({ at, kind: "problem", text })),
  ...cleared.map((text) => ({ at, kind: "cleared", text })),
  ...st.history,
].slice(0, HISTORY_MAX);
st.lastRun = at;
st.lastRunRequested = requested ? at : st.lastRunRequested;
st.switches = switches;
st.problemsOpen = Object.values(st.open).map((o) => ({ since: o.since, text: o.text }));
writeJson(STATE, st);
for (const r of repairs) console.log("REPAIR", r);
for (const p of problems) console.log("PROBLEM", p);
const lines = [...(repairs.length ? ["🛠 Royal Inventra auto-repair", ...repairs.map((r) => `• ${r}`)] : []), ...problems, ...cleared];
if (lines.length) await telegram(lines.join("\n"));
