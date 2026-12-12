import { Sparkles, Truck, BellRing, Mail, BookUser, LineChart, Wallet } from "lucide-react";
import { MotionSection } from "./MotionSection";

// Only tools that exist in the app today. Don't add forecasting, scores or
// AI claims here until they're built: this section is read by Google too.
const AI_FEATURES = [
  { icon: Truck, title: "Smart reorder", desc: "See what's running low and how much of it sold in the last 30 days, with a suggested order." },
  { icon: BellRing, title: "Low stock alerts", desc: "Know what will run out before it happens." },
  { icon: Mail, title: "Daily owner report", desc: "Today's sales, profit and problems in your email every evening." },
  { icon: BookUser, title: "Debt reminders", desc: "Polite reminders to customers who owe you, by email or WhatsApp." },
  { icon: Wallet, title: "Automatic payment check", desc: "Transfers and QR payments confirmed with the bank on their own, no screenshots." },
  { icon: LineChart, title: "Profit by product", desc: "See which products make you money and which only move stock." },
];

export function AISection() {
  return (
    <section className="relative isolate overflow-hidden py-24">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10"
        style={{ background: "radial-gradient(ellipse at 50% 0%, var(--teal-weak), transparent 60%)" }}
      />
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <MotionSection className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-1.5 text-[12.5px] font-semibold text-accent-text">
            <Sparkles size={13} /> Works while you sell
          </span>
          <h2 className="mt-5 text-[32px] font-extrabold tracking-tight text-text sm:text-[40px]">
            Smart tools that do the checking for you
          </h2>
          <p className="mt-4 text-[16px] leading-relaxed text-text-2">
            Inventra watches your sales, stock, payments and debts so you can focus on running the
            business, not crunching numbers.
          </p>
        </MotionSection>

        <div className="mt-16 grid grid-cols-1 items-center gap-14 lg:grid-cols-2">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {AI_FEATURES.map(({ icon: Icon, title, desc }) => (
              <div key={title} className="rounded-2xl border border-border bg-surface p-5">
                <span
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl"
                  style={{ background: "var(--teal-weak)", color: "var(--teal)" }}
                >
                  <Icon size={18} />
                </span>
                <h3 className="mt-3.5 text-[14.5px] font-bold text-text">{title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-text-2">{desc}</p>
              </div>
            ))}
          </div>

          <MotionSection delay={0.1} className="relative mx-auto w-full max-w-md">
            <div className="rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-lg)]">
              <div className="flex items-center gap-2.5">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-full text-white"
                  style={{ background: "linear-gradient(135deg, var(--teal), var(--accent))" }}
                >
                  <Sparkles size={16} />
                </span>
                <p className="text-[13.5px] font-bold text-text">Reorder suggestion</p>
              </div>
              <div className="mt-5 rounded-xl bg-surface-2 p-4">
                <p className="text-[13px] leading-relaxed text-text-2">
                  <strong className="text-text">Peak Milk 400g</strong> is running low: 6 left, and you sold 48
                  in the last 30 days. Suggested order: 50 from your supplier.
                </p>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {["Send order on WhatsApp", "Edit quantity"].map((a, i) => (
                  <span
                    key={a}
                    className="rounded-lg px-3 py-1.5 text-[12px] font-semibold"
                    style={{
                      background: i === 0 ? "var(--accent)" : "var(--surface-2)",
                      color: i === 0 ? "#fff" : "var(--text-2)",
                      border: i === 0 ? "none" : "1px solid var(--border)",
                    }}
                  >
                    {a}
                  </span>
                ))}
              </div>
            </div>
          </MotionSection>
        </div>
      </div>
    </section>
  );
}
