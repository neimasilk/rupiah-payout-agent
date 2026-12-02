import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CONFIG, allowlist, asciiHex, chainCalls, decodeDataUriJson, decodeGetKeys, decodeString, describe,
  entryTx, fillRate, fmtDuration, fmtToken, fmtUtc, formatUnits, group, hasAttribution, keyAddress,
  parseLedger, parseUnits, percentOf, readChain, rpcBatch, sessionFromLedger, sessionState, totals, usageForDay,
} from "../docs/lib.js";

const root = new URL("..", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");

// `getKeys()` of the wallet on Celo mainnet, captured 2026-12-02: the owner's admin key and the agent's session key.
const GET_KEYS =
  "0x" +
  "0000000000000000000000000000000000000000000000000000000000000040" +
  "0000000000000000000000000000000000000000000000000000000000000220" +
  "0000000000000000000000000000000000000000000000000000000000000002" +
  "0000000000000000000000000000000000000000000000000000000000000040" +
  "0000000000000000000000000000000000000000000000000000000000000100" +
  "0000000000000000000000000000000000000000000000000000000000000000" +
  "0000000000000000000000000000000000000000000000000000000000000002" +
  "0000000000000000000000000000000000000000000000000000000000000001" +
  "0000000000000000000000000000000000000000000000000000000000000080" +
  "0000000000000000000000000000000000000000000000000000000000000020" +
  "000000000000000000000000d0dfa7d8074885830779e7b7d79af4a78cde3138" +
  "000000000000000000000000000000000000000000000000000000006b189870" +
  "0000000000000000000000000000000000000000000000000000000000000002" +
  "0000000000000000000000000000000000000000000000000000000000000000" +
  "0000000000000000000000000000000000000000000000000000000000000080" +
  "0000000000000000000000000000000000000000000000000000000000000020" +
  "00000000000000000000000093cd5f77f81b41c3ad3edc32f861819718f80cf6" +
  "0000000000000000000000000000000000000000000000000000000000000002" +
  "f795cbb2746f19028c03b70c93c2f517e78de78c46dcacab1ab3e14844ddb520" +
  "9d5c51ee645fc80e394779f66f0f010a159aa0c59428684334fa4b6c4c74eb75";

const EXPIRY = 1796774000;
const GRANT = { action: "grant_session", expiry: EXPIRY, policy: { usdtPerDay: "1.2", idrxPerDay: "25000", days: 7 } };

/** ABI-encode one `string` return value. */
function abiString(text) {
  const hex = asciiHex(text);
  const len = (hex.length / 2).toString(16).padStart(64, "0");
  return "0x" + "20".padStart(64, "0") + len + hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
}

test("amounts parse, format and group without rounding up", () => {
  assert.equal(parseUnits("18386.13", 2), 1838613n);
  assert.equal(parseUnits("1", 6), 1000000n);
  assert.equal(parseUnits("0.1872829", 6), 187282n);
  assert.throws(() => parseUnits("1e6", 6));
  assert.equal(formatUnits(1838613n, 2), "18386.13");
  assert.equal(formatUnits(1000000n, 6), "1");
  assert.equal(formatUnits(5n, 2), "0.05");
  assert.equal(group("18386.13"), "18,386.13");
  assert.equal(group("1234567.899", 2), "1,234,567.89");
  assert.equal(group("25000", 2), "25,000");
  assert.equal(group("18386.1", 2, 2), "18,386.10");
  assert.equal(fmtToken(4930000000000000000n, 18, 4), "4.93");
  assert.equal(percentOf(1000000n, 1200000n), 83.3);
  assert.equal(percentOf(5n, 0n), 0);
  assert.equal(percentOf(9n, 3n), 100);
});

test("time helpers", () => {
  assert.equal(fmtUtc(Date.parse("2026-12-01T23:53:49.612Z")), "2026-12-01 23:53 UTC");
  assert.equal(fmtDuration(6 * 86400 + 4 * 3600 + 59), "6 d 4 h");
  assert.equal(fmtDuration(3 * 3600 + 12 * 60), "3 h 12 min");
  assert.equal(fmtDuration(45), "45 s");
  assert.equal(fmtDuration(-5), "0 s");
});

test("getKeys decodes the admin key and the session key", () => {
  const keys = decodeGetKeys(GET_KEYS);
  assert.equal(keys.length, 2);
  assert.deepEqual(keys[0], {
    expiry: 0, keyType: 2, isSuperAdmin: true,
    publicKey: "0x000000000000000000000000d0dfa7d8074885830779e7b7d79af4a78cde3138",
    keyHash: "0xf795cbb2746f19028c03b70c93c2f517e78de78c46dcacab1ab3e14844ddb520",
  });
  assert.equal(keys[1].expiry, EXPIRY);
  assert.equal(keys[1].isSuperAdmin, false);
  assert.equal(keyAddress(keys[1].publicKey), "0x93cd5f77f81b41c3ad3edc32f861819718f80cf6");
  assert.equal(keys[1].keyHash, "0x9d5c51ee645fc80e394779f66f0f010a159aa0c59428684334fa4b6c4c74eb75");
  assert.throws(() => decodeGetKeys(GET_KEYS.slice(0, 300)));
  assert.equal(keyAddress("0x04" + "ab".repeat(64)), null);
});

test("session state follows the chain, and falls back to the ledger only when the chain is unreadable", () => {
  const keys = decodeGetKeys(GET_KEYS);
  const adminOnly = keys.filter((k) => k.isSuperAdmin);
  const before = EXPIRY - 3600, after = EXPIRY + 1;
  const revoke = { action: "revoke_session" };

  const live = sessionState({ grant: GRANT, revoke: null, keys, nowSec: before });
  assert.deepEqual(live, { state: "active", source: "onchain", expiry: EXPIRY, agentKey: "0x93cd5f77f81b41c3ad3edc32f861819718f80cf6" });

  // The wallet no longer lists the key: revoked, whether or not the ledger has caught up.
  assert.equal(sessionState({ grant: GRANT, revoke: null, keys: adminOnly, nowSec: before }).state, "revoked");
  assert.equal(sessionState({ grant: GRANT, revoke, keys: adminOnly, nowSec: before }).state, "revoked");
  assert.equal(sessionState({ grant: GRANT, revoke, keys: adminOnly, nowSec: after }).state, "revoked");

  assert.equal(sessionState({ grant: GRANT, revoke: null, keys: adminOnly, nowSec: after }).state, "expired");
  assert.equal(sessionState({ grant: GRANT, revoke: null, keys, nowSec: after }).state, "expired");

  assert.deepEqual(sessionState({ grant: GRANT, revoke: null, keys: null, nowSec: before }), { state: "active", source: "ledger", expiry: EXPIRY, agentKey: null });
  assert.equal(sessionState({ grant: GRANT, revoke, keys: null, nowSec: before }).state, "revoked");
  assert.equal(sessionState({ grant: GRANT, revoke: null, keys: null, nowSec: after }).state, "expired");
  assert.equal(sessionState({ grant: null, revoke: null, keys, nowSec: before }).state, "none");
});

test("the committed ledger parses and adds up", () => {
  const { entries, skipped } = parseLedger(read("activity/ledger.jsonl"));
  assert.equal(skipped, 0);
  assert.ok(entries.length >= 2);
  assert.equal(entries[0].action, "grant_session");
  assert.equal(entries[0].txHash, "0x09a788e85daab9b8b972407996c1007566817650e22914d77ce1827a85fae3e7");
  for (const e of entries) assert.ok(e.txHash, `ledger entry ${e.action} at ${e.at} has no transaction hash`);

  const firstDay = entries.filter((e) => e.at.startsWith("2026-12-01"));
  const t = totals(firstDay);
  assert.equal(t.conversions, 1);
  assert.equal(t.soldUsdt, 1000000n);
  assert.equal(t.boughtIdrx, 1838613n);
  assert.equal(fillRate(t.lastFill.soldUsdt, t.lastFill.boughtIdrx), "18386.13");

  const { grant } = sessionFromLedger(entries);
  assert.equal(grant.expiry, EXPIRY);
  assert.equal(usageForDay(entries, Date.parse("2026-12-01T23:59:00Z")).usdt, 1000000n);
  assert.equal(usageForDay(entries, Date.parse("2026-11-30T12:00:00Z")).usdt, 0n);
});

test("ledger parsing skips broken lines, finds revoke transactions and tracks the latest grant", () => {
  const hash = "0x" + "ab".repeat(32);
  const text = [
    JSON.stringify({ at: "2026-12-01T00:00:00Z", action: "grant_session", expiry: 1, tx: "0x" + "11".repeat(32) }),
    "not json",
    JSON.stringify({ at: "2026-12-02T00:00:00Z", action: "revoke_session", result: { status: "revoked", transactionHash: hash, cacheSync: {} } }),
    JSON.stringify({ at: "2026-12-03T00:00:00Z", action: "grant_session", expiry: 2, tx: "0x" + "22".repeat(32) }),
    JSON.stringify({ at: "2026-12-03T01:00:00Z", action: "payout", token: "IDRX", amount: "18386.13", to: "0x" + "cd".repeat(20), memo: "household budget", tx: "0x" + "33".repeat(32) }),
    JSON.stringify({ action: "convert" }),
    "",
  ].join("\n");
  const { entries, skipped } = parseLedger(text);
  assert.equal(skipped, 2);
  assert.equal(entries.length, 4);
  assert.equal(entries[1].txHash, hash);
  assert.equal(entryTx({ tx: "0x1234" }), null);
  const s = sessionFromLedger(entries);
  assert.equal(s.grant.expiry, 2);
  assert.equal(s.revoke, null);
  assert.equal(sessionFromLedger(entries.slice(0, 2)).revoke.action, "revoke_session");
  const t = totals(entries);
  assert.equal(t.payouts, 1);
  assert.equal(t.paidIdrx, 1838613n);
  assert.equal(usageForDay(entries, Date.parse("2026-12-03T05:00:00Z")).idrx, 1838613n);
  assert.match(describe(entries[3]).what, /^Paid 18,386\.13 IDRX to 0xcdcd…cdcd$/);
  assert.equal(describe(entries[3]).detail, "Memo: household budget");
  assert.equal(describe(entries[1]).who, "Owner");
});

test("attribution codes are found in calldata", () => {
  const input = "0xdeadbeef" + asciiHex("altana,rupiah_payout,celo_d22dcd3fff3f") + "00".repeat(40);
  assert.equal(hasAttribution(input, CONFIG.hackathonCode), true);
  assert.equal(hasAttribution("0xdeadbeef", CONFIG.hackathonCode), false);
  assert.equal(hasAttribution(undefined, CONFIG.hackathonCode), false);
});

test("string and agent-card decoding", () => {
  const card = { name: "Rupiah Payout Agent", description: "USD₮ → IDRX" };
  const uri = "data:application/json;base64," + Buffer.from(JSON.stringify(card), "utf8").toString("base64");
  assert.equal(decodeString(abiString(uri)), uri);
  assert.deepEqual(decodeDataUriJson(decodeString(abiString(uri))), card);
  assert.equal(decodeDataUriJson("https://example.org/card.json"), null);
  assert.equal(decodeDataUriJson("data:application/json;base64,@@@"), null);
});

test("the batch is read back into values, and one failed call does not sink the rest", async () => {
  const hash = "0x22766cca4aacd8dd7431862562bbc5b4f941d7cc46a20eba664213e6105afc82";
  const calls = chainCalls(CONFIG, [hash]);
  const card = { name: "Rupiah Payout Agent" };
  const uri = "data:application/json;base64," + Buffer.from(JSON.stringify(card)).toString("base64");
  const answers = {
    block: { number: "0x506aca1", timestamp: "0x692e2a00" },
    celo: "0x" + 4930000000000000000n.toString(16),
    usdt: "0x" + (187282).toString(16).padStart(64, "0"),
    keys: GET_KEYS,
    idOwner: "0x" + CONFIG.wallet.slice(2).toLowerCase().padStart(64, "0"),
    idUri: abiString(uri),
    ["tx:" + hash]: { input: "0x00" + asciiHex(CONFIG.hackathonCode) },
  };
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, body: JSON.parse(init.body) };
    if (url.includes("forno")) throw new Error("down");
    const reply = seen.body.map((req) => {
      const key = calls[req.id].key;
      return key in answers ? { jsonrpc: "2.0", id: req.id, result: answers[key] } : { jsonrpc: "2.0", id: req.id, error: { message: "execution reverted" } };
    });
    return { ok: true, json: async () => reply.reverse() };
  };
  const { url, results } = await rpcBatch(CONFIG.rpcUrls, calls, { fetchImpl });
  assert.equal(url, CONFIG.rpcUrls[1]);
  assert.equal(seen.body.length, calls.length);
  const chain = readChain(CONFIG, calls, results);
  assert.deepEqual(chain.block, { number: 0x506aca1, timestamp: 0x692e2a00 });
  assert.equal(chain.balances.celo, 4930000000000000000n);
  assert.equal(chain.balances.usdt, 187282n);
  assert.equal(chain.balances.idrx, null);
  assert.equal(chain.keys.length, 2);
  assert.equal(chain.identity.ownedByWallet, true);
  assert.deepEqual(chain.identity.card, card);
  assert.deepEqual(chain.tags, { [hash]: true });

  await assert.rejects(rpcBatch(["https://forno.celo.org"], calls, { fetchImpl }), /no Celo RPC endpoint answered/);
});

