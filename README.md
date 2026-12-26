# Velope

Private spending pocket for BNB Smart Chain, built for the BNB Chain Privacy Hackathon (NEAR Intents — Confidential Payments).

Velope is pocket-first. You create or import a pocket in the browser, top up only what you plan to spend, and pay, swap, or send a native-BNB cash link from that balance. Moves inside the pocket settle through NEAR Confidential Intents, so they do not cost BSC gas. The main wallet is used only when you choose to fund a top-up. There is no Velope database, no custom contract, and no sync relay.

## 60-second judge check

No wallet and no funds required.

1. Open `/verify`.
2. **Inspect live mainnet proof.** Paste any public BSC payout hash. The card reads the transaction from BSC RPC and shows the public sender. A pocket payout should not list the user's main wallet as that sender. If no wallet is connected, the card stays in Judge Mode.
3. **Check a payment receipt.** Paste a receipt JSON exported from Activity, or use **Load sample receipt**. A settled 2 USDT BSC payout is bundled in `lib/client/sampleReceipt.ts`. The page separates two checks:
   - The 1Click quote signature covers assets, amounts, recipient, refund address, and deadline.
   - The live BSC lookup confirms the payout transaction.
4. **Check what BscScan sees.** Look up any BSC address. That view is the public balance and nonce only. It is not the pocket balance.

A live top-up or payout needs a pocket, a passphrase, and a small BSC deposit. That is optional for the path above.

## Architecture and cryptography

