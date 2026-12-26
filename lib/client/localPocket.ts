import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { openVaultDb, saveActivity, saveCashLink } from "@/lib/client/vault";
import { readUnlockSignature } from "@/lib/client/session";
import { assertPocketPassphrase } from "@/lib/client/passphrase";
import { isPocketEnvelope, openVault, sealVault, validatePocketPayload, type VaultEnvelope } from "@/lib/client/vaultFile";
import { mergeActivity, mergeContacts, pocketStateHash } from "@/lib/client/pocketSync";
import { sealHandoff } from "@/lib/client/handoff";
import { nextBackupMeta, sanitizeSyncPayload, type SyncApplyCounts, type SyncPayloadV1 } from "@/lib/client/syncQr";
import type { ActivityRecord, ContactRecord } from "@/lib/types";

export const LOCAL_ITERATIONS = 600_000;
const LOCK_PREF_KEY = "velope.autoLockMinutes";
const ROW_ID = "local";

export type AutoLockMinutes = 5 | 15 | 30;

let lastActivityAt = 0;
let lastBumpAt = 0;
let autoLockNotice = "";

export class VaultVersionError extends Error {
  readonly version = 1;
}

type Plain = {
  privateKeyHex: `0x${string}`;
  address: `0x${string}`;
  createdAt: string;
  backupConfirmed: boolean;
  backupDirty: boolean;
  contacts: ContactRecord[];
  activity: ActivityRecord[];
  links: ActivityRecord[];
  name?: string;
};

type Secret = Plain & {
  key: CryptoKey;
  salt: Uint8Array;
  stateHash?: string;
  lastBackedUpHash?: string;
  lastBackedUpVersion?: 3;
};

type RowMeta = {
  stateHash?: string;
  lastBackedUpHash?: string;
  lastBackedUpVersion?: 3;
};

export type LocalSnapshot = {
  unlocked: boolean;
  address: `0x${string}` | null;
  savedAddress: `0x${string}` | null;
  saved: boolean;
  backupConfirmed: boolean;
  backupDirty: boolean;
  busy: boolean;
  ready: boolean;
  name: string | null;
};

export type LocalVaultFile = {
  v: 2;
  kdf: "PBKDF2-SHA-256";
  iterations: number;
  salt: string;
  iv: string;
  cipher: string;
  address?: string;
  formatVersion?: 3;
  stateHash?: string;
  lastBackedUpHash?: string;
  lastBackedUpVersion?: 3;
};

const SERVER_SNAPSHOT: LocalSnapshot = {
  unlocked: false,
  address: null,
  savedAddress: null,
  saved: false,
  backupConfirmed: false,
  backupDirty: false,
  busy: false,
  ready: false,
  name: null,
};

let secret: Secret | null = null;
let busy = false;
let paused = 0;
let bound = false;
let saved = false;
let savedAddress: `0x${string}` | null = null;
let metaReady = false;
let snapshot: LocalSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();

