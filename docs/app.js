/**
 * Dashboard wiring. Three sources:
 *   1. Celo mainnet, read by the visitor's browser over public JSON-RPC (balances, the wallet's keys,
 *      the ERC-8004 identity, the attribution tag of each transaction).
 *   2. ledger.jsonl, the agent's activity record from the repository.
 *   3. quote.json, an indicative Textile FX price captured when the page was built.
 */
import {
  CONFIG, allowlist, chainCalls, describe, fillRate, fmtDuration, fmtToken, fmtUtc, group, parseLedger,
  parseUnits, percentOf, readChain, rpcBatch, sessionFromLedger, sessionState, short, totals, usageForDay,
} from "./lib.js";

const SVG = "http://www.w3.org/2000/svg";
const $ = (id) => document.getElementById(id);

/** Small DOM builder. Text always goes in as text, never as markup. */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style") node.setAttribute("style", v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

function icon(name, cls = "") {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", `icon ${cls}`.trim());
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

const link = (href, text, cls) => el("a", { href, class: cls, rel: "noopener" }, text);
const txLink = (hash) => link(`${CONFIG.explorer}/tx/${hash}`, short(hash), "mono");
const addrLink = (addr) => link(`${CONFIG.explorer}/address/${addr}`, short(addr), "mono");
const fill = (id, ...children) => $(id).replaceChildren(...children.flat().filter((c) => c != null && c !== false));

/** Everything the page knows. A failed refresh leaves the previous values in place. */
const state = { ledger: null, ledgerError: null, quote: null, build: null, chain: null, chainError: null, rpcUrl: null, checkedAt: null };

async function getJson(path) {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function loadFiles() {
  try {
    const res = await fetch("ledger.jsonl", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.ledger = parseLedger(await res.text());
    state.ledgerError = null;
  } catch (e) {
    state.ledgerError = e.message;
  }
  state.quote = await getJson("quote.json").catch(() => state.quote);
  state.build = await getJson("build.json").catch(() => state.build);
}

async function loadChain() {
  const hashes = (state.ledger?.entries ?? []).map((e) => e.txHash).filter(Boolean);
  const calls = chainCalls(CONFIG, [...new Set(hashes)]);
  try {
    const { url, results } = await rpcBatch(CONFIG.rpcUrls, calls);
    state.chain = readChain(CONFIG, calls, results);
    state.rpcUrl = url;
    state.chainError = null;
    state.checkedAt = Date.now();
  } catch (e) {
    state.chainError = e.message;
  }
}

// ---------------------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------------------

function renderLive() {
  const c = state.chain;
  if (state.chainError) {
    fill("live",
      icon("alert", "warn"),
      el("span", {}, c
        ? `Celo mainnet could not be reached just now. Showing the last reading, from ${fmtUtc(state.checkedAt)}.`
        : "Celo mainnet could not be reached. Balances and the session check are unavailable; the activity below comes from the repository."),
    );
    return;
  }
  if (!c) return;
  const host = new URL(state.rpcUrl).host;
  const time = new Date(state.checkedAt).toISOString().slice(11, 19);
  fill("live",
    el("span", { class: "dot" }),
    el("span", {}, `Live from Celo mainnet${c.block ? `, block ${group(String(c.block.number), 0)}` : ""}. Read at ${time} UTC from ${host}.`),
  );
}

const SESSION_VIEW = {
  active: { icon: "check", tone: "good", label: "Active" },
  revoked: { icon: "x", tone: "critical", label: "Revoked" },
  expired: { icon: "clock", tone: "muted", label: "Expired" },
  none: { icon: "clock", tone: "muted", label: "No session key" },
};

/** True until the first chain read has either answered or failed. */
const chainPending = () => !state.chain && !state.chainError;

function renderSession(nowMs) {
  const entries = state.ledger?.entries ?? [];
  const { grant, revoke } = sessionFromLedger(entries);
  const s = sessionState({ grant, revoke, keys: state.chain?.keys ?? null, nowSec: Math.floor(nowMs / 1000) });

  // Until Celo has answered, the status keeps saying "Checking…": the ledger alone is not a verdict.
  if (!chainPending()) {
    const view = SESSION_VIEW[s.state];
    fill("session-status", icon(view.icon, view.tone), el("span", {}, view.label));
    const left = s.expiry ? s.expiry - Math.floor(nowMs / 1000) : 0;
    const lines = {
      active: `The wallet holds the agent's session key. It stops working in ${fmtDuration(left)}, or sooner if the owner revokes it.`,
      revoked: "The wallet no longer holds the agent's session key. Anything the agent tries from this wallet is rejected.",
      expired: "The session key ran out. The agent cannot act until the owner grants a new one.",
      none: "The owner has not granted a session key. The agent cannot act.",
    };
    const basis = s.source === "onchain"
      ? "Checked against the wallet's own key list on Celo (getKeys), not against the agent's word."
      : "Celo could not be read just now, so this line comes from the activity ledger and is not a chain check.";
    $("session-line").className = "";
    fill("session-line", lines[s.state], " ", el("span", { class: "muted" }, basis));
  }

  const facts = [];
  if (grant) {
    if (s.expiry) facts.push(["Expires", fmtUtc(s.expiry * 1000)]);
    if (s.agentKey) facts.push(["Agent key", addrLink(s.agentKey)]);
    facts.push(["Granted", el("span", {}, fmtUtc(grant.atMs), grant.txHash ? ", " : "", grant.txHash ? txLink(grant.txHash) : null)]);
    if (revoke) facts.push(["Revoked", el("span", {}, fmtUtc(revoke.atMs), revoke.txHash ? ", " : "", revoke.txHash ? txLink(revoke.txHash) : null)]);
  }
  facts.push(["Wallet", addrLink(CONFIG.wallet)]);
  fill("session-facts", facts.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))));
}

