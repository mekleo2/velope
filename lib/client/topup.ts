import { createPublicClient, fallback, http, isAddress } from "viem";
import { bsc } from "viem/chains";
import { formatUnits } from "@/lib/client/pocket";
import type { TokenInfo } from "@/lib/types";

const transport = fallback([
  http("https://bsc-dataseed.bnbchain.org"),
  http("https://bsc-dataseed1.defibit.io"),
  http("https://bsc-dataseed1.ninicoin.io"),
  http("https://bsc-rpc.publicnode.com"),
]);

export const bscPublicClient = createPublicClient({ chain: bsc, transport });

const erc20Balance = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export type TopUpAsset = "BNB" | "USDC" | "USDT";

export type WalletHolding = {
  symbol: TopUpAsset;
  raw: bigint;
  formatted: string;
  token: TokenInfo | null;
};

export function topUpToken(tokens: TokenInfo[], symbol: TopUpAsset) {
  return (
    tokens.find((token) => token.symbol.toUpperCase() === symbol && token.blockchain.toLowerCase() === "bsc" && !/deprecated/i.test(token.assetId)) ??
    null
  );
}

export async function readWalletHoldings(address: `0x${string}`, tokens: TokenInfo[]): Promise<WalletHolding[]> {
  const symbols: TopUpAsset[] = ["USDC", "USDT", "BNB"];
  const native = await bscPublicClient.getBalance({ address });
  return Promise.all(
    symbols.map(async (symbol) => {
      const token = topUpToken(tokens, symbol);
      if (symbol === "BNB") {
        return { symbol, raw: native, formatted: formatUnits(native.toString(), token?.decimals ?? 18), token };
      }
      const contract = token?.contractAddress;
      if (!token || !contract || !isAddress(contract)) {
        return { symbol, raw: 0n, formatted: "0", token };
      }
      const raw = (await bscPublicClient.readContract({
        address: contract,
        abi: erc20Balance,
        functionName: "balanceOf",
        args: [address],
      })) as bigint;
      return { symbol, raw, formatted: formatUnits(raw.toString(), token.decimals), token };
    }),
  );
}

export async function maxBnbValue(balance: bigint) {
  const rawGasPrice = await bscPublicClient.getGasPrice();
  const gasPrice = (rawGasPrice * 120n) / 100n > 1_000_000_000n ? (rawGasPrice * 120n) / 100n : 1_000_000_000n;
  const fee = 21_000n * gasPrice;
  return balance > fee ? balance - fee : 0n;
}
