import { bearerFrom, jsonError, oneClick } from "@/lib/server/oneclick";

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
    return jsonError(error);
  }
}
