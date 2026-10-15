// Demand forecasting maths, kept free of I/O so it can be unit-tested and
// reused by both the per-product and the bring-your-own-series endpoints.
//
// Model: Holt's linear exponential smoothing with a damped trend (so a
// short sales spurt doesn't extrapolate forever), optionally multiplied by
// day-of-week seasonal factors when there's enough history to estimate them.

export interface ForecastOptions {
  horizonDays: number;
  leadTimeDays: number;
  serviceLevel: number;
  alpha?: number;
  beta?: number;
  phi?: number;
}

export interface ForecastResult {
  method: string;
  historyDays: number;
  totalSold: number;
  averageDaily: number;
  trendPerDay: number;
  weekdayFactors: number[] | null;
  daily: { date: string; quantity: number }[];
  horizonDemand: number;
  leadTimeDemand: number;
  safetyStock: number;
  reorderPoint: number;
  errorStdDev: number;
  confidence: "low" | "medium" | "high";
}

const Z_SCORES: [number, number][] = [
  [0.5, 0],
  [0.8, 0.842],
  [0.85, 1.036],
  [0.9, 1.282],
  [0.95, 1.645],
  [0.975, 1.96],
  [0.98, 2.054],
  [0.99, 2.326],
  [0.995, 2.576],
];

export function zForServiceLevel(level: number): number {
  const clamped = Math.min(0.995, Math.max(0.5, level));
  for (let i = 1; i < Z_SCORES.length; i++) {
    const [l1, z1] = Z_SCORES[i - 1];
    const [l2, z2] = Z_SCORES[i];
    if (clamped <= l2) return z1 + ((clamped - l1) / (l2 - l1)) * (z2 - z1);
  }
  return 2.576;
}

