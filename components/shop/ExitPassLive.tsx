"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

// The moving parts of a Scan & Go exit pass: a ticking clock and pulsing dot
// (a screenshot of a pass stands still), plus a refresh every 15 seconds so
// the pass turns into "Checked out" as soon as staff hand the goods over.
export function ExitPassLive() {
  const router = useRouter();
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 1000);
    const refresh = setInterval(() => router.refresh(), 15_000);
    return () => {
      clearInterval(tick);
      clearInterval(refresh);
    };
  }, [router]);

  return (
    <div className="mt-3 flex items-center justify-center gap-2 text-[15px] font-semibold tabular-nums text-white/90">
      <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-white" />
      </span>
      <span suppressHydrationWarning>{(now ?? new Date()).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
    </div>
  );
}
