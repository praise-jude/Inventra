"use client";

import { useEffect, useRef, type ReactNode } from "react";

// Fade-up as a section scrolls into view, without an animation library (the
// homepage used to load framer-motion for this, which slowed phones down).
// The server sends everything visible. Only once JavaScript runs, a section
// that is still below the screen is hidden and fades in when it is reached,
// so nothing on the first screen ever waits for JavaScript.
function useReveal(stagger: boolean) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight - 80) return; // already on screen
    if (stagger) Array.from(el.children).forEach((c, i) => (c as HTMLElement).style.setProperty("--i", String(i)));
    el.classList.add("reveal-wait");
    let done: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        el.classList.add("is-in");
        // Hand the elements back to their own styles (hover effects) once shown.
        done = setTimeout(() => el.classList.remove("reveal-wait", "is-in"), 1400);
      },
      { rootMargin: "0px 0px -80px 0px" },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      if (done) clearTimeout(done);
    };
  }, [stagger]);
  return ref;
}

export function MotionSection({
  children,
  className = "",
  delay = 0,
  as = "div",
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  as?: "div" | "section";
}) {
  const ref = useReveal(false);
  const Tag = as;
  return (
    <Tag ref={ref as never} className={`reveal ${className}`} style={delay ? { transitionDelay: `${delay}s` } : undefined}>
      {children}
    </Tag>
  );
}

export function MotionStagger({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useReveal(true);
  return (
    <div ref={ref as never} className={`reveal-stagger ${className}`}>
      {children}
    </div>
  );
}