test("the page's addresses match the agent's config, and the allowlist matches the grant", () => {
  const ts = read("src/config.ts");
  const constant = (name) => new RegExp(`export const ${name}[^=]*=\\s*"?([0-9A-Za-zx]+)"?`).exec(ts)?.[1];
  assert.equal(constant("USDT"), CONFIG.usdt.address);
  assert.equal(constant("IDRX"), CONFIG.idrx.address);
  assert.equal(constant("TEXTILE_REACTOR"), CONFIG.textileReactor);
  assert.equal(Number(constant("CHAIN_ID")), CONFIG.chainId);
  assert.equal(Number(constant("USDT_DECIMALS")), CONFIG.usdt.decimals);
  assert.equal(Number(constant("IDRX_DECIMALS")), CONFIG.idrx.decimals);
  assert.ok(ts.includes(`"${CONFIG.hackathonCode}"`));
  assert.ok(ts.includes(`"${CONFIG.textileApi}"`));

  const owner = read("src/owner.ts");
  const granted = [...owner.matchAll(/\{ signature: "([^"]+)", to: (\w+) \}/g)].map((m) => `${m[1]}@${m[2]}`);
  const byName = { USDT: CONFIG.usdt.address, IDRX: CONFIG.idrx.address, TEXTILE_REACTOR: CONFIG.textileReactor };
  const shown = allowlist().map((a) => `${a.fn}@${Object.keys(byName).find((k) => byName[k] === a.address)}`);
  assert.deepEqual(shown, granted);
});
