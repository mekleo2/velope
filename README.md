# Velope

Private pocket for BNB Smart Chain. Get paid into a shared EVM receive address, swap inside a NEAR confidential balance, and pay out on BSC Mainnet (chain ID 56). Built for the BNB Chain Privacy Hackathon, NEAR Intents track, confidential payments.

Private by default inside the pocket. Your main wallet does not appear on the outbound BSC payout. Inbound and outbound timing and amounts are decoupled. A payment receipt is exported only when you choose.

Two ways to sign, and they are separate accounts:

- Connect Wallet stays the default. A hardware wallet keeps the key off this page. The review step is what you check before approving a signature.
- A private pocket can sign on this device with no wallet extension. The key stays in memory until you lock the page, close the tab, or leave it idle for 15 minutes. The encrypted `.vpvault` file is the copy you keep. Browser storage can be cleared, including in a private window or after inactivity on iOS Safari. AES-256-GCM protects that saved backup. The signature itself is still a standard ERC-191 signature.

What is specific to Velope, in plain words: a checkable payment receipt, a `#fragment` cash link, a client-side timing check, and the local encrypted pocket.

Velope adds no fee on top of the 1Click partner tier (`appFees` omitted, 0% during beta). A stable or same-asset route is 0.01% (1 bp). Other routes are 0.20% (20 bps).

## Stateless architecture

No database. No custom Solidity. No server-side custody of balances, memos, keys, or history. The Next.js server only proxies 1Click and reads public BSC data. Activity, contacts, cash-link reclaim keys, and receipts stay in IndexedDB, encrypted with AES-GCM from the unlock signature.

| Surface | What it is |
| --- | --- |
| `/verify` | Public Payment receipt checker. No wallet. Verifies the 1Click signature and the BSC transaction. |
| `/claim#key` | Recipient page. The key stays in the URL fragment and is never sent to the server. |
| `/pay#fragment` | Invoice link. The invoice JSON stays in the fragment. |
| `/api/mcp` | Read-only JSON-RPC tools: `verify_receipt` and `preview_quote` (`dry: true`). No private keys. |
| `/api/orders` | Confidential limit orders on `POST /v0/orders`, funded with the same ERC-191 intent signature as a swap. |

## What it does not do

No DCA scheduler. No batches above 10 signatures. No call to invite-only `GET /v0/account/history`. Limit orders are only the 1Click `LIMIT` type, and they stay in the pocket.

## Architecture

- Next.js App Router, TypeScript, wagmi, viem, Tailwind CSS.
- Wallet connect is an EVM browser wallet on BSC Mainnet. Pocket unlock is an ERC-191 `personal_sign` sent to `POST /v0/auth/authenticate`. The recovery byte is normalized to `{0, 1}` and encoded as `secp256k1:<base58>` before authenticate and `POST /v0/submit-intent`. The `intent.payload` string from `POST /v0/generate-intent` is signed unchanged.
- `NEAR_INTENTS_API_KEY`, `BSC_PROOF_RPC_URL`, and `BSCSCAN_API_KEY` stay on the server. The browser sends `Authorization: Bearer <accessToken>` and the proxy forwards it beside `X-API-Key`. Tokens are not written to disk.
- Quote responses are checked against 1Click's ed25519 quote key before any `depositAddress` or `chainDepositAddresses` is returned.
- Self-shield quotes use `refundType: ORIGIN_CHAIN` and call `POST /v0/deposit/submit` after the BSC transfer. Swaps and payouts use `refundType: CONFIDENTIAL_INTENTS`.
- The receive card is labeled Shared EVM Receive Address. Badges come only from `chainDepositAddresses`.
- The proof card reads a payout with `eth_getTransactionByHash` and `eth_getTransactionReceipt` on `BSC_PROOF_RPC_URL` (NodeReal or Ankr). If that URL is unset and `BSCSCAN_API_KEY` is set, the fallback is `https://api.etherscan.io/v2/api?chainid=56`. It does not use the retired v1 explorer API, and it never calls `eth_getLogs` on `bsc-dataseed.bnbchain.org`.

## Threat model

| Observer | What holds | Limit |
| --- | --- | --- |
| BscScan | The main wallet is not the sender of a pocket payout. Timing and amounts can differ from the inbound transfer. | A self-shield deposit from the connected wallet is public and can be clustered. |
| A client or recipient | The payer of the receive address does not see the pocket. Payouts are separate transfers. | Each payout is its own settlement, not a shared batch contract. |
| 1Click operator | Public chains do not show internal swaps or balances. | The operator can still see confidential-swap metadata. This app does not claim cryptographic privacy against the operator. |
| This server | No history or keys are stored. | The partner API key can request quotes. Do not log bearer tokens. |
| A shared link | `/claim` and `/pay` put secrets in the URL fragment, which browsers do not send to the server. | Anyone who receives the fragment can use it. Café mode only hides amounts on this screen. |

Terms of Service §7.1 apply. Do not use prohibited privacy claims. Keep every public sentence inside the limits in the table above.

## Local setup

```bash
cp .env.example .env.local
# set NEAR_INTENTS_API_KEY from the partner dashboard
npm install
npm run dev
```

`npm run build` typechecks, then builds.

## Vercel

Set the same server variables in the project settings. `NEXT_PUBLIC_ENABLE_DEBUG` should stay `false` outside the Week 1 gate.

## Week 1 gate

1. Partner key present.
2. `/debug` shows active tokens and a normalized recovery byte of 0 or 1.
3. Receive response lists only chains 1Click returned.
4. Smallest live self-shield that clears the bridge minimum, then a payout for a different amount. Paste that payout hash into Judge Mode yourself. Do not commit a personal transaction hash.
