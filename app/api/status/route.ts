import { bearerFrom, jsonError, oneClick } from "@/lib/server/oneclick";
import { stripDepositSecrets, verifyQuoteSignature } from "@/lib/server/verify-quote";

export async function GET(request: Request) {
  try {
    const depositAddress = new URL(request.url).searchParams.get("depositAddress");
    if (!depositAddress) return Response.json({ message: "depositAddress is required." }, { status: 400 });
    const depositMemo = new URL(request.url).searchParams.get("depositMemo");
    const query = new URLSearchParams({ depositAddress });
    if (depositMemo) query.set("depositMemo", depositMemo);
    const payload = await oneClick(`/v0/status?${query.toString()}`, { bearer: bearerFrom(request) });
    const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
    const quote = record?.quoteResponse;
    const quoteRecord = quote && typeof quote === "object" ? (quote as Record<string, unknown>) : null;
    const verified = quoteRecord ? verifyQuoteSignature(quoteRecord) : false;
    if (!verified) {
      return Response.json({
        signatureVerified: false,
        status: record?.status ?? null,
        message:
          "1Click status did not include a verifiable quote signature, so deposit details were withheld.",
        statusPayload: record ? stripDepositSecrets(record) : null,
      });
    }
    return Response.json({ signatureVerified: true, statusPayload: record });
  } catch (error) {
    return jsonError(error);
  }
}
