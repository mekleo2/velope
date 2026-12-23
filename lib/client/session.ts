const TOKEN_MAP = "velope.sessions";
const SIG_KEY = "velope.unlockSignature";

export type PocketSession = {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
  address: string;
};

function readMap(): Record<string, PocketSession> {
  if (typeof window === "undefined") return {};
  const raw = sessionStorage.getItem(TOKEN_MAP);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, PocketSession>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function readSession(address?: string): PocketSession | null {
  if (typeof window === "undefined") return null;
  const map = readMap();
  if (address) return map[address.toLowerCase()] ?? null;
  return null;
}

export function writeSession(session: PocketSession) {
  const address = session.address.toLowerCase();
  const map = readMap();
  map[address] = { ...session, address };
  sessionStorage.setItem(TOKEN_MAP, JSON.stringify(map));
}

export function clearSession(address?: string) {
  if (address) {
    const map = readMap();
    delete map[address.toLowerCase()];
    sessionStorage.setItem(TOKEN_MAP, JSON.stringify(map));
    return;
  }
  sessionStorage.removeItem(TOKEN_MAP);
  sessionStorage.removeItem(SIG_KEY);
}

export function rememberUnlockSignature(bytes: Uint8Array) {
  sessionStorage.setItem(SIG_KEY, btoa(String.fromCharCode(...bytes)));
}

export function readUnlockSignature() {
  const raw = sessionStorage.getItem(SIG_KEY);
  if (!raw) return null;
  const binary = atob(raw);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
