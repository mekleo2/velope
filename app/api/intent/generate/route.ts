import { requireAccount } from "@/lib/server/addresses";
import { bearerFrom, jsonError, oneClick, OneClickError } from "@/lib/server/oneclick";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { signerId?: string; depositAddress?: string; depositMemo?: string; amount?: string };
    const signerId = requireAccount(body.signerId, "signerId");
    if (typeof body.depositAddress !== "string" || body.depositAddress.length < 8) {
      return Response.json({ message: "depositAddress from a verified quote is required." }, { status: 400 });
    }
    const intentBody: Record<string, string> = {
      type: "swap_transfer",
      standard: "erc191",
      signerId,
      depositAddress: body.depositAddress,
    };
    if (body.depositMemo) intentBody.depositMemo = body.depositMemo;
    if (body.amount && /^\d+$/.test(body.amount)) intentBody.amount = body.amount;
    const bearer = bearerFrom(request);
    try {
      const payload = await oneClick("/v0/generate-intent", {
        method: "POST",
        body: JSON.stringify(intentBody),
        bearer,
      });
      return Response.json(payload);
    } catch (error) {
      if ((intentBody.depositMemo || intentBody.amount) && error instanceof OneClickError && error.status === 400) {
        const payload = await oneClick("/v0/generate-intent", {
          method: "POST",
          body: JSON.stringify({
            type: "swap_transfer",
            standard: "erc191",
            signerId,
            depositAddress: body.depositAddress,
          }),
          bearer,
        });
        return Response.json(payload);
      }
      throw error;
    }
  } catch (error) {
    return jsonError(error);
  }
}
