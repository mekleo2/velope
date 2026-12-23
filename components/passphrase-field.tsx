"use client";

import { passphraseChecklist } from "@/lib/client/passphrase";
import { inputClass } from "@/components/kit";

export function PassphraseInput({
  value,
  onChange,
  shown,
  onToggle,
}: {
  value: string;
  onChange: (value: string) => void;
  shown: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="relative w-full">
      <input
        className={`${inputClass} pr-16`}
        type={shown ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="none"
        autoComplete="off"
      />
      <button
        type="button"
        className="absolute inset-y-0 right-0 px-3 text-sm text-secondary hover:text-fg"
        aria-pressed={shown}
        onClick={onToggle}
      >
        {shown ? "Hide" : "Show"}
      </button>
    </div>
  );
}

function RuleMark({ ok }: { ok: boolean }) {
  return ok ? (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-ok" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M3.5 8.2 6.4 11.2 12.5 4.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-[#D4AF6A]" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="8" cy="8" r="5.25" />
    </svg>
  );
}

export function PassphraseChecklist({ value }: { value: string }) {
  return (
    <ul className="mt-2 grid gap-1.5 text-sm">
      {passphraseChecklist(value).map((rule) => (
        <li key={rule.id} className={`flex items-center gap-2 ${rule.ok ? "text-ok" : "text-secondary"}`}>
          <RuleMark ok={rule.ok} />
          {rule.label}
        </li>
      ))}
    </ul>
  );
}
