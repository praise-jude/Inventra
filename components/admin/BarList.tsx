// Ranked horizontal bars (pages, countries, referrers…). Labels and values
// are printed as text; the bar is a secondary length cue in one hue.
export function BarList({ items, empty = "No data yet.", valueLabel }: { items: { label: string; value: number; hint?: string }[]; empty?: string; valueLabel?: string }) {
  if (items.length === 0) return <div className="px-5 py-6 text-center text-[13px] text-muted">{empty}</div>;
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <ul className="flex flex-col gap-1.5 px-5 py-4" aria-label={valueLabel}>
      {items.map((i) => (
        <li key={i.label} className="relative overflow-hidden rounded-[7px]">
          <div className="absolute inset-y-0 left-0 rounded-[7px] bg-accent-weak" style={{ width: `${Math.max(2, (i.value / max) * 100)}%` }} aria-hidden="true" />
          <div className="relative flex items-center justify-between gap-3 px-2.5 py-1.5 text-[12.5px]">
            <span className="min-w-0 truncate" title={i.label}>
              {i.label}
              {i.hint && <span className="ml-1.5 text-muted">{i.hint}</span>}
            </span>
            <span className="font-mono font-semibold">{i.value.toLocaleString()}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
