import { readSession, writeSession, type PocketSession } from "@/lib/client/session";

export class ApiError extends Error {
  body: unknown;
  status: number;
  constructor(message: string, body: unknown, status: number) {
    super(message);
    this.body = body;
    this.status = status;
  }
}

async function parse(response: Response) {
  const body = (await response.json().catch(() => ({}))) as { message?: string };
  if (!response.ok) throw new ApiError(body.message || `Request failed (${response.status})`, body, response.status);
  return body;
}

export async function apiGet(path: string, session?: PocketSession | null, init?: { cache?: RequestCache }) {
  const headers = new Headers();
  if (session?.accessToken) headers.set("Authorization", `Bearer ${session.accessToken}`);
  return parse(await fetch(path, { headers, cache: init?.cache ?? "no-store" }));
}

export async function apiPost(path: string, payload: unknown, session?: PocketSession | null) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (session?.accessToken) headers.set("Authorization", `Bearer ${session.accessToken}`);
  return parse(
    await fetch(path, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }),
  );
}

export async function ensureSession(address: string) {
  const session = readSession(address);
  if (!session || session.address !== address.toLowerCase()) return null;
  if (session.accessExpiresAt - 30_000 > Date.now()) return session;
  if (session.refreshExpiresAt <= Date.now()) return null;
  const next = (await apiPost("/api/auth/refresh", { refreshToken: session.refreshToken })) as {
    accessToken: string;
    refreshToken?: string;
    expiresIn: number;
    refreshExpiresIn?: number;
  };
  const updated: PocketSession = {
    ...session,
    accessToken: next.accessToken,
    refreshToken: next.refreshToken || session.refreshToken,
    accessExpiresAt: Date.now() + next.expiresIn * 1000,
    refreshExpiresAt: next.refreshExpiresIn
      ? Date.now() + next.refreshExpiresIn * 1000
      : session.refreshExpiresAt,
  };
  writeSession(updated);
  return updated;
}

export function messageFrom(error: unknown) {
  if (error instanceof ApiError) {
    const upstream = (error.body as { upstream?: { message?: string } } | null)?.upstream?.message;
    const raw = upstream || error.message;
    if (/rabbitmq|amqp|exchange|routing key|broker/i.test(raw)) {
      return "Limit order service timed out — check your amount/price and try again.";
    }
    return raw;
  }
  return error instanceof Error ? error.message : "Something went wrong";
}
