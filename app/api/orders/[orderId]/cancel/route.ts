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

export async function POST(request: Request, context: { params: Promise<{ orderId: string }> }) {
  try {
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401 });
    const { orderId } = await context.params;
    if (!/^[\w.-]{4,160}$/.test(orderId)) return Response.json({ message: "Order id is not valid." }, { status: 400 });
    const cancelled = await oneClick(`/v0/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST", bearer });
    return Response.json(cancelled ?? { ok: true });
  } catch (error) {
    return orderError(error);
  }
}
