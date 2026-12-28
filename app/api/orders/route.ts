import { quoteDeadline, requireAccount, requireAmount, requireAssetId } from "@/lib/server/addresses";
import { bearerFrom, jsonError, oneClick, OneClickError } from "@/lib/server/oneclick";

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store, max-age=0" };

function orderError(error: unknown) {
  if (error instanceof OneClickError) {
    const raw = error.message;
    const message = /rabbitmq|amqp|exchange|routing key|broker|timed out|timeout|ECONNRESET|socket hang up/i.test(raw)
      ? "Limit order service timed out — check your amount/price and try again."
      : raw;
    return Response.json({ message }, { status: error.status });
  }
  return jsonError(error);
}

export async function GET(request: Request) {
  try {
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401, headers: noStore });
    const listed = await oneClick("/v0/orders?page[size]=50", { bearer, cache: "no-store" });
    return Response.json(listed ?? { data: [] }, { headers: noStore });
  } catch (error) {
    return orderError(error);
  }
}

export async function POST(request: Request) {
  try {
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401 });
    const body = (await request.json()) as {
      account?: string;
      baseAsset?: string;
      quoteAsset?: string;
      quantity?: string;
      side?: string;
      price?: string;
      deadline?: string;
    };
    if (body.side !== "SELL" && body.side !== "BUY") {
      return Response.json({ message: "Side must be SELL or BUY." }, { status: 400 });
    }
    const price = typeof body.price === "string" ? body.price.trim().replace(/^\./, "0.") : "";
    if (!/^\d+(\.\d+)?$/.test(price) || !(Number(price) > 0) || !Number.isFinite(Number(price))) {
      return Response.json({ message: "Price must be quote tokens per 1 base token." }, { status: 400 });
    }
    const account = requireAccount(body.account);
    const baseAsset = requireAssetId(body.baseAsset, "baseAsset");
    const quoteAsset = requireAssetId(body.quoteAsset, "quoteAsset");
    if (baseAsset === quoteAsset) {
      return Response.json({ message: "Base and quote must be different assets." }, { status: 400 });
    }
    const payload = {
      data: {
        type: "orders",
        attributes: {
          orderType: "LIMIT",
          baseAsset,
          quoteAsset,
          quantity: requireAmount(body.quantity),
          side: body.side,
          price,
          depositType: "CONFIDENTIAL_INTENTS",
          refundTo: account,
          refundType: "CONFIDENTIAL_INTENTS",
          recipient: account,
          recipientType: "CONFIDENTIAL_INTENTS",
          confidentiality: "basic",
          timeInForce: "GTC",
          deadline: body.deadline || quoteDeadline(60 * 24 * 7),
        },
      },
    };
    const created = await oneClick("/v0/orders", { method: "POST", body: JSON.stringify(payload), bearer });
    return Response.json(created);
  } catch (error) {
    return orderError(error);
  }
}
