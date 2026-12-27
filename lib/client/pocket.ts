import { ApiError, apiGet, apiPost } from "@/lib/client/api";
import { normalizeErc191Signature } from "@/lib/client/erc191";
import type { PocketSession } from "@/lib/client/session";
import type { QuoteEnvelope, TokenInfo } from "@/lib/types";

export function parseTokens(payload: unknown): TokenInfo[] {
  const record = payload as { tokens?: TokenInfo[] };
  return record.tokens ?? [];
}

export type PocketBalance = {
  assetId: string;
  raw: string;
  symbol: string;
  decimals: number;
  blockchain: string;
  source: "private";
};

export function parseBalances(payload: unknown, tokens: TokenInfo[]): PocketBalance[] {
  const record = payload as Record<string, unknown>;
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(record.balances)
      ? record.balances
      : [];
  return list.flatMap((item) => {
    const row = item as Record<string, unknown>;
    if (row.source !== "private") return [];
    const assetId = typeof row.tokenId === "string" ? row.tokenId : "";
    const raw = typeof row.available === "string" ? row.available : "";
    if (!assetId || !/^\d+$/.test(raw)) return [];
    const token = tokens.find((entry) => entry.assetId === assetId);
    return [
      {
        assetId,
        raw,
        symbol: token?.symbol || assetId,
        decimals: token && Number.isInteger(token.decimals) ? token.decimals : 18,
        blockchain: token?.blockchain ?? "",
        source: "private",
      },
    ];
  });
}

export function formatPretty(value: string) {
  const cleaned = value.trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return cleaned;
  const [whole, fraction = ""] = cleaned.split(".");
  const cut = fraction.slice(0, 6).replace(/0+$/, "");
  return cut ? `${whole}.${cut}` : whole;
}

const STABLE_SYMBOLS = new Set(["USDT", "USDC", "DAI", "FDUSD", "BUSD", "USDE", "TUSD"]);

/** Floor a raw balance to a tidy human amount that never exceeds what is held. */
export function maxSpendAmount(raw: string, decimals: number, symbol: string) {
  const places = STABLE_SYMBOLS.has(symbol.toUpperCase()) ? 6 : 8;
  const full = formatUnits(raw || "0", decimals);
  if (!/^\d+(\.\d+)?$/.test(full)) return full;
  const [whole, fraction = ""] = full.split(".");
  const cut = fraction.slice(0, Math.min(places, decimals)).replace(/0+$/, "");
  const shown = cut ? `${whole}.${cut}` : whole;
  if (shown === "0" && BigInt(raw || "0") > 0n) return full;
  return shown;
}

export function formatDisplay(raw: string, decimals: number) {
  return formatPretty(formatUnits(raw, decimals));
}

export function humanActivityAmount(amount: string, decimals = 18) {
  const cleaned = amount.trim();
  if (!/^\d{10,}$/.test(cleaned)) return amount;
  return formatPretty(formatUnits(cleaned, decimals));
}

export const BALANCE_REFRESH = "velope-balances-refresh";
export const ACTIVITY_REFRESH = "velope-activity-refresh";

export function requestBalanceRefresh() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(BALANCE_REFRESH));
}

export function formatUnits(raw: string, decimals: number) {
  const value = BigInt(raw || "0");
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const fraction = value % base;
  const trimmed = fraction.toString().padStart(decimals, "0").replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole.toString();
}

export function inferDecimals(atomic?: string, formatted?: string) {
  if (!atomic || !formatted || !/^\d+$/.test(atomic) || atomic === "0") return undefined;
  const human = formatted.trim();
  if (!/^\d+(\.\d+)?$/.test(human)) return undefined;
  const [whole, fraction = ""] = human.split(".");
  const trimmed = fraction.replace(/0+$/, "");
  const digits = `${whole.replace(/^0+(?=\d)/, "") || "0"}${trimmed}`;
  let int: bigint;
  try {
    int = BigInt(digits || "0");
  } catch {
    return undefined;
  }
  if (int <= 0n) return undefined;
  const raw = BigInt(atomic);
  if (raw % int === 0n) {
    let ratio = raw / int;
    let extra = 0;
    while (ratio > 1n && ratio % 10n === 0n) {
      ratio /= 10n;
      extra += 1;
    }
    if (ratio === 1n) {
      const decimals = extra + trimmed.length;
      if (decimals <= 36) return decimals;
    }
  }
  const target = formatPretty(human);
  for (let decimals = 0; decimals <= 30; decimals += 1) {
    if (formatPretty(formatUnits(atomic, decimals)) === target) return decimals;
  }
  return undefined;
}

