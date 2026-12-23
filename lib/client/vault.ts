import type { ActivityRecord, ContactRecord } from "@/lib/types";
import { mergeActivity, mergeContacts } from "@/lib/client/pocketSync";
import { humanActivityAmount } from "@/lib/client/pocket";
import { assertPocketPassphrase } from "@/lib/client/passphrase";
import {
  deriveVaultKey,
  isHistoryEnvelope,
  openVault,
  sealVault,
  validateHistoryPayload,
  VAULT_ITERATIONS,
  type VaultEnvelope,
} from "@/lib/client/vaultFile";

const DB_NAME = "velope";
const ACTIVITY = "activity";
const CONTACTS = "contacts";
const LINKS = "links";

const POCKET = "pocket";

export function openVaultDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ACTIVITY)) db.createObjectStore(ACTIVITY, { keyPath: "id" });
      if (!db.objectStoreNames.contains(CONTACTS)) db.createObjectStore(CONTACTS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(LINKS)) db.createObjectStore(LINKS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(POCKET)) db.createObjectStore(POCKET, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDb() {
  return openVaultDb();
}

async function aesKey(signature: Uint8Array, address: string) {
  const copy = signature.buffer.slice(signature.byteOffset, signature.byteOffset + signature.byteLength) as ArrayBuffer;
  const material = await crypto.subtle.importKey("raw", copy, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(address.toLowerCase()),
      info: new TextEncoder().encode("velope-activity-v1"),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptBlob(key: CryptoKey, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value))),
  );
  return { iv: bytesToB64(iv), cipher: bytesToB64(cipher) };
}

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

function storedRecord(record: ActivityRecord): ActivityRecord {
  if (record.kind !== "cash") return record;
  const amount = humanActivityAmount(record.amount);
  return amount === record.amount ? record : { ...record, amount };
}

export async function saveActivity(
  signature: Uint8Array,
  address: string,
  record: ActivityRecord,
) {
  const stored = storedRecord(record);
  const key = await aesKey(signature, address);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(stored));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded));
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ACTIVITY, "readwrite");
    tx.objectStore(ACTIVITY).put({ id: stored.id, iv: bytesToB64(iv), cipher: bytesToB64(cipher) });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listActivity(signature: Uint8Array, address: string) {
  const key = await aesKey(signature, address);
  const db = await openDb();
  const rows = await new Promise<Array<{ id: string; iv: string; cipher: string }>>((resolve, reject) => {
    const tx = db.transaction(ACTIVITY, "readonly");
    const request = tx.objectStore(ACTIVITY).getAll();
    request.onsuccess = () => resolve(request.result as Array<{ id: string; iv: string; cipher: string }>);
    request.onerror = () => reject(request.error);
  });
  db.close();
  const records: ActivityRecord[] = [];
  for (const row of rows) {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: b64ToBytes(row.iv) },
        key,
        b64ToBytes(row.cipher),
      );
      records.push(JSON.parse(new TextDecoder().decode(plain)) as ActivityRecord);
    } catch {
      // A different wallet signature cannot open this ciphertext.
    }
  }
  return records.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

async function putSecret(store: string, signature: Uint8Array, address: string, id: string, value: unknown) {
  const key = await aesKey(signature, address);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value))),
  );
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put({ id, iv: bytesToB64(iv), cipher: bytesToB64(cipher) });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function listSecret<T>(store: string, signature: Uint8Array, address: string) {
  const key = await aesKey(signature, address);
  const db = await openDb();
  const rows = await new Promise<Array<{ id: string; iv: string; cipher: string }>>((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const request = tx.objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result as Array<{ id: string; iv: string; cipher: string }>);
    request.onerror = () => reject(request.error);
  });
  db.close();
  const records: T[] = [];
  for (const row of rows) {
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(row.iv) }, key, b64ToBytes(row.cipher));
      records.push(JSON.parse(new TextDecoder().decode(plain)) as T);
    } catch {
      // A different wallet signature cannot open this ciphertext.
    }
  }
  return records;
}

export function saveContact(signature: Uint8Array, address: string, contact: ContactRecord) {
  return putSecret(CONTACTS, signature, address, contact.id, contact);
}

export function listContacts(signature: Uint8Array, address: string) {
  return listSecret<ContactRecord>(CONTACTS, signature, address);
}

export function saveCashLink(signature: Uint8Array, address: string, record: ActivityRecord) {
  const stored = storedRecord(record);
  return putSecret(LINKS, signature, address, stored.id, stored);
}

export function listCashLinks(signature: Uint8Array, address: string) {
  return listSecret<ActivityRecord>(LINKS, signature, address);
}

export async function exportVault(signature: Uint8Array, address: string, passphrase: string) {
  assertPocketPassphrase(passphrase);
  const payload = {
    activity: await listActivity(signature, address),
    contacts: await listContacts(signature, address),
    links: await listCashLinks(signature, address),
  };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveVaultKey(passphrase, salt, VAULT_ITERATIONS);
  return sealVault(key, "history", payload, salt, VAULT_ITERATIONS);
}

export async function importVault(signature: Uint8Array, address: string, file: VaultEnvelope, passphrase: string) {
  if (!isHistoryEnvelope(file)) {
    throw new Error("This file is a private pocket. Unlock it from Private pocket, not the connected-wallet backup.");
  }
  const opened = await openVault(file, passphrase);
  const payload = validateHistoryPayload(opened.payload);
  const activity = mergeActivity(await listActivity(signature, address), payload.activity).merged;
  const contacts = mergeContacts(await listContacts(signature, address), payload.contacts).merged;
  const links = mergeActivity(await listCashLinks(signature, address), payload.links).merged;
  const key = await aesKey(signature, address);
  const activityRows = await Promise.all(activity.map(async (record) => {
    const stored = storedRecord(record);
    return { id: stored.id, ...(await encryptBlob(key, stored)) };
  }));
  const contactRows = await Promise.all(contacts.map(async (contact) => ({ id: contact.id, ...(await encryptBlob(key, contact)) })));
  const linkRows = await Promise.all(links.map(async (record) => {
    const stored = storedRecord(record);
    return { id: stored.id, ...(await encryptBlob(key, stored)) };
  }));
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([ACTIVITY, CONTACTS, LINKS], "readwrite");
      let settled = false;
      const fail = () => {
        if (settled) return;
        settled = true;
        reject(tx.error ?? new Error("The vault import could not be saved."));
      };
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      tx.onerror = fail;
      tx.onabort = fail;
      const activityStore = tx.objectStore(ACTIVITY);
      const contactStore = tx.objectStore(CONTACTS);
      const linkStore = tx.objectStore(LINKS);
      for (const row of activityRows) activityStore.put(row);
      for (const row of contactRows) contactStore.put(row);
      for (const row of linkRows) linkStore.put(row);
    });
  } finally {
    db.close();
  }
}
