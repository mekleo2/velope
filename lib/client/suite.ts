import type { QuoteEnvelope, TokenInfo } from "@/lib/types";
import { formatPretty, formatUnits, parseUnits, quoteDecimals } from "@/lib/client/pocket";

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

function splitCsvLine(line: string): { fields: string[] } | { error: "unclosed quote" } {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else quoted = false;
      } else current += char;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ",") {
      fields.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (quoted) return { error: "unclosed quote" };
  fields.push(current.trim());
  return { fields };
}

function chainLabel(chain: string) {
  return PAYOUT_CHAINS.find((entry) => entry.id === chain)?.label ?? chain.toUpperCase();
}

function chainAddressOk(address: string, chain: string) {
  const name = chain.toLowerCase();
  if (["bsc", "eth", "ethereum", "base", "arb", "arbitrum"].includes(name)) return /^0x[a-fA-F0-9]{40}$/.test(address);
  if (name === "sol" || name === "solana") return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
  if (name === "zec" || name === "zcash") return /^[tz][a-zA-Z0-9]{20,120}$/.test(address);
  return false;
}

export function normalizeAmount(amount: string) {
  const cleaned = amount.trim().replace(/^\./, "0.");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return cleaned;
  const [whole, fraction] = cleaned.split(".");
  const body = whole.replace(/^0+(?=\d)/, "") || "0";
  return fraction === undefined ? body : `${body}.${fraction}`;
}

function amountIssue(amount: string) {
  const cleaned = normalizeAmount(amount);
  if (!cleaned) return "amount must be greater than 0";
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return "invalid number";
  const [whole, fraction = ""] = cleaned.split(".");
  if (BigInt(whole) === 0n && /^0*$/.test(fraction)) return "amount must be greater than 0";
  return "";
}

export function payoutIssues(rows: Array<{ address: string; amount: string }>, chain: string) {
  const issues: string[] = [];
  const label = chainLabel(chain);
  if (!rows.length) issues.push("Add at least one recipient.");
  if (rows.length > 10) issues.push("CSV is capped at 10 recipients.");
  rows.forEach((row, index) => {
    const lineNo = index + 1;
    if (!chainAddressOk(row.address.trim(), chain)) issues.push(`Row ${lineNo}: invalid ${label} address`);
    const amountProblem = amountIssue(row.amount);
    if (amountProblem) issues.push(`Row ${lineNo}: ${amountProblem}`);
  });
  return issues;
}

export function parseCsv(text: string, chain = "bsc") {
  const issues: string[] = [];
  const rows: Array<{ address: string; amount: string; memo: string; state: string }> = [];
  const label = chainLabel(chain);
  let headerSkipped = false;
  text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((raw, index) => {
    const lineNo = index + 1;
    const line = raw.trim();
    if (!line || /^,+$/.test(line)) return;
    if (!headerSkipped && /^"?address\b/i.test(line)) {
      headerSkipped = true;
      return;
    }
    headerSkipped = true;
    const parsed = splitCsvLine(line);
    if ("error" in parsed) {
      issues.push(`Row ${lineNo}: unclosed quote`);
      return;
    }
    let fields = parsed.fields;
    while (fields.length > 2 && fields[fields.length - 1] === "") fields = fields.slice(0, -1);
    if (fields.length < 2 || fields.length > 3) {
      issues.push(`Row ${lineNo}: expected address,amount[,memo]`);
      return;
    }
    const [address, amountRaw, memo = ""] = fields;
    const amount = normalizeAmount(amountRaw);
    if (!chainAddressOk(address, chain)) issues.push(`Row ${lineNo}: invalid ${label} address`);
    const amountProblem = amountIssue(amount);
    if (amountProblem) issues.push(`Row ${lineNo}: ${amountProblem}`);
    if (!issues.some((issue) => issue.startsWith(`Row ${lineNo}:`))) {
      rows.push({ address, amount, memo, state: "" });
    }
  });
  if (issues.length) throw new Error(issues.join("\n"));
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

export function feeLine() {
  return "Velope app fee: 0% (no appFees requested). 1Click quote includes solver spread and network fee.";
}

function feeAmount(raw: string | undefined, decimals: number | undefined, symbol: string) {
  if (!raw || !/^\d+$/.test(raw) || decimals == null || raw === "0") return "";
  const pretty = formatPretty(formatUnits(raw, decimals));
  return symbol ? `${pretty}\u00a0${symbol}` : pretty;
}

export function feeSummary(
  quote?: QuoteEnvelope | null,
  options?: { fromSymbol?: string; toSymbol?: string; fromDecimals?: number; toDecimals?: number },
) {
  const inner = quote?.quote as { withdrawFee?: string; refundFee?: string } | undefined;
  const toDecimals = quoteDecimals(quote, "out", options?.toDecimals);
  const fromDecimals = quoteDecimals(quote, "in", options?.fromDecimals);
  const bits = ["Velope app fee: 0% (no appFees requested)"];
  const withdrawText = feeAmount(inner?.withdrawFee, toDecimals, options?.toSymbol || "");
  const refundText = feeAmount(inner?.refundFee, fromDecimals, options?.fromSymbol || "");
  if (withdrawText) bits.push(`withdraw ${withdrawText}`);
  if (refundText) bits.push(`refund ${refundText}`);
  if (!withdrawText && !refundText) bits.push("1Click quote includes solver spread/network fee");
  return bits.join(" · ");
}

export function batchFeeLine(
  quotes: Array<QuoteEnvelope | null | undefined>,
  options?: { fromSymbol?: string; toSymbol?: string; fromDecimals?: number; toDecimals?: number },
) {
  let withdraw = 0n;
  let refund = 0n;
  let sawWithdraw = false;
  let sawRefund = false;
  let toDecimals = options?.toDecimals;
  let fromDecimals = options?.fromDecimals;
  for (const quote of quotes) {
    const inner = quote?.quote as { withdrawFee?: string; refundFee?: string } | undefined;
    const inferredOut = quoteDecimals(quote, "out");
    const inferredIn = quoteDecimals(quote, "in");
    if (inferredOut != null) toDecimals = inferredOut;
    if (inferredIn != null) fromDecimals = inferredIn;
    if (inner?.withdrawFee && /^\d+$/.test(inner.withdrawFee)) {
      withdraw += BigInt(inner.withdrawFee);
      sawWithdraw = true;
    }
    if (inner?.refundFee && /^\d+$/.test(inner.refundFee)) {
      refund += BigInt(inner.refundFee);
      sawRefund = true;
    }
  }
  const parts: string[] = [];
  const withdrawText = feeAmount(sawWithdraw ? withdraw.toString() : "", toDecimals, options?.toSymbol || "");
  const refundText = feeAmount(sawRefund ? refund.toString() : "", fromDecimals, options?.fromSymbol || "");
  if (withdrawText) parts.push(withdrawText);
  if (refundText) parts.push(`refund ${refundText}`);
  return parts.join(" · ") || "Included in the quote";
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
