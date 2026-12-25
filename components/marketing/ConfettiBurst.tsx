"use client";

import { useMemo } from "react";
import type { CSSProperties } from "react";

const COLORS = ["#14b8a6", "#f59e0b", "#ef4444", "#3b82f6", "#a855f7", "#22c55e"];

interface Particle {
  id: number;
  x: number;
  y: number;
  rotate: number;
  color: string;
  delay: number;
}

function makeParticles(count: number): Particle[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const distance = 70 + Math.random() * 50;
    return {
      id: i,
      x: Math.cos(angle) * distance,
      y: Math.sin(angle) * distance - 30,
      rotate: Math.random() * 360,
      color: COLORS[i % COLORS.length],
      delay: Math.random() * 0.08,
    };
  });
}

// Purely decorative — no factual claims, so no discipline conflict here.
// Plain CSS animation (globals.css .animate-confetti), no animation library.
export function ConfettiBurst({ active }: { active: boolean }) {
  // Deliberately re-randomizing particle trajectories on every activation,
  // not reading `active` inside the callback.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const particles = useMemo(() => makeParticles(24), [active]);

  return (
    active && (
      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center" aria-hidden="true">
        {particles.map((p) => (
          <span
            key={p.id}
            className="animate-confetti absolute h-2 w-2 rounded-sm"
            style={{ background: p.color, animationDelay: `${p.delay}s`, "--x": `${p.x}px`, "--y": `${p.y}px`, "--r": `${p.rotate}deg` } as CSSProperties}
          />
        ))}
      </div>
    )
  );
}
