const BASE = "https://1click.chaindefuser.com";

export class OneClickError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, body: unknown) {
    const message =
      typeof body === "object" && body && "message" in body
        ? String((body as { message: unknown }).message)
        : `1Click request failed (${status})`;
    super(message);
    this.status = status;
    this.body = body;
  }
}

function apiKey() {
  const key = process.env.NEAR_INTENTS_API_KEY;
  if (!key) {
    throw new OneClickError(503, {
      message: "NEAR_INTENTS_API_KEY is not set on the server.",
    });
  }
  return key;
}

export async function oneClick(
  path: string,
  init: RequestInit & { bearer?: string | null } = {},
): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("X-API-Key", apiKey());
  if (init.bearer) headers.set("Authorization", `Bearer ${init.bearer}`);

  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = { message: text };
    }
  }
  if (!response.ok) throw new OneClickError(response.status, body ?? { message: response.statusText });
  return body;
}

export function bearerFrom(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export function jsonError(error: unknown) {
  if (error instanceof OneClickError) {
    return Response.json(
      { message: error.message, upstream: error.body },
      { status: error.status },
    );
  }
  const message = error instanceof Error ? error.message : "Unexpected server error";
  const status = error instanceof Error && "status" in error && typeof error.status === "number" ? error.status : 500;
  return Response.json({ message }, { status });
}
