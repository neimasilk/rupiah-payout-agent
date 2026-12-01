/**
 * The agent's side: it holds only the session key the owner granted. It can convert USD₮ to IDRX on
 * Textile FX and pay IDRX out, within the caps and allowlist the wallet enforces onchain.
 *
 *   npm run agent -- quote 1                       indicative USD₮ → IDRX price
 *   npm run agent -- convert 1                     convert 1 USD₮ to IDRX (firm Textile quote)
 *   npm run agent -- pay 18000 0xRecipient "memo"  pay IDRX to a recipient
 *   npm run agent -- payout 1 0xRecipient "memo"   convert, then pay everything received
 */
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { NATIVE_TOKEN, type Session } from "@altananetwork/sdk";
import { encodeFunctionData, erc20Abi, formatUnits, getAddress, parseUnits, type Address, type Hex } from "viem";
import { client, loadSession, record } from "./altana.js";
import { balances, fmtBalances } from "./chain.js";
import {
  CELOSCAN_TX,
  CHAIN_ID,
  IDRX,
  IDRX_DECIMALS,
  QUOTE_GRANT_FILE,
  TEXTILE_REACTOR,
  USDT,
  USDT_DECIMALS,
} from "./config.js";
import { previewUsdtToIdrx, ProofRequired, reportFill, requestUsdtToIdrx, type TakerProof } from "./textile.js";

type Call = { to: Address; data: Hex; value: bigint };

async function run(session: Session, calls: Call[], label: string) {
  const r = await client.execute({ session, chainId: CHAIN_ID, calls, feeToken: NATIVE_TOKEN });
  if (r.status !== "CONFIRMED" || !r.transactionHash) {
    throw new Error(`${label} did not confirm: ${r.status} ${r.statusCode ?? ""}`);
  }
  console.log(`${label}: ${CELOSCAN_TX}${r.transactionHash}`);
  return r.transactionHash;
}

/** A one-time proof the owner left for the agent (see `owner authorize-quotes`). */
function takeQuoteGrant(): TakerProof | undefined {
  if (!existsSync(QUOTE_GRANT_FILE)) return undefined;
  const proof = JSON.parse(readFileSync(QUOTE_GRANT_FILE, "utf8")) as TakerProof;
  return proof;
}

async function convert(session: Session, usdt: string) {
  const sell = parseUnits(usdt, USDT_DECIMALS);
  let quote;
  try {
    quote = await requestUsdtToIdrx(session.walletAddress, sell);
  } catch (e) {
    if (!(e instanceof ProofRequired)) throw e;
    const proof = takeQuoteGrant();
    if (!proof) throw e;
    quote = await requestUsdtToIdrx(session.walletAddress, sell, proof);
    unlinkSync(QUOTE_GRANT_FILE); // single use: Textile now trusts this wallet for ~12 h
  }
  if (getAddress(quote.swap.to) !== getAddress(TEXTILE_REACTOR)) throw new Error(`unexpected swap target ${quote.swap.to}`);
  if (Date.parse(quote.expiresAt) - Date.now() < 5_000) throw new Error("quote too close to expiry; ask again");
  console.log(
    `quote ${quote.rfqId}: ${formatUnits(quote.takerPays, USDT_DECIMALS)} USD₮ → ${formatUnits(quote.buyAmount, IDRX_DECIMALS)} IDRX` +
      ` (fee ${formatUnits(quote.feeAmount, USDT_DECIMALS)} USD₮, expires ${quote.expiresAt})`,
  );
  const before = (await balances(session.walletAddress)).idrx;
  // One atomic batch from the wallet: approve exactly what the quote takes, then fill the maker orders.
  const approve = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [quote.reactor, quote.takerPays] });
  const tx = await run(
    session,
    [
      { to: USDT, data: approve, value: 0n },
      { to: quote.swap.to, data: quote.swap.data, value: 0n },
    ],
    "convert",
  );
  await reportFill(quote, tx).catch(() => undefined);
  const received = (await balances(session.walletAddress)).idrx - before;
  record({
    action: "convert", corridor: "USDT->IDRX", venue: "Textile FX", rfqId: quote.rfqId,
    sellUsdt: formatUnits(quote.takerPays, USDT_DECIMALS), quotedIdrx: formatUnits(quote.buyAmount, IDRX_DECIMALS),
    receivedIdrx: formatUnits(received, IDRX_DECIMALS), tx,
  });
  return received;
}

async function pay(session: Session, amount: bigint, to: Address, memo: string) {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
  const tx = await run(session, [{ to: IDRX, data, value: 0n }], "pay");
  record({ action: "payout", token: "IDRX", amount: formatUnits(amount, IDRX_DECIMALS), to, memo, tx });
  return tx;
}

async function main() {
  const [cmd, a1, a2, a3] = process.argv.slice(2);
  if (cmd === "quote") {
    const sell = parseUnits(a1 ?? "1", USDT_DECIMALS);
    const p = await previewUsdtToIdrx(sell);
    console.log(`${a1 ?? "1"} USD₮ ≈ ${formatUnits(p.buyAmount, IDRX_DECIMALS)} IDRX (fee ${formatUnits(p.feeAmount, USDT_DECIMALS)} USD₮)`);
    return;
  }
  const session = loadSession();
  console.log("wallet", session.walletAddress, "·", fmtBalances(await balances(session.walletAddress)));
  if (cmd === "convert") {
    await convert(session, a1 ?? "1");
  } else if (cmd === "pay") {
    if (!a1 || !a2) throw new Error("usage: pay <idrx> <recipient> [memo]");
    await pay(session, parseUnits(a1, IDRX_DECIMALS), getAddress(a2), a3 ?? "");
  } else if (cmd === "payout") {
    if (!a1 || !a2) throw new Error("usage: payout <usdt> <recipient> [memo]");
    const received = await convert(session, a1);
    if (received <= 0n) throw new Error("conversion delivered no IDRX");
    await pay(session, received, getAddress(a2), a3 ?? "");
  } else {
    throw new Error(`unknown command: ${cmd}`);
  }
  console.log("after", fmtBalances(await balances(session.walletAddress)));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
