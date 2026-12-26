import type { ActivityKind, ActivityRecord, ContactRecord } from "@/lib/types";

/** Optical sync between two unlocked copies of the same pocket. The pocket key never enters the payload. */
export const SYNC_QR_PREFIX = "vpsync1";
const SYNC_SALT = "velope:sync-qr:v1";
const CHUNK_BYTES = 579;
const FRAME_LIMIT = 792;
export const SYNC_QUICK_LIMIT = 320;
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

function activeCashKey(kind: unknown, status: unknown, privateKey: unknown) {
  if (kind !== "cash" || typeof privateKey !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(privateKey)) return undefined;
  const name = typeof status === "string" ? status.toUpperCase() : "";
  if (name === "FAILED" || name === "REFUNDED" || name === "CLAIMED" || name === "CANCELLED" || name === "CANCELED") return undefined;
  return privateKey;
}

function readActivity(value: unknown): ActivityRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("That sync code is not valid.");
  const raw = { ...(value as Record<string, unknown>) };
  const keptKey = activeCashKey(raw.kind, raw.status, raw.privateKey);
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
  if (keptKey) record.privateKey = keptKey;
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
      if (key === "privateKeyHex" || key === "passphrase" || key === "recoveryKey") return true;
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

function unpackId(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("~")) return value;
  const bytes = b64UrlToBytes(value.slice(1));
  return `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

const KIND_FROM: Record<string, ActivityKind> = { s: "shield", t: "topup", w: "swap", p: "payout", r: "receive", c: "cash" };
const STATUS_FROM: Record<string, string> = {
  S: "SUCCESS",
  F: "FAILED",
  R: "REFUNDED",
  P: "PROCESSING",
  D: "PENDING_DEPOSIT",
  K: "KNOWN_DEPOSIT_TX",
  C: "CLAIMED",
  X: "CANCELLED",
};

function unpackTime(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value < 1e12 ? Math.round(value * 1000) : Math.round(value);
    return new Date(ms).toISOString();
  }
  return typeof value === "string" ? value : "";
}

function expandActivity(value: unknown, dict?: string[]) {
  if (Array.isArray(value)) {
    const raw = value as unknown[];
    if (dict) {
      const kindCode = typeof raw[1] === "string" ? raw[1] : "";
      const asset = typeof raw[5] === "number" ? dict[raw[5]] : typeof raw[5] === "string" ? raw[5] : "";
      const counterparty = unpackId(raw[7]);
      const depositAddress = unpackId(raw[8]);
      const txHash = unpackId(raw[9]);
      const statusCode = typeof raw[10] === "string" ? raw[10] : "";
      const key = unpackId(raw[11]);
      return {
        id: raw[0],
        kind: KIND_FROM[kindCode] ?? kindCode,
        createdAt: unpackTime(raw[2]),
        amount: raw[3],
        symbol: raw[4],
        assetId: asset,
        memo: typeof raw[6] === "string" ? raw[6] : "",
        ...(typeof counterparty === "string" && counterparty ? { counterparty } : {}),
        ...(typeof depositAddress === "string" && depositAddress ? { depositAddress } : {}),
        ...(typeof txHash === "string" && txHash ? { txHash } : {}),
        ...(statusCode ? { status: STATUS_FROM[statusCode] ?? statusCode } : {}),
        ...(typeof key === "string" && /^0x[0-9a-fA-F]{64}$/.test(key) ? { privateKey: key } : {}),
      };
    }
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
    const address = unpackId(value[2]);
    return {
      id: value[0],
      label: value[1],
      address: typeof address === "string" ? address : value[2],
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
  if ((raw.v === 1 || raw.v === 2) && !Array.isArray(raw.transactions) && (Array.isArray(raw.x) || typeof raw.a === "string")) {
    const dict = raw.v === 2 && Array.isArray(raw.d) ? raw.d.filter((item): item is string => typeof item === "string") : undefined;
    const useDict = raw.v === 2 ? dict ?? [] : undefined;
    return {
      v: 1,
      address: raw.a,
      exportedAt: raw.t,
      transactions: Array.isArray(raw.x) ? raw.x.map((item) => expandActivity(item, useDict)) : [],
      contacts: Array.isArray(raw.c) ? raw.c.map(expandContact) : [],
      ...(Array.isArray(raw.l) ? { links: raw.l.map((item) => expandActivity(item, useDict)) } : {}),
      ...(typeof raw.p === "string" ? { name: raw.p } : {}),
      lastBackedUpHash: typeof raw.h === "string" ? raw.h : null,
      lastBackedUpVersion: raw.n ?? null,
      ...(raw.b === true ? { backupConfirmed: true } : {}),
    };
  }
  if (raw.v !== 1 || Array.isArray(raw.transactions) || typeof raw.address === "string") return input;
  return input;
}

class ByteWriter {
  private parts: number[] = [];

  u8(value: number) {
    this.parts.push(value & 255);
  }

  u16(value: number) {
    this.u8(value);
    this.u8(value >> 8);
  }

  u64(value: number) {
    let rest = BigInt(Math.trunc(value));
    for (let index = 0; index < 8; index += 1) {
      this.u8(Number(rest & 255n));
      rest >>= 8n;
    }
  }

  bytes(value: Uint8Array) {
    for (const byte of value) this.u8(byte);
  }

  str(value: string) {
    const bytes = textEncoder.encode(value);
    if (bytes.length > 255) fail("This pocket has too much history for a sync code. Export a .vpvault file instead.");
    this.u8(bytes.length);
    this.bytes(bytes);
  }

  finish() {
    return Uint8Array.from(this.parts);
  }
}

class ByteReader {
  private index = 0;

  constructor(private readonly bytes: Uint8Array) {}

  u8() {
    if (this.index >= this.bytes.length) fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
    const value = this.bytes[this.index];
    this.index += 1;
    return value;
  }

  u16() {
    return this.u8() | (this.u8() << 8);
  }

  u64() {
    let value = 0n;
    for (let index = 0; index < 8; index += 1) value |= BigInt(this.u8()) << BigInt(index * 8);
    const number = Number(value);
    if (!Number.isSafeInteger(number)) fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
    return number;
  }

  bytesOf(length: number) {
    if (this.index + length > this.bytes.length) fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
    const slice = this.bytes.subarray(this.index, this.index + length);
    this.index += length;
    return slice;
  }

  str() {
    return textDecoder.decode(this.bytesOf(this.u8()));
  }
}

const KIND_ORDER: ActivityKind[] = ["shield", "topup", "swap", "payout", "receive", "cash"];
const STATUS_ORDER = ["SUCCESS", "FAILED", "REFUNDED", "PROCESSING", "PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "CLAIMED", "CANCELLED", "CANCELED"];

function fixedHex(value: string, size: number, bare = false) {
  const prefixed = value.startsWith("0x") || value.startsWith("0X");
  const body = prefixed ? value.slice(2) : bare ? value : "";
  if (body.length !== size * 2 || !/^[0-9a-fA-F]+$/.test(body)) return null;
  const bytes = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) bytes[index] = Number.parseInt(body.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

function hexOf(bytes: Uint8Array) {
  return `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function writeHexOrString(writer: ByteWriter, value: string, size: number) {
  const raw = fixedHex(value, size);
  if (raw) {
    writer.u8(0);
    writer.bytes(raw);
    return;
  }
  writer.u8(1);
  writer.str(value);
}

