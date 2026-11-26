import { getPublicClient, simulateContract, waitForTransactionReceipt, writeContract } from "@wagmi/core";
import type { Abi, Address, Hash, TransactionReceipt } from "viem";
import { wagmiConfig } from "../config/wagmi";
import { describeError, errorAbi, type DecodedError } from "./errors";

export class TxError extends Error {
  constructor(public decoded: DecodedError, public hash?: Hash) {
    super(decoded.message);
  }
}

export interface TxRequest {
  address: Address;
  abi: Abi | readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
  account: Address;
}

/**
 * Simulate, send, wait. Simulation decodes compliance errors before the wallet opens.
 * `bypassChecks` skips simulation and gas estimation and sends the transaction anyway, to show
 * the contract (not the frontend) rejecting it. The decoded reason is still returned.
 */
export async function sendTx(req: TxRequest, opts: { bypassChecks?: boolean } = {}): Promise<TransactionReceipt> {
  const abi = [...(req.abi as Abi), ...errorAbi] as Abi;
  const base = { address: req.address, abi, functionName: req.functionName, args: req.args ?? [], value: req.value, account: req.account } as any;
  let hash: Hash | undefined;
  try {
    if (!opts.bypassChecks) await simulateContract(wagmiConfig, base);
    hash = await writeContract(wagmiConfig, opts.bypassChecks ? { ...base, gas: 3_000_000n } : base);
    const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });
    if (receipt.status === "reverted") throw await replayRevert(base, receipt, hash);
    return receipt;
  } catch (e) {
    if (e instanceof TxError) throw e;
    throw new TxError(describeError(e), hash ?? findHash(e));
  }
}

async function replayRevert(base: any, receipt: TransactionReceipt, hash: Hash): Promise<TxError> {
  try {
    const client = getPublicClient(wagmiConfig)!;
    await client.simulateContract({ ...base, blockNumber: receipt.blockNumber - 1n });
    return new TxError({ name: "Reverted", message: "Transaction reverted on-chain." }, hash);
  } catch (e) {
    return new TxError(describeError(e), hash);
  }
}

/** A transaction hash only if the error carries one as a field (revert data can look like a hash). */
function findHash(e: unknown): Hash | undefined {
  for (let cur: any = e, depth = 0; cur && depth < 8; cur = cur.cause, depth++) {
    // data.txHash: Hardhat mines a reverting eth_sendTransaction but reports it as an RPC error carrying the hash.
    for (const v of [cur.transactionHash, cur.hash, cur.receipt?.transactionHash, cur.data?.txHash]) {
      if (typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v)) return v as Hash;
    }
  }
  return undefined;
}
