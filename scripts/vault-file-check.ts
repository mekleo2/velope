import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  assertVaultFilename,
  assertVaultSize,
  b64ToBytes,
  bytesToB64,
  deriveVaultKey,
  MAX_VAULT_BYTES,
  openVault,
  parseVaultEnvelope,
  parseVaultJson,
  readVaultBackup,
  sealVault,
  VAULT_AUTH_ERROR,
  VAULT_FILE_ERROR,
  VAULT_ITERATIONS,
  VAULT_KDF_ERROR,
  VAULT_MIN_ITERATIONS,
  VAULT_SIZE_ERROR,
  VAULT_TYPE_ERROR,
  validateHistoryPayload,
  validatePocketPayload,
  type VaultEnvelope,
} from "../lib/client/vaultFile";
import { mergeActivity, mergeContacts, pocketStateHash } from "../lib/client/pocketSync";

const PASS = "vault-check-passphrase";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rejects(action: () => Promise<unknown> | unknown, message: string) {
  try {
    await action();
  } catch (reason) {
    const actual = reason instanceof Error ? reason.message : String(reason);
    assert(actual === message, `expected "${message}" but got "${actual}"`);
    return;
  }
  throw new Error(`expected "${message}" but the call succeeded`);
}

function flipCipherChar(cipher: string) {
  const chars = cipher.split("");
  for (let index = 0; index < chars.length; index += 1) {
    if (chars[index] === "=") continue;
    const original = chars[index];
    chars[index] = original === "A" ? "B" : "A";
    const next = chars.join("");
    try {
      const decoded = b64ToBytes(next);
      if (decoded.length === b64ToBytes(cipher).length) return next;
    } catch {
      // Try the next character if this one breaks base64.
    }
    chars[index] = original;
  }
  throw new Error("ciphertext character flip was not a valid vault cipher");
}

