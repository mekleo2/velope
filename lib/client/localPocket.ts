import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { openVaultDb, saveActivity, saveCashLink } from "@/lib/client/vault";
import { readUnlockSignature } from "@/lib/client/session";
import { assertPocketPassphrase } from "@/lib/client/passphrase";
import type { ActivityRecord, ContactRecord } from "@/lib/types";

export const LOCAL_ITERATIONS = 600_000;
const IDLE_MS = 15 * 60 * 1000;
const ROW_ID = "local";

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
};

type Secret = Plain & { key: CryptoKey; salt: Uint8Array };

export type LocalSnapshot = {
  unlocked: boolean;
  address: `0x${string}` | null;
  savedAddress: `0x${string}` | null;
  saved: boolean;
  backupConfirmed: boolean;
  backupDirty: boolean;
  busy: boolean;
  ready: boolean;
};

export type LocalVaultFile = {
  v: 2;
  kdf: "PBKDF2-SHA-256";
  iterations: number;
  salt: string;
  iv: string;
  cipher: string;
  address?: string;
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
};

let secret: Secret | null = null;
let busy = false;
let paused = 0;
let timer = 0;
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
      };
  if (
    snapshot.unlocked === next.unlocked &&
    snapshot.address === next.address &&
    snapshot.savedAddress === next.savedAddress &&
    snapshot.saved === next.saved &&
    snapshot.backupConfirmed === next.backupConfirmed &&
    snapshot.backupDirty === next.backupDirty &&
    snapshot.busy === next.busy &&
    snapshot.ready === next.ready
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
  window.clearTimeout(timer);
  if (!secret || paused > 0) return;
  timer = window.setTimeout(() => lockLocalPocket(), IDLE_MS);
}

function bindIdle() {
  if (bound || typeof window === "undefined") return;
  bound = true;
  const bump = () => armIdle();
  window.addEventListener("pointerdown", bump);
  window.addEventListener("keydown", bump);
  window.addEventListener("pagehide", () => lockLocalPocket());
}

export function pauseAutoLock() {
  paused += 1;
  window.clearTimeout(timer);
}

export function resumeAutoLock() {
  paused = Math.max(0, paused - 1);
  armIdle();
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
  };
}

function adopt(plain: Plain, key: CryptoKey, salt: Uint8Array) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(plain.privateKeyHex)) throw new Error("This backup does not contain a pocket key.");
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
  };
  saved = true;
  savedAddress = address;
  bindIdle();
  armIdle();
  publish();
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
  });
}

async function persistPublicAddress(address: `0x${string}`) {
  saved = true;
  savedAddress = address;
  const row = await readRow();
  if (!row || row.address === address) return;
  await writeRow({
    v: row.v,
    kdf: row.kdf,
    iterations: row.iterations,
    salt: row.salt,
    iv: row.iv,
    cipher: row.cipher,
    address,
  });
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

export function lockLocalPocket() {
  secret = null;
  window.clearTimeout(timer);
  publish();
}

export async function createLocalPocket(passphrase: string) {
  assertPocketPassphrase(passphrase);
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
      },
      key,
      salt,
    );
    await writeSecret();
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
    adopt(plain, key, salt);
    if (secret) await persistPublicAddress(secret.address);
  });
}

export async function importLocalVault(file: { v?: number; iterations?: number; salt?: string; iv?: string; cipher?: string }, passphrase: string) {
  if (file.v !== 2) throw new VaultVersionError("This file has history only. Connect a wallet, then import it from Activity.");
  if (file.iterations !== LOCAL_ITERATIONS || !file.salt || !file.iv || !file.cipher) {
    throw new Error("This .vpvault file is not a private-pocket backup.");
  }
  return withBusy(async () => {
    const salt = b64ToBytes(file.salt as string);
    const key = await deriveKey(passphrase, salt, LOCAL_ITERATIONS);
    let plain: Plain;
    try {
      plain = await decryptPlain(key, file.iv as string, file.cipher as string);
    } catch {
      throw new Error("That passphrase did not open this pocket.");
    }
    adopt({ ...plain, backupDirty: false }, key, salt);
    await writeSecret();
    await askPersist();
  });
}

export async function exportLocalVault() {
  if (!secret) throw new Error("Unlock the private pocket first.");
  secret.backupDirty = false;
  await writeSecret();
  publish();
  const row = await readRow();
  if (!row) throw new Error("The private pocket backup could not be read.");
  return {
    v: 2 as const,
    kdf: "PBKDF2-SHA-256" as const,
    iterations: LOCAL_ITERATIONS,
    salt: row.salt,
    iv: row.iv,
    cipher: row.cipher,
  };
}

export async function confirmLocalBackup() {
  if (!secret) throw new Error("Unlock the private pocket first.");
  secret.backupConfirmed = true;
  secret.backupDirty = false;
  await writeSecret();
  publish();
}

async function mutate(update: (current: Secret) => void) {
  if (!secret) throw new Error("Unlock the private pocket first.");
  update(secret);
  secret.backupDirty = true;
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
