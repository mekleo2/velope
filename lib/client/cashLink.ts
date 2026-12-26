import { createPublicClient, createWalletClient, fallback, http, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bsc } from "viem/chains";
import { apiPost, ensureSession } from "@/lib/client/api";
import type { QuoteEnvelope } from "@/lib/types";

const transport = fallback([
  http("https://bsc-dataseed.bnbchain.org"),
  http("https://bsc-dataseed1.defibit.io"),
  http("https://bsc-dataseed1.ninicoin.io"),
  http("https://bsc-rpc.publicnode.com"),
]);

function client() {
  return createPublicClient({ chain: bsc, transport });
}

export function claimKeyFromUrl(url: string) {
  const hash = url.split("#")[1]?.split("&")[0] ?? "";
  return /^0x[0-9a-fA-F]{64}$/.test(hash) ? (hash as `0x${string}`) : null;
}

export async function readNativeBalance(address: `0x${string}`) {
  return client().getBalance({ address });
}

async function gasQuote(account: ReturnType<typeof privateKeyToAccount>, to: `0x${string}`, balance: bigint) {
  const chain = client();
  const rawGasPrice = await chain.getGasPrice();
  const bufferedPrice = (rawGasPrice * 120n) / 100n;
  const gasPrice = bufferedPrice > 1_000_000_000n ? bufferedPrice : 1_000_000_000n;
  const code = await chain.getCode({ address: to });
  const gas =
    !code || code === "0x"
      ? 21000n
      : ((await chain.estimateGas({ account, to, value: 1n })) * 120n) / 100n;
  const fee = gas * gasPrice;
  return { gas, gasPrice, value: balance - fee };
}

export async function previewNativeSweep(privateKey: `0x${string}`, to: `0x${string}`) {
  const account = privateKeyToAccount(privateKey);
  const balance = await readNativeBalance(account.address);
  if (balance === 0n) return { ok: false as const, reason: "empty" as const, balance, from: account.address };
  const quote = await gasQuote(account, to, balance);
  if (quote.value <= 0n) return { ok: false as const, reason: "gas" as const, balance, from: account.address };
  return { ok: true as const, balance, value: quote.value, from: account.address };
}

export async function sweepNativeBnb(privateKey: `0x${string}`, to: `0x${string}`) {
  const account = privateKeyToAccount(privateKey);
  const chain = client();
  const balance = await chain.getBalance({ address: account.address });
  if (balance === 0n) return { ok: false as const, reason: "empty" as const, balance };
  const { gas, gasPrice, value } = await gasQuote(account, to, balance);
  if (value <= 0n) return { ok: false as const, reason: "gas" as const, balance };
  const hash = await createWalletClient({ account, chain: bsc, transport }).sendTransaction({
    account,
    chain: bsc,
    to,
    value,
    gas,
    gasPrice,
    type: "legacy",
  });
  await chain.waitForTransactionReceipt({ hash });
  const left = await chain.getBalance({ address: account.address });
  return { ok: true as const, hash, value, balance: left };
}

export async function pocketBscDeposit(account: string) {
  const session = await ensureSession(account);
  if (!session) throw new Error("Unlock the pocket first.");
  const result = (await apiPost("/api/receive", { account }, session)) as { quote?: QuoteEnvelope };
  const badges = result.quote?.quote?.chainDepositAddresses ?? [];
  const hit = badges.find((entry) => entry.blockchain?.toLowerCase() === "bsc" && isAddress(entry.address));
  if (!hit) throw new Error("No shared BSC deposit address yet. Open Receive once, then reclaim.");
  return hit.address as `0x${string}`;
}

export async function notifyPocketDeposit(txHash: string, depositAddress: string) {
  await apiPost("/api/deposit", { txHash, depositAddress });
}
