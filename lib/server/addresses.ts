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
