import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Hash, TransactionReceipt } from "viem";
import { sendTx, TxError, type TxRequest } from "../utils/tx";
import type { DecodedError } from "../utils/errors";

export type TxState =
  | { status: "idle" }
  | { status: "pending"; label?: string }
  | { status: "success"; hash: Hash; label?: string }
  | { status: "error"; error: DecodedError; hash?: Hash };

/** Runs one or more steps (signatures, transactions) and refreshes on-chain reads afterwards. */
export function useTx() {
  const [state, setState] = useState<TxState>({ status: "idle" });
  const qc = useQueryClient();

  async function run<T>(label: string, fn: (progress: (label: string) => void) => Promise<T>): Promise<T | undefined> {
    setState({ status: "pending", label });
    try {
      const result = await fn((l) => setState({ status: "pending", label: l }));
      const hash = (result as any)?.transactionHash as Hash | undefined;
      setState(hash ? { status: "success", hash, label } : { status: "idle" });
      await qc.invalidateQueries();
      return result;
    } catch (e) {
      const err = e instanceof TxError ? e : new TxError({ name: "Error", message: (e as Error).message ?? String(e) });
      setState({ status: "error", error: err.decoded, hash: err.hash });
      await qc.invalidateQueries();
      return undefined;
    }
  }

  const send = (label: string, req: TxRequest, opts?: { bypassChecks?: boolean }) =>
    run<TransactionReceipt>(label, () => sendTx(req, opts));

  return { state, run, send, reset: () => setState({ status: "idle" }), busy: state.status === "pending" };
}
