import { isAddress } from "viem";
import { decodeTransfer, loadTransaction } from "@/lib/server/bsc";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { txHash?: string; userAddress?: string };
    const txHash = body.txHash?.trim() ?? "";
    const userAddress = body.userAddress?.trim().toLowerCase() ?? "";
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
      return Response.json({ message: "A BSC transaction hash is required." }, { status: 400 });
    }
    if (userAddress && !isAddress(userAddress)) {
      return Response.json({ message: "The wallet address is not a BSC address." }, { status: 400 });
    }
    const { tx, receipt, timestamp } = await loadTransaction(txHash);
    const publicSender = (tx?.from ?? receipt?.from)?.toLowerCase();
    if (!publicSender) return Response.json({ message: "Transaction was not found on BSC." }, { status: 404 });
    const decoded = decodeTransfer(receipt, tx);
    const matchesConnectedWallet = userAddress ? publicSender === userAddress : null;
    return Response.json({
      txHash,
      publicSender,
      from: publicSender,
      matchesConnectedWallet,
      mainWalletIsSender: matchesConnectedWallet === true,
      recipient: decoded.recipient,
      to: decoded.recipient,
      settlementContract: decoded.settlementContract,
      transferredAmount: decoded.transferredAmount,
      tokenContract: decoded.tokenContract,
      native: decoded.native,
      value: tx?.value ?? "0x0",
      blockNumber: receipt?.blockNumber ?? tx?.blockNumber ?? null,
      timestamp,
      explorerUrl: `https://bscscan.com/tx/${txHash}`,
      note: "A self-shield deposit from the connected wallet stays visible on BSC. A payout sent from the pocket should not list that wallet as the sender.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Proof lookup failed";
    const status = message.startsWith("Set BSC_PROOF_RPC_URL") || message.includes("must not be") ? 400 : 502;
    return Response.json({ message }, { status });
  }
}