function tile(label, value, unit, note) {
  return el("div", { class: "tile" },
    el("div", { class: "tile-label" }, label),
    el("div", { class: "tile-value" }, value, unit ? el("span", { class: "unit" }, " " + unit) : null),
    note ? el("div", { class: "tile-note" }, note) : null,
  );
}

function renderMoney() {
  const entries = state.ledger?.entries ?? [];
  const t = totals(entries);
  const { usdt, idrx } = CONFIG;
  fill("hero-value", fmtToken(t.boughtIdrx, idrx.decimals, 2, 2), el("span", { class: "unit" }, " IDRX"));
  fill("hero-note",
    t.conversions
      ? `From ${fmtToken(t.soldUsdt, usdt.decimals, 6)} USD₮ in ${t.conversions} conversion${t.conversions === 1 ? "" : "s"} on Textile FX. IDRX is redeemable one to one for rupiah.`
      : "No conversion yet.",
  );

  const b = state.chain?.balances;
  const pending = chainPending();
  const bal = (units, decimals, maxFrac, minFrac = 0) => (units == null ? (pending ? "…" : "n/a") : fmtToken(units, decimals, maxFrac, minFrac));
  const unread = pending ? "Reading from Celo" : "Could not be read from Celo";
  // Money is "waiting" only while the agent can still move it. Before Celo has answered, the page does not claim either.
  const { grant, revoke } = sessionFromLedger(entries);
  const active = sessionState({ grant, revoke, keys: state.chain?.keys ?? null, nowSec: Math.floor(Date.now() / 1000) }).state === "active";
  const held = (waiting) => (active ? waiting : "Out of the agent's reach");
  fill("tiles",
    tile("Paid out to the household", fmtToken(t.paidIdrx, idrx.decimals, 2, t.paidIdrx ? 2 : 0), "IDRX",
      t.payouts ? `In ${t.payouts} payout${t.payouts === 1 ? "" : "s"}` : "No payout yet"),
    tile("IDRX in the wallet", bal(b?.idrx, idrx.decimals, 2, 2), "IDRX", b?.idrx == null ? unread : held("Waiting to be paid out")),
    tile("USD₮ in the wallet", bal(b?.usdt, usdt.decimals, 4), "USD₮", b?.usdt == null ? unread : held("Waiting to be converted")),
    tile("CELO in the wallet", bal(b?.celo, 18, 4), "CELO", b?.celo == null ? unread : "Pays network and relay fees"),
  );
}

