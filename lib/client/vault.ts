import type { ActivityRecord } from "@/lib/types";

const DB_NAME = "velope";
const STORE = "activity";

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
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

export async function saveActivity(
  signature: Uint8Array,
  address: string,
  record: ActivityRecord,
) {
  const key = await aesKey(signature, address);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(record));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded));
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({ id: record.id, iv: bytesToB64(iv), cipher: bytesToB64(cipher) });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listActivity(signature: Uint8Array, address: string) {
  const key = await aesKey(signature, address);
  const db = await openDb();
  const rows = await new Promise<Array<{ id: string; iv: string; cipher: string }>>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).getAll();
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
