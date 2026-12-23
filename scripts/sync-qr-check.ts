import type { ActivityRecord, ContactRecord } from "../lib/types";
import {
  SyncInbox,
  SyncQrError,
  deriveSyncKey,
  encodeSyncQr,
  isSyncQrText,
  nextBackupMeta,
  openSyncPackage,
  sanitizeSyncPayload,
  syncApplyMessage,
  type SyncPayloadV1,
} from "../lib/client/syncQr";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rejects(action: () => Promise<unknown>, includes: string) {
  try {
    await action();
  } catch (reason) {
    const actual = reason instanceof Error ? reason.message : String(reason);
    assert(actual.includes(includes), `expected "${includes}" but got "${actual}"`);
    return;
  }
  throw new Error(`expected "${includes}" but the call succeeded`);
}

function key() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function address() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function tx(id: string, memo: string, extra?: Partial<ActivityRecord>): ActivityRecord {
  return {
    id,
    kind: "payout",
    createdAt: "2026-01-01T00:00:00.000Z",
    memo,
    amount: "1.5",
    symbol: "BNB",
    assetId: "bnb",
    ...extra,
  };
}

function payload(pocket: string, transactions: ActivityRecord[], contacts: ContactRecord[] = []): SyncPayloadV1 {
  return {
    v: 1,
    address: pocket,
    exportedAt: 1_700_000_000_000,
    transactions,
    contacts,
    lastBackedUpHash: null,
    lastBackedUpVersion: null,
  };
}

async function roundtrip(parts: string[], privateKey: string, pocket: string) {
  const inbox = new SyncInbox();
  const order = parts.map((part, index) => ({ part, index })).sort((left, right) => (left.index % 2) - (right.index % 2) || right.index - left.index);
  let packed: Uint8Array | null = null;
  for (const item of order) {
    const step = inbox.push(item.part);
    packed = step.packed;
  }
  assert(packed, "frames did not assemble");
  return openSyncPackage(packed, privateKey, pocket);
}

async function main() {
  const privateKey = key();
  const pocket = address();
  const otherKey = key();
  const syncKey = await deriveSyncKey(privateKey, pocket);
  assert(syncKey.extractable === false, "sync key must not be extractable");
  assert(syncKey.algorithm.name === "AES-GCM", "sync key must be AES-GCM");

  const memo = `cafe-memo-${crypto.randomUUID()}`;
  const claim = key();
  const original = payload(pocket.toUpperCase(), [
    tx("tx-1", memo, { privateKey: claim, txHash: "0xabc", status: "SUCCESS" }),
  ], [{ id: "c1", label: "Ada", address: pocket, chain: "bsc", note: "" }]);
  const parts = await encodeSyncQr(original, privateKey);
  assert(parts.length >= 1, "expected at least one frame");
  assert(parts.every((part) => isSyncQrText(part)), "frames must use the sync prefix");
  assert(!isSyncQrText("https://example.com/pay?to=0xabc"), "payment QR is not a sync code");
  const joined = parts.join(".");
  assert(!joined.toLowerCase().includes(memo.toLowerCase()), "memo leaked into the QR text");
  assert(!joined.toLowerCase().includes(claim.slice(2).toLowerCase()), "claim key leaked into the QR text");
  assert(!joined.toLowerCase().includes(privateKey.slice(2).toLowerCase()), "pocket key leaked into the QR text");

  const opened = await roundtrip(parts, privateKey, pocket);
  assert(opened.address === pocket.toLowerCase(), "address was not normalized");
  assert(opened.transactions.length === 1, "transaction missing");
  assert(opened.transactions[0].memo === memo, "memo mismatch");
  assert(!opened.transactions[0].privateKey, "private key was imported from the sync code");
  assert(opened.contacts[0]?.note === "", "empty note was dropped");
  assert(syncApplyMessage({ addedTransactions: 1, addedLinks: 0, addedContacts: 2 }) === "Added 1 transaction and 2 contacts.", "message");
  assert(syncApplyMessage({ addedTransactions: 0, addedLinks: 0, addedContacts: 0 }).startsWith("Already up to date"), "empty message");

  await rejects(() => roundtrip(parts, otherKey, pocket), "same unlocked pocket");
  await rejects(() => roundtrip(parts, privateKey, address()), "same unlocked pocket");

  const inbox = new SyncInbox();
  const tampered = parts[0].slice(0, -4) + (parts[0].endsWith("AAAA") ? "BBBB" : "AAAA");
  if (parts.length === 1) {
    const step = inbox.push(tampered);
    assert(step.packed, "tampered single frame should still assemble");
    await rejects(() => openSyncPackage(step.packed as Uint8Array, privateKey, pocket), "same unlocked pocket");
  }

  const bulky: ActivityRecord[] = [];
  for (let index = 0; index < 40; index += 1) {
    const noise = [...crypto.getRandomValues(new Uint8Array(180))].map((byte) => (byte % 36).toString(36)).join("");
    bulky.push(tx(`bulk-${index}`, noise));
  }
  const many = await encodeSyncQr(payload(pocket, bulky), privateKey);
  assert(many.length > 1, `expected multiple frames, got ${many.length}`);
  const merged = await roundtrip(many, privateKey, pocket);
  assert(merged.transactions.length === 40, "bulk transactions dropped");

  const first = new SyncInbox();
  const partial = first.push(many[0]);
  assert(partial.packed === null, "first frame should not finish a multi-frame code");
  const other = await encodeSyncQr(payload(pocket, [tx("only", "second-session")]), privateKey);
  let packed = first.push(other[0]).packed;
  for (let index = 1; index < other.length; index += 1) packed = first.push(other[index]).packed;
  assert(packed, "replacement session did not assemble");
  const replaced = await openSyncPackage(packed, privateKey, pocket);
  assert(replaced.transactions[0]?.id === "only", "session reset kept the old code");

  const clean = sanitizeSyncPayload({ ...original, links: [tx("link-1", "cash", { kind: "cash", privateKey: claim })] });
  assert(!clean.links?.[0]?.privateKey, "link key was not stripped");
  assert(clean.transactions[0]?.privateKey === undefined, "transaction key was not stripped");

  const hash = "ab".repeat(32);
  const fresh = nextBackupMeta({ backupConfirmed: false, lastBackedUpHash: null, lastBackedUpVersion: null }, { lastBackedUpHash: hash, lastBackedUpVersion: 3 }, hash);
  assert(fresh.backupConfirmed && fresh.backupDirty === false && fresh.lastBackedUpHash === hash && fresh.lastBackedUpVersion === 3, "matching backup hash should be up to date");
  const dirty = nextBackupMeta({ backupConfirmed: true, lastBackedUpHash: "cd".repeat(32), lastBackedUpVersion: 3 }, { lastBackedUpHash: hash, lastBackedUpVersion: 3 }, "ef".repeat(32));
  assert(dirty.backupDirty && dirty.lastBackedUpHash === "cd".repeat(32), "unmatched hash must stay local and dirty");

  await rejects(() => encodeSyncQr({ ...payload(pocket, []), v: 2 } as unknown as SyncPayloadV1, privateKey), "newer Velope");
  let threw = false;
  try {
    sanitizeSyncPayload({ v: 1, address: "nope", exportedAt: 1, transactions: [], contacts: [] });
  } catch (reason) {
    threw = reason instanceof SyncQrError;
  }
  assert(threw, "bad address should throw SyncQrError");
  console.log("sync-qr-check ok");
}

void main();