function meterRow(name, used, cap, decimals, symbol, maxFrac) {
  const pct = percentOf(used, cap);
  const full = used >= cap;
  const figure = `${fmtToken(used, decimals, maxFrac)} of ${fmtToken(cap, decimals, maxFrac)} ${symbol}`;
  return el("div", { class: "meter-row" },
    el("div", { class: "meter-head" },
      el("span", { class: "meter-name" }, name),
      el("span", { class: "meter-figure" }, full ? icon("alert", "warn") : null, figure, full ? " (cap reached)" : ""),
    ),
    el("div", {
      class: "meter", role: "meter", "aria-label": name, "aria-valuemin": 0, "aria-valuemax": 100,
      "aria-valuenow": pct, "aria-valuetext": figure, "data-level": full ? "full" : "ok", title: `${figure} (${pct}%)`,
    }, used > 0n ? el("i", { style: `width:max(4px, ${pct}%)` }) : null),
  );
}

function renderPolicy(nowMs) {
  const entries = state.ledger?.entries ?? [];
  const { grant } = sessionFromLedger(entries);
  const use = usageForDay(entries, nowMs);
  const policy = grant?.policy;
  if (policy) {
    const capUsdt = parseUnits(policy.usdtPerDay, CONFIG.usdt.decimals);
    const capIdrx = parseUnits(policy.idrxPerDay, CONFIG.idrx.decimals);
    fill("caps",
      meterRow("USD₮ converted today", use.usdt, capUsdt, CONFIG.usdt.decimals, "USD₮", 6),
      meterRow("IDRX paid out today", use.idrx, capIdrx, CONFIG.idrx.decimals, "IDRX", 2),
    );
    fill("caps-note",
      `The wallet enforces both caps onchain, plus a third one that limits relay fees to 1 CELO per day. They reset at 00:00 UTC, in ${fmtDuration((use.dayEnd - nowMs) / 1000)}. Today's use is added up from the activity ledger.`);
  } else {
    fill("caps", el("p", { class: "muted" }, "No session has been granted, so there are no caps to show."));
    fill("caps-note");
  }
  fill("allowlist", allowlist().map((a) =>
    el("tr", {},
      el("td", {}, el("code", {}, a.fn), el("div", { class: "muted small" }, a.why)),
      el("td", { class: "nowrap" }, a.contract, el("div", {}, addrLink(a.address))),
    )));
}

function renderPrice() {
  const q = state.quote;
  const t = totals(state.ledger?.entries ?? []);
  if (q?.ok) {
    fill("price-value", "1 USD₮ ≈ " + group(q.buyIdrx, 2, 2), el("span", { class: "unit" }, " IDRX"));
    fill("price-note",
      `Indicative Textile FX quote, captured ${fmtUtc(Date.parse(q.at))} and refreshed about once an hour. `
      + `Fee ${q.feeUsdt} USD₮. Liquidity on offer: ${group(q.availableUsdt, 0)} USD₮.`);
  } else {
    fill("price-value", "Price unavailable");
    fill("price-note", "Textile FX did not return an indicative quote when this page was last built. The agent always asks for a firm quote before it converts.");
  }
  const f = t.lastFill;
  fill("last-fill", f
    ? [`Last fill by the agent: ${group(fillRate(f.soldUsdt, f.boughtIdrx), 2, 2)} IDRX per USD₮ on ${fmtUtc(f.atMs)}`, f.txHash ? ", " : "", f.txHash ? txLink(f.txHash) : null, "."]
    : "The agent has not filled a quote yet.");
}

