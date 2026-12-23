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
  "h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-sm text-fg outline-none placeholder:text-muted focus:border-[rgba(212,175,106,0.45)]";

export function Notice({ tone = "neutral", children }: { tone?: "neutral" | "danger" | "ok"; children: React.ReactNode }) {
  const toneClass = tone === "danger" ? "text-danger" : tone === "ok" ? "text-ok" : "text-secondary";
  return <p className={`text-sm ${toneClass}`}>{children}</p>;
}

export function Primary({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className="inline-flex h-11 items-center justify-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover disabled:opacity-50"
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
  options: Array<{ id: string; label: string }>;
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
          className={`seg min-w-0 flex-1 ${nowrap ? "whitespace-nowrap px-2 text-xs sm:px-3 sm:text-sm" : ""} ${value === option.id ? "seg-on" : ""}`}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