async function main() {
  const history = { activity: [] as unknown[], contacts: [] as unknown[], links: [] as unknown[] };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveVaultKey(PASS, salt, VAULT_MIN_ITERATIONS);
  assert(key.extractable === false, "derived CryptoKey must not be extractable");

  const sealed = await sealVault(key, "history", history, salt, VAULT_MIN_ITERATIONS);
  validateHistoryPayload((await openVault(sealed, PASS)).payload);

  const header = JSON.stringify(sealed);
  const marker = `"iterations":${VAULT_MIN_ITERATIONS}`;
  const tweaked = header.replace(marker, `"iterations":${VAULT_MIN_ITERATIONS + 1}`);
  assert(tweaked !== header && tweaked.length === header.length, "header tamper was not a single character");
  await rejects(() => openVault(parseVaultEnvelope(tweaked), PASS), VAULT_AUTH_ERROR);

  const cipherFlipped: VaultEnvelope = { ...sealed, cipher: flipCipherChar(sealed.cipher) };
  assert(cipherFlipped.cipher !== sealed.cipher, "ciphertext was not flipped");
  await rejects(() => openVault(cipherFlipped, PASS), VAULT_AUTH_ERROR);

  await rejects(() => parseVaultEnvelope(JSON.stringify({ ...sealed, injected: true })), VAULT_FILE_ERROR);

  const started = Date.now();
  await rejects(() => parseVaultEnvelope(JSON.stringify({ ...sealed, iterations: 5_000_000 })), VAULT_KDF_ERROR);
  assert(Date.now() - started < 1000, "extreme KDF iterations were not rejected before derivation");

  await rejects(() => assertVaultFilename("malware.exe"), VAULT_TYPE_ERROR);
  assertVaultFilename("Pocket.VPVAULT.json");
  await rejects(() => readVaultBackup(new File(["not-a-vault"], "malware.exe")), VAULT_TYPE_ERROR);
  await rejects(() => assertVaultSize(0), VAULT_SIZE_ERROR);
  await rejects(() => assertVaultSize(MAX_VAULT_BYTES + 1), VAULT_SIZE_ERROR);
  await rejects(() => readVaultBackup(new File([], "empty.vpvault")), VAULT_SIZE_ERROR);
  await rejects(() => parseVaultJson('{"v":1,"__proto__":{"admin":true}}'), VAULT_FILE_ERROR);

  const picked = await readVaultBackup(new File([JSON.stringify(sealed)], "Pocket.VPVAULT.json"));
  assert(picked.v === 3 && picked.kind === "history", "modern .vpvault.json was not accepted");

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const legacyCipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    new TextEncoder().encode(JSON.stringify(history)),
  ));
  const legacy: VaultEnvelope = {
    v: 1,
    kdf: "PBKDF2-SHA-256",
    iterations: VAULT_MIN_ITERATIONS,
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    cipher: bytesToB64(legacyCipher),
  };
  validateHistoryPayload((await openVault(legacy, PASS)).payload);

  const privateKeyHex = generatePrivateKey();
  const address = privateKeyToAccount(privateKeyHex).address;
  const pocket = {
    privateKeyHex,
    address,
    createdAt: "2026-01-01T00:00:00.000Z",
    backupConfirmed: true,
    backupDirty: false,
    contacts: [] as unknown[],
    activity: [] as unknown[],
    links: [] as unknown[],
  };
  const pocketSalt = crypto.getRandomValues(new Uint8Array(16));
  const pocketIv = crypto.getRandomValues(new Uint8Array(12));
  const pocketKey = await deriveVaultKey(PASS, pocketSalt, VAULT_ITERATIONS);
  assert(pocketKey.extractable === false, "pocket key must not be extractable");
  const pocketCipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: pocketIv, tagLength: 128 },
    pocketKey,
    new TextEncoder().encode(JSON.stringify(pocket)),
  ));
  const legacyPocket: VaultEnvelope = {
    v: 2,
    kdf: "PBKDF2-SHA-256",
    iterations: VAULT_ITERATIONS,
    salt: bytesToB64(pocketSalt),
    iv: bytesToB64(pocketIv),
    cipher: bytesToB64(pocketCipher),
  };
  const restored = validatePocketPayload((await openVault(legacyPocket, PASS)).payload);
  assert(restored.address === address, "legacy pocket address was not re-derived");
  await rejects(
    () => validatePocketPayload({ ...pocket, address: `0x${"11".repeat(20)}` }),
    VAULT_FILE_ERROR,
  );

  const modernPocket = await sealVault(pocketKey, "pocket", pocket, pocketSalt, VAULT_ITERATIONS);
  assert((await openVault(modernPocket, PASS)).payload !== null, "v3 pocket did not open");
  await rejects(() => openVault({ ...modernPocket, cipher: flipCipherChar(modernPocket.cipher) }, PASS), VAULT_AUTH_ERROR);
  const hashed = validatePocketPayload({ ...pocket, formatVersion: 3, stateHash: "ab".repeat(32) });
  assert(hashed.formatVersion === 3 && hashed.stateHash === "ab".repeat(32), "optional vault state hash was dropped");
  const named = validatePocketPayload({ ...pocket, name: "Main" });
  assert(named.name === "Main", "optional pocket name was dropped");
  assert(validatePocketPayload(pocket).name === undefined, "unnamed pocket should stay unnamed");
  await rejects(() => validatePocketPayload({ ...pocket, name: "x".repeat(25) }), VAULT_FILE_ERROR);
  await rejects(() => validatePocketPayload({ ...pocket, formatVersion: 2 }), VAULT_FILE_ERROR);
  await rejects(() => validatePocketPayload({ ...pocket, stateHash: "nope" }), VAULT_FILE_ERROR);
  await rejects(() => validatePocketPayload({ ...pocket, extra: true }), VAULT_FILE_ERROR);

  const older = {
    id: "older",
    kind: "payout" as const,
    createdAt: "2026-01-01T00:00:00.000Z",
    memo: "Earlier",
    amount: "1",
    symbol: "USDT",
    assetId: "nep141:usdt",
    txHash: `0x${"11".repeat(32)}` as `0x${string}`,
  };
  const newer = {
    id: "newer",
    kind: "payout" as const,
    createdAt: "2026-02-01T00:00:00.000Z",
    memo: "Later",
    amount: "2",
    symbol: "USDT",
    assetId: "nep141:usdt",
    txHash: `0x${"22".repeat(32)}` as `0x${string}`,
  };
  const merged = mergeActivity([newer], [older]);
  assert(merged.localOnly && merged.merged[0]?.id === "newer" && merged.merged[1]?.id === "older", "activity merge did not keep both payments");
  const sameFile = mergeActivity([older], [older]);
  assert(!sameFile.localOnly && sameFile.merged.length === 1, "identical activity was treated as a local-only change");
  const contacts = mergeContacts(
    [{ id: "local", label: "Local", address: "0xabc", chain: "bsc", note: "" }],
    [{ id: "file", label: "File", address: "0xdef", chain: "bsc", note: "" }],
  );
  assert(contacts.localOnly && contacts.merged.length === 2, "contacts were not merged");
  const hashA = await pocketStateHash({ privateKeyHex, address, contacts: [], activity: [older], links: [] });
  const hashB = await pocketStateHash({ privateKeyHex, address, contacts: [], activity: [older, newer], links: [] });
  assert(hashA !== hashB && /^[a-f0-9]{64}$/.test(hashA), "state hash was not deterministic");
  const hashAgain = await pocketStateHash({ privateKeyHex, address, contacts: [], activity: [older], links: [] });
  assert(hashA === hashAgain, "state hash changed for the same pocket");

  validateHistoryPayload({
    activity: [{
      id: "rec-1",
      kind: "payout",
      createdAt: "2026-01-01T00:00:00.000Z",
      memo: "Paid",
      amount: "2",
      symbol: "USDT",
      assetId: "nep141:usdt.tether-token.near",
      signedQuote: {
        correlationId: "c",
        signature: "abc",
        quoteRequest: { dry: false },
        quote: { depositAddress: "ab".repeat(32) },
        extraField: true,
      },
      statusPayload: { signatureVerified: true, statusPayload: { status: "SUCCESS" } },
    }],
    contacts: [{ id: "c1", label: "Ada", address: "ada.near", chain: "near", note: "" }],
    links: [],
  });
  await rejects(() => validateHistoryPayload({
    activity: [{
      id: "rec-2",
      kind: "payout",
      createdAt: "2026-01-01T00:00:00.000Z",
      memo: "javascript:alert(1)",
      amount: "1",
      symbol: "USDT",
      assetId: "nep141:usdt",
    }],
    contacts: [],
    links: [],
  }), VAULT_FILE_ERROR);

  console.log("vault-file-check ok");
}

main().catch((reason) => {
  console.error(reason instanceof Error ? reason.message : reason);
  process.exit(1);
});
