# Rupiah Payout Agent

An AI payout agent on **Celo mainnet** that turns dollar stablecoin income into **rupiah (IDRX)** for an Indonesian household. It converts USD₮ to IDRX through **Textile FX** request-for-quote and pays the rupiah out. It acts only through an **Altana session key** that the owner grants, caps, and can revoke at any time.

Built for the Celo × Loops House hackathon **"Agents Open for Business"** (tracks: Stablecoin Corridors · Altana Smart Agentic Wallets).

**Live dashboard: <https://neimasilk.github.io/rupiah-payout-agent/>** shows whether the agent can act right now, what it has moved, and what its session key allows. Your browser reads all of that from Celo mainnet.

**Demo video (2:34):** <https://youtu.be/84P_0d-nq3U> walks through the status command, the dashboard, the conversion, the payout, and the revoke with the agent's refused payment.

## The job it does

I'm Mukhlis, a developer in Malang, Indonesia. My side income from hackathons, bounties and grants arrives in dollar stablecoins (USDC, USD₮, CELO). The household runs on rupiah. Until now, getting from one to the other was a manual chain of bridges, DEX swaps and an exchange account: about 40 minutes and several fees each time.

The agent does that hop on Celo:

1. **Convert.** It asks Textile FX for a firm USD₮ → IDRX quote, then fills it from the wallet in one atomic batch (`approve` exactly what the quote takes, then `executeBatch` on the Textile reactor).
2. **Pay out.** It sends the IDRX to the household's wallet (my wife manages the household budget). IDRX is 1:1 with the rupiah and can be redeemed to a bank account through idrx.co.

## Why it is safe to let an agent do this

The owner key and the agent key are different keys with different powers.

| | Owner (me) | Agent |
|---|---|---|
| Key | Wallet admin key, kept off the agent loop | Session key generated at grant time |
| Can | Grant, authorise quotes, revoke | Only what the session allows |
| Code | [`src/owner.ts`](src/owner.ts) | [`src/agent.ts`](src/agent.ts) |

The session ([`src/config.ts`](src/config.ts), `SESSION_POLICY`) is enforced onchain by the Altana wallet, not by the agent's own code:

- **Contract allowlist:** `approve` on USD₮, `execute` / `executeBatch` on the Textile reactor, `transfer` on IDRX. Nothing else.
- **Spend caps per UTC day:** at most 1.2 USD₮ converted and 25,000 IDRX paid out. The Altana SDK adds a third cap for the fee token: at most 1 CELO per day on relay fees.
- **Expiry:** 7 days.
- **Revocable:** `npm run owner -- revoke` removes the key. The agent's next action fails (done on 2 Dec, see the record below).

Textile's proof of control (the TakerControl v1 signature) is signed by the owner, never by the agent. `owner authorize-quotes` writes a single-use proof with a nonce secret that Textile honours for about 12 hours. The agent spends it once and deletes it.

## Onchain record (Celo mainnet)

