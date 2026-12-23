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
    <div className="relative">
      <input
        className={`${inputClass} pr-24`}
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
        className="absolute right-1 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-lg border border-line bg-surface px-3 text-sm text-fg"
        aria-pressed={shown}
        onClick={onToggle}
      >
        {shown ? "Hide" : "Show"}
      </button>
    </div>
  );
}

export function PassphraseChecklist({ value }: { value: string }) {
  return (
    <ul className="mt-2 grid gap-1 text-xs">
      {passphraseChecklist(value).map((rule) => (
        <li key={rule.id} className={rule.ok ? "text-ok" : "text-muted"}>
          {rule.label}
        </li>
      ))}
    </ul>
  );
}
