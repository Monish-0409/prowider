import type { ButtonHTMLAttributes, ReactNode } from "react";

const VARIANTS = {
  primary: "bg-brand text-white hover:bg-brand-dark",
  secondary: "border border-brand bg-surface text-brand hover:bg-wash",
  danger: "border border-danger bg-surface text-danger hover:bg-danger-wash",
};

export function Button({ variant = "primary", className = "", ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANTS }) {
  return (
    <button
      type="button" {...props}
      className={`min-h-10 rounded-md px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${className}`}
    />
  );
}

const TONES = {
  good: "bg-wash text-brand-dark",
  warn: "bg-warn-wash text-warn",
  bad: "bg-danger-wash text-danger",
};

export function Notice({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <div role={tone === "bad" ? "alert" : "status"} className={`rounded-md px-4 py-3 ${TONES[tone]}`}>{children}</div>;
}

export function Tag({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${TONES[tone]}`}>{children}</span>;
}

/** One block per lead in the monthly quota; filled blocks are used. */
export function QuotaMeter({ used, quota }: { used: number; quota: number }) {
  return (
    <div role="img" aria-label={`${used} of ${quota} leads used this month`} className="flex gap-1">
      {Array.from({ length: quota }, (_, i) => (
        <span key={i} className={`h-3.5 flex-1 rounded-[2px] ${i < used ? (used >= quota ? "bg-[#c77700]" : "bg-brand") : "bg-line"}`} />
      ))}
    </div>
  );
}

const dateFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
});

export function DateTime({ value }: { value: string }) {
  return <time dateTime={value} suppressHydrationWarning>{dateFormat.format(new Date(value))}</time>;
}
