import { verifyQuoteSignature as verifyOfficialQuote } from "@defuse-protocol/one-click-sdk-typescript";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function verifyQuoteSignature(response: object): boolean {
  try {
    return verifyOfficialQuote(response as Parameters<typeof verifyOfficialQuote>[0]);
  } catch {
    return false;
  }
}

function isQuoteEnvelope(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.signature === "string" &&
    record.signature.startsWith("ed25519:") &&
    typeof record.timestamp === "string" &&
    !!record.quoteRequest &&
    typeof record.quoteRequest === "object" &&
    !!record.quote &&
    typeof record.quote === "object"
  );
}

function remember(found: Record<string, unknown>[], value: unknown) {
  if (isQuoteEnvelope(value) && !found.includes(value)) found.push(value);
}

export function quoteCandidates(value: unknown): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const receipt = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  remember(found, receipt);
  if (!receipt) return found;
  remember(found, receipt.signedQuote);
  const saved = receipt.signedQuote;
  if (saved && typeof saved === "object") remember(found, (saved as Record<string, unknown>).quote);
  remember(found, receipt.quoteResponse);
  const signed = receipt.signedStatus;
  if (signed && typeof signed === "object") {
    const status = signed as Record<string, unknown>;
    remember(found, status);
    remember(found, status.quoteResponse);
    const inner = status.statusPayload;
    if (inner && typeof inner === "object") {
      const payload = inner as Record<string, unknown>;
      remember(found, payload);
      remember(found, payload.quoteResponse);
      const nested = payload.statusPayload;
      if (nested && typeof nested === "object") {
        const again = nested as Record<string, unknown>;
        remember(found, again);
        remember(found, again.quoteResponse);
      }
    }
  }
  return found;
}

export function verifyReceiptQuote(value: unknown) {
  const candidates = quoteCandidates(value);
  if (!candidates.length) return null;
  let passed = false;
  for (const candidate of candidates) {
    if (verifyQuoteSignature(candidate)) {
      passed = true;
      continue;
    }
    const request = candidate.quoteRequest as { dry?: boolean } | undefined;
    const quote = candidate.quote as { depositAddress?: unknown; depositMemo?: unknown } | undefined;
    const signedDeposit = typeof quote?.depositAddress === "string" || typeof quote?.depositMemo === "string" || request?.dry === true;
    if (signedDeposit) return false;
  }
  return passed ? true : false;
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