export function quoteDecimals(quote: QuoteEnvelope | null | undefined, side: "in" | "out", fallback?: number) {
  const inner = quote?.quote;
  const inferred =
    side === "in"
      ? inferDecimals(inner?.amountIn, inner?.amountInFormatted) ?? inferDecimals(inner?.maxAmountIn, inner?.amountInFormatted)
      : inferDecimals(inner?.amountOut, inner?.amountOutFormatted) ?? inferDecimals(inner?.minAmountOut, inner?.amountOutFormatted);
  return inferred ?? fallback;
}

export function parseUnits(human: string, decimals: number) {
  const cleaned = human.trim().replace(/^\./, "0.");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) throw new Error("Enter a positive amount");
  const [whole, fraction = ""] = cleaned.split(".");
  if (fraction.length > decimals) throw new Error("Too many decimal places");
  const padded = fraction.padEnd(decimals, "0");
  const units = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || "0");
  if (units <= 0n) throw new Error("Enter a positive amount");
  return units.toString();
}

export function isNativeToken(token: TokenInfo) {
  const contract = token.contractAddress?.toLowerCase();
  return !contract || contract === "0x0000000000000000000000000000000000000000";
}

export function bscTokens(tokens: TokenInfo[]) {
  return tokens.filter((token) => token.blockchain.toLowerCase() === "bsc");
}

const BSC_PIN = ["BNB", "USDT", "USDC"];

export function pinnedBscTokens(tokens: TokenInfo[]) {
  return bscTokens(tokens).slice().sort((left, right) => {
    const leftRank = BSC_PIN.indexOf(left.symbol.toUpperCase());
    const rightRank = BSC_PIN.indexOf(right.symbol.toUpperCase());
    const leftOrder = leftRank === -1 ? BSC_PIN.length : leftRank;
    const rightOrder = rightRank === -1 ? BSC_PIN.length : rightRank;
    if (leftOrder !== rightOrder) return leftOrder - rightOrder;
    return left.symbol.localeCompare(right.symbol);
  });
}

export function spendableBalances(balances: PocketBalance[]) {
  return balances.filter((row) => {
    try {
      return BigInt(row.raw) > 0n;
    } catch {
      return false;
    }
  });
}

/** USDT when it has a balance, otherwise the largest spendable pocket balance. */
export function preferredSpendAsset(balances: PocketBalance[]) {
  const usable = spendableBalances(balances);
  const usdt = usable.find((row) => row.symbol.toUpperCase() === "USDT");
  if (usdt) return usdt.assetId;
  let best: PocketBalance | undefined;
  for (const row of usable) {
    if (!best) {
      best = row;
      continue;
    }
    const scale = (item: PocketBalance) => {
      const extra = 18 - Math.min(item.decimals, 18);
      return BigInt(item.raw) * 10n ** BigInt(Math.max(0, extra));
    };
    if (scale(row) > scale(best)) best = row;
  }
  return best?.assetId ?? "";
}

export function pocketTokens(tokens: TokenInfo[]) {
  return tokens.filter((token) => token.blockchain.toLowerCase() !== "bsc");
}

export async function signIntent(args: {
  depositAddress: string;
  signer: `0x${string}`;
  signMessageAsync: (args: { message: string }) => Promise<`0x${string}`>;
  session?: PocketSession | null;
  depositMemo?: string;
  /** Limit orders are created under the user session. Pass it through so generate/submit can prove that owner. */
  useSession?: boolean;
}) {
  const auth = args.useSession ? args.session : null;
  const body = {
    signerId: args.signer,
    depositAddress: args.depositAddress,
    ...(args.depositMemo ? { depositMemo: args.depositMemo } : {}),
  };
  let generated: { intent?: { standard?: string; payload?: unknown } };
  try {
    generated = (await apiPost("/api/intent/generate", body, auth)) as { intent?: { standard?: string; payload?: unknown } };
  } catch (reason) {
    if (auth && reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
      generated = (await apiPost("/api/intent/generate", body)) as { intent?: { standard?: string; payload?: unknown } };
    } else {
      throw reason;
    }
  }
  if (generated.intent?.standard !== "erc191" || typeof generated.intent.payload !== "string") {
    throw new Error("1Click did not return an erc191 string payload. Nothing was rewritten.");
  }
  const payload = generated.intent.payload;
  const signatureHex = await args.signMessageAsync({ message: payload });
  const normalized = normalizeErc191Signature(signatureHex);
  const signedData = { standard: "erc191", payload, signature: normalized.signature };
  let submitted: unknown;
  try {
    submitted = await apiPost("/api/intent/submit", { signedData }, auth);
  } catch (reason) {
    if (auth && reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
      submitted = await apiPost("/api/intent/submit", { signedData });
    } else {
      throw reason;
    }
  }
  return { submitted, normalized, payload };
}

export async function pollStatus(depositAddress: string, depositMemo?: string) {
  let latest: Record<string, unknown> | null = null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const query = new URLSearchParams({ depositAddress });
    if (depositMemo) query.set("depositMemo", depositMemo);
    latest = (await apiGet(`/api/status?${query.toString()}`)) as Record<string, unknown>;
    const payload = latest.statusPayload as { status?: string } | undefined;
    const status = payload?.status;
    if (status && ["SUCCESS", "FAILED", "REFUNDED"].includes(status)) return latest;
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  return latest;
}