function bytesToB64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function b64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function saltBuffer(salt: Uint8Array) {
  return salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer;
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBuffer(salt), iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function publish() {
  const next: LocalSnapshot = secret
    ? {
        unlocked: true,
        address: secret.address,
        savedAddress: secret.address,
        saved: true,
        backupConfirmed: secret.backupConfirmed,
        backupDirty: secret.backupDirty,
        busy,
        ready: metaReady,
        name: secret.name || null,
      }
    : {
        unlocked: false,
        address: null,
        savedAddress,
        saved,
        backupConfirmed: false,
        backupDirty: false,
        busy,
        ready: metaReady,
        name: null,
      };
  if (
    snapshot.unlocked === next.unlocked &&
    snapshot.address === next.address &&
    snapshot.savedAddress === next.savedAddress &&
    snapshot.saved === next.saved &&
    snapshot.backupConfirmed === next.backupConfirmed &&
    snapshot.backupDirty === next.backupDirty &&
    snapshot.busy === next.busy &&
    snapshot.ready === next.ready &&
    snapshot.name === next.name
  ) {
    return;
  }
  snapshot = next;
  listeners.forEach((listener) => listener());
}

async function withBusy<T>(action: () => Promise<T>) {
  busy = true;
  publish();
  try {
    return await action();
  } finally {
    busy = false;
    publish();
  }
}

function armIdle() {
  lastActivityAt = Date.now();
  lastBumpAt = lastActivityAt;
}

function noteActivity() {
  const now = Date.now();
  if (now - lastBumpAt < 2000) return;
  lastBumpAt = now;
  lastActivityAt = now;
}

export function readAutoLockMinutes(): AutoLockMinutes {
  if (typeof window === "undefined") return 15;
  try {
    const raw = Number(window.localStorage.getItem(LOCK_PREF_KEY));
    if (raw === 5 || raw === 15 || raw === 30) return raw;
  } catch {
    // Preference stays at the default when storage is blocked.
  }
  return 15;
}

export function writeAutoLockMinutes(minutes: AutoLockMinutes) {
  window.localStorage.setItem(LOCK_PREF_KEY, String(minutes));
}

export function peekAutoLockNotice() {
  return autoLockNotice;
}

function idleDue() {
  if (!secret || paused > 0 || !lastActivityAt) return false;
  return Date.now() - lastActivityAt >= readAutoLockMinutes() * 60_000;
}

function checkIdle() {
  if (!idleDue()) return;
  autoLockNotice = "Locked automatically after inactivity";
  lockLocalPocket(true);
}

function bindIdle() {
  if (bound || typeof window === "undefined") return;
  bound = true;
  window.addEventListener("pointerdown", noteActivity, { passive: true });
  window.addEventListener("keydown", noteActivity);
  window.addEventListener("touchstart", noteActivity, { passive: true });
  window.addEventListener("scroll", noteActivity, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkIdle();
  });
  window.addEventListener("focus", () => checkIdle());
  window.addEventListener("pageshow", () => checkIdle());
  window.setInterval(checkIdle, 10_000);
  window.addEventListener("pagehide", () => lockLocalPocket());
}

export function pauseAutoLock() {
  paused += 1;
}

export function resumeAutoLock() {
  paused = Math.max(0, paused - 1);
  if (paused === 0) armIdle();
}

export function subscribeLocal(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLocalSnapshot() {
  return snapshot;
}

export function getLocalServerSnapshot() {
  return SERVER_SNAPSHOT;
}

export function peekLocalAddress() {
  return secret?.address ?? null;
}

export function peekLocalKey() {
  return secret?.privateKeyHex ?? null;
}

export function normalizePocketName(value: string) {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  if (trimmed.length > 24) throw new Error("Pocket name must be 24 characters or fewer.");
  for (let index = 0; index < trimmed.length; index += 1) {
    if (trimmed.charCodeAt(index) < 32) throw new Error("Pocket name has unsupported characters.");
  }
  return trimmed;
}

export function peekLocalName() {
  return secret?.name ?? "";
}

async function encryptPlain(key: CryptoKey, plain: Plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(plain))),
  );
  return { iv: bytesToB64(iv), cipher: bytesToB64(cipher) };
}

async function decryptPlain(key: CryptoKey, iv: string, cipher: string) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(iv) }, key, b64ToBytes(cipher));
  return JSON.parse(new TextDecoder().decode(plain)) as Plain;
}

function plainOf(value: Secret): Plain {
  return {
    privateKeyHex: value.privateKeyHex,
    address: value.address,
    createdAt: value.createdAt,
    backupConfirmed: value.backupConfirmed,
    backupDirty: value.backupDirty,
    contacts: value.contacts,
    activity: value.activity,
    links: value.links,
    ...(value.name ? { name: value.name } : {}),
  };
}

