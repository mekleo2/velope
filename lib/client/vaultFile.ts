import { privateKeyToAccount } from "viem/accounts";
import type { ActivityKind, ActivityRecord, ContactRecord } from "@/lib/types";

export const VAULT_FILE_ERROR = "Select a valid .vpvault backup file.";
export const VAULT_TYPE_ERROR = "Only .vpvault backup files are accepted.";
export const VAULT_SIZE_ERROR = "The vault file must be larger than 0 bytes and at most 2 MB.";
export const VAULT_KDF_ERROR = "The vault key settings are not supported.";
export const VAULT_AUTH_ERROR = "Wrong passphrase, or the vault file is corrupted or tampered with.";
export const VAULT_FORMAT = "velope.vpvault";
export const VAULT_ITERATIONS = 600_000;
export const VAULT_MIN_ITERATIONS = 150_000;
export const VAULT_MAX_ITERATIONS = 1_000_000;
export const MAX_VAULT_BYTES = 2 * 1024 * 1024;

const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const LEGACY_KEYS = ["cipher", "iterations", "iv", "kdf", "salt", "v"];
const MODERN_KEYS = ["cipher", "format", "iterations", "iv", "kdf", "kind", "salt", "v"];
const HISTORY_KEYS = ["activity", "contacts", "links"];
const POCKET_KEYS = ["activity", "address", "backupConfirmed", "backupDirty", "contacts", "createdAt", "links", "privateKeyHex"];
const POCKET_OPTIONAL = ["formatVersion", "stateHash", "name"];
const ACTIVITY_KEYS = ["amount", "assetId", "counterparty", "createdAt", "depositAddress", "id", "kind", "memo", "privateKey", "signedQuote", "status", "statusPayload", "symbol", "txHash"];
const CONTACT_KEYS = ["address", "chain", "id", "label", "note"];
const KINDS = new Set<ActivityKind>(["shield", "topup", "swap", "payout", "receive", "cash"]);
const DANGEROUS = /javascript\s*:|data\s*:|vbscript\s*:|<\/?[a-z]/i;
const LINK_KEYS = new Set(["url", "href", "link"]);

export type VaultKind = "pocket" | "history";

export type VaultEnvelope = {
  v: 1 | 2 | 3;
  kdf: "PBKDF2-SHA-256";
  iterations: number;
  salt: string;
  iv: string;
  cipher: string;
  format?: typeof VAULT_FORMAT;
  kind?: VaultKind;
};

export type HistoryPayload = {
  activity: ActivityRecord[];
  contacts: ContactRecord[];
  links: ActivityRecord[];
};

export type PocketPayload = {
  privateKeyHex: `0x${string}`;
  address: `0x${string}`;
  createdAt: string;
  backupConfirmed: boolean;
  backupDirty: boolean;
  contacts: ContactRecord[];
  activity: ActivityRecord[];
  links: ActivityRecord[];
  formatVersion?: 3;
  stateHash?: string;
  name?: string;
};

export function assertVaultFilename(name: string) {
  const base = name.trim().toLowerCase();
  if (!(base.endsWith(".vpvault") || base.endsWith(".vpvault.json"))) throw new Error(VAULT_TYPE_ERROR);
}

export function assertVaultSize(size: number) {
  if (!Number.isFinite(size) || size <= 0 || size > MAX_VAULT_BYTES) throw new Error(VAULT_SIZE_ERROR);
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function assertPlainJson(value: unknown, depth: number) {
  if (depth > 16) throw new Error(VAULT_FILE_ERROR);
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    if (value.length > 2000) throw new Error(VAULT_FILE_ERROR);
    for (const item of value) assertPlainJson(item, depth + 1);
    return;
  }
  if (!plainObject(value)) throw new Error(VAULT_FILE_ERROR);
  for (const key of Object.keys(value)) {
    if (FORBIDDEN.has(key)) throw new Error(VAULT_FILE_ERROR);
    assertPlainJson(value[key], depth + 1);
  }
}

export function parseVaultJson(text: string): unknown {
  const parsed = JSON.parse(text, (key, value) => {
    if (FORBIDDEN.has(key)) throw new Error(VAULT_FILE_ERROR);
    return value;
  });
  assertPlainJson(parsed, 0);
  return parsed;
}

function exactKeys(value: Record<string, unknown>, allowed: string[]) {
  const keys = Object.keys(value).sort();
  return keys.length === allowed.length && keys.every((key, index) => key === allowed[index]);
}

