import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Address, Hex } from "viem";

/** Celo mainnet. Only mainnet activity counts for this project; there is no testnet mode. */
export const CHAIN_ID = 42220;

/** Tokens and contracts on Celo mainnet. */
export const USDT: Address = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e"; // Tether USD, 6 decimals
export const IDRX: Address = "0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22"; // Indonesian rupiah stablecoin, 2 decimals
export const TEXTILE_REACTOR: Address = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3"; // Textile FX LimitOrderReactor
export const USDT_DECIMALS = 6;
export const IDRX_DECIMALS = 2;

export const TEXTILE_API = "https://api.textilecredit.com/v2";
export const CELOSCAN_TX = "https://celoscan.io/tx/";

/**
 * ERC-8021 attribution codes carried by every action the agent executes from the wallet.
 * Key-management transactions by the owner, (the grant and the revoke) are sent by the SDK without them.
 * `celo_d22dcd3fff3f` is the code the "Agents Open for Business" hackathon issued to this entry.
 */
export const ATTRIBUTION_CODES = ["rupiah_payout", "celo_d22dcd3fff3f"] as const;

/** Public identity the wallet registers in the ERC-8004 registry after its first admin action. */
export const AGENT_IDENTITY = {
  name: "Rupiah Payout Agent",
  description:
    "Turns dollar stablecoin income into rupiah (IDRX) on Celo via Textile FX and pays an Indonesian household, acting only through a capped, revocable Altana session key.",
  endpoint: "https://github.com/neimasilk/rupiah-payout-agent",
};

/**
 * What the owner lets the agent do. The session key can call only these functions, can move at most
 * these amounts per UTC day, and dies at `SESSION_DAYS`. Relay fees are paid in CELO so the stablecoin
 * caps measure payouts only.
 */
export const SESSION_POLICY = {
  usdtPerDay: "1.2", // USD₮ the agent may convert per day
  idrxPerDay: "25000", // IDRX the agent may pay out per day (≈ US$1.36)
  days: 7,
};

/** Paths. Secrets live outside the repo; `.state/` is git-ignored. */
const ROOT = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
export const STATE_DIR = resolve(ROOT, ".state");
export const SESSION_FILE = resolve(STATE_DIR, "session.json");
export const AGENT_KEY_FILE = resolve(STATE_DIR, "agent.key");
export const QUOTE_GRANT_FILE = resolve(STATE_DIR, "quote-grant.json");
export const LEDGER_FILE = resolve(ROOT, "activity", "ledger.jsonl");

export function ensureStateDir(): void {
  if (!existsSync(STATE_DIR)) mkdirSync(STATE_DIR, { recursive: true });
}

/** The owner's admin key. Never needed by the agent loop; only for grant, quote authorisation and revoke. */
export function ownerKey(): Hex {
  const file = process.env.OWNER_KEY_FILE;
  if (!file) throw new Error("Set OWNER_KEY_FILE to the path of the owner's private key file.");
  return readFileSync(file, "utf8").trim() as Hex;
}
