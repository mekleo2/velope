import { verifyQuoteSignature as verifyOfficialQuote } from "@defuse-protocol/one-click-sdk-typescript";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function verifyQuoteSignature(response: object): boolean {
  try {
    return verifyOfficialQuote(response as Parameters<typeof verifyOfficialQuote>[0]);
  } catch {
    return false;
  }
}

export function findSignedQuote(value: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 8 || !value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findSignedQuote(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.signature === "string" && record.quoteRequest && typeof record.quoteRequest === "object") return record;
  for (const nested of Object.values(record)) {
    const found = findSignedQuote(nested, depth + 1);
    if (found) return found;
  }
  return null;
}

export function stripDepositSecrets<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (key, nested: Json) => {
      if (key === "depositAddress" || key === "chainDepositAddresses" || key === "depositMemo") {
        return undefined;
      }
      return nested;
    }),
  ) as T;
}