function keysAllowed(value: Record<string, unknown>, required: string[], optional: string[]) {
  const keys = Object.keys(value);
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => Object.prototype.hasOwnProperty.call(value, key)) && keys.every((key) => allowed.has(key));
}

export function b64ToBytes(value: string) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new Error(VAULT_FILE_ERROR);
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function bytesToB64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function boundedIterations(value: unknown, exact?: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < VAULT_MIN_ITERATIONS || value > VAULT_MAX_ITERATIONS) {
    throw new Error(VAULT_KDF_ERROR);
  }
  if (exact !== undefined && value !== exact) throw new Error(VAULT_KDF_ERROR);
  return value;
}

export function parseVaultEnvelope(text: string): VaultEnvelope {
  let parsed: unknown;
  try {
    parsed = parseVaultJson(text);
  } catch {
    throw new Error(VAULT_FILE_ERROR);
  }
  if (!plainObject(parsed)) throw new Error(VAULT_FILE_ERROR);
  return envelopeFromRecord(parsed);
}

export function envelopeFromRecord(record: Record<string, unknown>): VaultEnvelope {
  const legacy = exactKeys(record, LEGACY_KEYS);
  const modern = exactKeys(record, MODERN_KEYS);
  if (!legacy && !modern) throw new Error(VAULT_FILE_ERROR);
  if (record.kdf !== "PBKDF2-SHA-256") throw new Error(VAULT_KDF_ERROR);
  const version = record.v;
  if (version !== 1 && version !== 2 && version !== 3) throw new Error(VAULT_FILE_ERROR);
  if (modern !== (version === 3)) throw new Error(VAULT_FILE_ERROR);
  let kind: VaultKind | undefined;
  if (version === 3) {
    if (record.format !== VAULT_FORMAT) throw new Error(VAULT_FILE_ERROR);
    if (record.kind !== "pocket" && record.kind !== "history") throw new Error(VAULT_FILE_ERROR);
    kind = record.kind;
  }
  const iterations = boundedIterations(record.iterations, version === 2 || kind === "pocket" ? VAULT_ITERATIONS : undefined);
  if (typeof record.salt !== "string" || typeof record.iv !== "string" || typeof record.cipher !== "string") throw new Error(VAULT_FILE_ERROR);
  const salt = b64ToBytes(record.salt);
  const iv = b64ToBytes(record.iv);
  const cipher = b64ToBytes(record.cipher);
  if (salt.length < 16 || salt.length > 32) throw new Error(VAULT_KDF_ERROR);
  if (iv.length !== 12) throw new Error(VAULT_FILE_ERROR);
  if (cipher.length < 16 || cipher.length > MAX_VAULT_BYTES) throw new Error(VAULT_FILE_ERROR);
  return {
    v: version,
    kdf: "PBKDF2-SHA-256",
    iterations,
    salt: record.salt,
    iv: record.iv,
    cipher: record.cipher,
    ...(kind ? { format: VAULT_FORMAT, kind } : {}),
  };
}

export async function readVaultBackup(file: File): Promise<VaultEnvelope> {
  assertVaultFilename(file.name);
  assertVaultSize(file.size);
  return parseVaultEnvelope(await file.text());
}

export function canonicalVaultAad(header: { format: string; v: number; kind: string; kdf: string; iterations: number; salt: string; iv: string }) {
  return new TextEncoder().encode(JSON.stringify({
    format: header.format,
    iterations: header.iterations,
    iv: header.iv,
    kdf: header.kdf,
    kind: header.kind,
    salt: header.salt,
    v: header.v,
  }));
}

function saltBuffer(salt: Uint8Array) {
  return salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer;
}

export async function deriveVaultKey(passphrase: string, salt: Uint8Array, iterations: number) {
  boundedIterations(iterations);
  if (salt.length < 16 || salt.length > 32) throw new Error(VAULT_KDF_ERROR);
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBuffer(salt), iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealVault(key: CryptoKey, kind: VaultKind, payload: unknown, salt: Uint8Array, iterations: number): Promise<VaultEnvelope> {
  const ivBytes = crypto.getRandomValues(new Uint8Array(12));
  const iv = bytesToB64(ivBytes);
  const saltText = bytesToB64(salt);
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: ivBytes,
      additionalData: canonicalVaultAad({
        format: VAULT_FORMAT,
        v: 3,
        kind,
        kdf: "PBKDF2-SHA-256",
        iterations,
        salt: saltText,
        iv,
      }),
      tagLength: 128,
    },
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
  ));
  return {
    format: VAULT_FORMAT,
    v: 3,
    kind,
    kdf: "PBKDF2-SHA-256",
    iterations,
    salt: saltText,
    iv,
    cipher: bytesToB64(cipher),
  };
}

