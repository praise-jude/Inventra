import { ButtonHTMLAttributes } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost";
  loading?: boolean;
}

const base =
  "inline-flex items-center justify-center gap-2 rounded-[9px] font-semibold font-sans text-[14px] cursor-pointer transition-[filter,background] disabled:cursor-not-allowed disabled:opacity-60";

const variants: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary: "border-none bg-accent text-white shadow-[var(--shadow-sm)] hover:brightness-[1.06]",
  secondary: "border border-border bg-surface text-text hover:bg-hover",
  ghost: "border-none bg-transparent text-text-2 hover:bg-hover",
};

// Mirrors royal-inventra/src/components/ui/button.tsx's loading prop — this
// one never actually had it despite that file's own comment claiming to
// mirror it. During a wait, dimmed text alone reads as sluggish; a visible
// spinner reads as "working."
function Spinner() {
  return (
    <svg className="h-[15px] w-[15px] animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4Z" />
    </svg>
  );
}

export function Button({ variant = "primary", loading = false, disabled, className = "", children, ...props }: ButtonProps) {
  return (
    <button className={`${base} ${variants[variant]} h-[44px] px-4 ${className}`} disabled={disabled || loading} {...props}>
      {loading && <Spinner />}
      {children}
    </button>
  );
}