- **Wallet (Altana, EIP-7702):** [`0xd0DfA7d8074885830779e7B7D79af4a78cde3138`](https://celoscan.io/address/0xd0DfA7d8074885830779e7B7D79af4a78cde3138)
- **ERC-8004 identity:** agent **#10205** in the registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`, registered by the wallet itself ([tx](https://celoscan.io/tx/0x8ea605870135f805469d1e2100a15e2ab7d2bc4aad38991e4975e22bb834a4e0))
- **Attribution:** every action the agent executes carries the ERC-8021 tag `altana,rupiah_payout,celo_d22dcd3fff3f`. You can check it with `verifyTx` from `@celo/attribution-tags`. Key-management transactions by the owner (the grant and the revoke) are sent by the SDK without the tag.

| When (UTC) | What | Tx |
|---|---|---|
| 2026-12-01 23:53 | Owner grants the session key (caps, allowlist, 7-day expiry) | [0x09a7…e3e7](https://celoscan.io/tx/0x09a788e85daab9b8b972407996c1007566817650e22914d77ce1827a85fae3e7) |
| 2026-12-01 23:57 | Agent converts 1 USD₮ → 18,386.13 IDRX on Textile FX (RFQ `rfq_9qDmLB5Z5vzW5Awk`) | [0x2276…fc82](https://celoscan.io/tx/0x22766cca4aacd8dd7431862562bbc5b4f941d7cc46a20eba664213e6105afc82) |
| 2026-12-02 16:45 | Agent pays 18,000 IDRX to the household wallet [`0x1b8F…f5ED`](https://celoscan.io/address/0x1b8Fb6D884660d6DD79E0C8e50f51c939AEBf5ED) | [0xdfeb…e583](https://celoscan.io/tx/0xdfeb5e2c11af49992869c9081a2f5e54186166c4b0d4466f51f97e2bba2ee583) |
| 2026-12-02 16:58 | Owner revokes the session key | [0x5208…baef](https://celoscan.io/tx/0x52086bedf27cf39c5a6af99d1c6e4ad6236577be38e3b1d6d8b323f6ee3bbaef) |
| 2026-12-02 16:58 | Agent tries to pay 1 IDRX with the revoked key: rejected, nothing moves | no transaction |

Every action is also appended to [`activity/ledger.jsonl`](activity/ledger.jsonl) as it happens.

After the revoke, the wallet's key list (`getKeys()`) holds only the owner's key. The agent still had 386.13 IDRX to send and its key file was untouched, but `npm run agent -- pay 1 …` stopped with `Key hash 0x9d5c…eb75 is unknown` and both balances stayed where they were.

## Dashboard

[The dashboard](https://neimasilk.github.io/rupiah-payout-agent/) is a static page ([`docs/`](docs/)) with three sources:

- **Celo mainnet, read by the visitor's browser** over public RPC: balances, the ERC-8004 owner, the tag on each transaction, and the wallet's own key list (`getKeys()` on the Altana account). The session shows as active only while the wallet still holds the agent's key, so after `owner revoke` the page says "Revoked" without anyone editing it.
- **[`activity/ledger.jsonl`](activity/ledger.jsonl)** for the list of actions and for today's use of the daily caps.
- **An indicative Textile FX price** captured when the page is built (on every push and about once an hour). Textile's API does not answer cross-origin requests, so a browser cannot fetch it.

`npm test` covers the page's decoding and ledger maths. `npm run site` builds it into `_site/`.

## Run it

Node 20+.

```bash
npm install
export OWNER_KEY_FILE=/path/to/owner.key      # owner commands only

npm run owner -- status                       # wallet, balances, session
npm run owner -- grant                        # grant the capped session key
npm run owner -- authorize-quotes             # single-use Textile proof (~12 h)

npm run agent -- quote 1                      # indicative USD₮ → IDRX price
npm run agent -- convert 1                    # convert 1 USD₮ via a firm Textile quote
npm run agent -- pay 18000 0xRecipient "memo" # pay IDRX
npm run agent -- payout 1 0xRecipient "memo"  # convert, then pay what arrived

npm run owner -- revoke                       # stop the agent
```

The agent commands read only `.state/` (the session key and permissions, which are git-ignored). They never read the owner key.

## Stack

- [Altana SDK](https://docs.altana.network) (`@altananetwork/sdk`): smart agentic wallet, session keys, relay, ERC-8004 registration, ERC-8021 tags
- [Textile FX RFQ API v2](https://fx-docs.textilecredit.com): USD₮ ↔ IDRX corridor on Celo, keyless wallet mode
- [viem](https://viem.sh), TypeScript, [`@celo/attribution-tags`](https://github.com/celo-org/attribution-tags)

## Disclosure

- The household recipient is my wife, who manages our home budget. She holds her own wallet keys. The money the agent converts is my own. The first runs use small stablecoin balances that were left in my personal wallet and that I bridged to Celo; hackathon and bounty rewards are what the agent is meant for next. It is a real transfer inside one family, not a market or arbitrage.
- I wrote this project with an AI coding assistant (Claude Code). I own the decisions, the keys and the funds.

## License

MIT