export async function openVault(file: VaultEnvelope, passphrase: string) {
  const envelope = envelopeFromRecord(file as unknown as Record<string, unknown>);
  const salt = b64ToBytes(envelope.salt);
  const iv = b64ToBytes(envelope.iv);
  const cipher = b64ToBytes(envelope.cipher);
  const key = await deriveVaultKey(passphrase, salt, envelope.iterations);
  try {
    const params: AesGcmParams = envelope.v === 3 && envelope.kind
      ? { name: "AES-GCM", iv, tagLength: 128, additionalData: canonicalVaultAad({
          format: VAULT_FORMAT,
          v: envelope.v,
          kind: envelope.kind,
          kdf: envelope.kdf,
          iterations: envelope.iterations,
          salt: envelope.salt,
          iv: envelope.iv,
        }) }
      : { name: "AES-GCM", iv, tagLength: 128 };
    const plain = await crypto.subtle.decrypt(params, key, cipher);
    return { payload: parseVaultJson(new TextDecoder().decode(plain)), key, salt };
  } catch (reason) {
    if (reason instanceof Error && (reason.message === VAULT_FILE_ERROR || reason.message === VAULT_KDF_ERROR)) throw reason;
    throw new Error(VAULT_AUTH_ERROR);
  }
}

function safeText(value: unknown, max: number, label: string) {
  if (typeof value !== "string" || value.length > max || DANGEROUS.test(value)) throw new Error(VAULT_FILE_ERROR);
  if (label === "link" && value && !isSafeLink(value)) throw new Error(VAULT_FILE_ERROR);
  return value;
}

function isSafeLink(value: string) {
  if (value.startsWith("/verify") || value.startsWith("/pay")) return !value.includes(":") && !value.includes("\\");
  if (!value.startsWith("https://")) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function optionalHex(value: unknown, bytes: number) {
  if (value === undefined) return undefined;
  const pattern = new RegExp(`^0x[a-fA-F0-9]{${bytes * 2}}$`);
  if (typeof value !== "string" || !pattern.test(value)) throw new Error(VAULT_FILE_ERROR);
  return value;
}

function boundedBlob(value: unknown) {
  if (value === undefined) return undefined;
  assertPlainJson(value, 0);
  if (JSON.stringify(value).length > 100_000) throw new Error(VAULT_FILE_ERROR);
  return value;
}

function checkedBlob(value: unknown) {
  const blob = boundedBlob(value);
  if (blob !== undefined) scanStrings(blob);
  return blob;
}

function activityRecord(value: unknown): ActivityRecord {
  if (!plainObject(value)) throw new Error(VAULT_FILE_ERROR);
  for (const key of Object.keys(value)) if (!ACTIVITY_KEYS.includes(key)) throw new Error(VAULT_FILE_ERROR);
  if (typeof value.id !== "string" || !/^[A-Za-z0-9._:-]{1,80}$/.test(value.id)) throw new Error(VAULT_FILE_ERROR);
  if (!KINDS.has(value.kind as ActivityKind)) throw new Error(VAULT_FILE_ERROR);
  const createdAt = safeText(value.createdAt, 40, "text");
  if (Number.isNaN(Date.parse(createdAt))) throw new Error(VAULT_FILE_ERROR);
  const quote = value.signedQuote === undefined ? undefined : quoteEnvelope(value.signedQuote);
  return {
    id: value.id,
    kind: value.kind as ActivityKind,
    createdAt,
    memo: safeText(value.memo, 500, "text"),
    amount: safeText(value.amount, 80, "text"),
    symbol: safeText(value.symbol, 40, "text"),
    assetId: safeText(value.assetId, 200, "text"),
    counterparty: value.counterparty === undefined ? undefined : safeText(value.counterparty, 128, "text"),
    depositAddress: value.depositAddress === undefined ? undefined : safeText(value.depositAddress, 128, "text"),
    txHash: optionalHex(value.txHash, 32),
    status: value.status === undefined ? undefined : safeText(value.status, 40, "text"),
    signedQuote: quote,
    statusPayload: checkedBlob(value.statusPayload),
    privateKey: optionalHex(value.privateKey, 32) as `0x${string}` | undefined,
  };
}

function scanStrings(value: unknown, key = "") {
  if (typeof value === "string") {
    if (DANGEROUS.test(value)) throw new Error(VAULT_FILE_ERROR);
    if (LINK_KEYS.has(key) && value && !isSafeLink(value)) throw new Error(VAULT_FILE_ERROR);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) scanStrings(item);
    return;
  }
  if (plainObject(value)) {
    for (const child of Object.keys(value)) scanStrings(value[child], child);
  }
}

