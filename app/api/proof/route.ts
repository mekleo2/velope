import { isAddress } from "viem";

const DATASEED = "bsc-dataseed.bnbchain.org";
const ETHERSCAN_V2 = "https://api.etherscan.io/v2/api";

type RpcTx = {
  from?: string;
  to?: string | null;
  value?: string;
  blockNumber?: string;
  hash?: string;
};

async function rpc(url: string, method: string, params: unknown[]) {
  if (method === "eth_getLogs") {
    throw new Error("eth_getLogs is not used for the proof card");
  }
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
  });
  const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (!response.ok || body.error) {
    throw new Error(body.error?.message || `Proof RPC failed (${response.status})`);
  }
  return body.result;
}

async function etherscanProxy(action: string, txHash: string) {
  const key = process.env.BSCSCAN_API_KEY;
  if (!key) return null;
  const url = new URL(ETHERSCAN_V2);
  url.searchParams.set("chainid", "56");
  url.searchParams.set("module", "proxy");
  url.searchParams.set("action", action);
  url.searchParams.set("txhash", txHash);
  url.searchParams.set("apikey", key);
  const response = await fetch(url, { cache: "no-store" });
  const body = (await response.json()) as { result?: unknown; message?: string };
  if (typeof body.result === "string") throw new Error(body.result);
  return (body.result as RpcTx | null) ?? null;
}

async function loadTransaction(txHash: string) {
  const configured = process.env.BSC_PROOF_RPC_URL?.trim();
  if (configured?.includes(DATASEED)) {
    throw new Error("BSC_PROOF_RPC_URL must not be bsc-dataseed.bnbchain.org. Use NodeReal or Ankr.");
  }
  if (configured) {
    const tx = (await rpc(configured, "eth_getTransactionByHash", [txHash])) as RpcTx | null;
    const receipt = (await rpc(configured, "eth_getTransactionReceipt", [txHash])) as RpcTx | null;
    let timestamp: number | null = null;
    const blockNumber = receipt?.blockNumber ?? tx?.blockNumber;
    if (blockNumber) {
      const block = (await rpc(configured, "eth_getBlockByNumber", [blockNumber, false])) as { timestamp?: string } | null;
      timestamp = block?.timestamp ? Number.parseInt(block.timestamp, 16) * 1000 : null;
    }
    return { tx, receipt, timestamp };
  }
  if (process.env.BSCSCAN_API_KEY) {
    const tx = await etherscanProxy("eth_getTransactionByHash", txHash);
    const receipt = await etherscanProxy("eth_getTransactionReceipt", txHash);
    return { tx, receipt, timestamp: null as number | null };
  }
  throw new Error("Set BSC_PROOF_RPC_URL. BSCSCAN_API_KEY is only a fallback via api.etherscan.io/v2.");
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { txHash?: string; userAddress?: string };
    const txHash = body.txHash?.trim() ?? "";
    const userAddress = body.userAddress?.trim().toLowerCase() ?? "";
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
      return Response.json({ message: "A BSC transaction hash is required." }, { status: 400 });
    }
    if (!isAddress(userAddress)) {
      return Response.json({ message: "A connected wallet address is required." }, { status: 400 });
    }

    const { tx, receipt, timestamp } = await loadTransaction(txHash);
    const from = (receipt?.from ?? tx?.from)?.toLowerCase();
    if (!from) return Response.json({ message: "Transaction was not found on BSC." }, { status: 404 });
    return Response.json({
      txHash,
      from,
      to: receipt?.to ?? tx?.to ?? null,
      value: tx?.value ?? "0x0",
      blockNumber: receipt?.blockNumber ?? tx?.blockNumber ?? null,
      timestamp,
      explorerUrl: `https://bscscan.com/tx/${txHash}`,
      mainWalletIsSender: from === userAddress,
      note: "A self-shield deposit from the connected wallet stays visible on BSC. A payout sent from the pocket should not list that wallet as the sender.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Proof lookup failed";
    const status = message.startsWith("Set BSC_PROOF_RPC_URL") || message.includes("must not be") ? 400 : 502;
    return Response.json({ message }, { status });
  }
}
