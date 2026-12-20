# Velope

Private pocket for BNB Smart Chain. Get paid into a shared EVM receive address, swap inside a NEAR confidential balance, and pay out on BSC Mainnet (chain ID 56). Built for the BNB Chain Privacy Hackathon, NEAR Intents track, confidential payments.

Private by default inside the pocket. The main wallet does not appear on outbound BSC payouts. Inbound and outbound timing and amounts are decoupled. A payment receipt is exported only when the user chooses.

## What it does not do

No custom Solidity. No limit orders. No DCA scheduler. No batches above 10 signatures. No custody of balances, memos, or history on the server. No call to invite-only `GET /v0/account/history`.

## Architecture

- Next.js App Router, TypeScript, wagmi, viem, Tailwind CSS.
- Wallet connect is MetaMask, Rabby, or Trust Wallet on BSC Mainnet. Pocket unlock is an ERC-191 `personal_sign` sent to `POST /v0/auth/authenticate`. The recovery byte is normalized to `{0, 1}` and encoded as `secp256k1:<base58>` before authenticate and `POST /v0/submit-intent`. The `intent.payload` string from `POST /v0/generate-intent` is signed unchanged.
- `NEAR_INTENTS_API_KEY`, `BSC_PROOF_RPC_URL`, and `BSCSCAN_API_KEY` stay on the server. The browser sends `Authorization: Bearer <accessToken>` and the proxy forwards it. Tokens are not written to disk.
- Quote responses are checked against 1Click's ed25519 quote key before any `depositAddress` or `chainDepositAddresses` is returned. Status responses must carry that same signed quote before deposit details are shown.
- Self-shield quotes use `refundType: ORIGIN_CHAIN` and call `POST /v0/deposit/submit` after the BSC transfer. Swaps and payouts use `refundType: CONFIDENTIAL_INTENTS` so a failed payout does not land back on BSC.
- The receive card is labeled Shared EVM Receive Address. Badges come only from `chainDepositAddresses`. If `bsc` is missing, BSC funding uses a one-time quote.
- Activity, memos, and signed payloads live in IndexedDB, encrypted with AES-GCM. The key is derived from the unlock signature and the wallet address.
- The proof card reads a payout with `eth_getTransactionByHash` and `eth_getTransactionReceipt` on `BSC_PROOF_RPC_URL` (NodeReal or Ankr). If that URL is unset and `BSCSCAN_API_KEY` is set, the fallback is `https://api.etherscan.io/v2/api?chainid=56`. It does not use the retired v1 explorer API, and it never calls `eth_getLogs` on `bsc-dataseed.bnbchain.org`.

## Threat model

| Observer | What holds | Limit |
| --- | --- | --- |
| BscScan | The main wallet is not the sender of a pocket payout. Timing and amounts can differ from the inbound transfer. | A self-shield deposit from the connected wallet is public and can be clustered. |
| A client or recipient | The payer of the receive address does not see the pocket. Payouts are separate transfers. | Each payout is its own settlement, not a shared batch contract. |
| 1Click operator | Public chains do not show internal swaps or balances. | The operator can still see confidential-swap metadata. This app does not claim cryptographic privacy against the operator. |
| This server | No history or keys are stored. | The partner API key can request quotes. Do not log bearer tokens. |

Terms of Service §7.1 apply. Keep every public sentence inside the limits in the table above.

## Local setup

```bash
cp .env.example .env.local
# set NEAR_INTENTS_API_KEY from the partner dashboard
npm install
npm run dev
```

`npm run build` typechecks, then builds.

## Vercel

Set the same server variables in the project settings. `NEXT_PUBLIC_ENABLE_DEBUG` should stay `false` outside the Week 1 gate. `/debug` then shows the locked panel with raw JSON for tokens, ERC-191 `v` normalization, balances, and the receive-address response.

## Week 1 gate

1. Partner key present.
2. `/debug` shows active tokens and a normalized recovery byte of 0 or 1.
3. Receive response lists only chains 1Click returned. Confirm whether `bsc` is present before promising BSC inbound on the shared address.
4. Smallest live self-shield that clears the bridge minimum, then a payout for a different amount.
