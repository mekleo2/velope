"use client";

export function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-5 sm:p-6">
      <h2 className="text-base font-medium text-fg">{title}</h2>
      <div className="mt-4 space-y-3">{children}</div>
    </section>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm text-secondary">
      {label}
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

export const inputClass =
  "h-10 w-full rounded-lg border border-white/10 bg-surface-2 px-3 text-sm tabular-nums text-fg outline-none transition-colors placeholder:text-muted focus-visible:border-[rgba(212,175,106,0.55)] disabled:cursor-not-allowed disabled:opacity-50";

export function Notice({ tone = "neutral", children }: { tone?: "neutral" | "danger" | "ok"; children: React.ReactNode }) {
  const toneClass = tone === "danger" ? "text-danger" : tone === "ok" ? "text-ok" : "text-secondary";
  return <p className={`text-sm ${toneClass}`}>{children}</p>;
}

export function Primary({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className="inline-flex h-11 items-center justify-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-[#8d7444] disabled:text-[#f7f1e4] disabled:opacity-100 disabled:hover:bg-[#8d7444]"
    >
      {children}
    </button>
  );
}

export function Segmented({
  options,
  value,
  onChange,
  nowrap = false,
}: {
  options: Array<{ id: string; label: string; short?: string }>;
  value: string;
  onChange: (id: string) => void;
  nowrap?: boolean;
}) {
  return (
    <div className={`flex gap-1 rounded-lg bg-surface-2 p-1 ${nowrap ? "flex-nowrap" : "flex-wrap"}`}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={`seg min-w-0 flex-1 ${nowrap ? "whitespace-nowrap !px-1.5 !text-[11px] sm:!px-2.5 sm:!text-xs" : ""} ${value === option.id ? "seg-on" : ""}`}
          onClick={() => onChange(option.id)}
        >
          {option.short ? (
            <>
              <span className="sm:hidden">{option.short}</span>
              <span className="hidden sm:inline">{option.label}</span>
            </>
          ) : (
            option.label
          )}
        </button>
      ))}
    </div>
  );
}

export function PercentInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative mt-1">
      <input className={`${inputClass} pr-7`} inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} />
      <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted">%</span>
    </div>
  );
}
