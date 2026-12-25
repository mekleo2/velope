import { bearerFrom, jsonError, oneClick, OneClickError } from "@/lib/server/oneclick";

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

function orderPath(orderId: string) {
  if (!/^[\w.-]{4,160}$/.test(orderId)) throw new Error("Order id is not valid.");
  return `/v0/orders/${encodeURIComponent(orderId)}`;
}

export async function GET(request: Request, context: { params: Promise<{ orderId: string }> }) {
  try {
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401 });
    const { orderId } = await context.params;
    return Response.json(await oneClick(orderPath(orderId), { bearer }));
  } catch (error) {
    return orderError(error);
  }
}
