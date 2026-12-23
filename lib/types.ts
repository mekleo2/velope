export type TokenInfo = {
  assetId: string;
  symbol: string;
  decimals: number;
  blockchain: string;
  contractAddress?: string;
  price?: number;
};

export type ChainBadge = {
  blockchain: string;
  address: string;
  memo?: string;
};

export type QuoteEnvelope = {
  correlationId?: string;
  timestamp?: string;
  signature?: string;
  quoteRequest?: Record<string, unknown>;
  quote?: {
    depositAddress?: string;
    depositMemo?: string;
    chainDepositAddresses?: ChainBadge[];
    amountIn?: string;
    amountInFormatted?: string;
    maxAmountIn?: string;
    amountOut?: string;
    amountOutFormatted?: string;
    minAmountOut?: string;
    deadline?: string;
  };
};

export type ActivityKind = "shield" | "topup" | "swap" | "payout" | "receive" | "cash";

export type ActivityRecord = {
  id: string;
  kind: ActivityKind;
  createdAt: string;
  memo: string;
  amount: string;
  symbol: string;
  assetId: string;
  counterparty?: string;
  depositAddress?: string;
  txHash?: string;
  status?: string;
  signedQuote?: QuoteEnvelope;
  statusPayload?: unknown;
  privateKey?: string;
};

export type ContactRecord = {
  id: string;
  label: string;
  address: string;
  chain: string;
  note: string;
};
