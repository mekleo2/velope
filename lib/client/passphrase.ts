export type PassphraseRule = {
  id: "length" | "upper" | "lower" | "number" | "symbol";
  label: string;
  ok: boolean;
};

export function passphraseChecklist(value: string): PassphraseRule[] {
  return [
    { id: "length", label: "At least 12 characters", ok: value.length >= 12 },
    { id: "upper", label: "One uppercase letter", ok: /[A-Z]/.test(value) },
    { id: "lower", label: "One lowercase letter", ok: /[a-z]/.test(value) },
    { id: "number", label: "One number", ok: /[0-9]/.test(value) },
    { id: "symbol", label: "One symbol", ok: /[^A-Za-z0-9]/.test(value) },
  ];
}

export function passphraseAccepted(value: string) {
  return passphraseChecklist(value).every((rule) => rule.ok);
}

export function assertPocketPassphrase(value: string) {
  if (passphraseAccepted(value)) return;
  const missing = passphraseChecklist(value)
    .filter((rule) => !rule.ok)
    .map((rule) => rule.label.toLowerCase());
  throw new Error(`Choose a stronger passphrase: ${missing.join(", ")}.`);
}
