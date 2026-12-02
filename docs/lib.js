/**
 * Pure helpers for the dashboard: chain reads over JSON-RPC, ABI decoding for the few
 * calls the page makes, and the ledger maths. No DOM in this file, so the same code runs
 * in the browser and under `node --test`.
 */

/** Addresses and ids the page reads. Mirrors src/config.ts (a test keeps the two in step). */
export const CONFIG = {
  chainId: 42220,
  wallet: "0xd0DfA7d8074885830779e7B7D79af4a78cde3138",
  usdt: { address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", decimals: 6, symbol: "USD₮" },
  idrx: { address: "0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22", decimals: 2, symbol: "IDRX" },
  textileReactor: "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3",
  textileApi: "https://api.textilecredit.com/v2",
  identityRegistry: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
  agentId: 10205,
  identityTx: "0x8ea605870135f805469d1e2100a15e2ab7d2bc4aad38991e4975e22bb834a4e0",
  /** ERC-8021 codes on everything the agent executes; the last one is the code the hackathon issued. */
  attributionCodes: ["altana", "rupiah_payout", "celo_d22dcd3fff3f"],
  hackathonCode: "celo_d22dcd3fff3f",
  /** Public Celo mainnet endpoints, tried in order. All answer browser requests (CORS *). */
  rpcUrls: ["https://forno.celo.org", "https://celo-rpc.publicnode.com", "https://celo.drpc.org"],
  explorer: "https://celoscan.io",
  repo: "https://github.com/neimasilk/rupiah-payout-agent",
};

/** What the session key may call. Mirrors the `permissions.calls` the owner grants in src/owner.ts. */
export function allowlist(cfg = CONFIG) {
  return [
    { fn: "approve(address,uint256)", contract: "USD₮ token", address: cfg.usdt.address, why: "Approve exactly what a quote takes" },
    { fn: "executeBatch((bytes,bytes)[])", contract: "Textile FX reactor", address: cfg.textileReactor, why: "Fill a firm USD₮ → IDRX quote" },
    { fn: "execute((bytes,bytes))", contract: "Textile FX reactor", address: cfg.textileReactor, why: "Fill a firm USD₮ → IDRX quote" },
    { fn: "transfer(address,uint256)", contract: "IDRX token", address: cfg.idrx.address, why: "Pay rupiah out" },
  ];
}

// ---------------------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------------------

/** "18386.13" with 2 decimals -> 1838613n. Digits past `decimals` are cut, never rounded up. */
export function parseUnits(value, decimals) {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if (!m) throw new Error(`not a decimal amount: ${value}`);
  const frac = (m[3] ?? "").slice(0, decimals).padEnd(decimals, "0");
  const units = BigInt(m[2] + frac);
  return m[1] ? -units : units;
}

/** 1838613n with 2 decimals -> "18386.13" (trailing zeros dropped). */
export function formatUnits(units, decimals) {
  const neg = units < 0n;
  const s = (neg ? -units : units).toString().padStart(decimals + 1, "0");
  const int = s.slice(0, s.length - decimals);
  const frac = decimals ? s.slice(-decimals).replace(/0+$/, "") : "";
  return (neg ? "-" : "") + int + (frac ? "." + frac : "");
}

/** Thousands separators, at most `maxFrac` decimals (cut, not rounded), at least `minFrac`. */
export function group(decimal, maxFrac = 2, minFrac = 0) {
  const [intRaw, fracRaw = ""] = String(decimal).split(".");
  const neg = intRaw.startsWith("-");
  const int = (neg ? intRaw.slice(1) : intRaw).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let frac = fracRaw.slice(0, maxFrac).replace(/0+$/, "");
  if (frac.length < minFrac) frac = frac.padEnd(minFrac, "0");
  return (neg ? "-" : "") + int + (frac ? "." + frac : "");
}

/** Token units -> display string. */
export function fmtToken(units, decimals, maxFrac = 2, minFrac = 0) {
  return group(formatUnits(units, decimals), maxFrac, minFrac);
}

/** Share of a cap, 0-100, one decimal. */
export function percentOf(used, cap) {
  if (cap <= 0n) return 0;
  const p = Number((used * 1000n) / cap) / 10;
  return Math.max(0, Math.min(100, p));
}

// ---------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------

export function short(hex, head = 6, tail = 4) {
  if (typeof hex !== "string" || hex.length <= head + tail + 1) return hex ?? "";
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

/** 1764633229612 -> "2026-12-01 23:53 UTC" */
export function fmtUtc(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

/** Seconds -> "6 d 4 h", "3 h 12 min", "12 min", "45 s". */
export function fmtDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min`;
  return `${s} s`;
}

const strip = (hex) => (hex.startsWith("0x") ? hex.slice(2) : hex).toLowerCase();

export function asciiHex(text) {
  return Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** True when a transaction's calldata carries the ERC-8021 code (the codes travel as plain ASCII). */
export function hasAttribution(inputHex, code) {
  return typeof inputHex === "string" && strip(inputHex).includes(asciiHex(code));
}

// ---------------------------------------------------------------------------------------
// ABI: only the shapes this page reads
// ---------------------------------------------------------------------------------------

export const SELECTOR = {
  getKeys: "0x2150c518", // getKeys() on the Altana account
  balanceOf: "0x70a08231",
  ownerOf: "0x6352211e",
  tokenURI: "0xc87b56dd",
};

export const encodeAddressArg = (addr) => strip(addr).padStart(64, "0");
export const encodeUintArg = (n) => BigInt(n).toString(16).padStart(64, "0");

const word = (data, byteOffset) => {
  const w = data.slice(byteOffset * 2, byteOffset * 2 + 64);
  if (w.length !== 64) throw new Error("return data too short");
  return w;
};
const toBig = (w) => BigInt("0x" + w);
const toNum = (w) => {
  const n = toBig(w);
  if (n > 0xffffffffffn) throw new Error("offset or length out of range");
  return Number(n);
};

export function decodeUint(hex) {
  return toBig(word(strip(hex), 0));
}

export function decodeAddress(hex) {
  return "0x" + word(strip(hex), 0).slice(24);
}

/** A single ABI `string` return value. */
export function decodeString(hex) {
  const d = strip(hex);
  const off = toNum(word(d, 0));
  const len = toNum(word(d, off));
  const body = d.slice((off + 32) * 2, (off + 32 + len) * 2);
  if (body.length !== len * 2) throw new Error("return data too short");
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = parseInt(body.slice(i * 2, i * 2 + 2), 16);
  return new TextDecoder().decode(bytes);
}

/** ERC-8004 stores the agent card as a data: URI. Returns the parsed card, or null for anything else. */
export function decodeDataUriJson(uri) {
  const prefix = "data:application/json;base64,";
  if (typeof uri !== "string" || !uri.startsWith(prefix)) return null;
  try {
    const bin = atob(uri.slice(prefix.length));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/**
 * `getKeys()` on the Altana account returns
 * `((uint40 expiry, uint8 keyType, bool isSuperAdmin, bytes publicKey)[] keys, bytes32[] keyHashes)`.
 * The account drops revoked and expired keys from this list, which is what makes it the
 * source of truth for "can the agent still act".
 */
export function decodeGetKeys(hex) {
  const d = strip(hex);
  const keysOff = toNum(word(d, 0));
  const hashesOff = toNum(word(d, 32));
  const n = toNum(word(d, keysOff));
  if (n > 64) throw new Error("unexpected number of keys");
  const base = keysOff + 32; // element offsets count from here
  const keys = [];
  for (let i = 0; i < n; i++) {
    const t = base + toNum(word(d, base + 32 * i));
    const pkOff = t + toNum(word(d, t + 96));
    const pkLen = toNum(word(d, pkOff));
    const publicKey = d.slice((pkOff + 32) * 2, (pkOff + 32 + pkLen) * 2);
    if (publicKey.length !== pkLen * 2) throw new Error("return data too short");
    keys.push({
      expiry: toNum(word(d, t)),
      keyType: toNum(word(d, t + 32)),
      isSuperAdmin: toBig(word(d, t + 64)) !== 0n,
      publicKey: "0x" + publicKey,
    });
  }
  const m = toNum(word(d, hashesOff));
  if (m !== n) throw new Error("keys and key hashes differ in length");
  return keys.map((k, i) => ({ ...k, keyHash: "0x" + word(d, hashesOff + 32 + 32 * i) }));
}

/** A secp256k1 key is stored as its address, left-padded to 32 bytes. */
export function keyAddress(publicKey) {
  const d = strip(publicKey ?? "");
  return d.length === 64 && /^0{24}/.test(d) ? "0x" + d.slice(24) : null;
}

// ---------------------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------------------

/**
 * One batched POST. Tries each endpoint in turn; a single failed call inside a batch is
 * reported per call rather than failing the lot.
 */
export async function rpcBatch(urls, calls, { fetchImpl = globalThis.fetch, timeoutMs = 12_000 } = {}) {
  const body = JSON.stringify(calls.map((c, i) => ({ jsonrpc: "2.0", id: i, method: c.method, params: c.params })));
  let lastError;
  for (const url of urls) {
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!Array.isArray(json)) throw new Error("endpoint did not answer the batch");
      const byId = new Map(json.map((r) => [r.id, r]));
      const results = calls.map((_c, i) => {
        const r = byId.get(i);
        if (r && !r.error && "result" in r) return { ok: true, result: r.result };
        return { ok: false, error: r?.error?.message ?? "no reply" };
      });
      return { url, results };
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`no Celo RPC endpoint answered (${lastError?.message ?? lastError})`);
}

/** Every read the page makes, as one batch. `txHashes` are checked for the attribution tag. */
export function chainCalls(cfg, txHashes = []) {
  const call = (to, data) => ({ method: "eth_call", params: [{ to, data }, "latest"] });
  return [
    { key: "block", method: "eth_getBlockByNumber", params: ["latest", false] },
    { key: "celo", method: "eth_getBalance", params: [cfg.wallet, "latest"] },
    { key: "usdt", ...call(cfg.usdt.address, SELECTOR.balanceOf + encodeAddressArg(cfg.wallet)) },
    { key: "idrx", ...call(cfg.idrx.address, SELECTOR.balanceOf + encodeAddressArg(cfg.wallet)) },
    { key: "keys", ...call(cfg.wallet, SELECTOR.getKeys) },
    { key: "idOwner", ...call(cfg.identityRegistry, SELECTOR.ownerOf + encodeUintArg(cfg.agentId)) },
    { key: "idUri", ...call(cfg.identityRegistry, SELECTOR.tokenURI + encodeUintArg(cfg.agentId)) },
    ...txHashes.map((h) => ({ key: "tx:" + h, method: "eth_getTransactionByHash", params: [h] })),
  ];
}

/** Turns the batch replies into plain values. Anything that failed or would not decode is null. */
export function readChain(cfg, calls, results) {
  const get = (key, decode) => {
    const i = calls.findIndex((c) => c.key === key);
    const r = results[i];
    if (i < 0 || !r?.ok || r.result == null) return null;
    try {
      return decode(r.result);
    } catch {
      return null;
    }
  };
  const tags = {};
  for (const c of calls) {
    if (!c.key.startsWith("tx:")) continue;
    tags[c.key.slice(3)] = get(c.key, (tx) => hasAttribution(tx.input, cfg.hackathonCode));
  }
  const owner = get("idOwner", decodeAddress);
  const card = get("idUri", (hex) => decodeDataUriJson(decodeString(hex)));
  return {
    block: get("block", (b) => ({ number: Number(BigInt(b.number)), timestamp: Number(BigInt(b.timestamp)) })),
    balances: { celo: get("celo", (h) => BigInt(h)), usdt: get("usdt", decodeUint), idrx: get("idrx", decodeUint) },
    keys: get("keys", decodeGetKeys),
    identity: owner ? { owner, ownedByWallet: owner.toLowerCase() === cfg.wallet.toLowerCase(), card } : null,
    tags,
  };
}

// ---------------------------------------------------------------------------------------
// Ledger (activity/ledger.jsonl: one JSON object per onchain action)
// ---------------------------------------------------------------------------------------

export function parseLedger(text) {
  const entries = [];
  let skipped = 0;
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      const at = Date.parse(e.at);
      if (!e || typeof e.action !== "string" || Number.isNaN(at)) throw new Error("bad entry");
      entries.push({ ...e, atMs: at, txHash: entryTx(e) });
    } catch {
      skipped++;
    }
  }
  entries.sort((a, b) => a.atMs - b.atMs);
  return { entries, skipped };
}

const isTxHash = (v) => typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v);

/** The transaction behind a ledger line. A revoke keeps it inside the SDK result. */
export function entryTx(e) {
  if (isTxHash(e?.tx)) return e.tx;
  if (isTxHash(e?.result?.transactionHash)) return e.result.transactionHash;
  return null;
}

const safeUnits = (value, decimals) => {
  try {
    return parseUnits(value, decimals);
  } catch {
    return 0n;
  }
};

export function totals(entries, cfg = CONFIG) {
  const t = { conversions: 0, soldUsdt: 0n, boughtIdrx: 0n, payouts: 0, paidIdrx: 0n, lastFill: null };
  for (const e of entries) {
    if (e.action === "convert") {
      const sold = safeUnits(e.sellUsdt, cfg.usdt.decimals);
      const got = safeUnits(e.receivedIdrx ?? e.quotedIdrx, cfg.idrx.decimals);
      t.conversions++;
      t.soldUsdt += sold;
      t.boughtIdrx += got;
      if (sold > 0n) t.lastFill = { atMs: e.atMs, soldUsdt: sold, boughtIdrx: got, txHash: e.txHash };
    } else if (e.action === "payout" && (e.token ?? "IDRX") === "IDRX") {
      t.payouts++;
      t.paidIdrx += safeUnits(e.amount, cfg.idrx.decimals);
    }
  }
  return t;
}

/** IDRX per 1 USD₮ for a fill, as a decimal string with 2 places. */
export function fillRate(soldUsdt, boughtIdrx, cfg = CONFIG) {
  if (soldUsdt <= 0n) return null;
  const perUsdt = (boughtIdrx * 10n ** BigInt(cfg.usdt.decimals)) / soldUsdt; // IDRX units per whole USD₮
  return formatUnits(perUsdt, cfg.idrx.decimals);
}

/** What the agent moved in the UTC day that contains `nowMs`. The session caps reset per UTC day. */
export function usageForDay(entries, nowMs, cfg = CONFIG) {
  const dayStart = Math.floor(nowMs / 86_400_000) * 86_400_000;
  const dayEnd = dayStart + 86_400_000;
  const today = entries.filter((e) => e.atMs >= dayStart && e.atMs < dayEnd);
  const t = totals(today, cfg);
  return { dayStart, dayEnd, usdt: t.soldUsdt, idrx: t.paidIdrx };
}

/** The most recent grant, and the revoke that followed it (if any). */
export function sessionFromLedger(entries) {
  let grant = null, revoke = null;
  for (const e of entries) {
    if (e.action === "grant_session") {
      grant = e;
      revoke = null;
    } else if (e.action === "revoke_session" && grant) {
      revoke = e;
    }
  }
  return { grant, revoke };
}

/**
 * Is the agent's session key live? `keys` is the decoded `getKeys()` of the wallet, or null
 * when the chain could not be read; then the ledger is all there is and `source` says so.
 */
export function sessionState({ grant, revoke, keys, nowSec }) {
  if (!grant) return { state: "none", source: keys ? "onchain" : "ledger", expiry: null, agentKey: null };
  const expiry = Number(grant.expiry);
  if (!keys) {
    const state = revoke ? "revoked" : nowSec >= expiry ? "expired" : "active";
    return { state, source: "ledger", expiry, agentKey: null };
  }
  const held = keys.find((k) => !k.isSuperAdmin && k.expiry === expiry) ?? null;
  const agentKey = held ? keyAddress(held.publicKey) : null;
  if (held && nowSec < expiry) return { state: "active", source: "onchain", expiry, agentKey };
  if (nowSec >= expiry && !revoke) return { state: "expired", source: "onchain", expiry, agentKey };
  return { state: "revoked", source: "onchain", expiry, agentKey };
}

/** One readable line per ledger entry. */
export function describe(e, cfg = CONFIG) {
  switch (e.action) {
    case "grant_session": {
      const p = e.policy ?? {};
      return {
        who: "Owner",
        what: "Granted the agent a session key",
        detail: `Caps ${p.usdtPerDay ?? "?"} USD₮ and ${group(p.idrxPerDay ?? "?", 2)} IDRX per day, ${p.days ?? "?"}-day expiry`,
      };
    }
    case "convert":
      return {
        who: "Agent",
        what: `Converted ${group(e.sellUsdt ?? "?", 6)} USD₮ to ${group(e.receivedIdrx ?? e.quotedIdrx ?? "?", 2, 2)} IDRX`,
        detail: `${e.venue ?? "Textile FX"}${e.rfqId ? `, quote ${e.rfqId}` : ""}`,
      };
    case "payout":
      return {
        who: "Agent",
        what: `Paid ${group(e.amount ?? "?", 2, 2)} ${e.token ?? "IDRX"} to ${short(e.to ?? "")}`,
        detail: e.memo ? `Memo: ${e.memo}` : "",
      };
    case "revoke_session":
      return { who: "Owner", what: "Revoked the session key", detail: "The agent can no longer act from the wallet" };
    default:
      return { who: "", what: e.action, detail: "" };
  }
}