function readHexOrString(reader: ByteReader, size: number) {
  const kind = reader.u8();
  if (kind === 0) return hexOf(reader.bytesOf(size));
  if (kind === 1) return reader.str();
  fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
}

function writeRecord(writer: ByteWriter, record: ActivityRecord, assetIndex: (value: string) => number) {
  writer.str(record.id);
  const kindIndex = KIND_ORDER.indexOf(record.kind);
  if (kindIndex >= 0) writer.u8(kindIndex);
  else {
    writer.u8(255);
    writer.str(record.kind);
  }
  const ms = Date.parse(record.createdAt);
  if (Number.isFinite(ms) && new Date(ms).toISOString() === record.createdAt) {
    writer.u8(0);
    writer.u64(ms);
  } else {
    writer.u8(1);
    writer.str(record.createdAt);
  }
  writer.str(record.amount);
  writer.str(record.symbol);
  writer.u8(assetIndex(record.assetId));
  writer.str(compactMemo(record.memo));
  let flags = 0;
  if (record.counterparty) flags |= 1;
  if (record.depositAddress) flags |= 2;
  if (record.txHash) flags |= 4;
  if (record.status) flags |= 8;
  if (record.privateKey) flags |= 16;
  writer.u8(flags);
  if (record.counterparty) writeHexOrString(writer, record.counterparty, 20);
  if (record.depositAddress) writeHexOrString(writer, record.depositAddress, 20);
  if (record.txHash) writeHexOrString(writer, record.txHash, 32);
  if (record.status) {
    const statusIndex = STATUS_ORDER.indexOf(record.status);
    if (statusIndex >= 0) writer.u8(statusIndex);
    else {
      writer.u8(255);
      writer.str(record.status);
    }
  }
  if (record.privateKey) writeHexOrString(writer, record.privateKey, 32);
}

