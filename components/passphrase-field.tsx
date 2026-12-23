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
