import type { ActivityRecord, ContactRecord } from "../lib/types";
import { mergeActivity } from "../lib/client/pocketSync";
import {
  SYNC_FRAME_LIMIT,
  SYNC_QUICK_LIMIT,
  SyncInbox,
  SyncQrError,
  deriveSyncKey,
  encodeSyncQr,
  isSyncQrText,
  nextBackupMeta,
  openSyncPackage,
  planSyncQr,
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

function qrByteVersionL(length: number) {
  const caps = [0, 17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520, 586, 644, 718, 792];
  return caps.findIndex((cap) => cap >= length);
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
  assert(parts.length === 1, "a single transaction should stay one frame");
  assert(parts[0].length <= SYNC_FRAME_LIMIT, `single frame is ${parts[0].length} chars`);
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

  const named = await encodeSyncQr({ ...original, name: "Main" }, privateKey);
  const namedOpened = await roundtrip(named, privateKey, pocket);
  assert(namedOpened.name === "Main", "pocket name did not roundtrip");

  await rejects(() => roundtrip(parts, otherKey, pocket), "same unlocked pocket");
  await rejects(() => roundtrip(parts, privateKey, address()), "same unlocked pocket");

  const inbox = new SyncInbox();
  const tampered = parts[0].slice(0, -4) + (parts[0].endsWith("AAAA") ? "BBBB" : "AAAA");
  if (parts.length === 1) {
    const step = inbox.push(tampered);
    assert(step.packed, "tampered single frame should still assemble");
    await rejects(() => openSyncPackage(step.packed as Uint8Array, privateKey, pocket), "same unlocked pocket");
  }

  const quoteNoise = "Q".repeat(8000);
  const receiptNoise = "S".repeat(4000);
  const realistic: ActivityRecord[] = [];
  for (let index = 0; index < 10; index += 1) {
    realistic.push(tx(`real-${index}`, `coffee ${index}`, {
      amount: "12.50",
      symbol: "USDT",
      assetId: "nep141:usdt.tether-token.near",
      counterparty: address(),
      ...(index < 2 ? { depositAddress: address() } : {}),
      txHash: `0x${index.toString(16).padStart(64, "0")}`,
      status: "SUCCESS",
      signedQuote: { signature: receiptNoise, quoteRequest: { raw: quoteNoise }, quote: { amountIn: "12.50" } },
      statusPayload: { blob: "Z".repeat(3000) },
    }));
  }
  const realisticContacts: ContactRecord[] = [
    { id: "c2", label: "Bea", address: address(), chain: "bsc", note: "desk" },
    { id: "c3", label: "Cam", address: address(), chain: "base", note: "" },
  ];
  const realisticPayload = payload(pocket, realistic, realisticContacts);
  const one = await encodeSyncQr(realisticPayload, privateKey);
  assert(one.length === 1, `10 txs + 2 contacts should be one frame, got ${one.length} (${one.map((part) => part.length).join("+")})`);
  assert(one[0].length <= SYNC_FRAME_LIMIT, `frame over ${SYNC_FRAME_LIMIT}: ${one[0].length}`);
  assert(!one[0].includes(quoteNoise.slice(0, 40)) && !one[0].includes(receiptNoise.slice(0, 40)), "raw receipt leaked into the QR");
  const compact = await roundtrip(one, privateKey, pocket);
  assert(compact.transactions.length === 10, "compact transactions dropped");
  assert(!compact.transactions.some((item) => item.signedQuote || item.statusPayload), "compact sync must not carry raw receipts");
  const mergedHistory = mergeActivity(realistic, compact.transactions);
  assert(mergedHistory.localOnly === false, "receipt-only difference should not look like new local activity");
  const kept = mergedHistory.merged.find((item) => item.id === "real-0");
  assert(kept?.signedQuote?.signature === receiptNoise, "local full receipt was overwritten by the compact sync");
  assert(JSON.stringify(kept?.statusPayload) === JSON.stringify(realistic[0].statusPayload), "local status payload was dropped");
  const quickPlan = await planSyncQr(realisticPayload, privateKey);
  assert(quickPlan.recent.length === 1, `quick sync frames: ${quickPlan.recent.length}`);
  assert(quickPlan.recent[0].length <= SYNC_QUICK_LIMIT, `quick sync is ${quickPlan.recent[0].length} chars`);
  const quickVersion = qrByteVersionL(quickPlan.recent[0].length);
  assert(quickVersion >= 1 && quickVersion <= 11, `quick sync QR version ${quickVersion}`);
  assert(quickPlan.shown >= 3 && quickPlan.shown <= 5, `quick sync should keep 3–5 txs, got ${quickPlan.shown}`);
  const quickOpened = await roundtrip(quickPlan.recent, privateKey, pocket);
  assert(quickOpened.transactions.length === quickPlan.shown, "quick sync did not round-trip");
  assert(quickOpened.contacts.length === 2, "quick sync dropped contacts");
  assert(quickOpened.address === pocket.toLowerCase(), "quick sync address");
  assert(!quickOpened.transactions.some((item) => item.signedQuote || item.privateKey || item.txHash), "quick sync leaked a receipt, hash, or payout key");
  console.log(`quick sync: ${quickPlan.recent[0].length} chars, QR version ${quickVersion}, ${quickPlan.shown} txs`);
  const proof = await encodeSyncQr(payload(pocket, [tx("proof", `/verify?quote=${"R".repeat(900)}&hash=${"ab".repeat(32)}`)]), privateKey);
  const proofOpened = await roundtrip(proof, privateKey, pocket);
  assert(proofOpened.transactions[0]?.memo === `/verify?h=${"ab".repeat(32)}`, "huge verify URL was not shortened");

  const bulky: ActivityRecord[] = [];
  for (let index = 0; index < 40; index += 1) {
    const noise = [...crypto.getRandomValues(new Uint8Array(180))].map((byte) => (byte % 36).toString(36)).join("");
    bulky.push(tx(`bulk-${index}`, noise));
  }
  const many = await encodeSyncQr(payload(pocket, bulky), privateKey);
  assert(many.length > 1, `expected multiple frames, got ${many.length}`);
  const planned = await planSyncQr(payload(pocket, bulky), privateKey);
  assert(planned.recent.length === 1, "recent sync should be one frame");
  assert(planned.recent[0].length <= SYNC_QUICK_LIMIT, `recent sync is ${planned.recent[0].length} chars`);
  const recentOpened = await roundtrip(planned.recent, privateKey, pocket);
  assert(recentOpened.transactions.length >= 1 && recentOpened.transactions.length <= 5, "recent sync did not round-trip");
  assert(planned.full.length > 1, "full history stays multi-frame");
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

  const dead = key();
  const live = key();
  const clean = sanitizeSyncPayload({
    ...original,
    links: [
      tx("link-dead", "cash", { kind: "cash", privateKey: dead, status: "FAILED" }),
      tx("link-live", "cash", { kind: "cash", privateKey: live, status: "SUCCESS" }),
      tx("link-done", "cash", { kind: "cash", privateKey: dead, status: "CANCELLED" }),
    ],
  });
  assert(!clean.links?.[0]?.privateKey, "failed link key was not stripped");
  assert(clean.links?.[1]?.privateKey === live, "active cash key should sync");
  assert(!clean.links?.[2]?.privateKey, "cancelled link key was not stripped");
  assert(clean.transactions[0]?.privateKey === undefined, "transaction key was not stripped");
  const cashOpened = await roundtrip(await encodeSyncQr(clean, privateKey), privateKey, pocket);
  assert(cashOpened.links?.find((link) => link.id === "link-live")?.privateKey === live, "active cash key did not roundtrip");
  assert(!cashOpened.links?.find((link) => link.id === "link-dead")?.privateKey, "failed cash key was imported");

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