- Pocket key: generated in the browser, held in memory, cleared on lock, after 15 minutes idle, and on `pagehide`.
- `.vpvault` v3: PBKDF2-SHA-256, 600,000 iterations, AES-256-GCM. The authentication data binds format, version, kind, KDF, iterations, salt, and IV. v1 and v2 files still import. The file is the copy that survives a cleared browser.
- IndexedDB stores the encrypted pocket, not a plaintext key. iOS Safari can evict IndexedDB after about 7 days of inactivity. The `.vpvault` file does not depend on that.
- Encrypted Sync QR moves compact history between unlocked devices. See [How Encrypted Sync QR Works & Data Capacity](#how-encrypted-sync-qr-works--data-capacity). Full receipts stay on the device that created them and inside `.vpvault`.
- Cash links are native BNB only. The ephemeral key is in the URL fragment (`/claim#…`), which the browser does not send to the server. The claim page sweeps BNB and leaves gas. It cannot sweep BEP-20. A link is ready to share only after funding settles. A zero balance before that is not treated as claimed.
- A fresh operating wallet key is shown in memory as soon as you generate it, and again after the payout confirms. It is not written to `sessionStorage` or `localStorage`, and it is not a claim link.
- Signing is ERC-191 `personal_sign`. The recovery byte is normalized before `POST /v0/auth/authenticate` and `POST /v0/submit-intent`. Quote responses are checked against 1Click's ed25519 quote key before a deposit address is shown.

## Honest threat model

| Observer | What they can see | What they cannot treat as hidden |
| --- | --- | --- |
| BscScan | A pocket payout's public sender is the solver path, not the user's main wallet, when the funds already sit in the pocket. Timing and size can differ from the inbound deposit. | A self-shield or BSC top-up from a connected wallet is a public deposit. Native BNB cash-link sweeps are public. |
| 1Click | Quotes, amounts, assets, recipients, and confidential-intent metadata for anything this app submits. | This app does not claim cryptographic privacy from the operator. |
| Quote signature | Assets, amounts, recipient, refund address, deadline, and the quoted deposit fields the SDK canonicalizes. | `confidentiality` is not in the signed payload. Market quotes do not set that field. Receive quotes and limit orders send `confidentiality: "basic"`, and the signature still does not cover it. |
| This server | Proxies 1Click and reads public chain data. It does not store balances, memos, keys, or history. | The partner API key can request quotes. `/api/mcp` stays closed unless `MCP_AUTH_TOKEN` is set. |
| A shared link | `/claim` and invoice fragments stay on the client. | Anyone who receives the fragment can use it. Café mode only hides amounts on this screen. |

Velope adds no `appFees` on quotes. The review card says that, and it does not invent a 1Click percentage. The quote itself includes solver spread and network cost. There is no extra Velope fee line.

## External network map

| Destination | Who calls it | What leaves the device |
| --- | --- | --- |
| `https://1click.chaindefuser.com` | Server proxy, with `X-API-Key` and the user's bearer | Account, assets, amounts, recipients, quotes, orders, status. Not the pocket key. |
| `https://rpc.mainnet.near.org`, `https://free.rpc.fastnear.com` | Server | `intents.near` `current_salt` only. |
| `BSC_PROOF_RPC_URL`, or `https://api.etherscan.io/v2/api?chainid=56` if only `BSCSCAN_API_KEY` is set | Server proof, exposure, and receipt checks | A public transaction hash or address. `bsc-dataseed` is rejected as the proof RPC. |
| `https://bsc-dataseed.bnbchain.org`, `https://bsc-dataseed1.defibit.io`, `https://bsc-dataseed1.ninicoin.io`, `https://bsc-rpc.publicnode.com` | Browser wallet, top-up, and the BNB claim sweep | Public BSC reads, and the claim transaction. |
| `https://bscscan.com`, Telegram, WhatsApp | Only if the user opens the link | Nothing until that click. |

No analytics SDK and no database. Wallet connect is an injected browser wallet, not a WalletConnect relay.

## Local setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Production environment:

| Variable | Required | Role |
| --- | --- | --- |
| `NEAR_INTENTS_API_KEY` | Yes | Server-only 1Click partner key. |
| `BSC_PROOF_RPC_URL` | Yes for proof | NodeReal, Ankr, or another non-dataseed BSC endpoint. |
| `BSCSCAN_API_KEY` | No | Fallback proof reader via Etherscan v2, chain id 56. |
| `NEXT_PUBLIC_ENABLE_DEBUG` | Keep `false` | Opens `/debug` and `/api/quote/probe` only when `true` and `NODE_ENV` is not `production`. Production always returns 404. |
| `NEXT_PUBLIC_ENABLE_LIMIT_ORDERS` | Keep unset | Shows the Limit Orders tab on `/swap` only when exactly `true`. Left off unless 1Click funding leaves `AWAITING_DEPOSIT`. |
| `MCP_AUTH_TOKEN` | No | Bearer token for `/api/mcp`. If unset, the route returns 503. |

`npm run build` typechecks, then builds.

## What it does not do

No zero-knowledge claim. No promise that the public chain or the 1Click operator is blind. No DCA scheduler. No batch above 10 signatures. No invite-only account-history API. Limit orders use 1Click `LIMIT` and stay hidden unless `NEXT_PUBLIC_ENABLE_LIMIT_ORDERS=true`.

## How Encrypted Sync QR Works & Data Capacity

Sync QR is a zero-server copy of compact pocket state. Nothing is uploaded, and the code is useless on a device that does not already hold this pocket key.

- **Keying.** HKDF-SHA-256 with `salt: "velope:sync-qr:v1"` and `info: <pocketAddress>`, then `deflate-raw`, then AES-256-GCM. The additional data is bound to the address and the payload is prefixed `vpsync1:`. The frame never includes the private key or the passphrase.
- **What moves.** Balances are not copied; they are read from the protocol when the pocket unlocks. Sync QR carries compact transaction summaries, memos, contacts, and backup state. Full raw 1Click receipt JSON stays on the originating device and in the v3 `.vpvault`. Applying a code is a non-destructive two-way merge: local receipts that are not in the code are kept.
- **Capacity.** QR error correction is level L. Records are a binary envelope (short type and status codes, unix timestamps, raw 20-byte addresses) compressed with `deflate-raw` before encryption, so raw quote JSON and full receipt URLs never enter the code. Ephemeral cash-link keys are included only while that link is still unclaimed. A pocket of 10 transactions and 2 contacts fits in **one static QR** (about 790 characters, version 19). Addresses and transaction hashes are incompressible, so the frame is larger than a short URL but still a single code, rendered with a white quiet zone at 360px or wider for a phone camera. If older history needs more than one frame, the default is a one-QR **Recent sync** (latest activity that fits, every contact, the pocket name, and backup status) with an optional **Full history (N frames)** toggle. **Copy full sync code** copies the entire `vpsync1:` payload in one click, and that same text can be pasted into Scan sync QR. A `.vpvault` file still holds the full receipt set.

