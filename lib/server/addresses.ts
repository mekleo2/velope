import { getAddress, isAddress } from "viem";

export function requireAccount(value: unknown, label = "account") {
  if (typeof value !== "string" || !isAddress(value)) {
    throw new Error(`${label} must be an EVM address`);
  }
  return getAddress(value).toLowerCase();
}

export function requireAssetId(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim() || /deprecated/i.test(value)) {
    throw new Error(`${label} is missing or deprecated`);
  }
  return value.trim();
}

export function requireAmount(value: unknown) {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value) || value === "0") {
    throw new Error("Amount must be a positive integer in the token's smallest unit");
  }
  return value;
}

export function quoteDeadline(minutes = 60) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

export function requirePayoutRecipient(value: unknown, chain = "bsc") {
  if (typeof value !== "string" || !value.trim()) throw new Error("Recipient is required");
  const trimmed = value.trim();
  const normalized = chain.toLowerCase();
  if (["bsc", "eth", "ethereum", "base", "arb", "arbitrum"].includes(normalized)) {
    return requireAccount(trimmed, "payout recipient");
  }
  if (normalized === "sol" || normalized === "solana") {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed)) throw new Error("Recipient must be a Solana address");
    return trimmed;
  }
  if (normalized === "zec" || normalized === "zcash") {
    if (!/^[tz][a-zA-Z0-9]{20,120}$/.test(trimmed)) throw new Error("Recipient must be a Zcash address");
    return trimmed;
  }
  throw new Error("Choose BSC, Base, Arbitrum, Ethereum, Solana, or ZEC");
}
