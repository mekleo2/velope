import { verifyQuoteSignature as verifyOfficialQuote } from "@defuse-protocol/one-click-sdk-typescript";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function verifyQuoteSignature(response: object): boolean {
  try {
    return verifyOfficialQuote(response as Parameters<typeof verifyOfficialQuote>[0]);
  } catch {
    return false;
  }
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
