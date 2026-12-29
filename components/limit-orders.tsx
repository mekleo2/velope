"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { CafeMask } from "@/components/discreet";
import { TokenCombobox } from "@/components/token-combobox";
import { Field, Notice, Primary, inputClass } from "@/components/kit";
import { useActivePocket } from "@/components/pocket-mode";
import { ApiError, apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { saveActiveRecord, listLocalActivity } from "@/lib/client/localPocket";
import { bscToken as listedBscToken } from "@/lib/client/invoice";
import {
  ACTIVITY_REFRESH,
  formatDisplay,
  formatPretty,
  formatUnits,
  insufficientBalance,
  maxSpendAmount,
  parseBalances,
  parseTokens,
  parseUnits,
  requestBalanceRefresh,
  signIntent,
  spendableBalances,
  type PocketBalance,
} from "@/lib/client/pocket";
import type { TokenInfo } from "@/lib/types";

type OrderView = {
  id: string;
  aliases: string[];
  fillStatus: string;
  payoutFinal: boolean;
  quantity: string;
  price: string;
  side: string;
  baseAsset: string;
  quoteAsset: string;
  deadline: string;
  depositAddress?: string;
  depositMemo?: string;
  fundAmount?: string;
  filled: string;
};

function canonicalStatus(status: string) {
  const name = status.trim().toUpperCase();
  if (name === "CANCELLED") return "CANCELED";
  return name;
}

function isTerminalStatus(status: string) {
  const name = canonicalStatus(status);
  return name === "CANCELED" || name === "FILLED" || name === "EXPIRED";
}

function statusFrom(attributes: Record<string, unknown>) {
  const candidates = [attributes.fillStatus, attributes.orderStatus, attributes.status].map((value) => canonicalStatus(text(value))).filter(Boolean);
  return candidates.find((status) => isTerminalStatus(status)) ?? candidates.find((status) => status !== "UNKNOWN") ?? candidates[0] ?? "UNKNOWN";
}

function identityKeys(record: Record<string, unknown> | null, attributes: Record<string, unknown> | null) {
  const keyText = (value: unknown) => {
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return "";
  };
  const keys = [keyText(attributes?.orderId), keyText(attributes?.id), keyText(record?.id)].filter(Boolean);
  return [...new Set(keys)];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function readOrder(value: unknown): OrderView | null {
  const record = asRecord(value);
  const attributes = asRecord(record?.attributes) ?? record;
  const aliases = identityKeys(record, attributes);
  if (!attributes || aliases.length === 0) return null;
  const side = String(attributes.side ?? "");
  const fills = Array.isArray(attributes.partialFills) ? attributes.partialFills : [];
  const filled = fills.reduce((sum, fill) => {
    const row = asRecord(fill);
    const raw = side === "BUY" ? row?.amountOut : row?.amountIn;
    try {
      return sum + BigInt(typeof raw === "string" ? raw : "0");
    } catch {
      return sum;
    }
  }, 0n);
  const swapView = asRecord(attributes.swapView);
  const depositAddress = text(attributes.depositAddress) || text(swapView?.depositAddress) || undefined;
  const depositMemo = text(attributes.depositMemo) || text(swapView?.depositMemo) || undefined;
  const amountIn = text(swapView?.amountIn);
  const maxAmountIn = text(swapView?.maxAmountIn);
  const fundAmount = side === "BUY" ? maxAmountIn || amountIn : amountIn || maxAmountIn;
  return {
    id: aliases[0],
    aliases,
    fillStatus: statusFrom(attributes),
    payoutFinal: attributes.isPayoutStatusFinal === true,
    quantity: String(attributes.quantity ?? "0"),
    price: String(attributes.price ?? ""),
    side,
    baseAsset: String(attributes.baseAsset ?? ""),
    quoteAsset: String(attributes.quoteAsset ?? ""),
    deadline: String(attributes.deadline ?? ""),
    depositAddress,
    depositMemo,
    fundAmount: fundAmount || undefined,
    filled: filled.toString(),
  };
}

function ordersFrom(payload: unknown) {
  const record = asRecord(payload);
  const data = record?.data;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return rows.map(readOrder).filter((order): order is OrderView => Boolean(order));
}

function rememberKeys(order: OrderView) {
  return [...new Set([order.id, ...order.aliases].map((key) => key.trim()).filter(Boolean))];
}

function stabilizeOrders(
  incoming: OrderView[],
  cancelRequested: Set<string>,
  terminal: Map<string, string>,
  pinned: Map<string, OrderView>,
) {
  const incomingByKey = new Map<string, OrderView>();
  for (const order of incoming) {
    const normalized = { ...order, id: order.id.trim(), fillStatus: canonicalStatus(order.fillStatus), aliases: rememberKeys(order) };
    for (const key of normalized.aliases) incomingByKey.set(key, normalized);
    for (const key of normalized.aliases) pinned.set(key, normalized);
    if (normalized.fillStatus === "PENDING_CANCEL") {
      for (const key of normalized.aliases) cancelRequested.add(key);
    }
    if (isTerminalStatus(normalized.fillStatus)) {
      for (const key of normalized.aliases) terminal.set(key, normalized.fillStatus);
    }
  }

  for (const id of cancelRequested) {
    const row = incomingByKey.get(id);
    if (row && !isTerminalStatus(row.fillStatus)) continue;
    const specific = row && isTerminalStatus(row.fillStatus) ? row.fillStatus : terminal.get(id) || "CANCELED";
    const keys = row ? row.aliases : [id];
    for (const key of keys) terminal.set(key, specific);
  }

  const result: OrderView[] = [];
  const emitted = new Set<string>();
  for (const order of incomingByKey.values()) {
    if (emitted.has(order.id)) continue;
    emitted.add(order.id);
    const pinnedStatus = order.aliases.map((key) => terminal.get(key)).find((status) => status && isTerminalStatus(status));
    if (pinnedStatus && !isTerminalStatus(order.fillStatus)) {
      const next = { ...order, fillStatus: pinnedStatus };
      for (const key of next.aliases) pinned.set(key, next);
      result.push(next);
      continue;
    }
    result.push(order);
  }

  for (const [id, status] of terminal) {
    if (!isTerminalStatus(status) || incomingByKey.has(id)) continue;
    const previous = pinned.get(id);
    if (!previous || emitted.has(previous.id)) continue;
    emitted.add(previous.id);
    const next = { ...previous, fillStatus: canonicalStatus(status) };
    pinned.set(previous.id, next);
    for (const key of next.aliases) pinned.set(key, next);
    result.push(next);
  }
  return result;
}

const rememberedLimits = new Set<string>();

async function rememberLimitFills(mode: "local" | "external", account: string, tokenList: TokenInfo[], orders: OrderView[]) {
  const known = mode === "local" ? new Set(listLocalActivity().map((row) => row.id)) : rememberedLimits;
  let wrote = false;
  for (const order of orders) {
    if (order.fillStatus.toUpperCase() !== "FILLED") continue;
    const id = `limit-${order.id}`;
    if (known.has(id) || rememberedLimits.has(id)) continue;
    const base = tokenList.find((token) => token.assetId === order.baseAsset);
    const quote = tokenList.find((token) => token.assetId === order.quoteAsset);
    const selling = order.side !== "BUY";
    const from = selling ? base : quote;
    const to = selling ? quote : base;
    const raw = selling ? order.quantity : order.filled;
    const amount = from && /^\d+$/.test(raw) ? formatPretty(formatUnits(raw, from.decimals)) : raw || order.quantity;
    await saveActiveRecord(mode, account.toLowerCase(), {
      id,
      kind: "swap",
      createdAt: new Date().toISOString(),
      memo: `Limit order ${order.id} @ ${order.price}`,
      amount,
      symbol: `${from?.symbol ?? "From"} to ${to?.symbol ?? "To"}`,
      assetId: from?.assetId ?? order.baseAsset,
      status: "SETTLED",
    });
    rememberedLimits.add(id);
    wrote = true;
  }
  if (wrote) window.dispatchEvent(new Event(ACTIVITY_REFRESH));
}

function quoteNotional(quantity: string, price: string, decimals: number) {
  const q = quantity.trim().replace(/^\./, "0.");
  const p = price.trim().replace(/^\./, "0.");
  const [qw, qf = ""] = q.split(".");
  const [pw, pf = ""] = p.split(".");
  const product = BigInt(`${qw}${qf}` || "0") * BigInt(`${pw}${pf}` || "0");
  const scale = qf.length + pf.length;
  if (scale === decimals) return product;
  if (scale < decimals) return product * 10n ** BigInt(decimals - scale);
  const div = 10n ** BigInt(scale - decimals);
  return (product + div - 1n) / div;
}

function money(raw: bigint, decimals: number) {
  const full = formatUnits(raw.toString(), decimals);
  if (!full.includes(".")) return `${full}.00`;
  const [whole, fraction] = full.split(".");
  if (fraction.length <= 2) return `${whole}.${fraction.padEnd(2, "0")}`;
  return formatPretty(full);
}

function positiveDecimal(value: string) {
  const cleaned = value.trim().replace(/^\./, "0.");
  return /^\d+(\.\d+)?$/.test(cleaned) && Number(cleaned) > 0;
}

function scaled(value: string, decimals: number) {
  const cleaned = value.trim().replace(/^\./, "0.");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  const kept = fraction.slice(0, decimals);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(kept.padEnd(decimals, "0") || "0");
}

function fromScaled(units: bigint, decimals: number) {
  if (units <= 0n) return "";
  const base = 10n ** BigInt(decimals);
  const whole = units / base;
  const fraction = (units % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function quantityFromTotal(total: string, price: string, baseDecimals: number) {
  const places = Math.min(6, baseDecimals);
  const totalUnits = scaled(total, 18);
  const priceUnits = scaled(price, 18);
  if (totalUnits == null || priceUnits == null || priceUnits <= 0n) return "";
  return fromScaled((totalUnits * 10n ** BigInt(places)) / priceUnits, places);
}

function totalFromQuantity(quantity: string, price: string, quoteDecimals: number) {
  const places = Math.min(8, quoteDecimals);
  const quantityUnits = scaled(quantity, 18);
  const priceUnits = scaled(price, 18);
  if (quantityUnits == null || priceUnits == null || quantityUnits <= 0n || priceUnits <= 0n) return "";
  const product = quantityUnits * priceUnits;
  const drop = 36 - places;
  return fromScaled(product / 10n ** BigInt(drop), places);
}

function formatRatio(value: number) {
  if (!(value > 0) || !Number.isFinite(value)) return "";
  if (value >= 10) return value.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
  const digits = value >= 1 ? 5 : 6;
  const precise = value.toPrecision(digits);
  if (!/[eE]/.test(precise)) return precise.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  const [mantissa, expRaw] = precise.toLowerCase().split("e");
  const exp = Number(expRaw);
  const [whole, fraction = ""] = mantissa.split(".");
  const digitsAll = `${whole}${fraction}`;
  if (exp >= 0) {
    const padded = digitsAll.padEnd(whole.length + exp, "0");
    const head = padded.slice(0, whole.length + exp) || "0";
    const tail = padded.slice(whole.length + exp).replace(/0+$/, "");
    return tail ? `${head}.${tail}` : head;
  }
  return `0.${"0".repeat(-exp - 1)}${digitsAll}`.replace(/0+$/, "");
}

function pairSpot(base?: TokenInfo, quote?: TokenInfo) {
  if (!base?.price || !quote?.price || base.price <= 0 || quote.price <= 0) return null;
  const ratio = base.price / quote.price;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

function shareOfBalance(raw: string, decimals: number, symbol: string, percent: number) {
  let units = 0n;
  try {
    units = BigInt(raw || "0");
  } catch {
    return "";
  }
  const share = percent >= 100 ? units : (units * BigInt(percent)) / 100n;
  return maxSpendAmount(share.toString(), decimals, symbol);
}

function maxBuyQuantity(raw: string, quoteDecimals: number, price: string, baseDecimals: number) {
  let held = 0n;
  try {
    held = BigInt(raw || "0");
  } catch {
    return null;
  }
  if (held <= 1n || !positiveDecimal(price)) return null;
  const budget = held - 1n;
  const places = Math.min(6, baseDecimals);
  const priceUnits = scaled(price, 18);
  if (priceUnits == null || priceUnits <= 0n) return null;
  const units = (budget * 10n ** BigInt(places) * 10n ** 18n) / (priceUnits * 10n ** BigInt(quoteDecimals));
  let quantity = fromScaled(units, places);
  for (let guard = 0; quantity && quoteNotional(quantity, price, quoteDecimals) > held && guard < 12; guard += 1) {
    const current = scaled(quantity, places);
    if (current == null || current <= 1n) {
      quantity = "";
      break;
    }
    quantity = fromScaled(current - 1n, places);
  }
  if (!quantity) return { total: "", quantity: "" };
  return { total: totalFromQuantity(quantity, price, quoteDecimals), quantity };
}

function limitMessage(reason: unknown) {
  const message = messageFrom(reason);
  if (/rabbitmq|amqp|exchange|routing key|broker|timed out|timeout|settlement service/i.test(message)) {
    return "Limit order service timed out — check your amount/price and try again.";
  }
  return message;
}

function pillFor(status: string, payoutFinal: boolean) {
  const name = status.toUpperCase();
  if (name === "CANCELED" || name === "CANCELLED") return { label: "Cancelled", className: "tag text-muted" };
  if (name === "PENDING_CANCEL") return { label: "Cancelling...", className: "tag text-secondary" };
  if (name === "EXPIRED") return { label: "Expired", className: "tag text-muted" };
  if (name === "FILLED" || payoutFinal) return { label: "Settled", className: "tag text-ok" };
  if (name === "AWAITING_DEPOSIT") return { label: "Awaiting deposit", className: "tag text-secondary" };
  return { label: "Open", className: "tag text-secondary" };
}

export const LIMIT_ORDERS_ENABLED = process.env.NEXT_PUBLIC_ENABLE_LIMIT_ORDERS === "true";

export function LimitOrderProvider({ children }: { children: React.ReactNode }) {
  const { address, signMessageAsync, mode } = useActivePocket();
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [balances, setBalances] = useState<PocketBalance[]>([]);
  const [baseId, setBaseIdState] = useState("");
  const [quoteId, setQuoteIdState] = useState("");
  const [side, setSideState] = useState<"SELL" | "BUY">("SELL");
  const [price, setPriceState] = useState("");
  const [quantity, setQuantityState] = useState("");
  const [total, setTotalState] = useState("");
  const [anchor, setAnchor] = useState<"total" | "quantity">("quantity");
  const [days, setDaysState] = useState("7");
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [ordersReady, setOrdersReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [restricted, setRestricted] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [fundingId, setFundingId] = useState<string | null>(null);
  const fundingLock = useRef<string | null>(null);
  const fetchSeqRef = useRef(0);
  const terminalStatusRef = useRef(new Map<string, string>());
  const cancelRequestedIds = useRef(new Set<string>());
  const pinnedOrdersRef = useRef(new Map<string, OrderView>());
  const cancelNoteId = useRef("");
  const pinnedPair = useRef(false);
  const touchedPair = useRef(false);
  const priceTouched = useRef(false);
  const autoPair = useRef("");
  const seenFinal = useRef(new Set<string>());
  const seededFinal = useRef(false);

  const base = tokens.find((token) => token.assetId === baseId);
  const quote = tokens.find((token) => token.assetId === quoteId);

  function clearDraft() {
    setNote("");
    setError("");
  }

  function clearAmounts() {
    setQuantityState("");
    setTotalState("");
  }
  function spotFor(nextBaseId: string, nextQuoteId: string) {
    const nextBase = tokens.find((token) => token.assetId === nextBaseId);
    const nextQuote = tokens.find((token) => token.assetId === nextQuoteId);
    return formatRatio(pairSpot(nextBase, nextQuote) ?? 0);
  }
  function resetTargetPrice(nextBaseId: string, nextQuoteId: string) {
    priceTouched.current = false;
    autoPair.current = "";
    setPriceState(spotFor(nextBaseId, nextQuoteId));
  }
  function setBaseId(value: string) {
    touchedPair.current = true;
    clearDraft();
    clearAmounts();
    const nextQuote = value && value === quoteId ? baseId : quoteId;
    if (value && value === quoteId) setQuoteIdState(baseId);
    setBaseIdState(value);
    resetTargetPrice(value, nextQuote);
  }
  function setQuoteId(value: string) {
    touchedPair.current = true;
    clearDraft();
    clearAmounts();
    const nextBase = value && value === baseId ? quoteId : baseId;
    if (value && value === baseId) setBaseIdState(quoteId);
    setQuoteIdState(value);
    resetTargetPrice(nextBase, value);
  }
  function applyPrice(nextPrice: string, nextAnchor: "total" | "quantity", nextTotal: string, nextQuantity: string) {
    const baseDecimals = base?.decimals ?? 18;
    const quoteDecimals = quote?.decimals ?? 18;
    if (!positiveDecimal(nextPrice)) {
      return nextAnchor === "total" ? { total: nextTotal, quantity: "" } : { total: "", quantity: nextQuantity };
    }
    const totalFilled = positiveDecimal(nextTotal);
    const quantityFilled = positiveDecimal(nextQuantity);
    if (totalFilled && (nextAnchor === "total" || !quantityFilled)) {
      return { total: nextTotal, quantity: quantityFromTotal(nextTotal, nextPrice, baseDecimals) };
    }
    if (quantityFilled) return { total: totalFromQuantity(nextQuantity, nextPrice, quoteDecimals), quantity: nextQuantity };
    return { total: nextTotal, quantity: nextQuantity };
  }
  function setSide(value: "SELL" | "BUY") {
    clearDraft();
    setSideState(value);
    setAnchor(value === "BUY" ? "total" : "quantity");
    clearAmounts();
  }
  function setPrice(value: string, manual = true) {
    if (manual) priceTouched.current = true;
    clearDraft();
    const next = applyPrice(value, anchor, total, quantity);
    setPriceState(value);
    setTotalState(next.total);
    setQuantityState(next.quantity);
  }
  function applyOffset(percent: number) {
    const spot = pairSpot(base, quote);
    if (spot == null) return;
    const next = formatRatio((spot * (100 + percent)) / 100);
    if (next) setPrice(next, false);
  }
  function setQuantity(value: string) {
    clearDraft();
    setAnchor("quantity");
    setQuantityState(value);
    setTotalState(positiveDecimal(price) && positiveDecimal(value) ? totalFromQuantity(value, price, quote?.decimals ?? 18) : "");
  }
  function setTotal(value: string) {
    clearDraft();
    setAnchor("total");
    setTotalState(value);
    setQuantityState(positiveDecimal(price) && positiveDecimal(value) ? quantityFromTotal(value, price, base?.decimals ?? 18) : "");
  }
  function fillShare(percent: number) {
    if (side === "BUY") {
      const held = quote ? balances.find((row) => row.assetId === quote.assetId) : undefined;
      if (!held) return;
      if (percent >= 100) {
        let raw = 0n;
        try {
          raw = BigInt(held.raw || "0");
        } catch {
          raw = 0n;
        }
        if (raw > 0n) raw -= 1n;
        const guarded = maxBuyQuantity(held.raw, held.decimals, price, base?.decimals ?? 18);
        if (guarded) {
          clearDraft();
          setAnchor("total");
          setTotalState(guarded.total);
          setQuantityState(guarded.quantity);
          return;
        }
        setTotal(shareOfBalance(raw.toString(), held.decimals, held.symbol, 100));
        return;
      }
      setTotal(shareOfBalance(held.raw, held.decimals, held.symbol, percent));
      return;
    }
    const held = base ? balances.find((row) => row.assetId === base.assetId) : undefined;
    if (!held) return;
    setQuantity(shareOfBalance(held.raw, held.decimals, held.symbol, percent));
  }
  function setDays(value: string) {
    clearDraft();
    setDaysState(value);
  }

  async function load() {
    if (!address) return;
    const session = await ensureSession(address.toLowerCase());
    if (!session) return;
    const seq = ++fetchSeqRef.current;
    setRefreshing(true);
    try {
      const [listed, tokenPayload, balancePayload] = await Promise.all([
        apiGet("/api/orders", session, { cache: "no-store" }),
        apiGet("/api/tokens"),
        apiGet("/api/balances", session),
      ]);
      if (seq !== fetchSeqRef.current) return;
      const nextTokens = parseTokens(tokenPayload);
      const nextOrders = stabilizeOrders(ordersFrom(listed), cancelRequestedIds.current, terminalStatusRef.current, pinnedOrdersRef.current);
      setTokens(nextTokens);
      setBalances(spendableBalances(parseBalances(balancePayload, nextTokens)));
      setOrders(nextOrders);
      setOrdersReady(true);
      const noted = cancelNoteId.current;
      if (noted) {
        const row = nextOrders.find((order) => order.id === noted || order.aliases.includes(noted));
        const stillActive = Boolean(row) && !isTerminalStatus(row?.fillStatus ?? "");
        if (!stillActive) {
          cancelNoteId.current = "";
          setNote((current) => (current.startsWith("Cancel requested") ? "" : current));
        }
      }
      const locked = fundingLock.current;
      if (locked) {
        const row = nextOrders.find((order) => order.id === locked);
        const status = row?.fillStatus.toUpperCase() ?? "";
        if (row && status && status !== "AWAITING_DEPOSIT" && status !== "UNKNOWN") {
          fundingLock.current = null;
          setFundingId(null);
        }
      }
      if (!seededFinal.current) {
        nextOrders.filter((order) => order.payoutFinal).forEach((order) => seenFinal.current.add(order.id));
        seededFinal.current = true;
      } else if (nextOrders.some((order) => order.payoutFinal && !seenFinal.current.has(order.id))) {
        nextOrders.filter((order) => order.payoutFinal).forEach((order) => seenFinal.current.add(order.id));
        requestBalanceRefresh();
      }
      setRestricted("");
      if (address) await rememberLimitFills(mode, address, nextTokens, nextOrders);
    } catch (reason) {
      if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403 || reason.status === 404)) {
        setRestricted("Limit orders are not enabled for this API key yet. Market swap is unchanged.");
      }
    } finally {
      if (seq === fetchSeqRef.current) setRefreshing(false);
    }
  }

  useEffect(() => {
    apiGet("/api/tokens")
      .then((payload) => setTokens(parseTokens(payload)))
      .catch((reason) => setError(messageFrom(reason)));
  }, []);

  useEffect(() => {
    if (pinnedPair.current || touchedPair.current) return;
    const bnb = listedBscToken(tokens, "BNB")?.assetId ?? "";
    const usdt = listedBscToken(tokens, "USDT")?.assetId ?? "";
    if (!bnb || !usdt || bnb === usdt) return;
    pinnedPair.current = true;
    setBaseIdState(bnb);
    setQuoteIdState(usdt);
  }, [tokens]);

  const spotText = formatRatio(pairSpot(base, quote) ?? 0);
  useEffect(() => {
    if (!baseId || !quoteId) return;
    const key = `${baseId}:${quoteId}`;
    if (priceTouched.current && autoPair.current === key) return;
    if (!spotText) {
      if (priceTouched.current && autoPair.current === key) return;
      if (autoPair.current !== key) {
        priceTouched.current = false;
        setPriceState("");
      }
      return;
    }
    if (autoPair.current === key) return;
    priceTouched.current = false;
    autoPair.current = key;
    const next = applyPrice(spotText, anchor, total, quantity);
    setPriceState(spotText);
    setTotalState(next.total);
    setQuantityState(next.quantity);
    // Pair changes always retarget. A later spot tick must not fight a pill or a typed price.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseId, quoteId, spotText]);

  useEffect(() => {
    void load().catch(() => undefined);
    const timer = window.setInterval(() => void load().catch(() => undefined), 8000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  async function waitForFundable(session: NonNullable<Awaited<ReturnType<typeof ensureSession>>>, orderId: string) {
    let latest: OrderView | undefined;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      latest = ordersFrom(await apiGet(`/api/orders/${orderId}`, session))[0] ?? latest;
      if (latest?.depositAddress && latest.fundAmount && /^\d+$/.test(latest.fundAmount)) return latest;
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    if (latest?.depositAddress) return latest;
    throw new Error("The order did not return a deposit address and swap amount to fund.");
  }

  async function submitFunding(order: OrderView, session: NonNullable<Awaited<ReturnType<typeof ensureSession>>>) {
    if (!address) throw new Error("Unlock the pocket first.");
    if (!order.depositAddress) throw new Error("This order has no deposit address to fund.");
    setNote("Funding order…");
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await signIntent({
          depositAddress: order.depositAddress,
          signer: address,
          signMessageAsync,
          session,
          depositMemo: order.depositMemo,
          useSession: true,
        });
        last = null;
        break;
      } catch (reason) {
        last = reason;
        if (!/timed out|timeout|settlement service/i.test(messageFrom(reason)) || attempt === 2) throw reason;
      }
    }
    if (last) throw last;
    let refreshed: OrderView | undefined;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      refreshed = ordersFrom(await apiGet(`/api/orders/${order.id}`, session))[0] ?? refreshed;
      const status = refreshed?.fillStatus.toUpperCase() ?? "";
      if (status && status !== "AWAITING_DEPOSIT" && status !== "UNKNOWN") {
        requestBalanceRefresh();
        return refreshed;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const status = refreshed?.fillStatus || "AWAITING_DEPOSIT";
    throw new Error(`Funding was submitted, but the order is still ${status}. The pocket was not debited. Use Retry funding.`);
  }

  async function place() {
    if (!address || !base || !quote || base.assetId === quote.assetId) return;
    setBusy(true);
    setError("");
    cancelNoteId.current = "";
    setNote("Creating order…");
    let createdId = "";
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      const qty = quantity.trim().replace(/^\./, "0.");
      const px = price.trim().replace(/^\./, "0.");
      if (!positiveDecimal(qty) || !positiveDecimal(px)) throw new Error("Enter a target price and a base quantity.");
      if (side === "SELL") {
        const need = BigInt(parseUnits(qty, base.decimals));
        const held = balances.find((row) => row.assetId === base.assetId);
        const raw = held ? BigInt(held.raw) : 0n;
        if (need > raw) {
          const gap = insufficientBalance(base.symbol, need, raw, base.decimals);
          if (gap) throw new Error(gap);
        }
      } else {
        const need = quoteNotional(qty, px, quote.decimals);
        const held = balances.find((row) => row.assetId === quote.assetId);
        const raw = held ? BigInt(held.raw) : 0n;
        if (need > raw) {
          const gap = insufficientBalance(quote.symbol, need, raw, quote.decimals);
          if (gap) throw new Error(gap);
        }
      }
      const deadline = new Date(Date.now() + Number(days || "7") * 24 * 60 * 60 * 1000).toISOString();
      const created = await apiPost(
        "/api/orders",
        {
          account: address.toLowerCase(),
          baseAsset: base.assetId,
          quoteAsset: quote.assetId,
          quantity: parseUnits(qty, base.decimals),
          side,
          price: px,
          deadline,
        },
        session,
      );
      const createdOrder = ordersFrom(created)[0];
      if (!createdOrder?.id) throw new Error("1Click did not return an order id.");
      createdId = createdOrder.id;
      fundingLock.current = createdId;
      setFundingId(createdId);
      const order = await waitForFundable(session, createdOrder.id);
      const spendAsset = side === "BUY" ? quote : base;
      if (order.fundAmount && /^\d+$/.test(order.fundAmount)) {
        const held = balances.find((row) => row.assetId === spendAsset.assetId);
        const raw = held ? BigInt(held.raw) : 0n;
        const required = BigInt(order.fundAmount);
        if (required > raw) {
          const gap = insufficientBalance(spendAsset.symbol, required, raw, spendAsset.decimals);
          if (gap) throw new Error(gap);
        }
      }
      const funded = await submitFunding(order, session);
      setNote(funded?.fillStatus.toUpperCase() === "OPEN" ? "Open" : `${funded?.fillStatus ?? "Open"} — funded from the pocket. No BSC gas.`);
      setQuantityState("");
      setTotalState("");
      await load().catch(() => undefined);
    } catch (reason) {
      if (createdId && fundingLock.current === createdId) {
        fundingLock.current = null;
        setFundingId(null);
      }
      if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
        setRestricted("Limit orders are not enabled for this API key yet. Market swap is unchanged.");
      }
      setNote("");
      setError(limitMessage(reason));
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function fund(orderId: string) {
    if (!address || fundingLock.current || busy) return;
    fundingLock.current = orderId;
    setFundingId(orderId);
    setError("");
    setNote("Funding order…");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      const order = await waitForFundable(session, orderId);
      const funded = await submitFunding(order, session);
      setNote(funded?.fillStatus.toUpperCase() === "OPEN" ? "Open" : `${funded?.fillStatus ?? "Open"} — funded from the pocket. No BSC gas.`);
      await load().catch(() => undefined);
    } catch (reason) {
      if (fundingLock.current === orderId) {
        fundingLock.current = null;
        setFundingId(null);
      }
      setNote("");
      setError(limitMessage(reason));
      await load().catch(() => undefined);
    }
  }

  async function cancel(orderId: string) {
    if (!address || cancellingId) return;
    const existing = orders.find((order) => order.id === orderId || order.aliases.includes(orderId));
    for (const key of existing?.aliases ?? [orderId]) cancelRequestedIds.current.add(key);
    setCancellingId(orderId);
    setError("");
    setNote("");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      await apiPost(`/api/orders/${orderId}/cancel`, {}, session);
      cancelNoteId.current = orderId;
      setNote("Cancel requested. Matching stops, but a final slice can still fill before the refund.");
      await load();
    } catch (reason) {
      setError(limitMessage(reason));
    } finally {
      setCancellingId(null);
    }
  }

  const normalizedQty = quantity.trim().replace(/^\./, "0.");
  const normalizedPx = price.trim().replace(/^\./, "0.");
  const shortfall = (() => {
    const spend = side === "SELL" ? { asset: base, amount: quantity } : { asset: quote, amount: total };
    if (!spend.asset || !positiveDecimal(spend.amount)) return "";
    const need = scaled(spend.amount, spend.asset.decimals);
    if (need == null) return "";
    const held = balances.find((row) => row.assetId === spend.asset?.assetId);
    let raw = 0n;
    try {
      raw = BigInt(held?.raw && /^\d+$/.test(held.raw) ? held.raw : "0");
    } catch {
      raw = 0n;
    }
    return insufficientBalance(spend.asset.symbol, need, raw, spend.asset.decimals);
  })();
  const preview =
    base && quote && /^\d+(\.\d+)?$/.test(normalizedQty) && /^\d+(\.\d+)?$/.test(normalizedPx) && Number(normalizedQty) > 0 && Number(normalizedPx) > 0
      ? side === "BUY"
        ? `Spend ~${money(quoteNotional(normalizedQty, normalizedPx, quote.decimals), quote.decimals)} ${quote.symbol} to buy ${normalizedQty} ${base.symbol} at ${normalizedPx} ${quote.symbol} per ${base.symbol}`
        : `Sell ${normalizedQty} ${base.symbol} for ~${money(quoteNotional(normalizedQty, normalizedPx, quote.decimals), quote.decimals)} ${quote.symbol} at ${normalizedPx} ${quote.symbol} per ${base.symbol}`
      : "";

  const api = {
    address,
    tokens,
    baseId,
    quoteId,
    side,
    price,
    quantity,
    total,
    spotText,
    days,
    orders,
    ordersReady,
    refreshing,
    restricted,
    error,
    note,
    busy,
    cancellingId,
    fundingId,
    base,
    quote,
    preview,
    shortfall,
    setBaseId,
    setQuoteId,
    setSide,
    setPrice,
    applyOffset,
    setQuantity,
    setTotal,
    fillShare,
    setDays,
    place,
    fund,
    cancel,
  };

  return <LimitContext.Provider value={api}>{children}</LimitContext.Provider>;
}

type LimitApi = {
  address?: string;
  tokens: TokenInfo[];
  baseId: string;
  quoteId: string;
  side: "SELL" | "BUY";
  price: string;
  quantity: string;
  total: string;
  spotText: string;
  days: string;
  orders: OrderView[];
  ordersReady: boolean;
  refreshing: boolean;
  restricted: string;
  error: string;
  note: string;
  busy: boolean;
  cancellingId: string | null;
  fundingId: string | null;
  base?: TokenInfo;
  quote?: TokenInfo;
  preview: string;
  shortfall: string;
  setBaseId: (value: string) => void;
  setQuoteId: (value: string) => void;
  setSide: (value: "SELL" | "BUY") => void;
  setPrice: (value: string, manual?: boolean) => void;
  applyOffset: (percent: number) => void;
  setQuantity: (value: string) => void;
  setTotal: (value: string) => void;
  fillShare: (percent: number) => void;
  setDays: (value: string) => void;
  place: () => Promise<void>;
  fund: (orderId: string) => Promise<void>;
  cancel: (orderId: string) => Promise<void>;
};

const LimitContext = createContext<LimitApi | null>(null);

function useLimits() {
  const value = useContext(LimitContext);
  if (!value) throw new Error("Limit orders are unavailable.");
  return value;
}

export function LimitOrderForm() {
  const {
    address,
    tokens,
    baseId,
    quoteId,
    side,
    price,
    quantity,
    total,
    spotText,
    days,
    restricted,
    error,
    note,
    busy,
    preview,
    shortfall,
    base,
    quote,
    setBaseId,
    setQuoteId,
    setSide,
    setPrice,
    applyOffset,
    setQuantity,
    setTotal,
    fillShare,
    setDays,
    place,
  } = useLimits();

  return (
    <div className="mt-5 grid gap-3">
      <p className="text-sm text-secondary">
        A limit rests in the pocket until the price is reached. SELL spends the base amount. BUY targets that base amount. Funding is one off-chain signature.
      </p>
      {restricted ? <Notice>{restricted}</Notice> : null}
      <div className="flex gap-1 rounded-lg bg-[#1B1E23] p-1">
        {(["SELL", "BUY"] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={`h-10 flex-1 rounded-lg border text-sm ${
              side === value
                ? value === "SELL"
                  ? "border-rose-400/40 bg-[#22262C] text-rose-200"
                  : "border-emerald-400/40 bg-[#22262C] text-emerald-200"
                : "border-transparent text-secondary"
            }`}
            onClick={() => setSide(value)}
          >
            {value === "SELL" ? "Sell" : "Buy"}
          </button>
        ))}
      </div>
      <Field label="Base asset">
        <TokenCombobox variant="destination" tokens={tokens} value={baseId} onChange={setBaseId} />
      </Field>
      <Field label="Quote asset">
        <TokenCombobox variant="destination" tokens={tokens} value={quoteId} exclude={baseId} onChange={setQuoteId} />
      </Field>
      <div className="block text-sm text-secondary">
        <span className="flex items-center justify-between gap-3">
          <span>Target price (quote per 1 base)</span>
          {spotText ? (
            <button type="button" className="shrink-0 text-xs tabular-nums text-[#D4AF6A] hover:underline" onClick={() => applyOffset(0)}>
              Market: ~{spotText} {quote?.symbol ?? ""}
            </button>
          ) : null}
        </span>
        <div className="mt-1.5 grid gap-1.5">
          <input
            id="limit-price"
            name="price"
            autoComplete="off"
            className={inputClass}
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            placeholder={spotText || "0.00"}
          />
          <div className="flex flex-wrap gap-1.5">
            {[
              { label: "-5%", percent: -5 },
              { label: "-2%", percent: -2 },
              { label: "Market", percent: 0 },
              { label: "+2%", percent: 2 },
              { label: "+5%", percent: 5 },
            ].map((pill) => {
              const active = spotText ? formatRatio(((pairSpot(base, quote) ?? 0) * (100 + pill.percent)) / 100) === price : false;
              return (
                <button
                  key={pill.label}
                  type="button"
                  disabled={!spotText}
                  className={`h-8 rounded-lg border px-2.5 text-xs disabled:cursor-not-allowed disabled:opacity-40 ${
                    active ? "border-[rgba(212,175,106,0.4)] bg-[#22262C] text-fg" : "border-white/10 text-secondary hover:bg-[#22262C]"
                  }`}
                  onClick={() => applyOffset(pill.percent)}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <Field label="Quantity (base)">
        <input id="limit-quantity" name="quantity" autoComplete="off" className={inputClass} value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="0.00" />
      </Field>
      {side === "SELL" ? (
        <div className="flex flex-wrap gap-1.5">
          {[25, 50, 75, 100].map((percent) => (
            <button key={percent} type="button" className="h-8 rounded-lg border border-white/10 px-2.5 text-xs text-secondary hover:bg-[#22262C]" onClick={() => fillShare(percent)}>
              {percent === 100 ? "Max" : `${percent}%`}
            </button>
          ))}
        </div>
      ) : null}
      <Field label={side === "BUY" ? `Total spend (${quote?.symbol ?? "quote"})` : `Total receive (${quote?.symbol ?? "quote"})`}>
        <input id="limit-total" name="total" autoComplete="off" className={inputClass} value={total} onChange={(event) => setTotal(event.target.value)} placeholder="0.00" />
      </Field>
      {side === "BUY" ? (
        <div className="flex flex-wrap gap-1.5">
          {[25, 50, 75, 100].map((percent) => (
            <button key={percent} type="button" className="h-8 rounded-lg border border-white/10 px-2.5 text-xs text-secondary hover:bg-[#22262C]" onClick={() => fillShare(percent)}>
              {percent === 100 ? "Max" : `${percent}%`}
            </button>
          ))}
        </div>
      ) : null}
      <Field label="Deadline in days">
        <input id="limit-days" name="days" className={inputClass} value={days} onChange={(event) => setDays(event.target.value)} />
      </Field>
      {preview ? <p className="text-sm text-secondary"><CafeMask>{preview}</CafeMask></p> : null}
      {shortfall ? <Notice tone="danger">{shortfall}</Notice> : null}
      <Primary disabled={!address || busy || !baseId || !quoteId || baseId === quoteId || !positiveDecimal(quantity)} onClick={() => void place()}>Sign limit order</Primary>
      {note ? <Notice tone="ok">{note}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}

export function ActiveLimitOrders() {
  const { tokens, orders, ordersReady, refreshing, cancel, cancellingId, fund, fundingId, error } = useLimits();
  const [panel, setPanel] = useState<"active" | "history">("active");
  const kept = useRef<{ active: OrderView[]; history: OrderView[] }>({ active: [], history: [] });
  const history = orders.filter((order) => isTerminalStatus(order.fillStatus));
  const live = orders.filter((order) => !isTerminalStatus(order.fillStatus));
  const filtered = panel === "history" ? history : live;
  if (filtered.length) kept.current[panel] = filtered;
  const otherIds = new Set((panel === "history" ? live : history).map((order) => order.id));
  const fallback = kept.current[panel].filter((order) => !otherIds.has(order.id));
  const rows = filtered.length || !refreshing ? filtered : fallback;
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-medium">Limit orders</h2>
        <div className="flex gap-1 rounded-lg bg-[#1B1E23] p-1">
          {(["active", "history"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={`h-8 rounded-md px-2.5 text-xs ${panel === value ? "bg-[#22262C] text-fg" : "text-secondary"}`}
              onClick={() => setPanel(value)}
            >
              {value === "active" ? "Active" : "History"}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-secondary">Cancel is asynchronous. A final slice can still fill, and the order may end filled instead of canceled.</p>
      {error ? <div className="mt-3"><Notice tone="danger">{error}</Notice></div> : null}
      <div className="thin-scroll mt-4 max-h-[540px] overflow-y-auto pr-1">
        <div className="grid gap-2">
        {rows.length === 0 && ordersReady && !refreshing ? <p className="text-sm text-secondary">{panel === "history" ? "No past orders yet." : "No active orders yet."}</p> : null}
        {rows.map((order) => {
          const baseToken = tokens.find((token) => token.assetId === order.baseAsset);
          const quoteToken = tokens.find((token) => token.assetId === order.quoteAsset);
          const remaining = (() => {
            try {
              const left = BigInt(order.quantity) - BigInt(order.filled);
              return left < 0n ? "0" : left.toString();
            } catch {
              return order.quantity;
            }
          })();
          const status = order.fillStatus.toUpperCase();
          const pill = cancellingId === order.id ? { label: "Cancelling...", className: "tag text-secondary" } : pillFor(order.fillStatus, order.payoutFinal);
          const terminal = ["CANCELED", "CANCELLED", "PENDING_CANCEL", "FILLED", "EXPIRED"].includes(status) || order.payoutFinal;
          const awaiting = status === "AWAITING_DEPOSIT";
          const when = (() => {
            const date = new Date(order.deadline);
            if (Number.isNaN(date.getTime())) return order.deadline;
            return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
          })();
          return (
            <div key={order.id} className="rounded-xl border border-white/10 bg-[#1B1E23] p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <strong>{order.side === "BUY" ? "Buy" : "Sell"} · {order.fillStatus}</strong>
                <span className={pill.className}>{pill.label}</span>
              </div>
              <p className="mt-2 font-mono text-xs tabular-nums">
                <CafeMask>{formatDisplay(order.quantity, baseToken?.decimals ?? 18)} {baseToken?.symbol ?? "base"} at {order.price} {quoteToken?.symbol ?? "quote"}</CafeMask>
              </p>
              <p className="mt-1 text-xs tabular-nums text-muted"><CafeMask>Filled {formatDisplay(order.filled, baseToken?.decimals ?? 18)} {baseToken?.symbol ?? ""} · remaining {formatDisplay(remaining, baseToken?.decimals ?? 18)} {baseToken?.symbol ?? ""}</CafeMask></p>
              <p className="text-xs text-muted">{when}</p>
              {!terminal || awaiting ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {awaiting ? (
                    <button
                      type="button"
                      disabled={fundingId === order.id}
                      className="h-8 rounded-lg border border-[rgba(212,175,106,0.4)] bg-[#141619] px-3 text-xs text-[#D4AF6A] hover:bg-[#22262C] disabled:cursor-not-allowed disabled:opacity-60"
                      onClick={() => void fund(order.id)}
                    >
                      {fundingId === order.id ? "Funding…" : "Fund order"}
                    </button>
                  ) : null}
                  {!terminal ? (
                    <button
                      type="button"
                      disabled={cancellingId === order.id}
                      className="h-8 rounded-lg border border-white/10 bg-[#141619] px-3 text-xs hover:bg-[#22262C] disabled:cursor-not-allowed disabled:opacity-60"
                      onClick={() => void cancel(order.id)}
                    >
                      {cancellingId === order.id ? "Cancelling..." : "Cancel"}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
        </div>
      </div>
    </section>
  );
}
