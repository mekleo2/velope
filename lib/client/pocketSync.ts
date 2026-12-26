import type { ActivityRecord, ContactRecord } from "@/lib/types";

export type BackupCopy = {
  tone: "ok" | "warn";
  text: string;
};

export function localBackupCopy(local: { backupConfirmed: boolean; backupDirty: boolean }): BackupCopy {
  if (!local.backupConfirmed) {
    return { tone: "warn", text: "Export .vpvault to back up your key" };
  }
  if (local.backupDirty) {
    return { tone: "warn", text: "New local activity on this device — export to update backup" };
  }
  return { tone: "ok", text: "Up to date" };
}

function stable(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => stable(item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(",")}}`;
}

function activityKeys(record: ActivityRecord) {
  const keys = [`id:${record.id}`];
  if (record.txHash) keys.push(`tx:${record.txHash.toLowerCase()}`);
  return keys;
}

function contactKey(contact: ContactRecord) {
  return `${contact.chain}:${contact.address}`.toLowerCase();
}

function remember(map: Map<string, ActivityRecord>, record: ActivityRecord) {
  for (const key of activityKeys(record)) map.set(key, record);
}

function comparable(record: ActivityRecord) {
  const { id: _id, signedQuote: _quote, statusPayload: _status, ...rest } = record;
  return stable(rest);
}

function keepReceipt(primary: ActivityRecord, secondary: ActivityRecord) {
  const signedQuote = primary.signedQuote ?? secondary.signedQuote;
  const statusPayload = primary.statusPayload !== undefined ? primary.statusPayload : secondary.statusPayload;
  if (signedQuote === primary.signedQuote && statusPayload === primary.statusPayload) return primary;
  return {
    ...primary,
    ...(signedQuote ? { signedQuote } : {}),
    ...(statusPayload !== undefined ? { statusPayload } : {}),
  };
}

function forget(map: Map<string, ActivityRecord>, record: ActivityRecord) {
  for (const key of activityKeys(record)) {
    if (map.get(key) === record) map.delete(key);
  }
}

function findActivity(map: Map<string, ActivityRecord>, record: ActivityRecord) {
  for (const key of activityKeys(record)) {
    const found = map.get(key);
    if (found) return found;
  }
  return undefined;
}

export function mergeActivity(local: ActivityRecord[], incoming: ActivityRecord[]) {
  const map = new Map<string, ActivityRecord>();
  for (const item of incoming) remember(map, item);
  let localOnly = false;
  for (const item of local) {
    const existing = findActivity(map, item);
    if (!existing) {
      remember(map, item);
      localOnly = true;
      continue;
    }
    if (comparable(existing) === comparable(item)) {
      const kept = keepReceipt(item, existing);
      if (kept !== existing) {
        forget(map, existing);
        remember(map, kept);
      }
      continue;
    }
    localOnly = true;
    forget(map, existing);
    remember(map, keepReceipt(item, existing));
  }
  const merged = [...new Map([...map.values()].map((item) => [item.id, item])).values()].sort((left, right) => {
    const delta = Date.parse(right.createdAt) - Date.parse(left.createdAt);
    return delta || right.id.localeCompare(left.id);
  });
  return { merged, localOnly };
}

export function mergeContacts(local: ContactRecord[], incoming: ContactRecord[]) {
  const map = new Map<string, ContactRecord>();
  for (const item of incoming) map.set(contactKey(item), item);
  let localOnly = false;
  for (const item of local) {
    const key = contactKey(item);
    const existing = map.get(key) ?? [...map.values()].find((row) => row.id === item.id);
    if (!existing) {
      map.set(key, item);
      localOnly = true;
      continue;
    }
    if (existing.label === item.label && existing.note === item.note && existing.chain.toLowerCase() === item.chain.toLowerCase()) continue;
    localOnly = true;
    map.delete(contactKey(existing));
    map.set(key, item);
  }
  return { merged: [...map.values()].sort((left, right) => left.label.localeCompare(right.label) || left.id.localeCompare(right.id)), localOnly };
}

export async function pocketStateHash(plain: {
  privateKeyHex: string;
  address: string;
  contacts: ContactRecord[];
  activity: ActivityRecord[];
  links: ActivityRecord[];
  name?: string;
}) {
  const body = stable({
    activity: [...plain.activity].sort((left, right) => left.id.localeCompare(right.id)),
    address: plain.address.toLowerCase(),
    contacts: [...plain.contacts].sort((left, right) => contactKey(left).localeCompare(contactKey(right)) || left.id.localeCompare(right.id)),
    links: [...plain.links].sort((left, right) => left.id.localeCompare(right.id)),
    ...(plain.name ? { name: plain.name } : {}),
    privateKeyHex: plain.privateKeyHex.toLowerCase(),
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
