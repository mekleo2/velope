import type { TokenInfo } from "@/lib/types";
import { parseUnits } from "@/lib/client/pocket";

export const PAYOUT_CHAINS = [
  { id: "bsc", label: "BSC", match: ["bsc", "bnb"] },
  { id: "base", label: "Base", match: ["base"] },
  { id: "arb", label: "Arbitrum", match: ["arb", "arbitrum"] },
  { id: "eth", label: "Ethereum", match: ["eth", "ethereum"] },
  { id: "sol", label: "Solana", match: ["sol", "solana"] },
  { id: "zec", label: "ZEC", match: ["zec", "zcash"] },
] as const;

export function tokensForChain(tokens: TokenInfo[], chainId: string) {
  const chain = PAYOUT_CHAINS.find((entry) => entry.id === chainId);
  if (!chain) return [];
  const matched = tokens.filter((token) => (chain.match as readonly string[]).includes(token.blockchain.toLowerCase()));
  const pin = ["BNB", "USDT", "USDC"];
  return matched.slice().sort((left, right) => {
    const leftRank = pin.indexOf(left.symbol.toUpperCase());
    const rightRank = pin.indexOf(right.symbol.toUpperCase());
    return (leftRank === -1 ? 9 : leftRank) - (rightRank === -1 ? 9 : rightRank) || left.symbol.localeCompare(right.symbol);
  });
}

export function bnbToken(tokens: TokenInfo[]) {
  return tokens.find((token) => token.symbol.toUpperCase() === "BNB" && token.blockchain.toLowerCase() === "bsc") ?? null;
}

export function bnbAmountForUsd(token: TokenInfo, usd: number) {
  if (!token.price || token.price <= 0) throw new Error("BNB price is not on the token list yet.");
  const usdUnits = BigInt(Math.round(usd * 1e8));
  const priceUnits = BigInt(Math.round(token.price * 1e8));
  const base = (usdUnits * 10n ** BigInt(token.decimals)) / priceUnits;
  if (base <= 0n) throw new Error("That gas drop is below 1 base unit of BNB.");
  return base.toString();
}

export function parseCsv(text: string) {
  const rows = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^address\b/i.test(line))
    .map((line) => {
      const [address = "", amount = "", ...memo] = line.split(",").map((part) => part.trim());
      return { address, amount, memo: memo.join(","), state: "" };
    });
  if (rows.length > 10) throw new Error("CSV is capped at 10 recipients.");
  if (!rows.length) throw new Error("The CSV needs at least one address,amount,memo row.");
  return rows;
}

export function hygieneCheck(rows: Array<{ kind: string; createdAt: string; amount: string; symbol: string }>, amount: string, symbol: string) {
  const now = Date.now();
  const target = Number(amount);
  const hit = rows.find((row) => {
    if (row.kind !== "shield" && row.kind !== "topup") return false;
    if (now - Date.parse(row.createdAt) > 2 * 60 * 60 * 1000) return false;
    if (row.symbol.toUpperCase() !== symbol.toUpperCase()) return false;
    const prior = Number(row.amount);
    if (!Number.isFinite(prior) || !Number.isFinite(target) || target === 0) return false;
    return Math.abs(prior - target) / target <= 0.15;
  });
  return hit
    ? {
        level: "warn" as const,
        text:
          hit.kind === "topup"
            ? "This payout is close in time and amount to a recent wallet top-up. Waiting decouples the deposit and the payout on BSC."
            : "This payout is close in time and amount to a recent self-shield. Waiting decouples the two on BSC.",
      }
    : { level: "ok" as const, text: "No recent self-shield or wallet top-up matches this amount. Timing and size look decoupled." };
}

const STABLES = new Set(["USDT", "USDC", "DAI", "BUSD", "FDUSD"]);

export function feeLine(fromSymbol: string, toSymbol: string) {
  const same = fromSymbol.toUpperCase() === toSymbol.toUpperCase();
  const stable = STABLES.has(fromSymbol.toUpperCase()) && STABLES.has(toSymbol.toUpperCase());
  if (same || stable) return "Partner fee 0.01% (1 bp) on this stable or same-asset route. Velope adds 0%.";
  return "Partner fee 0.20% (20 bps). Velope adds 0% during beta.";
}

export function feeSummary(fromSymbol: string, toSymbol: string) {
  const same = fromSymbol.toUpperCase() === toSymbol.toUpperCase();
  const stable = STABLES.has(fromSymbol.toUpperCase()) && STABLES.has(toSymbol.toUpperCase());
  return `Partner fee: ${same || stable ? "0.01% (1 bp)" : "0.20% (20 bps)"} · Velope fee: 0%`;
}

export type InvoicePayload = {
  kind: "invoice";
  token: string;
  symbol: string;
  amount: string;
  memo: string;
  address: string;
  chains: string[];
  network?: string;
  blockchain?: string;
};

export function encodeFragment(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeFragment(fragment: string) {
  const padded = fragment.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((fragment.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return JSON.parse(new TextDecoder().decode(bytes)) as InvoicePayload;
}

export function exactBaseUnits(amount: string, decimals: number) {
  return parseUnits(amount, decimals);
}
