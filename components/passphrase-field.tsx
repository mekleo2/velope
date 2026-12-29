"use client";

import { Eye, EyeOff } from "lucide-react";
import { passphraseChecklist, type PassphraseRule } from "@/lib/client/passphrase";
import { inputClass } from "@/components/kit";

export function PassphraseInput({
  value,
  onChange,
  shown,
  onToggle,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  shown: boolean;
  onToggle: () => void;
  placeholder?: string;
}) {
  const label = shown ? "Hide passphrase" : "Show passphrase";
  return (
    <div className="relative w-full">
      <input
        className={`${inputClass} pr-11`}
        type={shown ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="none"
        autoComplete="off"
        placeholder={placeholder}
      />
      <button
        type="button"
        className="absolute inset-y-0 right-0 inline-flex w-10 items-center justify-center rounded-r-lg text-zinc-400 transition-colors hover:text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[rgba(212,175,106,0.45)]"
        aria-label={label}
        title={label}
        aria-pressed={shown}
        onClick={onToggle}
      >
        {shown ? <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" /> : <Eye size={16} strokeWidth={1.5} aria-hidden="true" />}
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

export function PassphraseStrength({ value }: { value: string }) {
  const rules = passphraseChecklist(value);
  const passed = rules.filter((rule) => rule.ok).length;
  const filled = passed === rules.length ? "bg-emerald-400" : passed >= 3 ? "bg-amber-200" : "bg-amber-400/70";
  const pills: Record<PassphraseRule["id"], string> = {
    length: "12+ chars",
    upper: "A–Z",
    lower: "a–z",
    number: "0–9",
    symbol: "Symbol",
  };
  return (
    <div className="mt-2 grid gap-2">
      <div className="grid grid-cols-5 gap-1" aria-hidden="true">
        {rules.map((rule, index) => (
          <span key={rule.id} className={`h-1 rounded-full transition-colors ${index < passed ? filled : "bg-white/10"}`} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-1.5">
        {rules.map((rule) => (
          <li
            key={rule.id}
            className={`inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] transition-colors ${
              rule.ok
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-white/[0.08] bg-white/[0.02] text-zinc-400"
            }`}
          >
            {rule.ok ? <span aria-hidden="true">✓</span> : null}
            {pills[rule.id]}
          </li>
        ))}
      </ul>
    </div>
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
