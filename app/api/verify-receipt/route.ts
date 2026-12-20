import { verifyQuoteSignature } from "@/lib/server/verify-quote";
import { decodeTransfer, loadTransaction } from "@/lib/server/bsc";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { receipt?: unknown };
    const receipt = asRecord(body.receipt);
    if (!receipt) return Response.json({ message: "Paste a Payment receipt JSON object." }, { status: 400 });
    const signed = asRecord(receipt.signedStatus) ?? asRecord(receipt.signedQuote);
    let quoteValid: boolean | null = null;
    if (signed && typeof signed.signature === "string") {
      quoteValid = verifyQuoteSignature(signed);
    }
    const txHash = typeof receipt.bscTxHash === "string" ? receipt.bscTxHash : "";
    let chain: Record<string, unknown> | null = null;
    if (/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
      const { tx, receipt: chainReceipt, timestamp } = await loadTransaction(txHash);
      const publicSender = (tx?.from ?? chainReceipt?.from)?.toLowerCase() ?? null;
      const decoded = decodeTransfer(chainReceipt, tx);
      chain = {
        found: Boolean(publicSender),
        publicSender,
        recipient: decoded.recipient,
        transferredAmount: decoded.transferredAmount,
        settlementContract: decoded.settlementContract,
        timestamp,
        explorerUrl: `https://bscscan.com/tx/${txHash}`,
      };
    }
    const verified = quoteValid !== false && chain?.found !== false && (quoteValid === true || chain?.found === true);
    return Response.json({
      verified,
      quoteSignature: quoteValid === null ? "not-included" : quoteValid ? "verified" : "failed",
      chain: chain ?? { found: false },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Receipt check failed";
    return Response.json({ message }, { status: 502 });
  }
}
