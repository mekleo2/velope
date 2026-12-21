"use client";

import { useEffect, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { Field, Notice, Primary, inputClass } from "@/components/kit";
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

export function LimitOrders() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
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

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">
        A limit rests in the pocket until the price is reached. SELL spends the base amount. BUY targets that base amount. Funding is one off-chain signature.
      </p>
      {restricted ? <Notice>{restricted}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        {(["SELL", "BUY"] as const).map((value) => (
          <button key={value} type="button" className={`min-h-11 rounded-full border px-4 text-sm ${side === value ? "border-accent bg-accent text-accent-ink" : "border-line"}`} onClick={() => setSide(value)}>
            {value === "SELL" ? "Sell" : "Buy"}
          </button>
        ))}
      </div>
      <Field label="Base asset">
        <select className={inputClass} value={baseId} onChange={(event) => setBaseId(event.target.value)}>
          <option value="">Choose</option>
          {tokens.map((token) => (
            <option key={token.assetId} value={token.assetId}>{token.symbol} · {token.blockchain}</option>
          ))}
        </select>
      </Field>
      <Field label="Quote asset">
        <select className={inputClass} value={quoteId} onChange={(event) => setQuoteId(event.target.value)}>
          <option value="">Choose</option>
          {tokens.filter((token) => token.assetId !== baseId).map((token) => (
            <option key={token.assetId} value={token.assetId}>{token.symbol} · {token.blockchain}</option>
          ))}
        </select>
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
      {preview ? <p className="discreet text-sm text-muted">Quote side about {preview} {quote?.symbol}</p> : null}
      <Primary disabled={!address || busy} onClick={place}>Sign limit order</Primary>
      <div className="grid gap-2">
        {orders.length === 0 ? <Notice>No active orders yet.</Notice> : null}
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
            <div key={order.id} className="rounded-xl border border-line p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>{order.side} · {order.fillStatus}</strong>
                <span className="text-muted">{order.payoutFinal ? "Settled" : "Open"}</span>
              </div>
              <p className="discreet mt-1">
                {formatDisplay(order.quantity, baseToken?.decimals ?? 18)} base at {order.price}
              </p>
              <p className="text-muted">Filled {order.filled} · remaining {remaining}</p>
              <p className="text-xs text-muted">{order.deadline}</p>
              {!order.payoutFinal && order.fillStatus !== "CANCELED" && order.fillStatus !== "EXPIRED" ? (
                <button type="button" className="mt-2 min-h-11 rounded-full border border-line px-3" onClick={() => cancel(order.id)}>
                  Cancel
                </button>
              ) : null}
              <p className="mt-2 text-xs text-muted">Cancel is asynchronous. A final slice can still fill, and the order may end filled instead of canceled.</p>
            </div>
          );
        })}
      </div>
      {note ? <Notice tone="ok">{note}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  );
}
