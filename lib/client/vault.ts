import type { ActivityRecord, ContactRecord } from "@/lib/types";
import { humanActivityAmount } from "@/lib/client/pocket";
import { assertPocketPassphrase } from "@/lib/client/passphrase";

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
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 150000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(payload))),
  );
  return { v: 1, kdf: "PBKDF2-SHA-256", iterations: 150000, salt: bytesToB64(salt), iv: bytesToB64(iv), cipher: bytesToB64(cipher) };
}

export async function importVault(signature: Uint8Array, address: string, file: { salt: string; iv: string; cipher: string }, passphrase: string) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: b64ToBytes(file.salt), iterations: 150000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(file.iv) }, key, b64ToBytes(file.cipher));
  const payload = JSON.parse(new TextDecoder().decode(plain)) as {
    activity?: ActivityRecord[];
    contacts?: ContactRecord[];
    links?: ActivityRecord[];
  };
  for (const record of payload.activity ?? []) await saveActivity(signature, address, record);
  for (const contact of payload.contacts ?? []) await saveContact(signature, address, contact);
  for (const link of payload.links ?? []) await saveCashLink(signature, address, link);
}
