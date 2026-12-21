import { quoteDeadline, requireAccount, requireAmount, requireAssetId } from "@/lib/server/addresses";
import { bearerFrom, jsonError, oneClick } from "@/lib/server/oneclick";

export async function GET(request: Request) {
  try {
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401 });
    const listed = await oneClick("/v0/orders?page[size]=50", { bearer });
    return Response.json(listed ?? { data: [] });
  } catch (error) {
    return jsonError(error);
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
    if (typeof body.price !== "string" || !/^\d+(\.\d+)?$/.test(body.price) || Number(body.price) <= 0) {
      return Response.json({ message: "Price must be quote tokens per 1 base token." }, { status: 400 });
    }
    const account = requireAccount(body.account);
    const payload = {
      data: {
        type: "orders",
        attributes: {
          orderType: "LIMIT",
          baseAsset: requireAssetId(body.baseAsset, "baseAsset"),
          quoteAsset: requireAssetId(body.quoteAsset, "quoteAsset"),
          quantity: requireAmount(body.quantity),
          side: body.side,
          price: body.price,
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
    return jsonError(error);
  }
}
