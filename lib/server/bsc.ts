const DATASEED = "bsc-dataseed.bnbchain.org";
const ETHERSCAN_V2 = "https://api.etherscan.io/v2/api";
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export type RpcTx = {
  from?: string;
  to?: string | null;
  value?: string;
  blockNumber?: string;
  hash?: string;
};

export type RpcReceipt = RpcTx & {
  logs?: Array<{ address?: string; topics?: string[]; data?: string }>;
};

async function rpc(url: string, method: string, params: unknown[]) {
  if (method === "eth_getLogs") throw new Error("eth_getLogs is not used");
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
  });
  const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (!response.ok || body.error) throw new Error(body.error?.message || `BSC RPC failed (${response.status})`);
  return body.result;
}

function proofUrl() {
  const configured = process.env.BSC_PROOF_RPC_URL?.trim();
  if (configured?.includes(DATASEED)) {
    throw new Error("BSC_PROOF_RPC_URL must not be bsc-dataseed.bnbchain.org. Use NodeReal or Ankr.");
  }
  return configured || "";
}

async function etherscanProxy(action: string, params: Record<string, string>) {
  const key = process.env.BSCSCAN_API_KEY;
  if (!key) return null;
  const url = new URL(ETHERSCAN_V2);
  url.searchParams.set("chainid", "56");
  url.searchParams.set("module", "proxy");
  url.searchParams.set("action", action);
  url.searchParams.set("apikey", key);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const response = await fetch(url, { cache: "no-store" });
  const body = (await response.json()) as { result?: unknown };
  if (typeof body.result === "string") throw new Error(body.result);
  return body.result ?? null;
}

export async function loadTransaction(txHash: string) {
  const configured = proofUrl();
  if (configured) {
    const tx = (await rpc(configured, "eth_getTransactionByHash", [txHash])) as RpcTx | null;
    const receipt = (await rpc(configured, "eth_getTransactionReceipt", [txHash])) as RpcReceipt | null;
    let timestamp: number | null = null;
    const blockNumber = receipt?.blockNumber ?? tx?.blockNumber;
    if (blockNumber) {
      const block = (await rpc(configured, "eth_getBlockByNumber", [blockNumber, false])) as { timestamp?: string } | null;
      timestamp = block?.timestamp ? Number.parseInt(block.timestamp, 16) * 1000 : null;
    }
    return { tx, receipt, timestamp };
  }
  if (process.env.BSCSCAN_API_KEY) {
    const tx = (await etherscanProxy("eth_getTransactionByHash", { txhash: txHash })) as RpcTx | null;
    const receipt = (await etherscanProxy("eth_getTransactionReceipt", { txhash: txHash })) as RpcReceipt | null;
    return { tx, receipt, timestamp: null as number | null };
  }
  throw new Error("Set BSC_PROOF_RPC_URL. BSCSCAN_API_KEY is only a fallback via api.etherscan.io/v2.");
}

export function topicAddress(topic?: string) {
  if (!topic || topic.length < 66) return null;
  return `0x${topic.slice(-40)}`.toLowerCase();
}

export function hexQuantity(value?: string) {
  if (!value) return "0";
  return BigInt(value).toString();
}

export function decodeTransfer(receipt: RpcReceipt | null, tx: RpcTx | null) {
  const logs = receipt?.logs ?? [];
  const transfers = logs.flatMap((log) => {
    const topics = log.topics ?? [];
    if (topics[0]?.toLowerCase() !== TRANSFER_TOPIC || !topics[2]) return [];
    return [
      {
        token: (log.address ?? "").toLowerCase(),
        from: topicAddress(topics[1]),
        to: topicAddress(topics[2]),
        amount: hexQuantity(log.data),
      },
    ];
  });
  const settlement = (receipt?.to ?? tx?.to ?? null)?.toLowerCase() ?? null;
  const matched = transfers.length ? transfers[transfers.length - 1] : null;
  if (matched?.to) {
    return {
      native: false,
      recipient: matched.to,
      settlementContract: settlement,
      transferredAmount: matched.amount,
      tokenContract: matched.token || null,
    };
  }
  return {
    native: true,
    recipient: settlement,
    settlementContract: null,
    transferredAmount: hexQuantity(tx?.value),
    tokenContract: null,
  };
}

export async function readAccount(address: string) {
  const configured = proofUrl();
  if (!configured && !process.env.BSCSCAN_API_KEY) {
    throw new Error("Set BSC_PROOF_RPC_URL. BSCSCAN_API_KEY is only a fallback via api.etherscan.io/v2.");
  }
  if (configured) {
    const balance = (await rpc(configured, "eth_getBalance", [address, "latest"])) as string;
    const nonce = (await rpc(configured, "eth_getTransactionCount", [address, "latest"])) as string;
    return { balanceWei: hexQuantity(balance), nonce: Number(BigInt(nonce)) };
  }
  const balance = (await etherscanProxy("eth_getBalance", { address, tag: "latest" })) as string | null;
  const nonce = (await etherscanProxy("eth_getTransactionCount", { address, tag: "latest" })) as string | null;
  return { balanceWei: hexQuantity(balance ?? "0x0"), nonce: Number(BigInt(nonce ?? "0x0")) };
}
