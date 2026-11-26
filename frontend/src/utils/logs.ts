import { getPublicClient } from "@wagmi/core";
import type { AbiEvent, Address, Log } from "viem";
import { wagmiConfig } from "../config/wagmi";
import { deployment } from "../config";

/** Chunked `getLogs` from the deployment block, so public RPCs with range limits still work. */
export async function fetchLogs(params: {
  address: Address | Address[];
  events: readonly AbiEvent[];
  args?: Record<string, unknown>;
  fromBlock?: bigint;
}): Promise<(Log & { args: any; eventName: string })[]> {
  const client = getPublicClient(wagmiConfig)!;
  const latest = await client.getBlockNumber();
  let from = params.fromBlock ?? BigInt(deployment?.startBlock ?? 0);
  let span = 40_000n;
  const out: any[] = [];
  while (from <= latest) {
    const to = from + span - 1n > latest ? latest : from + span - 1n;
    try {
      const logs =
        params.events.length === 1
          ? await client.getLogs({ address: params.address, event: params.events[0], args: params.args as any, fromBlock: from, toBlock: to })
          : await client.getLogs({ address: params.address, events: params.events, fromBlock: from, toBlock: to });
      out.push(...logs);
      from = to + 1n;
    } catch (e) {
      if (span <= 1_000n) throw e;
      span /= 4n;
    }
  }
  return out;
}

export async function blockTime(blockNumber: bigint): Promise<number> {
  const client = getPublicClient(wagmiConfig)!;
  const b = await client.getBlock({ blockNumber });
  return Number(b.timestamp);
}
