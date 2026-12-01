import { randomBytes } from "node:crypto";
import { keccak256, toHex, type Address, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { CHAIN_ID, IDRX, TEXTILE_API, USDT } from "./config.js";

/** Textile FX RFQ API v2 (https://fx-docs.textilecredit.com/api/v2/rfq.html), keyless wallet mode. */

export type TakerProof = { nonce: Hex; issuedAt: number; signature: Hex; nonceSecret?: Hex };

export type FirmQuote = {
  rfqId: string;
  claimToken: string;
  sellAmount: bigint;
  buyAmount: bigint;
  feeAmount: bigint;
  takerPays: bigint;
  reactor: Address;
  expiresAt: string;
  approval: { to: Address; data: Hex };
  swap: { to: Address; data: Hex };
};

export class ProofRequired extends Error {
  constructor() {
    super("Textile wants a fresh proof that the owner controls the wallet (run: npm run owner -- authorize-quotes)");
  }
}

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${TEXTILE_API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(75_000), // a cold corridor can hold the request ~70 s
  });
  const json: any = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

/** Indicative price, no wallet, nothing reserved. */
export async function previewUsdtToIdrx(sellAmount: bigint) {
  const { status, json } = await post("/rfq/preview", {
    chainId: CHAIN_ID, sellToken: USDT, buyToken: IDRX, sellAmount: sellAmount.toString(),
  });
  if (status !== 200 || json?.data?.status !== "preview") {
    throw new Error(`Textile preview failed (${status}): ${JSON.stringify(json).slice(0, 300)}`);
  }
  return { buyAmount: BigInt(json.data.buyAmount), feeAmount: BigInt(json.data.feeAmount), available: BigInt(json.data.availableSellAmount) };
}

const TAKER_CONTROL_TYPES = {
  TakerControl: [
    { name: "taker", type: "address" },
    { name: "chainId", type: "uint256" },
    { name: "nonce", type: "bytes32" },
    { name: "issuedAt", type: "uint256" },
  ],
} as const;

/**
 * The owner signs Textile's TakerControl v1 message for the wallet. With `withSecret`, the nonce is the
 * hash of a secret that travels with the proof, which lets the agent present it later (Textile honours it
 * for RFQ requests for about 12 hours). The agent never sees the owner key, only this one-purpose proof.
 */
export async function signTakerProof(owner: PrivateKeyAccount, withSecret: boolean): Promise<TakerProof> {
  const secret = toHex(randomBytes(32));
  const nonce = withSecret ? keccak256(secret) : secret;
  const issuedAt = Date.now(); // Unix milliseconds
  const signature = await owner.signTypedData({
    domain: { name: "Textile Taker Control", version: "1", chainId: CHAIN_ID },
    types: TAKER_CONTROL_TYPES,
    primaryType: "TakerControl",
    message: { taker: owner.address, chainId: BigInt(CHAIN_ID), nonce, issuedAt: BigInt(issuedAt) },
  });
  return withSecret ? { nonce, issuedAt, signature, nonceSecret: secret } : { nonce, issuedAt, signature };
}

/** Firm, maker-signed quote bound to `taker`. Throws ProofRequired when Textile has no live proof for it. */
export async function requestUsdtToIdrx(taker: Address, sellAmount: bigint, proof?: TakerProof): Promise<FirmQuote> {
  const body: Record<string, unknown> = {
    chainId: CHAIN_ID, sellToken: USDT, buyToken: IDRX, sellAmount: sellAmount.toString(), taker,
  };
  if (proof) body.takerProof = proof;
  const { status, json } = await post("/rfq/request", body);
  if (status === 401 && json?.error?.details?.reason === "proof_of_control_required") throw new ProofRequired();
  const d = json?.data;
  if (status !== 200 || d?.status !== "quoted") {
    throw new Error(`Textile gave no firm quote (${status}): ${JSON.stringify(json).slice(0, 400)}`);
  }
  return {
    rfqId: d.rfqId,
    claimToken: d.claimToken,
    sellAmount: BigInt(d.quote.sellAmount),
    buyAmount: BigInt(d.quote.buyAmount),
    feeAmount: BigInt(d.quote.feeAmount),
    takerPays: BigInt(d.quote.takerPays),
    reactor: d.quote.reactor,
    expiresAt: d.quote.expiresAt,
    approval: { to: d.transactions.approval.to, data: d.transactions.approval.data },
    swap: { to: d.transactions.swap.to, data: d.transactions.swap.data },
  };
}

/** Optional: tell Textile which transaction filled the RFQ. */
export async function reportFill(q: FirmQuote, txHash: Hex) {
  const { status } = await post(`/rfq/${q.rfqId}/submit`, { txHash }, { "X-Rfq-Claim": q.claimToken });
  return status;
}
