"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { TokenCombobox } from "@/components/token-combobox";
import { Field, Notice, Primary, inputClass } from "@/components/kit";
import { useActivePocket } from "@/components/pocket-mode";
import { ApiError, apiGet, apiPost, ensureSession, messageFrom } from "@/lib/client/api";
import { formatDisplay, parseTokens, parseUnits, signIntent } from "@/lib/client/pocket";
import type { TokenInfo } from "@/lib/types";

type OrderView = {
  id: string;
  fillStatus: string;
  payoutFinal: boolean;
  quantity: string;
  price: string;
  side: string;
  baseAsset: string;
  quoteAsset: string;
  deadline: string;
  depositAddress?: string;
  filled: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function readOrder(value: unknown): OrderView | null {
  const record = asRecord(value);
  const attributes = asRecord(record?.attributes) ?? record;
  const id = String(record?.id ?? attributes?.orderId ?? "");
  if (!attributes || !id) return null;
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
  const depositAddress =
    typeof attributes.depositAddress === "string"
      ? attributes.depositAddress
      : typeof swapView?.depositAddress === "string"
        ? swapView.depositAddress
        : undefined;
  return {
    id,
    fillStatus: String(attributes.fillStatus ?? "UNKNOWN"),
    payoutFinal: attributes.isPayoutStatusFinal === true,
    quantity: String(attributes.quantity ?? "0"),
    price: String(attributes.price ?? ""),
    side,
    baseAsset: String(attributes.baseAsset ?? ""),
    quoteAsset: String(attributes.quoteAsset ?? ""),
    deadline: String(attributes.deadline ?? ""),
    depositAddress,
    filled: filled.toString(),
  };
}

function ordersFrom(payload: unknown) {
  const record = asRecord(payload);
  const data = record?.data;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return rows.map(readOrder).filter((order): order is OrderView => Boolean(order));
}

export function LimitOrderProvider({ children }: { children: React.ReactNode }) {
  const { address, signMessageAsync } = useActivePocket();
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [baseId, setBaseId] = useState("");
  const [quoteId, setQuoteId] = useState("");
  const [side, setSide] = useState<"SELL" | "BUY">("SELL");
  const [price, setPrice] = useState("");
  const [quantity, setQuantity] = useState("");
  const [days, setDays] = useState("7");
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [restricted, setRestricted] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const base = tokens.find((token) => token.assetId === baseId);
  const quote = tokens.find((token) => token.assetId === quoteId);
  const preview = base && quote && Number(quantity) > 0 && Number(price) > 0 ? (Number(quantity) * Number(price)).toString() : "";

  async function load() {
    if (!address) return;
    const session = await ensureSession(address.toLowerCase());
    if (!session) return;
    try {
      const listed = await apiGet("/api/orders", session);
      setOrders(ordersFrom(listed));
      setRestricted("");
    } catch (reason) {
      if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403 || reason.status === 404)) {
        setRestricted("Limit orders are not enabled for this API key yet. Market swap is unchanged.");
      }
    }
  }

  useEffect(() => {
    apiGet("/api/tokens").then((payload) => setTokens(parseTokens(payload))).catch((reason) => setError(messageFrom(reason)));
  }, []);

  useEffect(() => {
    void load().catch(() => undefined);
    const timer = window.setInterval(() => void load().catch(() => undefined), 8000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  async function place() {
    if (!address || !base || !quote) return;
    setBusy(true);
    setError("");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      const deadline = new Date(Date.now() + Number(days || "7") * 24 * 60 * 60 * 1000).toISOString();
      const created = await apiPost(
        "/api/orders",
        {
          account: address.toLowerCase(),
          baseAsset: base.assetId,
          quoteAsset: quote.assetId,
          quantity: parseUnits(quantity, base.decimals),
          side,
          price,
          deadline,
        },
        session,
      );
      const order = ordersFrom(created)[0];
      if (!order?.depositAddress) throw new Error("The order did not return a deposit address to fund.");
      await signIntent({ depositAddress: order.depositAddress, signer: address, signMessageAsync });
      setNote(`${side === "SELL" ? "Sell" : "Buy"} order funded from the pocket. No BSC gas.`);
      setQuantity("");
      await load();
    } catch (reason) {
      if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
        setRestricted("Limit orders are not enabled for this API key yet. Market swap is unchanged.");
      }
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(orderId: string) {
    if (!address) return;
    setError("");
    try {
      const session = await ensureSession(address.toLowerCase());
      if (!session) throw new Error("Unlock the pocket first.");
      await apiPost(`/api/orders/${orderId}/cancel`, {}, session);
      setNote("Cancel requested. Matching stops, but a final slice can still fill before the refund.");
      await load();
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  const api = {
    address,
    tokens,
    baseId,
    quoteId,
    side,
    price,
    quantity,
    days,
    orders,
    restricted,
    error,
    note,
    busy,
    base,
    quote,
    preview,
    setBaseId,
    setQuoteId,
    setSide,
    setPrice,
    setQuantity,
    setDays,
    place,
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
  days: string;
  orders: OrderView[];
  restricted: string;
  error: string;
  note: string;
  busy: boolean;
  base?: TokenInfo;
  quote?: TokenInfo;
  preview: string;
  setBaseId: (value: string) => void;
  setQuoteId: (value: string) => void;
  setSide: (value: "SELL" | "BUY") => void;
  setPrice: (value: string) => void;
  setQuantity: (value: string) => void;
  setDays: (value: string) => void;
  place: () => Promise<void>;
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
    days,
    restricted,
    error,
    note,
    busy,
    quote,
    preview,
    setBaseId,
    setQuoteId,
    setSide,
    setPrice,
    setQuantity,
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
      <Field label="Target price (quote per 1 base)">
        <input className={inputClass} value={price} onChange={(event) => setPrice(event.target.value)} placeholder="1.00" />
      </Field>
      <Field label="Quantity (base)">
        <input className={`${inputClass} discreet`} value={quantity} onChange={(event) => setQuantity(event.target.value)} />
      </Field>
      <Field label="Deadline in days">
        <input className={inputClass} value={days} onChange={(event) => setDays(event.target.value)} />
      </Field>
      {preview ? <p className="discreet text-sm text-secondary">Quote side about {preview} {quote?.symbol}</p> : null}
      <Primary disabled={!address || busy} onClick={() => void place()}>Sign limit order</Primary>
      {note ? <Notice tone="ok">{note}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}

export function ActiveLimitOrders() {
  const { tokens, orders, cancel } = useLimits();
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h2 className="text-base font-medium">Active limit orders</h2>
      <p className="mt-1 text-xs text-secondary">Cancel is asynchronous. A final slice can still fill, and the order may end filled instead of canceled.</p>
      <div className="mt-4 grid gap-2">
        {orders.length === 0 ? <p className="text-sm text-secondary">No active orders yet.</p> : null}
        {orders.map((order) => {
          const baseToken = tokens.find((token) => token.assetId === order.baseAsset);
          const remaining = (() => {
            try {
              const left = BigInt(order.quantity) - BigInt(order.filled);
              return left < 0n ? "0" : left.toString();
            } catch {
              return order.quantity;
            }
          })();
          return (
            <div key={order.id} className="rounded-xl border border-white/10 bg-[#1B1E23] p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <strong>{order.side === "BUY" ? "Buy" : "Sell"} · {order.fillStatus}</strong>
                <span className={`tag ${order.payoutFinal ? "text-ok" : "text-secondary"}`}>{order.payoutFinal ? "Settled" : "Open"}</span>
              </div>
              <p className="discreet mt-2 font-mono text-xs tabular-nums">
                {formatDisplay(order.quantity, baseToken?.decimals ?? 18)} base at {order.price}
              </p>
              <p className="text-xs text-muted">Filled {order.filled} · remaining {remaining}</p>
              <p className="font-mono text-xs tabular-nums text-muted">{order.deadline}</p>
              {!order.payoutFinal && order.fillStatus !== "CANCELED" && order.fillStatus !== "EXPIRED" ? (
                <button type="button" className="mt-2 h-8 rounded-lg border border-white/10 bg-[#141619] px-3 text-xs hover:bg-[#22262C]" onClick={() => void cancel(order.id)}>
                  Cancel
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