function adopt(plain: Plain, key: CryptoKey, salt: Uint8Array, meta?: RowMeta) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(plain.privateKeyHex)) throw new Error("This backup does not contain a pocket key.");
  autoLockNotice = "";
  const address = privateKeyToAccount(plain.privateKeyHex).address;
  if (address.toLowerCase() !== plain.address.toLowerCase()) throw new Error("The pocket key does not match the saved address.");
  secret = {
    ...plain,
    privateKeyHex: plain.privateKeyHex,
    address,
    key,
    salt,
    contacts: plain.contacts ?? [],
    activity: plain.activity ?? [],
    links: plain.links ?? [],
    backupConfirmed: plain.backupConfirmed === true,
    backupDirty: plain.backupDirty === true,
    stateHash: meta?.stateHash,
    lastBackedUpHash: meta?.lastBackedUpHash,
    lastBackedUpVersion: meta?.lastBackedUpVersion,
  };
  saved = true;
  savedAddress = address;
  bindIdle();
  armIdle();
  publish();
}

function rowMeta(current: Secret): Pick<LocalVaultFile, "formatVersion" | "stateHash" | "lastBackedUpHash" | "lastBackedUpVersion"> {
  return {
    formatVersion: 3,
    ...(current.stateHash ? { stateHash: current.stateHash } : {}),
    ...(current.lastBackedUpHash ? { lastBackedUpHash: current.lastBackedUpHash } : {}),
    ...(current.lastBackedUpVersion ? { lastBackedUpVersion: current.lastBackedUpVersion } : {}),
  };
}

