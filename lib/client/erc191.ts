import { base58, base64 } from "@scure/base";
import { recoverMessageAddress } from "viem";

const VERSIONED_MAGIC_PREFIX = new Uint8Array([0x56, 0x28, 0xf6, 0xc6]);

function saltBytes(hex: string) {
  const clean = hex.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{8}$/.test(clean)) throw new Error("current_salt must be 4 bytes");
  const salt = new Uint8Array(4);
  for (let index = 0; index < 4; index += 1) {
    salt[index] = Number.parseInt(clean.slice(index * 2, index * 2 + 2), 16);
  }
  return salt;
}

export function encodeVersionedNonce(saltHex: string, deadline: Date) {
  const salt = saltBytes(saltHex);
  const random = new Uint8Array(15);
  crypto.getRandomValues(random);
  const inner = new Uint8Array(27);
  inner.set(salt, 0);
  new DataView(inner.buffer).setBigUint64(4, BigInt(deadline.getTime()) * 1_000_000n, true);
  inner.set(random, 12);
  const bytes = new Uint8Array(32);
  bytes.set(VERSIONED_MAGIC_PREFIX, 0);
  bytes[4] = 0;
  bytes.set(inner, 5);
  return base64.encode(bytes);
}

async function currentSaltHex() {
  const response = await fetch("/api/auth/salt", { cache: "no-store" });
  const body = (await response.json().catch(() => ({}))) as { salt?: string; message?: string };
  if (!response.ok || !body.salt) {
    throw new Error(body.message || "Could not read the current intents salt");
  }
  return body.salt;
}

export async function buildAuthPayload(address: string) {
  const signerId = address.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(signerId)) {
    throw new Error("signer_id must be a lowercase 0x address");
  }
  const deadline = new Date(Date.now() + 10 * 60 * 1000);
  const payloadString = JSON.stringify({
    signer_id: signerId,
    verifying_contract: "intents.near",
    deadline: deadline.toISOString(),
    nonce: encodeVersionedNonce(await currentSaltHex(), deadline),
    intents: [],
  });
  return payloadString;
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
  if (bytes.length !== 65) throw new Error("ERC-191 signature must be 65 bytes");
  const vBefore = bytes[64] ?? 0;
  if (bytes[64] >= 27) bytes[64] = bytes[64] - 27;
  if (bytes[64] !== 0 && bytes[64] !== 1) {
    throw new Error(`Cannot normalize recovery byte ${vBefore} into {0, 1}`);
  }
  return {
    vBefore,
    vAfter: bytes[64],
    byteLength: bytes.length,
    signature: `secp256k1:${base58.encode(bytes)}`,
    raw: bytes,
  };
}

export async function signAuthPayload(
  address: string,
  signMessage: (message: string) => Promise<`0x${string}`>,
) {
  const payloadString = await buildAuthPayload(address);
  const signatureHex = await signMessage(payloadString);
  const normalized = normalizeErc191Signature(signatureHex);
  const recovered = (await recoverMessageAddress({ message: payloadString, signature: signatureHex })).toLowerCase();
  const signedData = {
    standard: "erc191" as const,
    payload: payloadString,
    signature: normalized.signature,
  };
  if (recovered !== address.toLowerCase()) {
    const error = new Error(`Recovered ${recovered} does not match ${address.toLowerCase()}`);
    Object.assign(error, {
      diag: {
        v_raw: normalized.vBefore,
        v_normalized: normalized.vAfter,
        byteLength: normalized.byteLength,
        recovered,
        signedData,
      },
    });
    throw error;
  }
  return { payloadString, signatureHex, recovered, signedData, ...normalized };
}