function readRecord(reader: ByteReader, dict: string[]) {
  const id = reader.str();
  const kindCode = reader.u8();
  const kindName = kindCode === 255 ? reader.str() : KIND_ORDER[kindCode];
  if (!kindName || !KINDS.has(kindName as ActivityKind)) fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
  const kind = kindName as ActivityKind;
  const timeCode = reader.u8();
  const createdAt = timeCode === 0 ? new Date(reader.u64()).toISOString() : timeCode === 1 ? reader.str() : "";
  if (!createdAt) fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
  const amount = reader.str();
  const symbol = reader.str();
  const assetId = dict[reader.u8()];
  if (!assetId) fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
  const memo = reader.str();
  const flags = reader.u8();
  const record: ActivityRecord = { id, kind, createdAt, memo, amount, symbol, assetId };
  if (flags & 1) record.counterparty = readHexOrString(reader, 20);
  if (flags & 2) record.depositAddress = readHexOrString(reader, 20);
  if (flags & 4) record.txHash = readHexOrString(reader, 32);
  if (flags & 8) {
    const statusCode = reader.u8();
    record.status = statusCode === 255 ? reader.str() : STATUS_ORDER[statusCode];
    if (!record.status) fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
  }
  if (flags & 16) record.privateKey = readHexOrString(reader, 32);
  return record;
}

function packSyncBinary(payload: SyncPayloadV1) {
  const dict: string[] = [];
  const assetIndex = (value: string) => {
    const index = dict.indexOf(value);
    if (index >= 0) return index;
    if (dict.length >= 255) fail("This pocket has too much history for a sync code. Export a .vpvault file instead.");
    dict.push(value);
    return dict.length - 1;
  };
  for (const record of payload.transactions) assetIndex(record.assetId);
  for (const record of payload.links ?? []) assetIndex(record.assetId);
  const writer = new ByteWriter();
  writer.u8(3);
  const address = fixedHex(payload.address, 20);
  if (!address) fail("That sync code is not valid.");
  writer.bytes(address);
  writer.u64(payload.exportedAt);
  let header = 0;
  if (payload.name) header |= 1;
  if (payload.backupConfirmed) header |= 2;
  if (payload.lastBackedUpHash) header |= 4;
  if (payload.lastBackedUpVersion === 3) header |= 8;
  writer.u8(header);
  if (payload.name) writer.str(payload.name);
  if (payload.lastBackedUpHash) {
    const hash = fixedHex(payload.lastBackedUpHash, 32, true);
    if (!hash) fail("That sync code is not valid.");
    writer.bytes(hash);
  }
  writer.u8(dict.length);
  for (const asset of dict) writer.str(asset);
  writer.u16(payload.transactions.length);
  for (const record of payload.transactions) writeRecord(writer, record, assetIndex);
  writer.u16(payload.contacts.length);
  for (const contact of payload.contacts) {
    writer.str(contact.id);
    writer.str(contact.label);
    writeHexOrString(writer, contact.address, 20);
    writer.str(contact.chain);
    writer.str(contact.note);
  }
  const links = payload.links ?? [];
  writer.u16(links.length);
  for (const record of links) writeRecord(writer, record, assetIndex);
  return writer.finish();
}

function unpackSyncBinary(bytes: Uint8Array) {
  const reader = new ByteReader(bytes);
  if (reader.u8() !== 3) fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
  const address = hexOf(reader.bytesOf(20));
  const exportedAt = reader.u64();
  const header = reader.u8();
  const name = header & 1 ? reader.str() : undefined;
  const lastBackedUpHash = header & 4 ? hexOf(reader.bytesOf(32)).slice(2) : null;
  const lastBackedUpVersion = header & 8 ? 3 : null;
  const dict = Array.from({ length: reader.u8() }, () => reader.str());
  const transactions = Array.from({ length: reader.u16() }, () => readRecord(reader, dict));
  const contacts = Array.from({ length: reader.u16() }, () => ({
    id: reader.str(),
    label: reader.str(),
    address: readHexOrString(reader, 20),
    chain: reader.str(),
    note: reader.str(),
  }));
  const links = Array.from({ length: reader.u16() }, () => readRecord(reader, dict));
  return {
    v: 1 as const,
    address,
    exportedAt,
    transactions,
    contacts,
    ...(links.length ? { links } : {}),
    ...(name ? { name } : {}),
    lastBackedUpHash,
    lastBackedUpVersion,
    ...(header & 2 ? { backupConfirmed: true as const } : {}),
  };
}

