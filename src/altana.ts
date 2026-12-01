import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  CELO,
  createClient,
  deserializeSession,
  serializeSession,
  signerFromPrivateKey,
  type Session,
} from "@altananetwork/sdk";
import type { Hex } from "viem";
import {
  AGENT_IDENTITY,
  AGENT_KEY_FILE,
  ATTRIBUTION_CODES,
  ensureStateDir,
  LEDGER_FILE,
  SESSION_FILE,
} from "./config.js";

/**
 * One Altana client for the whole project. Every `execute` it sends carries the ERC-8021 tag
 * `altana,rupiah_payout,celo_d22dcd3fff3f`, and the wallet's first admin action registers it in the
 * ERC-8004 registry under AGENT_IDENTITY.
 */
export const client = createClient({
  chains: [CELO],
  appCode: [...ATTRIBUTION_CODES],
  agentIdentity: AGENT_IDENTITY,
});

/** The agent's session signer and its granted permissions, as the owner left them in .state/. */
export function loadSession(): Session {
  if (!existsSync(SESSION_FILE) || !existsSync(AGENT_KEY_FILE)) {
    throw new Error("No session yet. The owner grants one with: npm run owner -- grant");
  }
  const stored = JSON.parse(readFileSync(SESSION_FILE, "utf8"));
  const key = readFileSync(AGENT_KEY_FILE, "utf8").trim() as Hex;
  return deserializeSession(stored, signerFromPrivateKey(key));
}

export function saveSession(session: Session, agentKey: Hex): void {
  ensureStateDir();
  writeFileSync(AGENT_KEY_FILE, agentKey + "\n", { mode: 0o600 });
  writeFileSync(SESSION_FILE, JSON.stringify(serializeSession(session), null, 2));
}

/** Append one public line per onchain action; the file is committed as the agent's activity record. */
export function record(entry: Record<string, unknown>): void {
  mkdirSync(dirname(LEDGER_FILE), { recursive: true });
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry }, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
  appendFileSync(LEDGER_FILE, line + "\n");
}
