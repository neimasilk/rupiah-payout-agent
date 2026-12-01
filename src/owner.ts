/**
 * The owner's side: the only code that touches the owner key.
 *
 *   npm run owner -- status            wallet, balances, current session
 *   npm run owner -- grant             give the agent a capped, expiring session key
 *   npm run owner -- authorize-quotes  let the agent request Textile quotes for ~12 h
 *   npm run owner -- revoke            take the session key away (the agent stops)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { NATIVE_TOKEN, signerFromPrivateKey } from "@altananetwork/sdk";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { parseUnits } from "viem";
import { client, loadSession, record, saveSession } from "./altana.js";
import { balances, fmtBalances } from "./chain.js";
import {
  CELOSCAN_TX,
  CHAIN_ID,
  ensureStateDir,
  IDRX,
  IDRX_DECIMALS,
  ownerKey,
  QUOTE_GRANT_FILE,
  SESSION_FILE,
  SESSION_POLICY,
  TEXTILE_REACTOR,
  USDT,
  USDT_DECIMALS,
} from "./config.js";
import { signTakerProof } from "./textile.js";

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);

async function main() {
  const cmd = process.argv[2] ?? "status";
  const admin = signerFromPrivateKey(ownerKey());
  const wallet = await client.createWallet({ signer: admin }); // counterfactual; same address as the owner EOA (EIP-7702)

  if (cmd === "status") {
    console.log("wallet", wallet.address);
    console.log("balances", fmtBalances(await balances(wallet.address)));
    if (existsSync(SESSION_FILE)) {
      const s = JSON.parse(readFileSync(SESSION_FILE, "utf8"));
      console.log("session key", s.publicKey, "expires", new Date(s.expiry * 1000).toISOString());
      console.log("permissions", json(s.permissions));
    } else console.log("session: none");
    return;
  }

  if (cmd === "grant") {
    if (existsSync(SESSION_FILE)) throw new Error("A session already exists in .state/. Revoke it first.");
    const agentKey = generatePrivateKey();
    const expiry = Math.floor(Date.now() / 1000) + SESSION_POLICY.days * 86_400;
    const permissions = {
      // Contract allowlist: approve USD₮, fill a Textile quote, pay out IDRX. Nothing else.
      calls: [
        { signature: "approve(address,uint256)", to: USDT },
        { signature: "executeBatch((bytes,bytes)[])", to: TEXTILE_REACTOR },
        { signature: "execute((bytes,bytes))", to: TEXTILE_REACTOR },
        { signature: "transfer(address,uint256)", to: IDRX },
      ],
      // Spend caps per UTC day, enforced onchain by the wallet.
      spend: [
        { limit: parseUnits(SESSION_POLICY.usdtPerDay, USDT_DECIMALS), period: "day" as const, token: USDT },
        { limit: parseUnits(SESSION_POLICY.idrxPerDay, IDRX_DECIMALS), period: "day" as const, token: IDRX },
      ],
    };
    const quote = await client.quoteGrantSession({
      wallet, signer: admin, chainId: CHAIN_ID, feeToken: NATIVE_TOKEN,
      sessionSigner: signerFromPrivateKey(agentKey), permissions, expiry,
    });
    console.log("grant quote", json(quote.lines.map((l) => ({ needed: l.needed, fee: l.fee }))), "complete", quote.complete);
    if (!quote.complete || quote.balances.some((b) => !b.sufficient)) throw new Error("Not enough CELO for the grant.");

    const session = await client.grantSession({
      wallet, signer: admin, chainId: CHAIN_ID, feeToken: NATIVE_TOKEN,
      sessionSigner: signerFromPrivateKey(agentKey), permissions, expiry,
    });
    saveSession(session, agentKey);
    const tx = (session as { transactionHash?: string }).transactionHash;
    record({ action: "grant_session", sessionKey: session.publicKey, expiry, policy: SESSION_POLICY, tx });
    console.log("session granted", session.publicKey, tx ? CELOSCAN_TX + tx : "");
    return;
  }

  if (cmd === "authorize-quotes") {
    ensureStateDir();
    const proof = await signTakerProof(privateKeyToAccount(ownerKey()), true);
    writeFileSync(QUOTE_GRANT_FILE, JSON.stringify(proof, null, 2), { mode: 0o600 });
    console.log("quote authorisation written; the agent must use it within ~12 h");
    return;
  }

  if (cmd === "revoke") {
    const session = loadSession();
    const r = await client.revokeSession({ wallet, signer: admin, session, chainId: CHAIN_ID, feeToken: NATIVE_TOKEN });
    record({ action: "revoke_session", sessionKey: session.publicKey, result: r });
    console.log("revoke", json(r));
    return;
  }

  throw new Error(`unknown command: ${cmd}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
