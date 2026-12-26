import type { ActivityKind, ActivityRecord, ContactRecord } from "@/lib/types";

/** Optical sync between two unlocked copies of the same pocket. The pocket key never enters the payload. */
export const SYNC_QR_PREFIX = "vpsync1";
const SYNC_SALT = "velope:sync-qr:v1";
const CHUNK_BYTES = 246;
const FRAME_LIMIT = 360;
const MAX_CHUNKS = 64;
const MAX_JSON = 256 * 1024;
const MAX_RECORDS = 400;
const KINDS = new Set<ActivityKind>(["shield", "topup", "swap", "payout", "receive", "cash"]);

export class SyncQrError extends Error {}

export interface SyncPayloadV1 {
  v: 1;
  address: string;
  exportedAt: number;
  transactions: ActivityRecord[];
  contacts: ContactRecord[];
  links?: ActivityRecord[];
  name?: string;
  lastBackedUpHash?: string | null;
  lastBackedUpVersion?: number | null;
  backupConfirmed?: boolean;
}

export type SyncApplyCounts = {
  transactions: number;
  contacts: number;
  addedTransactions: number;
  addedLinks: number;
  addedContacts: number;
};

export type BackupMetaInput = {
  backupConfirmed: boolean;
  lastBackedUpHash?: string | null;
  lastBackedUpVersion?: number | null;
};

export type BackupMeta = {
  backupConfirmed: boolean;
  backupDirty: boolean;
  lastBackedUpHash?: string;
  lastBackedUpVersion?: 3;
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function fail(message: string): never {
  throw new SyncQrError(message);
}

function exactBytes(bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function hexToBytes(hex: string) {
  const body = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{64}$/.test(body)) fail("Unlock the private pocket first.");
  const bytes = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) bytes[index] = Number.parseInt(body.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

function bytesToB64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64UrlToBytes(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) fail("That sync code could not be read.");
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function hashOrNull(value: string | null | undefined) {
  if (!value) return null;
  const text = value.toLowerCase();
  return /^[a-f0-9]{64}$/.test(text) ? text : null;
}

function jsonClone(value: unknown, max: number) {
  if (value == null) return undefined;
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    fail("That sync code is not valid.");
  }
  if (!text || text === "null" || text.length > max) fail("This sync code is too large.");
  return JSON.parse(text) as unknown;
}

function readString(value: unknown, max: number, mode: "required" | "optional" | "present") {
  if ((value == null || value === undefined) && mode === "optional") return undefined;
  if (typeof value !== "string" || value.length > max) fail("That sync code is not valid.");
  if (mode === "required" && !value.trim()) fail("That sync code is not valid.");
  return value;
}

function readActivity(value: unknown): ActivityRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("That sync code is not valid.");
  const raw = { ...(value as Record<string, unknown>) };
  delete raw.privateKey;
  delete raw.privateKeyHex;
  delete raw.passphrase;
  delete raw.recoveryKey;
  const id = readString(raw.id, 80, "required");
  const kind = readString(raw.kind, 24, "required");
  if (!id || !kind || !KINDS.has(kind as ActivityKind)) fail("That sync code is not valid.");
  const createdAt = readString(raw.createdAt, 40, "required");
  const memo = readString(raw.memo, 4000, "present");
  const amount = readString(raw.amount, 80, "required");
  const symbol = readString(raw.symbol, 32, "required");
  const assetId = readString(raw.assetId, 160, "required");
  if (!createdAt || memo == null || !amount || !symbol || !assetId) fail("That sync code is not valid.");
  const record: ActivityRecord = { id, kind: kind as ActivityKind, createdAt, memo, amount, symbol, assetId };
  const counterparty = readString(raw.counterparty, 128, "optional");
  const depositAddress = readString(raw.depositAddress, 128, "optional");
  const txHash = readString(raw.txHash, 128, "optional");
  const status = readString(raw.status, 64, "optional");
  if (counterparty) record.counterparty = counterparty;
  if (depositAddress) record.depositAddress = depositAddress;
  if (txHash) record.txHash = txHash;
  if (status) record.status = status;
  const signedQuote = jsonClone(raw.signedQuote, 32_000);
  const statusPayload = jsonClone(raw.statusPayload, 32_000);
  if (signedQuote && typeof signedQuote === "object") record.signedQuote = signedQuote as ActivityRecord["signedQuote"];
  if (statusPayload !== undefined) record.statusPayload = statusPayload;
  return record;
}

