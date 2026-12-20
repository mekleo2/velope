import { bearerFrom, jsonError, oneClick } from "@/lib/server/oneclick";

export async function GET(request: Request) {
  try {
    const bearer = bearerFrom(request);
    if (!bearer) return Response.json({ message: "Unlock the pocket first." }, { status: 401 });
    const payload = await oneClick("/v0/account/balances", { bearer });
    return Response.json(payload);
  } catch (error) {
    return jsonError(error);
  }
}
