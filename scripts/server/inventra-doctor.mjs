#!/usr/bin/env node
// Royal Inventra auto-repair ("doctor"). Runs every 2 minutes from
// inventra-doctor.timer on the Royalman server, as root.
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
// Every repair and every problem it can't fix goes to Telegram; so does the
// all-clear when a problem goes away. Restarts are rate-limited so a real
// fault can never cause a restart loop.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = "/opt/inventra";
const STATE = "/var/lib/inventra/doctor.json";
const DEPLOY_STATE = "/var/lib/royalman/inventra-deploy.json";
const LOCK = "/run/inventra-deploy.lock";
const LOCAL = "http://127.0.0.1:3500";
const PUBLIC = "https://www.royalinventra.com.ng";
const KEY_PAGES = ["/", "/login", "/download", "/api/health"];
const MEMORY_LIMIT_MB = 1600;
const RESTART_GAP_MIN = 30;
const ROLLBACK_WITHIN_H = 48;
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
const writeJson = (f, v) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(v, null, 1));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
const minsSince = (t) => (t ? (Date.now() - new Date(t).getTime()) / 60_000 : Infinity);

const st = readJson(STATE) ?? {};
st.count ??= {};
st.open ??= {};
st.cron ??= {};
const repairs = [];
const problems = [];
const cleared = [];

async function status(url, timeoutMs = 10_000) {
  try {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": "inventra-doctor" } });
    return r.status;
  } catch {
    return 0;
  }
}

// Count consecutive bad runs per check; returns the streak.
function streak(key, bad) {
  st.count[key] = bad ? (st.count[key] ?? 0) + 1 : 0;
  return st.count[key];
}
// A problem the owner has to know about: reported once, then again only
// every 6 hours while it lasts, and an all-clear when it goes away.
function problem(key, text) {
  const o = st.open[key];
  if (!o || minsSince(o.toldAt) > 360) problems.push(text);
  st.open[key] = { since: o?.since ?? now(), toldAt: !o || minsSince(o.toldAt) > 360 ? now() : o.toldAt, text };
}
function fine(key, text) {
  if (st.open[key]) {
    cleared.push(text);
    delete st.open[key];
  }
}

const deployRunning = () => !sh("flock", ["-n", LOCK, "true"]).ok;

function restartApp(why) {
  if (minsSince(st.lastAppRestart) < RESTART_GAP_MIN) return false;
  const r = sh("systemctl", ["restart", "inventra"]);
  st.lastAppRestart = now();
  repairs.push(`${r.ok ? "" : "FAILED: "}Restarted the website: ${why}`);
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
  repairs.push(
    `${back ? "" : "FAILED: "}Switched the website back to the previous version (${String(ds.previous ?? "?").slice(0, 7)}) because the new update (${String(ds.live ?? "?").slice(0, 7)}) broke it: ${why}. ` +
      "The broken update won't be reinstalled; the next change pushed to GitHub will be.",
  );
  return back;
}

// ---------------------------------------------------------------- checks

async function checkSiteAndDatabase() {
  if (deployRunning()) return; // an update is being installed and restarts the app itself
  const results = {};
  for (const p of KEY_PAGES) results[p] = await status(`${LOCAL}${p}`);
  const allDown = Object.values(results).every((s) => s === 0);
  if (allDown) {
    // Not answering at all: the Royalman maintenance job restarts it.
    // Only step in if that hasn't worked for 10 minutes.
    if (streak("down", true) >= 5) {
      restartApp("it had stopped answering for 10 minutes");
      problem("down", "🔴 Royal Inventra is not answering on the server, even after a restart. Check: systemctl status inventra");
    }
    return;
  }
  streak("down", false);
  fine("down", "✅ Royal Inventra is answering again.");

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
  } else if (dbBad && dbStreak >= 2) {
    if (restartApp("it could not reach the database although the database was fine") && (await waitForLogin())) {
      st.count.db = 0;
    } else if (dbStreak >= 6) {
      problem("db", "🔴 Royal Inventra can't reach its database, and restarting didn't help. Check the keys in /opt/inventra/secrets/env.production.");
    }
  }
  if (!dbBad) {
    fine("supabase", "✅ The database provider is answering again.");
    fine("db", "✅ Royal Inventra is reaching its database again.");
  }

  // Broken pages (server errors) while the database is fine
  const broken = KEY_PAGES.filter((p) => p !== "/api/health" && results[p] >= 500);
  const pageStreak = streak("pages", broken.length > 0 && !dbBad);
  if (pageStreak >= 2) {
    const why = `${broken.join(", ")} gave server errors`;
    if (minsSince(st.lastAppRestart) >= RESTART_GAP_MIN) {
      restartApp(why);
    } else if (pageStreak >= 4 && (await rollBack(why))) {
      st.count.pages = 0;
    } else if (pageStreak >= 4) {
      problem("pages", `🔴 Royal Inventra pages are failing (${why}) and an automatic fix didn't work. Check: journalctl -u inventra -n 100`);
    }
  } else if (broken.length === 0) {
    fine("pages", "✅ Royal Inventra pages are working again.");
  }
}

