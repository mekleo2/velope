import { requireAccount } from "@/lib/server/addresses";
import { bearerFrom, jsonError, oneClick } from "@/lib/server/oneclick";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { signerId?: string; depositAddress?: string };
    const signerId = requireAccount(body.signerId, "signerId");
    if (typeof body.depositAddress !== "string" || body.depositAddress.length < 8) {
      return Response.json({ message: "depositAddress from a verified quote is required." }, { status: 400 });
    }
    const payload = await oneClick("/v0/generate-intent", {
      method: "POST",
      body: JSON.stringify({
        type: "swap_transfer",
        standard: "erc191",
        signerId,
        depositAddress: body.depositAddress,
      }),
      bearer: bearerFrom(request),
    });
    return Response.json(payload);
  } catch (error) {
    return jsonError(error);
  }
}
