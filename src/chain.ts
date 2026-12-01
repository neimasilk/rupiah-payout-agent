import { createPublicClient, erc20Abi, formatUnits, http, type Address } from "viem";
import { celo } from "viem/chains";
import { IDRX, IDRX_DECIMALS, USDT, USDT_DECIMALS } from "./config.js";

export const publicClient = createPublicClient({ chain: celo, transport: http("https://forno.celo.org") });

export async function balances(addr: Address) {
  const [celoWei, usdt, idrx] = await Promise.all([
    publicClient.getBalance({ address: addr }),
    publicClient.readContract({ address: USDT, abi: erc20Abi, functionName: "balanceOf", args: [addr] }),
    publicClient.readContract({ address: IDRX, abi: erc20Abi, functionName: "balanceOf", args: [addr] }),
  ]);
  return { celoWei, usdt, idrx };
}

export function fmtBalances(b: { celoWei: bigint; usdt: bigint; idrx: bigint }): string {
  return `${formatUnits(b.celoWei, 18)} CELO · ${formatUnits(b.usdt, USDT_DECIMALS)} USD₮ · ${formatUnits(b.idrx, IDRX_DECIMALS)} IDRX`;
}
