import { bearerFrom, jsonError, oneClick } from "@/lib/server/oneclick";

export async function POST(request: Request, context: { params: Promise<{ orderId: string }> }) {
  try {
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401 });
    const { orderId } = await context.params;
    if (!/^[\w.-]{4,160}$/.test(orderId)) return Response.json({ message: "Order id is not valid." }, { status: 400 });
    const cancelled = await oneClick(`/v0/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST", bearer });
    return Response.json(cancelled ?? { ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
