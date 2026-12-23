import { erc191SignedData } from "@/lib/server/erc191";
import { bearerFrom, jsonError, oneClick } from "@/lib/server/oneclick";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      signedData?: { standard?: string; payload?: unknown; signature?: string; public_key?: unknown };
    };
    if (!body.signedData) {
      return Response.json({ message: "signedData is required." }, { status: 400 });
    }
    const signedData = erc191SignedData(body.signedData);
    const payload = await oneClick("/v0/submit-intent", {
      method: "POST",
      body: JSON.stringify({ type: "swap_transfer", signedData }),
      bearer: bearerFrom(request),
    });
    return Response.json(payload);
  } catch (error) {
    return jsonError(error);
  }
}