function quoteEnvelope(value: unknown): ActivityRecord["signedQuote"] {
  const blob = boundedBlob(value);
  if (!plainObject(blob)) throw new Error(VAULT_FILE_ERROR);
  scanStrings(blob);
  return blob as ActivityRecord["signedQuote"];
}

function contactRecord(value: unknown): ContactRecord {
  if (!plainObject(value) || !exactKeys(value, CONTACT_KEYS)) throw new Error(VAULT_FILE_ERROR);
  if (typeof value.id !== "string" || !/^[A-Za-z0-9._:-]{1,80}$/.test(value.id)) throw new Error(VAULT_FILE_ERROR);
  return {
    id: value.id,
    label: safeText(value.label, 80, "text"),
    address: safeText(value.address, 128, "text"),
    chain: safeText(value.chain, 32, "text"),
    note: safeText(value.note, 500, "text"),
  };
}

function recordList<T>(value: unknown, map: (item: unknown) => T) {
  if (!Array.isArray(value) || value.length > 500) throw new Error(VAULT_FILE_ERROR);
  return value.map(map);
}

export function validateHistoryPayload(value: unknown): HistoryPayload {
  if (!plainObject(value) || !exactKeys(value, HISTORY_KEYS)) throw new Error(VAULT_FILE_ERROR);
  return {
    activity: recordList(value.activity, activityRecord),
    contacts: recordList(value.contacts, contactRecord),
    links: recordList(value.links, activityRecord),
  };
}

export function validatePocketPayload(value: unknown): PocketPayload {
  if (!plainObject(value) || !keysAllowed(value, POCKET_KEYS, POCKET_OPTIONAL)) throw new Error(VAULT_FILE_ERROR);
  if (typeof value.privateKeyHex !== "string" || !/^0x[a-fA-F0-9]{64}$/.test(value.privateKeyHex)) throw new Error(VAULT_FILE_ERROR);
  const privateKeyHex = value.privateKeyHex as `0x${string}`;
  const derived = privateKeyToAccount(privateKeyHex).address;
  if (typeof value.address !== "string" || value.address.toLowerCase() !== derived.toLowerCase()) throw new Error(VAULT_FILE_ERROR);
  const createdAt = safeText(value.createdAt, 40, "text");
  if (Number.isNaN(Date.parse(createdAt))) throw new Error(VAULT_FILE_ERROR);
  if (typeof value.backupConfirmed !== "boolean" || typeof value.backupDirty !== "boolean") throw new Error(VAULT_FILE_ERROR);
  let formatVersion: 3 | undefined;
  if (Object.prototype.hasOwnProperty.call(value, "formatVersion")) {
    if (value.formatVersion !== 3) throw new Error(VAULT_FILE_ERROR);
    formatVersion = 3;
  }
  let stateHash: string | undefined;
  if (Object.prototype.hasOwnProperty.call(value, "stateHash")) {
    if (typeof value.stateHash !== "string" || !/^[a-f0-9]{64}$/.test(value.stateHash)) throw new Error(VAULT_FILE_ERROR);
    stateHash = value.stateHash;
  }
  let name: string | undefined;
  if (Object.prototype.hasOwnProperty.call(value, "name")) {
    const text = safeText(value.name, 24, "text").trim().replace(/\s+/g, " ");
    if (text) name = text;
  }
  return {
    privateKeyHex,
    address: derived,
    createdAt,
    backupConfirmed: value.backupConfirmed,
    backupDirty: value.backupDirty,
    contacts: recordList(value.contacts, contactRecord),
    activity: recordList(value.activity, activityRecord),
    links: recordList(value.links, activityRecord),
    ...(formatVersion ? { formatVersion } : {}),
    ...(stateHash ? { stateHash } : {}),
    ...(name ? { name } : {}),
  };
}

export function isPocketEnvelope(file: VaultEnvelope) {
  return file.v === 2 || (file.v === 3 && file.kind === "pocket");
}

export function isHistoryEnvelope(file: VaultEnvelope) {
  return file.v === 1 || (file.v === 3 && file.kind === "history");
}
