import { apiPost } from "@/lib/client/api";
import type { PocketSession } from "@/lib/client/session";

const memory = new Map<string, PocketSession>();

export function readWalletSession(address: string) {
  return memory.get(address.toLowerCase()) ?? null;
}

export function writeWalletSession(session: PocketSession) {
  const address = session.address.toLowerCase();
  memory.set(address, { ...session, address });
}

export function retainWalletSession(address: string | null) {
  if (!address) {
    memory.clear();
    return;
  }
  const key = address.toLowerCase();
  for (const stored of memory.keys()) {
    if (stored !== key) memory.delete(stored);
  }
}

export async function ensureWalletSession(address: string) {
  const key = address.toLowerCase();
  const current = memory.get(key);
  if (!current) return null;
  if (current.accessExpiresAt - 30_000 > Date.now()) return current;
  if (current.refreshExpiresAt <= Date.now()) {
    memory.delete(key);
    return null;
  }
  const next = (await apiPost("/api/auth/refresh", { refreshToken: current.refreshToken })) as {
    accessToken: string;
    refreshToken?: string;
    expiresIn: number;
    refreshExpiresIn?: number;
  };
  const updated: PocketSession = {
    ...current,
    accessToken: next.accessToken,
    refreshToken: next.refreshToken || current.refreshToken,
    accessExpiresAt: Date.now() + next.expiresIn * 1000,
    refreshExpiresAt: next.refreshExpiresIn ? Date.now() + next.refreshExpiresIn * 1000 : current.refreshExpiresAt,
  };
  memory.set(key, updated);
  return updated;
}