// Fill a sparse {date -> qty} map into a dense series ending today.
export function denseSeries(byDay: Map<string, number> | undefined, days: number, endDate = new Date()): { date: string; quantity: number }[] {
  const out: { date: string; quantity: number }[] = [];
  const end = Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate());
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(end - i * 86_400_000).toISOString().slice(0, 10);
    out.push({ date, quantity: byDay?.get(date) ?? 0 });
  }
  return out;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function forecastSeries(series: { date: string; quantity: number }[], opts: ForecastOptions): ForecastResult {
  const alpha = opts.alpha ?? 0.3;
  const beta = opts.beta ?? 0.1;
  const phi = opts.phi ?? 0.9;
  const values = series.map((s) => Math.max(0, s.quantity));
  const n = values.length;
  const total = values.reduce((a, b) => a + b, 0);
  const lastDate = series.length ? new Date(series[series.length - 1].date) : new Date();

  // Day-of-week factors need ~4 full weeks and enough volume to be stable.
  let weekday: number[] | null = null;
  if (n >= 28 && total >= 20) {
    const sums = Array(7).fill(0);
    const counts = Array(7).fill(0);
    series.forEach((s) => {
      const d = new Date(s.date).getUTCDay();
      sums[d] += s.quantity;
      counts[d] += 1;
    });
    const mean = total / n;
    weekday = sums.map((s, i) => (counts[i] && mean > 0 ? s / counts[i] / mean : 1));
    // Shrink towards 1 so a single odd week can't dominate.
    weekday = weekday.map((f) => round(0.6 * f + 0.4, 3));
  }
  const factorFor = (date: Date) => (weekday ? weekday[date.getUTCDay()] || 1 : 1);

  if (n === 0 || total === 0) {
    return {
      method: "no-sales-history",
      historyDays: n,
      totalSold: 0,
      averageDaily: 0,
      trendPerDay: 0,
      weekdayFactors: null,
      daily: Array.from({ length: opts.horizonDays }, (_, i) => ({ date: new Date(lastDate.getTime() + (i + 1) * 86_400_000).toISOString().slice(0, 10), quantity: 0 })),
      horizonDemand: 0,
      leadTimeDemand: 0,
      safetyStock: 0,
      reorderPoint: 0,
      errorStdDev: 0,
      confidence: "low",
    };
  }

  // Deseasonalise, then run damped Holt.
  const adj = values.map((v, i) => v / factorFor(new Date(series[i].date)));
  let level = adj.slice(0, Math.min(7, n)).reduce((a, b) => a + b, 0) / Math.min(7, n);
  let trend = 0;
  const errors: number[] = [];
  for (let i = 0; i < n; i++) {
    const predicted = level + phi * trend;
    errors.push(adj[i] - predicted);
    const prevLevel = level;
    level = alpha * adj[i] + (1 - alpha) * (level + phi * trend);
    trend = beta * (level - prevLevel) + (1 - beta) * phi * trend;
  }
  const warm = errors.slice(Math.min(7, Math.floor(n / 4)));
  const sigma = Math.sqrt(warm.reduce((s, e) => s + e * e, 0) / Math.max(1, warm.length - 1));

  const daily: { date: string; quantity: number }[] = [];
  let damp = 0;
  for (let k = 1; k <= opts.horizonDays; k++) {
    damp += phi ** k;
    const date = new Date(lastDate.getTime() + k * 86_400_000);
    daily.push({ date: date.toISOString().slice(0, 10), quantity: round(Math.max(0, (level + damp * trend) * factorFor(date))) });
  }
  const horizonDemand = daily.reduce((s, d) => s + d.quantity, 0);
  const leadDaily = daily.slice(0, opts.leadTimeDays);
  const leadTimeDemand =
    leadDaily.reduce((s, d) => s + d.quantity, 0) + Math.max(0, opts.leadTimeDays - daily.length) * (daily[daily.length - 1]?.quantity ?? 0);
  const safetyStock = zForServiceLevel(opts.serviceLevel) * sigma * Math.sqrt(Math.max(1, opts.leadTimeDays));
  const nonZeroDays = values.filter((v) => v > 0).length;

  return {
    method: weekday ? "holt-damped+weekday" : "holt-damped",
    historyDays: n,
    totalSold: total,
    averageDaily: round(total / n, 3),
    trendPerDay: round(trend, 4),
    weekdayFactors: weekday,
    daily,
    horizonDemand: round(horizonDemand),
    leadTimeDemand: round(leadTimeDemand),
    safetyStock: Math.ceil(safetyStock),
    reorderPoint: Math.ceil(leadTimeDemand + safetyStock),
    errorStdDev: round(sigma, 3),
    confidence: n >= 60 && nonZeroDays >= 20 ? "high" : n >= 28 && nonZeroDays >= 8 ? "medium" : "low",
  };
}

// Stock position against a forecast: cover, stock-out date and how much to order.
export function stockPlan(f: ForecastResult, available: number, coverDays: number, leadTimeDays: number) {
  let remaining = available;
  let stockoutDate: string | null = null;
  for (const d of f.daily) {
    remaining -= d.quantity;
    if (remaining < 0) {
      stockoutDate = d.date;
      break;
    }
  }
  const avgForecast = f.daily.length ? f.horizonDemand / f.daily.length : 0;
  const daysOfCover = avgForecast > 0 ? Math.floor(available / avgForecast) : null;
  const targetDays = leadTimeDays + coverDays;
  const targetDemand = f.daily.slice(0, targetDays).reduce((s, d) => s + d.quantity, 0) + Math.max(0, targetDays - f.daily.length) * avgForecast;
  const recommendedOrderQty = Math.max(0, Math.ceil(targetDemand + f.safetyStock - available));
  const urgency: "critical" | "reorder_now" | "ok" = available <= 0 ? "critical" : available <= f.reorderPoint ? (daysOfCover !== null && daysOfCover <= leadTimeDays ? "critical" : "reorder_now") : "ok";
  return { available, daysOfCover, stockoutDate, reorderPoint: f.reorderPoint, recommendedOrderQty, urgency };
}
