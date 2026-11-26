import { RuleNotice, Spinner, SuccessNotice, TxLink } from "./ui";
import type { TxState } from "./useTx";

export function TxStatus({ state, success }: { state: TxState; success?: string }) {
  if (state.status === "idle") return null;
  if (state.status === "pending")
    return (
      <div className="flex items-center gap-2 text-sm text-muted" aria-live="polite">
        <Spinner /> {state.label ?? "Waiting for confirmation…"}
      </div>
    );
  if (state.status === "success")
    return (
      <SuccessNotice>
        {success ?? state.label ?? "Confirmed"} <span className="ml-1"><TxLink hash={state.hash} /></span>
      </SuccessNotice>
    );
  return (
    <div className="space-y-1.5">
      <RuleNotice error={state.error} title={state.hash ? "Reverted on-chain" : state.error.rule ? "Rejected by the contract" : "Failed"} />
      {state.hash && (
        <div className="text-xs text-muted">
          Failed transaction: <TxLink hash={state.hash} />
        </div>
      )}
    </div>
  );
}
