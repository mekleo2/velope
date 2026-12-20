import { base58 } from "@scure/base";

class InputError extends Error {
  status = 400;
}

function reject(message: string): never {
  throw new InputError(message);
}

export function erc191SignedData(value: {
  standard?: string;
  payload?: unknown;
  signature?: string;
  public_key?: unknown;
}) {
  if (value.public_key !== undefined) reject("erc191 signedData must not include public_key");
  if (value.standard !== "erc191" || typeof value.payload !== "string") {
    reject("signedData must use standard erc191 and an unmodified payload string");
  }
  if (!value.signature?.startsWith("secp256k1:")) reject("signature must be secp256k1:<base58>");
  let raw: Uint8Array;
  try {
    raw = base58.decode(value.signature.slice("secp256k1:".length));
  } catch {
    reject("signature must be secp256k1:<base58>");
  }
  if (raw.length !== 65 || (raw[64] !== 0 && raw[64] !== 1)) {
    reject("signature must be 65 bytes r||s||v with v in {0, 1}");
  }
  return {
    standard: "erc191" as const,
    payload: value.payload,
    signature: value.signature,
  };
}
