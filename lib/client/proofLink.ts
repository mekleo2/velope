function bytesToB64Url(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64UrlToBytes(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("This proof link is not valid.");
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function deflate(bytes: Uint8Array) {
  const stream = new CompressionStream("deflate-raw");
  const copy = new Uint8Array(bytes);
  const buffer = await new Response(new Blob([copy]).stream().pipeThrough(stream)).arrayBuffer();
  return new Uint8Array(buffer);
}

async function inflate(bytes: Uint8Array) {
  const stream = new DecompressionStream("deflate-raw");
  const copy = new Uint8Array(bytes);
  const buffer = await new Response(new Blob([copy]).stream().pipeThrough(stream)).arrayBuffer();
  return new Uint8Array(buffer);
}

export async function encodeProofLink(receipt: unknown, origin: string) {
  const json = JSON.stringify(receipt);
  const packed = await deflate(new TextEncoder().encode(json));
  return `${origin.replace(/\/$/, "")}/verify#${bytesToB64Url(packed)}`;
}

export async function decodeProofLink(payload: string) {
  const plain = await inflate(b64UrlToBytes(payload.trim()));
  const json = new TextDecoder().decode(plain);
  const parsed = JSON.parse(json) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("This proof link is not valid.");
  return JSON.stringify(parsed, null, 2);
}
