import { jsonError, oneClick } from "@/lib/server/oneclick";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { txHash?: string; depositAddress?: string };
    if (!body.txHash?.startsWith("0x") || !body.depositAddress) {
      return Response.json({ message: "txHash and depositAddress are required." }, { status: 400 });
    }
    const payload = await oneClick("/v0/deposit/submit", {
      method: "POST",
      body: JSON.stringify({
        txHash: body.txHash,
        depositAddress: body.depositAddress,
      }),
    });
    return Response.json(payload);
  } catch (error) {
    return jsonError(error);
  }
}