function readRecords(value: unknown) {
  if (!Array.isArray(value) || value.length > MAX_RECORDS) fail("This sync code is too large.");
  return value.map((item) => readActivity(item));
}

function readContact(value: unknown): ContactRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("That sync code is not valid.");
  const raw = value as Record<string, unknown>;
  const id = readString(raw.id, 80, "required");
  const label = readString(raw.label, 120, "required");
  const address = readString(raw.address, 128, "required");
  const chain = readString(raw.chain, 32, "required");
  const note = readString(raw.note, 2000, "present");
  if (!id || !label || !address || !chain || note == null) fail("That sync code is not valid.");
  return { id, label, address, chain, note };
}

function containsKeyMaterial(value: unknown, secretHex: string): boolean {
  if (typeof value === "string") return value.toLowerCase().replace(/^0x/, "").includes(secretHex);
  if (Array.isArray(value)) return value.some((item) => containsKeyMaterial(item, secretHex));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).some(([key, item]) => {
      if (key === "privateKey" || key === "privateKeyHex" || key === "passphrase" || key === "recoveryKey") return true;
      return containsKeyMaterial(item, secretHex);
    });
  }
  return false;
}

export function sanitizeSyncPayload(input: unknown): SyncPayloadV1 {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("That sync code is not valid.");
  const raw = input as Record<string, unknown>;
  if (raw.v !== 1) fail("This sync code is from a newer Velope. Update this device and try again.");
  const address = typeof raw.address === "string" ? raw.address.toLowerCase() : "";
  if (!/^0x[a-f0-9]{40}$/.test(address)) fail("That sync code is not valid.");
  if (typeof raw.exportedAt !== "number" || !Number.isFinite(raw.exportedAt)) fail("That sync code is not valid.");
  const transactions = readRecords(raw.transactions);
  const links = raw.links === undefined ? [] : readRecords(raw.links);
  if (!Array.isArray(raw.contacts) || raw.contacts.length > MAX_RECORDS) fail("This sync code is too large.");
  const contacts = raw.contacts.map((item) => readContact(item));
  let lastBackedUpHash: string | null = null;
  if (raw.lastBackedUpHash != null) {
    const hash = hashOrNull(typeof raw.lastBackedUpHash === "string" ? raw.lastBackedUpHash : "");
    if (!hash) fail("That sync code is not valid.");
    lastBackedUpHash = hash;
  }
  let lastBackedUpVersion: number | null = null;
  if (raw.lastBackedUpVersion != null) {
    if (raw.lastBackedUpVersion !== 3) fail("That sync code is not valid.");
    lastBackedUpVersion = 3;
  }
  if (raw.backupConfirmed != null && typeof raw.backupConfirmed !== "boolean") fail("That sync code is not valid.");
  let name: string | undefined;
  if (typeof raw.name === "string") {
    const text = raw.name.trim().replace(/\s+/g, " ");
    if (text.length > 24) fail("That sync code is not valid.");
    if (text) name = text;
  }
  return {
    v: 1,
    address,
    exportedAt: raw.exportedAt,
    transactions,
    contacts,
    ...(links.length ? { links } : {}),
    ...(name ? { name } : {}),
    lastBackedUpHash,
    lastBackedUpVersion,
    ...(raw.backupConfirmed === true ? { backupConfirmed: true } : {}),
  };
}

export function nextBackupMeta(local: BackupMetaInput, incoming: Pick<SyncPayloadV1, "lastBackedUpHash" | "lastBackedUpVersion">, stateHash: string): BackupMeta {
  const hash = hashOrNull(stateHash);
  if (!hash) fail("That sync code is not valid.");
  const localHash = hashOrNull(local.lastBackedUpHash);
  const incomingHash = hashOrNull(incoming.lastBackedUpHash);
  const version = local.lastBackedUpVersion === 3 || incoming.lastBackedUpVersion === 3 ? (3 as const) : undefined;
  if (localHash === hash || incomingHash === hash) {
    return {
      backupConfirmed: true,
      backupDirty: false,
      lastBackedUpHash: hash,
      ...(version ? { lastBackedUpVersion: version } : {}),
    };
  }
  return {
    backupConfirmed: local.backupConfirmed,
    backupDirty: !(local.backupConfirmed && localHash === hash),
    ...(localHash ? { lastBackedUpHash: localHash } : {}),
    ...(local.lastBackedUpVersion === 3 ? { lastBackedUpVersion: 3 as const } : {}),
  };
}