function renderIdentity() {
  const id = state.chain?.identity;
  const name = id?.card?.name;
  let status;
  if (id?.ownedByWallet) status = [icon("check", "good"), el("span", {}, `Registered to this wallet${name ? ` as "${name}"` : ""}`)];
  else if (id) status = [icon("x", "critical"), el("span", {}, "The registry lists a different owner: ", addrLink(id.owner))];
  else if (chainPending()) status = [el("span", { class: "muted" }, "Checking…")];
  else status = [icon("clock", "muted"), el("span", {}, "Not checked (Celo could not be read)")];
  fill("identity-status", status);
  fill("identity-links",
    "Registry ", addrLink(CONFIG.identityRegistry), ", registered in ", txLink(CONFIG.identityTx), ".");
  fill("codes", CONFIG.attributionCodes.map((c) => el("code", { class: "chip" }, c)));
}

/**
 * Only what the agent executes is tagged. The owner's grant is a key-management transaction that the
 * SDK sends without the codes (checked with verifyTx), so an untagged owner action is expected, not a fault.
 */
function tagCell(entry, who) {
  const tagged = entry.txHash ? state.chain?.tags?.[entry.txHash] : null;
  if (tagged === true) return el("span", { class: "tag", title: `Calldata carries ${CONFIG.hackathonCode}` }, icon("check", "good"), "Tagged");
  if (tagged === false && who === "Owner") {
    return el("span", { class: "tag muted", title: "Key-management transactions by the owner do not carry the codes" }, "Not tagged");
  }
  if (tagged === false) return el("span", { class: "tag", title: `Calldata does not carry ${CONFIG.hackathonCode}` }, icon("x", "critical"), "Missing");
  return el("span", { class: "tag muted" }, chainPending() ? "Checking…" : "Not checked");
}

function renderActivity() {
  if (state.ledgerError && !state.ledger) {
    fill("activity", el("tr", {}, el("td", { colspan: 5, class: "muted" }, `The activity ledger could not be loaded (${state.ledgerError}).`)));
    return;
  }
  const entries = [...(state.ledger?.entries ?? [])].reverse();
  fill("activity", entries.length
    ? entries.map((e) => {
      const d = describe(e);
      return el("tr", {},
        el("td", { class: "num nowrap" }, fmtUtc(e.atMs).replace(" UTC", "")),
        el("td", {}, d.who),
        el("td", {}, d.what, d.detail ? el("div", { class: "muted small" }, d.detail) : null),
        el("td", { class: "nowrap" }, tagCell(e, d.who)),
        el("td", { class: "nowrap" }, e.txHash ? txLink(e.txHash) : "n/a"),
      );
    })
    : el("tr", {}, el("td", { colspan: 5, class: "muted" }, "Nothing recorded yet.")));
  const n = entries.length;
  fill("activity-count", n ? `${n} onchain action${n === 1 ? "" : "s"}, newest first. Times are UTC.` : "");
}

function renderFooter() {
  const b = state.build;
  fill("built", b?.at
    ? [`Page built ${fmtUtc(Date.parse(b.at))}`, b.commit ? " from commit " : "", b.commit ? link(`${CONFIG.repo}/commit/${b.commit}`, b.commit.slice(0, 7), "mono") : null, "."]
    : "");
}

function render() {
  const now = Date.now();
  renderLive();
  renderSession(now);
  renderMoney();
  renderPolicy(now);
  renderPrice();
  renderIdentity();
  renderActivity();
  renderFooter();
  document.body.dataset.ready = "true";
}

let busy = false;
async function refresh() {
  if (busy) return;
  busy = true;
  $("refresh").disabled = true;
  try {
    await loadFiles();
    render(); // the ledger is on screen before the chain answers
    await loadChain();
    render();
  } finally {
    busy = false;
    $("refresh").disabled = false;
  }
}

$("refresh").addEventListener("click", refresh);
refresh();
setInterval(refresh, 60_000);
setInterval(render, 15_000); // keeps the countdowns honest between refreshes
