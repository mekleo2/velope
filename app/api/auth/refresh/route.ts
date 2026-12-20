import { jsonError, oneClick } from "@/lib/server/oneclick";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { refreshToken?: string };
    if (!body.refreshToken) return Response.json({ message: "refreshToken is required." }, { status: 400 });
    const payload = await oneClick("/v0/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refreshToken: body.refreshToken }),
    });
    return Response.json(payload);
  } catch (error) {
    return jsonError(error);
  }
}