async function readRow() {
  const db = await openVaultDb();
  const row = await new Promise<LocalVaultFile | undefined>((resolve, reject) => {
    const tx = db.transaction("pocket", "readonly");
    const request = tx.objectStore("pocket").get(ROW_ID);
    request.onsuccess = () => resolve(request.result as LocalVaultFile | undefined);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return row;
}

async function writeRow(row: LocalVaultFile) {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("pocket", "readwrite");
    tx.objectStore("pocket").put({ ...row, id: ROW_ID });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function writeSecret() {
  if (!secret) return;
  const packed = await encryptPlain(secret.key, plainOf(secret));
  saved = true;
  savedAddress = secret.address;
  await writeRow({
    v: 2,
    kdf: "PBKDF2-SHA-256",
    iterations: LOCAL_ITERATIONS,
    salt: bytesToB64(secret.salt),
    iv: packed.iv,
    cipher: packed.cipher,
    address: secret.address,
    ...rowMeta(secret),
  });
}

async function refreshBackupHash() {
  if (!secret) return;
  secret.stateHash = await pocketStateHash(plainOf(secret));
  if (secret.lastBackedUpHash && secret.backupConfirmed) {
    secret.backupDirty = secret.stateHash !== secret.lastBackedUpHash;
  }
  await writeSecret();
  publish();
}

function metaFromRow(row: LocalVaultFile | undefined): RowMeta {
  return {
    stateHash: row?.stateHash,
    lastBackedUpHash: row?.lastBackedUpHash,
    lastBackedUpVersion: row?.lastBackedUpVersion,
  };
}

async function localPlainFor(address: string, passphrase: string) {
  if (secret && secret.address.toLowerCase() === address.toLowerCase()) return plainOf(secret);
  const row = await readRow();
  if (!row || row.v !== 2 || row.address?.toLowerCase() !== address.toLowerCase()) return null;
  try {
    const salt = b64ToBytes(row.salt);
    const key = await deriveKey(passphrase, salt, row.iterations || LOCAL_ITERATIONS);
    const plain = await decryptPlain(key, row.iv, row.cipher);
    if (plain.address.toLowerCase() !== address.toLowerCase()) return null;
    return {
      ...plain,
      contacts: plain.contacts ?? [],
      activity: plain.activity ?? [],
      links: plain.links ?? [],
      backupConfirmed: plain.backupConfirmed === true,
      backupDirty: plain.backupDirty === true,
    };
  } catch {
    return null;
  }
}

export async function hydrateLocalMeta() {
  try {
    const row = await readRow();
    saved = Boolean(row?.v === 2 && row.cipher && row.salt && row.iv);
    savedAddress = saved && row?.address && /^0x[0-9a-fA-F]{40}$/.test(row.address) ? (row.address as `0x${string}`) : null;
  } catch {
    saved = false;
    savedAddress = null;
  } finally {
    metaReady = true;
    publish();
  }
}

async function askPersist() {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {
    // Persistence is best-effort. The .vpvault file is the copy that moves.
  }
}

export function lockLocalPocket(automatic = false) {
  secret = null;
  if (!automatic) autoLockNotice = "";
  publish();
}

export async function createLocalPocket(passphrase: string, pocketName = "") {
  assertPocketPassphrase(passphrase);
  const name = normalizePocketName(pocketName);
  return withBusy(async () => {
    const privateKeyHex = generatePrivateKey();
    const account = privateKeyToAccount(privateKeyHex);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(passphrase, salt, LOCAL_ITERATIONS);
    adopt(
      {
        privateKeyHex,
        address: account.address,
        createdAt: new Date().toISOString(),
        backupConfirmed: false,
        backupDirty: true,
        contacts: [],
        activity: [],
        links: [],
        ...(name ? { name } : {}),
      },
      key,
      salt,
    );
    await refreshBackupHash();
    await askPersist();
  });
}

export async function unlockLocalPocket(passphrase: string) {
  return withBusy(async () => {
    const row = await readRow();
    if (!row || row.v !== 2) throw new Error("No private pocket is saved on this device.");
    const salt = b64ToBytes(row.salt);
    const key = await deriveKey(passphrase, salt, row.iterations || LOCAL_ITERATIONS);
    let plain: Plain;
    try {
      plain = await decryptPlain(key, row.iv, row.cipher);
    } catch {
      throw new Error("That passphrase did not open this pocket.");
    }
    adopt(plain, key, salt, metaFromRow(row));
    await refreshBackupHash();
  });
}

export async function importLocalVault(file: VaultEnvelope, passphrase: string) {
  if (!isPocketEnvelope(file)) throw new VaultVersionError("This file has history only. Connect a wallet, then import it from Activity.");
  return withBusy(async () => {
    const opened = await openVault(file, passphrase);
    const incoming = validatePocketPayload(opened.payload);
    const local = await localPlainFor(incoming.address, passphrase);
    const activity = mergeActivity(local?.activity ?? [], incoming.activity);
    const links = mergeActivity(local?.links ?? [], incoming.links);
    const contacts = mergeContacts(local?.contacts ?? [], incoming.contacts);
    const localOnly = Boolean(local) && (activity.localOnly || links.localOnly || contacts.localOnly);
    const name = incoming.name || local?.name;
    const next: Plain = {
      privateKeyHex: incoming.privateKeyHex,
      address: incoming.address,
      createdAt: local?.createdAt && Date.parse(local.createdAt) <= Date.parse(incoming.createdAt) ? local.createdAt : incoming.createdAt,
      contacts: contacts.merged,
      activity: activity.merged,
      links: links.merged,
      backupConfirmed: true,
      backupDirty: localOnly,
      ...(name ? { name } : {}),
    };
    const hash = await pocketStateHash(next);
    const upToDate = !localOnly;
    const packed = await encryptPlain(opened.key, next);
    await writeRow({
      v: 2,
      kdf: "PBKDF2-SHA-256",
      iterations: LOCAL_ITERATIONS,
      salt: bytesToB64(opened.salt),
      iv: packed.iv,
      cipher: packed.cipher,
      address: next.address,
      formatVersion: 3,
      stateHash: hash,
      ...(upToDate ? { lastBackedUpHash: hash } : {}),
      ...(upToDate && file.v === 3 ? { lastBackedUpVersion: 3 as const } : {}),
    });
    adopt(next, opened.key, opened.salt, {
      stateHash: hash,
      ...(upToDate ? { lastBackedUpHash: hash } : {}),
      ...(upToDate && file.v === 3 ? { lastBackedUpVersion: 3 as const } : {}),
    });
    await askPersist();
  });
}

export function createSyncPayload(): SyncPayloadV1 {
  if (!secret) throw new Error("Unlock the private pocket first.");
  return sanitizeSyncPayload({
    v: 1,
    address: secret.address,
    exportedAt: Date.now(),
    transactions: secret.activity,
    links: secret.links,
    contacts: secret.contacts,
    lastBackedUpHash: secret.lastBackedUpHash ?? null,
    lastBackedUpVersion: secret.lastBackedUpVersion ?? null,
    backupConfirmed: secret.backupConfirmed,
    ...(secret.name ? { name: secret.name } : {}),
  });
}

export async function applyLocalSync(payload: SyncPayloadV1): Promise<SyncApplyCounts> {
  return withBusy(async () => {
    const current = secret;
    if (!current) throw new Error("Unlock the private pocket first.");
    const clean = sanitizeSyncPayload(payload);
    if (clean.address !== current.address.toLowerCase()) throw new Error("This sync code is for a different pocket.");
    const beforeTx = new Set(current.activity.map((item) => item.id));
    const beforeLinks = new Set(current.links.map((item) => item.id));
    const beforeContacts = new Set(current.contacts.map((item) => item.id));
    const activity = mergeActivity(current.activity, clean.transactions);
    const links = mergeActivity(current.links, clean.links ?? []);
    const contacts = mergeContacts(current.contacts, clean.contacts);
    current.activity = activity.merged;
    current.links = links.merged;
    current.contacts = contacts.merged;
    if (clean.name) current.name = clean.name;
    const hash = await pocketStateHash(plainOf(current));
    const meta = nextBackupMeta(current, clean, hash);
    current.stateHash = hash;
    const heardBackup = clean.backupConfirmed === true || clean.lastBackedUpVersion != null;
    current.backupConfirmed = meta.backupConfirmed || heardBackup;
    current.backupDirty = meta.backupDirty;
    if (meta.lastBackedUpHash) current.lastBackedUpHash = meta.lastBackedUpHash;
    else if (heardBackup && clean.lastBackedUpHash) current.lastBackedUpHash = clean.lastBackedUpHash;
    else delete current.lastBackedUpHash;
    if (meta.lastBackedUpVersion === 3 || (heardBackup && clean.lastBackedUpVersion === 3)) current.lastBackedUpVersion = 3;
    else delete current.lastBackedUpVersion;
    if (current.backupConfirmed) {
      current.backupDirty = !(current.lastBackedUpHash && current.lastBackedUpHash === hash);
    }
    await writeSecret();
    publish();
    const addedTransactions = current.activity.filter((item) => !beforeTx.has(item.id));
    const addedIds = new Set(addedTransactions.map((item) => item.id));
    return {
      transactions: current.activity.length,
      contacts: current.contacts.length,
      addedTransactions: addedTransactions.length,
      addedLinks: current.links.filter((item) => !beforeLinks.has(item.id) && !addedIds.has(item.id)).length,
      addedContacts: current.contacts.filter((item) => !beforeContacts.has(item.id)).length,
    };
  });
}

export async function renameLocalPocket(pocketName: string) {
  if (!secret) throw new Error("Unlock the private pocket first.");
  const name = normalizePocketName(pocketName);
  return withBusy(async () => {
    if (!secret) return;
    if (name) secret.name = name;
    else delete secret.name;
    await refreshBackupHash();
  });
}

export async function exportLocalVault(confirmBackup = false) {
  if (!secret) throw new Error("Unlock the private pocket first.");
  if (confirmBackup) secret.backupConfirmed = true;
  const exported: Plain = { ...plainOf(secret), backupDirty: false, ...(confirmBackup ? { backupConfirmed: true } : {}) };
  const hash = await pocketStateHash(exported);
  secret.backupDirty = false;
  secret.stateHash = hash;
  secret.lastBackedUpHash = hash;
  secret.lastBackedUpVersion = 3;
  await writeSecret();
  publish();
  return sealVault(
    secret.key,
    "pocket",
    { ...exported, formatVersion: 3 as const, stateHash: hash },
    secret.salt,
    LOCAL_ITERATIONS,
  );
}

export async function confirmLocalBackup() {
  if (!secret) throw new Error("Unlock the private pocket first.");
  const hash = await pocketStateHash(plainOf(secret));
  secret.backupConfirmed = true;
  secret.backupDirty = false;
  secret.stateHash = hash;
  secret.lastBackedUpHash = hash;
  secret.lastBackedUpVersion = 3;
  await writeSecret();
  publish();
}

export async function createHandoffPayload(passphrase: string) {
  if (!secret) throw new Error("Unlock the private pocket first.");
  const row = await readRow();
  if (!row || row.v !== 2) throw new Error("No private pocket is saved on this device.");
  const salt = b64ToBytes(row.salt);
  const key = await deriveKey(passphrase, salt, row.iterations || LOCAL_ITERATIONS);
  let plain: Plain;
  try {
    plain = await decryptPlain(key, row.iv, row.cipher);
  } catch {
    throw new Error("That passphrase did not open this pocket.");
  }
  if (plain.privateKeyHex.toLowerCase() !== secret.privateKeyHex.toLowerCase()) {
    throw new Error("That passphrase did not open this pocket.");
  }
  return sealHandoff(secret.privateKeyHex, secret.name ?? plain.name ?? "", passphrase);
}

export async function installHandoffPocket(input: { privateKeyHex: `0x${string}`; name: string; passphrase: string }) {
  assertPocketPassphrase(input.passphrase);
  const name = normalizePocketName(input.name);
  return withBusy(async () => {
    const account = privateKeyToAccount(input.privateKeyHex);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(input.passphrase, salt, LOCAL_ITERATIONS);
    const plain: Plain = {
      privateKeyHex: input.privateKeyHex,
      address: account.address,
      createdAt: new Date().toISOString(),
      backupConfirmed: false,
      backupDirty: true,
      contacts: [],
      activity: [],
      links: [],
      ...(name ? { name } : {}),
    };
    const packed = await encryptPlain(key, plain);
    await writeRow({
      v: 2,
      kdf: "PBKDF2-SHA-256",
      iterations: LOCAL_ITERATIONS,
      salt: bytesToB64(salt),
      iv: packed.iv,
      cipher: packed.cipher,
      address: account.address,
      formatVersion: 3,
    });
    adopt(plain, key, salt);
    await askPersist();
  });
}

async function mutate(update: (current: Secret) => void) {
  if (!secret) throw new Error("Unlock the private pocket first.");
  update(secret);
  secret.stateHash = await pocketStateHash(plainOf(secret));
  secret.backupDirty = !(secret.backupConfirmed && secret.lastBackedUpHash && secret.stateHash === secret.lastBackedUpHash);
  await writeSecret();
  armIdle();
  publish();
}

export async function saveLocalActivity(record: ActivityRecord) {
  await mutate((current) => {
    const index = current.activity.findIndex((item) => item.id === record.id);
    if (index >= 0) current.activity[index] = record;
    else current.activity.unshift(record);
  });
}

export async function saveLocalLink(record: ActivityRecord) {
  await mutate((current) => {
    const index = current.links.findIndex((item) => item.id === record.id);
    if (index >= 0) current.links[index] = record;
    else current.links.unshift(record);
  });
}

export async function saveLocalContact(record: ContactRecord) {
  await mutate((current) => {
    const index = current.contacts.findIndex((item) => item.id === record.id);
    if (index >= 0) current.contacts[index] = record;
    else current.contacts.unshift(record);
  });
}

export function listLocalActivity() {
  return secret ? [...secret.activity] : [];
}

export function listLocalLinks() {
  return secret ? [...secret.links] : [];
}

export function listLocalContacts() {
  return secret ? [...secret.contacts] : [];
}

export async function signLocalMessage(message: string) {
  if (!secret) throw new Error("Unlock the private pocket first.");
  armIdle();
  const account = privateKeyToAccount(secret.privateKeyHex);
  return account.signMessage({ message });
}

export async function saveActiveRecord(mode: "local" | "external", address: string, record: ActivityRecord) {
  if (mode === "local") {
    await saveLocalActivity(record);
    if (record.privateKey) await saveLocalLink(record);
    return;
  }
  const signature = readUnlockSignature();
  if (!signature) return;
  await saveActivity(signature, address, record);
  if (record.privateKey) await saveCashLink(signature, address, record);
}
