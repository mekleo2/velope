const TOKEN_KEY = "velope.session";
const SIG_KEY = "velope.unlockSignature";

export type PocketSession = {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
  address: string;
};

export function readSession(): PocketSession | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(TOKEN_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PocketSession;
  } catch {
    return null;
  }
}

export function writeSession(session: PocketSession) {
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify(session));
}

export function clearSession() {
  sessionStorage.removeItem(TOKEN_KEY);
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