export async function deriveSyncKey(privateKeyHex: string, address: string) {
  const normalized = address.toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(normalized)) fail("That sync code is for a different pocket.");
  const material = await crypto.subtle.importKey("raw", exactBytes(hexToBytes(privateKeyHex)), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: exactBytes(textEncoder.encode(SYNC_SALT)),
      info: exactBytes(textEncoder.encode(normalized)),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function deflateRaw(bytes: Uint8Array) {
  const stream = new Blob([exactBytes(bytes)]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflateLimited(bytes: Uint8Array, max: number) {
  const stream = new Blob([exactBytes(bytes)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      const value = step.value;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        fail("This sync code is too large.");
      }
      chunks.push(value);
    }
  } catch (reason) {
    if (reason instanceof SyncQrError) throw reason;
    fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function splitBytes(bytes: Uint8Array) {
  if (bytes.byteLength > CHUNK_BYTES * MAX_CHUNKS) fail("This pocket has too much history for a sync code. Export a .vpvault file instead.");
  const parts: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_BYTES) {
    parts.push(bytes.subarray(offset, Math.min(bytes.byteLength, offset + CHUNK_BYTES)));
  }
  if (!parts.length || parts.length > MAX_CHUNKS) fail("This pocket has too much history for a sync code. Export a .vpvault file instead.");
  return parts;
}

function sessionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(2));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function isSyncQrText(value: string) {
  return value.trim().startsWith(`${SYNC_QR_PREFIX}:`);
}

function compactMemo(memo: string) {
  const text = memo.trim();
  if (!text) return "";
  if (text.startsWith("/verify") || text.startsWith("/pay?") || text.includes("/verify?")) {
    if (text.length <= 160) return text;
    const hash = text.match(/[0-9a-fA-F]{64}/)?.[0];
    return hash ? `/verify?h=${hash.toLowerCase()}` : "";
  }
  return text.length > 280 ? text.slice(0, 280) : text;
}

function packId(value: string) {
  const body = value.startsWith("0x") || value.startsWith("0X") ? value.slice(2) : "";
  if (!body || body.length < 32 || body.length % 2 !== 0 || body.length > 64 || !/^[0-9a-fA-F]+$/.test(body)) return value;
  const bytes = new Uint8Array(body.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(body.slice(index * 2, index * 2 + 2), 16);
  return `~${bytesToB64Url(bytes)}`;
}

function unpackId(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("~")) return value;
  const bytes = b64UrlToBytes(value.slice(1));
  return `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function compactActivity(record: ActivityRecord) {
  const memo = compactMemo(record.memo);
  const fields = [
    record.id,
    record.kind,
    record.createdAt,
    record.amount,
    record.symbol,
    record.assetId,
    memo,
    record.counterparty ? packId(record.counterparty) : "",
    record.depositAddress ? packId(record.depositAddress) : "",
    record.txHash ? packId(record.txHash) : "",
    record.status ?? "",
  ];
  while (fields.length > 6 && fields[fields.length - 1] === "") fields.pop();
  return fields;
}

function compactContact(contact: ContactRecord) {
  const fields = [contact.id, contact.label, contact.address, contact.chain, contact.note];
  while (fields.length > 4 && fields[fields.length - 1] === "") fields.pop();
  return fields;
}

function compactSyncPayload(payload: SyncPayloadV1) {
  return {
    v: 1 as const,
    a: payload.address,
    t: payload.exportedAt,
    x: payload.transactions.map(compactActivity),
    c: payload.contacts.map(compactContact),
    ...(payload.links?.length ? { l: payload.links.map(compactActivity) } : {}),
    ...(payload.name ? { p: payload.name } : {}),
    ...(payload.lastBackedUpHash ? { h: payload.lastBackedUpHash } : {}),
    ...(payload.lastBackedUpVersion === 3 ? { n: 3 as const } : {}),
    ...(payload.backupConfirmed ? { b: true as const } : {}),
  };
}

function expandActivity(value: unknown) {
  if (Array.isArray(value)) {
    const raw = value as unknown[];
    const counterparty = unpackId(raw[7]);
    const depositAddress = unpackId(raw[8]);
    const txHash = unpackId(raw[9]);
    return {
      id: raw[0],
      kind: raw[1],
      createdAt: raw[2],
      amount: raw[3],
      symbol: raw[4],
      assetId: raw[5],
      memo: typeof raw[6] === "string" ? raw[6] : "",
      ...(typeof counterparty === "string" && counterparty ? { counterparty } : {}),
      ...(typeof depositAddress === "string" && depositAddress ? { depositAddress } : {}),
      ...(typeof txHash === "string" && txHash ? { txHash } : {}),
      ...(typeof raw[10] === "string" && raw[10] ? { status: raw[10] } : {}),
    };
  }
  if (!value || typeof value !== "object") return value;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id === "string" || typeof raw.kind === "string") return value;
  return {
    id: raw.i,
    kind: raw.k,
    createdAt: raw.c,
    memo: typeof raw.m === "string" ? raw.m : "",
    amount: raw.n,
    symbol: raw.s,
    assetId: raw.g,
    ...(typeof raw.p === "string" ? { counterparty: unpackId(raw.p) } : {}),
    ...(typeof raw.e === "string" ? { depositAddress: unpackId(raw.e) } : {}),
    ...(typeof raw.x === "string" ? { txHash: unpackId(raw.x) } : {}),
    ...(typeof raw.u === "string" ? { status: raw.u } : {}),
  };
}

function expandContact(value: unknown) {
  if (Array.isArray(value)) {
    return {
      id: value[0],
      label: value[1],
      address: value[2],
      chain: value[3],
      note: typeof value[4] === "string" ? value[4] : "",
    };
  }
  if (!value || typeof value !== "object") return value;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id === "string" || typeof raw.label === "string") return value;
  return {
    id: raw.i,
    label: raw.l,
    address: raw.a,
    chain: raw.c,
    note: typeof raw.n === "string" ? raw.n : "",
  };
}

export function expandSyncPayload(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const raw = input as Record<string, unknown>;
  if (raw.v !== 1 || Array.isArray(raw.transactions) || typeof raw.address === "string") return input;
  if (!Array.isArray(raw.x) && typeof raw.a !== "string") return input;
  return {
    v: 1,
    address: raw.a,
    exportedAt: raw.t,
    transactions: Array.isArray(raw.x) ? raw.x.map(expandActivity) : [],
    contacts: Array.isArray(raw.c) ? raw.c.map(expandContact) : [],
    ...(Array.isArray(raw.l) ? { links: raw.l.map(expandActivity) } : {}),
    ...(typeof raw.p === "string" ? { name: raw.p } : {}),
    lastBackedUpHash: typeof raw.h === "string" ? raw.h : null,
    lastBackedUpVersion: raw.n ?? null,
    ...(raw.b === true ? { backupConfirmed: true } : {}),
  };
}

export const SYNC_FRAME_LIMIT = FRAME_LIMIT;

export async function encodeSyncQr(payload: SyncPayloadV1, privateKeyHex: string) {
  const clean = sanitizeSyncPayload(payload);
  const secretHex = (privateKeyHex.startsWith("0x") || privateKeyHex.startsWith("0X") ? privateKeyHex.slice(2) : privateKeyHex).toLowerCase();
  if (containsKeyMaterial(clean, secretHex)) fail("Sync code refused to include key material.");
  const json = JSON.stringify(compactSyncPayload(clean));
  if (json.length > MAX_JSON) fail("This pocket has too much history for a sync code. Export a .vpvault file instead.");
  const plain = exactBytes(textEncoder.encode(json));
  let body = plain;
  let flags = 0;
  try {
    const compressed = await deflateRaw(plain);
    if (compressed.byteLength > 0 && compressed.byteLength < plain.byteLength) {
      body = compressed;
      flags = 1;
    }
  } catch {
    body = plain;
    flags = 0;
  }
  const key = await deriveSyncKey(privateKeyHex, clean.address);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: exactBytes(iv), additionalData: exactBytes(textEncoder.encode(`${SYNC_SALT}|${clean.address}`)) },
      key,
      exactBytes(body),
    ),
  );
  const packed = new Uint8Array(1 + iv.byteLength + cipher.byteLength);
  packed[0] = flags;
  packed.set(iv, 1);
  packed.set(cipher, 1 + iv.byteLength);
  const session = sessionId();
  const parts = splitBytes(packed);
  return parts.map((part, index) => `${SYNC_QR_PREFIX}:${session}.${index}.${parts.length}.${bytesToB64Url(part)}`);
}

export async function openSyncPackage(packed: Uint8Array, privateKeyHex: string, address: string): Promise<SyncPayloadV1> {
  if (packed.byteLength < 1 + 12 + 16) fail("That sync code could not be read.");
  const flags = packed[0];
  if ((flags & ~1) !== 0) fail("That sync code could not be read.");
  const iv = packed.subarray(1, 13);
  const cipher = packed.subarray(13);
  const normalized = address.toLowerCase();
  let plain: Uint8Array;
  try {
    const key = await deriveSyncKey(privateKeyHex, normalized);
    plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: exactBytes(iv), additionalData: exactBytes(textEncoder.encode(`${SYNC_SALT}|${normalized}`)) },
        key,
        exactBytes(cipher),
      ),
    );
  } catch (reason) {
    if (reason instanceof SyncQrError) throw reason;
    fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
  }
  const jsonBytes = flags & 1 ? await inflateLimited(plain, MAX_JSON) : plain;
  if (jsonBytes.byteLength > MAX_JSON) fail("This sync code is too large.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(jsonBytes));
  } catch {
    fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
  }
  const payload = sanitizeSyncPayload(expandSyncPayload(parsed));
  if (payload.address !== normalized) fail("This sync code is for a different pocket.");
  return payload;
}

type SyncPiece = { session: string; index: number; count: number; bytes: Uint8Array };

function parsePiece(raw: string): SyncPiece {
  const match = raw.trim().match(/^vpsync1:([0-9a-f]{4})\.(\d{1,3})\.(\d{1,3})\.([A-Za-z0-9_-]+)$/);
  if (!match) fail("That sync code could not be read.");
  const index = Number(match[2]);
  const count = Number(match[3]);
  if (!Number.isInteger(index) || !Number.isInteger(count) || count < 1 || count > MAX_CHUNKS || index >= count) {
    fail("That sync code could not be read.");
  }
  const bytes = b64UrlToBytes(match[4]);
  if (!bytes.byteLength || bytes.byteLength > CHUNK_BYTES) fail("That sync code could not be read.");
  return { session: match[1], index, count, bytes };
}

function sameBytes(left: Uint8Array, right: Uint8Array) {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

export class SyncInbox {
  private session = "";
  private count = 0;
  private parts = new Map<number, Uint8Array>();

  reset() {
    this.session = "";
    this.count = 0;
    this.parts.clear();
  }

  push(raw: string) {
    const piece = parsePiece(raw);
    if (piece.session !== this.session) {
      this.session = piece.session;
      this.count = piece.count;
      this.parts.clear();
    } else if (piece.count !== this.count) {
      fail("That sync code does not match the one already started.");
    }
    const previous = this.parts.get(piece.index);
    if (previous && !sameBytes(previous, piece.bytes)) fail("That sync frame conflicts with one already scanned.");
    this.parts.set(piece.index, piece.bytes);
    if (this.parts.size < this.count) return { got: this.parts.size, count: this.count, packed: null as Uint8Array | null };
    let total = 0;
    const ordered: Uint8Array[] = [];
    for (let index = 0; index < this.count; index += 1) {
      const part = this.parts.get(index);
      if (!part) return { got: this.parts.size, count: this.count, packed: null as Uint8Array | null };
      ordered.push(part);
      total += part.byteLength;
    }
    const packed = new Uint8Array(total);
    let offset = 0;
    for (const part of ordered) {
      packed.set(part, offset);
      offset += part.byteLength;
    }
    return { got: this.count, count: this.count, packed };
  }
}

export function syncApplyMessage(result: Pick<SyncApplyCounts, "addedTransactions" | "addedLinks" | "addedContacts">) {
  const bits: string[] = [];
  if (result.addedTransactions) bits.push(`${result.addedTransactions} transaction${result.addedTransactions === 1 ? "" : "s"}`);
  if (result.addedLinks) bits.push(`${result.addedLinks} cash record${result.addedLinks === 1 ? "" : "s"}`);
  if (result.addedContacts) bits.push(`${result.addedContacts} contact${result.addedContacts === 1 ? "" : "s"}`);
  if (!bits.length) return "Already up to date. No new transactions or contacts.";
  if (bits.length === 1) return `Added ${bits[0]}.`;
  if (bits.length === 2) return `Added ${bits[0]} and ${bits[1]}.`;
  return `Added ${bits.slice(0, -1).join(", ")}, and ${bits.at(-1)}.`;
}