async function checkPublicAddress() {
  if ((await status(`${LOCAL}/login`)) !== 200) return; // the local checks deal with it
  const s = await status(`${PUBLIC}/login`, 15_000);
  const bad = s !== 200;
  const n = streak("public", bad);
  if (bad && n >= 2 && minsSince(st.lastTunnelRestart) >= RESTART_GAP_MIN) {
    const r = sh("systemctl", ["restart", "royalman-tunnel"]);
    st.lastTunnelRestart = now();
    repairs.push(`${r.ok ? "" : "FAILED: "}Restarted the Cloudflare tunnel: www.royalinventra.com.ng answered ${s || "nothing"} from the internet while the site worked on the server`);
  } else if (bad && n >= 6) {
    problem("public", `🔴 www.royalinventra.com.ng isn't reachable from the internet (answer: ${s || "none"}) although the site works on the server. Check Cloudflare → Zero Trust → Tunnels and the DNS records.`);
  } else if (!bad) {
    fine("public", "✅ www.royalinventra.com.ng is reachable from the internet again.");
  }
}

function checkMemory() {
  const pid = sh("systemctl", ["show", "inventra", "-p", "MainPID", "--value"]).out;
  if (!pid || pid === "0") return;
  // next start runs the real server as a child process: add up the tree.
  const rss = sh("ps", ["-o", "rss=", "--ppid", pid]).out.split(/\s+/).concat(sh("ps", ["-o", "rss=", "-p", pid]).out).map(Number).filter(Boolean);
  const mb = Math.round(rss.reduce((a, b) => a + b, 0) / 1024);
  st.memoryMb = mb;
  if (mb > MEMORY_LIMIT_MB && !deployRunning()) restartApp(`it was using ${mb} MB of memory (limit ${MEMORY_LIMIT_MB} MB)`);
}

function checkJobs() {
  for (const job of JOBS) {
    const unit = `inventra-cron@${job}.service`;
    const [result, finished] = sh("systemctl", ["show", unit, "-p", "Result", "-p", "ExecMainExitTimestamp", "--value"]).out.split("\n");
    const c = (st.cron[job] ??= {});
    if (!finished || finished === "n/a" || c.seen === finished) continue;
    c.seen = finished;
    if (result === "success") {
      fine(`job-${job}`, `✅ The scheduled job "${job}" ran fine again.`);
      continue;
    }
    if (RETRY_JOBS.has(job) && minsSince(c.retriedAt) > 360) {
      c.retriedAt = now();
      const r = sh("systemctl", ["start", "--no-block", unit]);
      repairs.push(`${r.ok ? "" : "FAILED: "}Re-ran the scheduled job "${job}" after it failed`);
    } else {
      problem(
        `job-${job}`,
        job === "daily-report"
          ? `⚠️ Tonight's daily report to business owners failed. It wasn't re-sent automatically (that could email owners twice). See: journalctl -u ${unit} -n 50`
          : `⚠️ The scheduled job "${job}" failed again after a retry. See: journalctl -u ${unit} -n 50`,
      );
    }
  }
}

async function everyTenMinutes() {
  if (minsSince(st.lastSlow) < 10) return;
  st.lastSlow = now();

  // Owner alerts whose instant database ping didn't get through
  try {
    const r = await fetch(`${LOCAL}/api/alerts/dispatch`, { method: "POST", signal: AbortSignal.timeout(60_000) });
    const sent = r.ok ? (await r.json()).sent : 0;
    if (sent > 0) repairs.push(`Sent ${sent} owner alert${sent === 1 ? "" : "s"} (deleted sale, big discount or cash short) that had got stuck`);
  } catch {
    /* the site checks report an unreachable app */
  }

  // A burst of errors in the app's own log
  const log = sh("journalctl", ["-u", "inventra", "--since", "-10 min", "-o", "cat", "--no-pager"]).out.split("\n");
  const errors = log.filter((l) => /⨯|\bError\b|Unhandled/.test(l) && !/Dynamic server usage|NEXT_REDIRECT|NEXT_NOT_FOUND/.test(l));
  if (errors.length >= 30) {
    const sample = errors[errors.length - 1].replace(/(eyJ|sk_|pk_)[\w.-]+/g, "[hidden]").slice(0, 300);
    problem("errors", `⚠️ Royal Inventra logged ${errors.length} errors in the last 10 minutes. Latest: ${sample}`);
  } else if (errors.length < 5) {
    fine("errors", "✅ Royal Inventra's error burst has stopped.");
  }
}

function housekeepingDaily() {
  if (minsSince(st.lastHousekeeping) < 24 * 60) return;
  st.lastHousekeeping = now();
  const dir = `${ROOT}/releases`;
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith(".tgz")).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
    : [];
  for (const { f } of files.slice(8)) fs.rmSync(path.join(dir, f), { force: true });
  const bad = `${ROOT}/app.bad`;
  if (fs.existsSync(bad) && Date.now() - fs.statSync(bad).mtimeMs > 3 * 86_400_000) fs.rmSync(bad, { recursive: true, force: true });
  for (const f of ["build.log", "deploy.log", "install.log"]) {
    const p = `${ROOT}/${f}`;
    if (fs.existsSync(p) && fs.statSync(p).size > 20 * 1024 * 1024) fs.writeFileSync(p, fs.readFileSync(p).subarray(-2 * 1024 * 1024));
  }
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

for (const step of [checkSiteAndDatabase, checkPublicAddress, checkMemory, checkJobs, everyTenMinutes, housekeepingDaily]) {
  try {
    await step();
  } catch (err) {
    console.error(`[inventra-doctor] ${step.name} failed:`, err);
  }
}

st.lastRun = now();
st.lastRepairs = repairs.length ? { at: now(), items: repairs } : st.lastRepairs;
writeJson(STATE, st);
for (const r of repairs) console.log("REPAIR", r);
for (const p of problems) console.log("PROBLEM", p);
const lines = [
  ...(repairs.length ? ["🛠 Royal Inventra auto-repair", ...repairs.map((r) => `• ${r}`)] : []),
  ...problems,
  ...cleared,
];
if (lines.length) await telegram(lines.join("\n"));
