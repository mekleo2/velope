import { privateKeyToAccount } from "viem/accounts";
import { deriveVaultKey, VAULT_ITERATIONS } from "@/lib/client/vaultFile";

const AAD = new TextEncoder().encode("velope.handoff.v1");

function bytesToB64Url(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64UrlToBytes(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("This handoff link is not valid.");
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function hexToBytes(value: string) {
  const hex = value.startsWith("0x") ? value.slice(2) : value;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("This handoff link is not valid.");
  const bytes = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sealHandoff(privateKeyHex: `0x${string}`, name: string, passphrase: string) {
  const nameBytes = new TextEncoder().encode(name);
  if (nameBytes.length > 96) throw new Error("Pocket name is too long for a handoff link.");
  const plain = new Uint8Array(1 + nameBytes.length + 32);
  plain[0] = nameBytes.length;
  plain.set(nameBytes, 1);
  plain.set(hexToBytes(privateKeyHex), 1 + nameBytes.length);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveVaultKey(passphrase, salt, VAULT_ITERATIONS);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 }, key, plain),
  );
  const packed = new Uint8Array(1 + salt.length + iv.length + cipher.length);
  packed[0] = 1;
  packed.set(salt, 1);
  packed.set(iv, 17);
  packed.set(cipher, 29);
  return bytesToB64Url(packed);
}

export function handoffUrl(origin: string, payload: string) {
  return `${origin.replace(/\/$/, "")}/h#${payload}`;
}

export async function openHandoff(payload: string, passphrase: string) {
  const packed = b64UrlToBytes(payload.trim());
  if (packed[0] !== 1 || packed.length < 29 + 17) throw new Error("This handoff link is not valid.");
  const salt = packed.slice(1, 17);
  const iv = packed.slice(17, 29);
  const cipher = packed.slice(29);
  const key = await deriveVaultKey(passphrase, salt, VAULT_ITERATIONS);
  let plain: Uint8Array;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 }, key, cipher));
  } catch {
    throw new Error("That passphrase did not open this handoff.");
  }
  const nameLength = plain[0] ?? 0;
  if (nameLength > 96 || plain.length !== 1 + nameLength + 32) throw new Error("This handoff link is not valid.");
  const name = new TextDecoder().decode(plain.slice(1, 1 + nameLength));
  const privateKeyHex = `0x${bytesToHex(plain.slice(1 + nameLength))}` as `0x${string}`;
  const address = privateKeyToAccount(privateKeyHex).address;
  return { privateKeyHex, name, address };
}
