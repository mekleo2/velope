import { base58 } from "@scure/base";

const SALT = new Uint8Array([0xe1, 0x10, 0xf3, 0x17]);

function writeUint64LE(target: Uint8Array, offset: number, value: bigint) {
  let rest = value;
  for (let index = 0; index < 8; index += 1) {
    target[offset + index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
}

export function versionedNonce(now = new Date()) {
  const bytes = new Uint8Array(19);
  bytes.set(SALT, 0);
  const nanos = BigInt(now.getTime()) * 1_000_000n;
  writeUint64LE(bytes, 4, nanos);
  crypto.getRandomValues(bytes.subarray(12));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function buildAuthPayload(address: string) {
  const deadline = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  return JSON.stringify({
    signer_id: address.toLowerCase(),
    verifying_contract: "intents.near",
    deadline,
    nonce: versionedNonce(),
    intents: [],
  });
}

export function normalizeErc191Signature(signature: string) {
  const hex = signature.startsWith("0x") ? signature.slice(2) : signature;
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== 130) {
    throw new Error("ERC-191 signature must be 65 bytes");
  }
  const bytes = new Uint8Array(65);
  for (let index = 0; index < 65; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  const vBefore = bytes[64] ?? 0;
  let v = vBefore;
  if (v >= 35) v = (v - 35) % 2;
  else if (v >= 27) v = v - 27;
  if (v !== 0 && v !== 1) {
    throw new Error(`Cannot normalize recovery byte ${vBefore} into {0, 1}`);
  }
  bytes[64] = v;
  return {
    vBefore,
    vAfter: v,
    signature: `secp256k1:${base58.encode(bytes)}`,
    raw: bytes,
  };
}