export const SYNC_FRAME_LIMIT = FRAME_LIMIT;

export async function encodeSyncQr(payload: SyncPayloadV1, privateKeyHex: string) {
  const clean = sanitizeSyncPayload(payload);
  const secretHex = (privateKeyHex.startsWith("0x") || privateKeyHex.startsWith("0X") ? privateKeyHex.slice(2) : privateKeyHex).toLowerCase();
  if (containsKeyMaterial(clean, secretHex)) fail("Sync code refused to include key material.");
  const plain = packSyncBinary(clean);
  if (plain.byteLength > MAX_JSON) fail("This pocket has too much history for a sync code. Export a .vpvault file instead.");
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

function slimQuickRecord(record: ActivityRecord, mode: "rich" | "plain"): ActivityRecord {
  return {
    id: record.id,
    kind: record.kind,
    createdAt: record.createdAt,
    memo: mode === "plain" ? "" : compactMemo(record.memo).slice(0, 24),
    amount: record.amount,
    symbol: record.symbol,
    assetId: record.assetId,
    ...(mode === "rich" && record.status ? { status: record.status } : {}),
    ...(mode === "rich" && record.counterparty ? { counterparty: record.counterparty } : {}),
    ...(record.privateKey ? { privateKey: record.privateKey } : {}),
  };
}

function quickShell(payload: SyncPayloadV1, transactions: ActivityRecord[], links: ActivityRecord[]): SyncPayloadV1 {
  return {
    v: 1,
    address: payload.address,
    exportedAt: payload.exportedAt,
    transactions,
    contacts: payload.contacts,
    ...(links.length ? { links } : {}),
    ...(payload.name ? { name: payload.name } : {}),
    ...(payload.backupConfirmed ? { backupConfirmed: true } : {}),
  };
}

async function buildQuickSync(payload: SyncPayloadV1, privateKeyHex: string) {
  const txs = [...payload.transactions].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));
  const links = [...(payload.links ?? [])].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));
  const modes = [
    { party: true, plain: false },
    { party: false, plain: false },
    { party: false, plain: true },
  ] as const;
  for (let txCount = Math.min(5, txs.length); txCount >= 1; txCount -= 1) {
    for (const mode of modes) {
      const style = mode.plain ? "plain" : "rich";
      for (let linkCount = links.length; linkCount >= 0; linkCount -= 1) {
        const chosen = txs.slice(0, txCount).map((record) => {
          const slim = slimQuickRecord(record, style);
          if (!mode.party) delete slim.counterparty;
          return slim;
        });
        const frames = await encodeSyncQr(
          quickShell(payload, chosen, links.slice(0, linkCount).map((record) => slimQuickRecord(record, style))),
          privateKeyHex,
        );
        if (frames.length === 1 && frames[0].length <= SYNC_QUICK_LIMIT) return { frames, shown: txCount };
      }
    }
  }
  const frames = await encodeSyncQr(quickShell(payload, [], []), privateKeyHex);
  if (frames.length === 1 && frames[0].length <= SYNC_QUICK_LIMIT) return { frames, shown: 0 };
  return { frames: [] as string[], shown: 0 };
}

export async function planSyncQr(payload: SyncPayloadV1, privateKeyHex: string) {
  const full = await encodeSyncQr(payload, privateKeyHex);
  if (full.length === 1 && full[0].length <= SYNC_QUICK_LIMIT) {
    return { recent: full, full, shown: payload.transactions.length };
  }
  const quick = await buildQuickSync(payload, privateKeyHex);
  return {
    recent: quick.frames.length ? quick.frames : full.slice(0, 1),
    full,
    shown: quick.frames.length ? quick.shown : payload.transactions.length,
  };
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
  if (jsonBytes[0] === 3) parsed = unpackSyncBinary(jsonBytes);
  else {
    try {
      parsed = expandSyncPayload(JSON.parse(textDecoder.decode(jsonBytes)));
    } catch (reason) {
      if (reason instanceof SyncQrError) throw reason;
      fail("That sync code could not be opened. Both devices need the same unlocked pocket.");
    }
  }
  const payload = sanitizeSyncPayload(parsed);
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
