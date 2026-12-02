/**
 * Assembles the dashboard into _site/: the static page from docs/, the activity ledger, and an
 * indicative USD₮ → IDRX price from Textile FX.
 *
 * The price is captured here rather than in the browser because Textile's API does not answer
 * cross-origin requests. Everything else on the page is read live from Celo by the visitor's browser.
 *
 *   node scripts/build-site.mjs            # build
 *   node scripts/build-site.mjs --no-quote # build without calling Textile
 */
import { copyFile, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { CONFIG, formatUnits, parseUnits } from "../docs/lib.js";

const root = new URL("../", import.meta.url);
const out = new URL("_site/", root);

async function textileQuote(sellUsdt) {
  const res = await fetch(`${CONFIG.textileApi}/rfq/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chainId: CONFIG.chainId,
      sellToken: CONFIG.usdt.address,
      buyToken: CONFIG.idrx.address,
      sellAmount: parseUnits(sellUsdt, CONFIG.usdt.decimals).toString(),
    }),
    signal: AbortSignal.timeout(75_000), // a cold corridor can hold the request for about a minute
  });
  const json = await res.json().catch(() => ({}));
  const d = json?.data;
  if (res.status !== 200 || d?.status !== "preview") {
    throw new Error(`Textile preview failed (${res.status}): ${JSON.stringify(json).slice(0, 200)}`);
  }
  return {
    ok: true,
    sellUsdt,
    buyIdrx: formatUnits(BigInt(d.buyAmount), CONFIG.idrx.decimals),
    feeUsdt: formatUnits(BigInt(d.feeAmount), CONFIG.usdt.decimals),
    availableUsdt: formatUnits(BigInt(d.availableSellAmount), CONFIG.usdt.decimals),
  };
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(new URL("docs/", root), out, { recursive: true });
await copyFile(new URL("activity/ledger.jsonl", root), new URL("ledger.jsonl", out));
await copyFile(new URL("logo.png", root), new URL("logo.png", out));

const at = new Date().toISOString();
let quote;
if (process.argv.includes("--no-quote")) {
  quote = { ok: false, error: "skipped" };
} else {
  try {
    quote = await textileQuote("1");
  } catch (e) {
    // A missing price must not take the dashboard down: the page says the price is unavailable.
    quote = { ok: false, error: e instanceof Error ? e.message : String(e) };
    console.warn("no Textile price:", quote.error);
  }
}
await writeFile(new URL("quote.json", out), JSON.stringify({ at, source: "Textile FX RFQ preview", ...quote }, null, 2) + "\n");
await writeFile(new URL("build.json", out), JSON.stringify({ at, commit: process.env.GITHUB_SHA ?? null }, null, 2) + "\n");

console.log(`site built in ${fileURLToPath(out)}`, quote.ok ? `(1 USD₮ ≈ ${quote.buyIdrx} IDRX)` : "(no price)");