function asBaseUnits(raw: string | undefined) {
  return raw && /^\d+$/.test(raw) ? BigInt(raw) : null;
}

function humanAmount(value: string | undefined) {
  if (!value) return "";
  const cleaned = value.trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return "";
  return formatPretty(cleaned);
}

function compareHuman(left: string, right: string) {
  const scale = 8n;
  const toInt = (value: string) => {
    const cleaned = value.trim();
    if (!/^\d+(\.\d+)?$/.test(cleaned)) return 0n;
    const [whole, fraction = ""] = cleaned.split(".");
    return BigInt(whole) * 10n ** scale + BigInt((fraction.slice(0, 8).padEnd(8, "0") || "0"));
  };
  const delta = toInt(left) - toInt(right);
  return delta > 0n ? 1 : delta < 0n ? -1 : 0;
}

function scaleCeil(atoms: bigint, fromDecimals: number, toDecimals: number) {
  if (
    !Number.isInteger(fromDecimals) ||
    !Number.isInteger(toDecimals) ||
    fromDecimals < 0 ||
    toDecimals < 0 ||
    fromDecimals > 36 ||
    toDecimals > 36
  ) {
    return atoms;
  }
  if (fromDecimals === toDecimals) return atoms;
  if (fromDecimals < toDecimals) return atoms * 10n ** BigInt(toDecimals - fromDecimals);
  const divisor = 10n ** BigInt(fromDecimals - toDecimals);
  return (atoms + divisor - 1n) / divisor;
}

export type SpendView = { human: string; ceiling: boolean; decimals?: number; atoms: bigint };

/** Debit shown to the user. `maxAmountIn` is only a same-unit slippage ceiling, never a second fee. */
export function quoteSpend(quote: QuoteEnvelope | null, exactOutput = false, fallbackDecimals?: number): SpendView | null {
  const inner = quote?.quote as { amountIn?: string; amountInFormatted?: string; maxAmountIn?: string } | undefined;
  const amountIn = asBaseUnits(inner?.amountIn);
  const maxAmountIn = asBaseUnits(inner?.maxAmountIn);
  const inferred =
    inferDecimals(inner?.amountIn, inner?.amountInFormatted) ??
    inferDecimals(inner?.maxAmountIn, inner?.amountInFormatted) ??
    fallbackDecimals;
  const formatted = humanAmount(inner?.amountInFormatted);
  if (amountIn == null && maxAmountIn == null && !formatted) return null;
  let atoms = amountIn ?? maxAmountIn ?? 0n;
  let ceiling = false;
  if (exactOutput && amountIn != null && maxAmountIn != null && maxAmountIn > amountIn && maxAmountIn <= (amountIn * 12n) / 10n) {
    atoms = maxAmountIn;
    ceiling = true;
  }
  let human = "";
  if (ceiling && inferred != null) human = formatPretty(formatUnits(atoms.toString(), inferred));
  else if (formatted) human = formatted;
  else if (inferred != null) human = formatPretty(formatUnits(atoms.toString(), inferred));
  if (!human) return null;
  return { human, ceiling, decimals: inferred, atoms };
}

export function spendAtoms(spend: SpendView, decimals: number) {
  try {
    return BigInt(parseUnits(spend.human, decimals));
  } catch {
    return scaleCeil(spend.atoms, spend.decimals ?? decimals, decimals);
  }
}

export function quoteAmountIn(quote: QuoteEnvelope | null, exactOutput = false) {
  const spend = quoteSpend(quote, exactOutput);
  if (!spend) return null;
  if (spend.decimals == null) return spend.atoms;
  return spendAtoms(spend, spend.decimals);
}

export function amountsShortfall(symbol: string, required: bigint, held: bigint, decimals: number) {
  const need = formatPretty(formatUnits(required.toString(), decimals));
  const have = formatPretty(formatUnits(held.toString(), decimals));
  if (compareHuman(need, have) <= 0) return "";
  return `Insufficient ${symbol}: quote requires ${need} ${symbol}, pocket holds ${have} ${symbol}`;
}

export function insufficientBalance(symbol: string, required: bigint, held: bigint, decimals: number) {
  return amountsShortfall(symbol, required, held, decimals);
}

export function quoteOf(payload: unknown): QuoteEnvelope | null {
  const record = payload as { quote?: QuoteEnvelope };
  return record.quote ?? null;
}

export function chainBadges(quote: QuoteEnvelope | null) {
  return quote?.quote?.chainDepositAddresses ?? [];
}

export function hasBscBadge(quote: QuoteEnvelope | null) {
  return chainBadges(quote).some((entry) => entry.blockchain === "bsc");
}
