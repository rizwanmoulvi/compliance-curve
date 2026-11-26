import { BaseError, ContractFunctionRevertedError, decodeErrorResult, type Abi, type Hex } from "viem";
import {
  complianceTokenAbi,
  coreAbi,
  openFourErrorsAbi,
  tradeModuleAbi,
  validatorAbi,
} from "../contracts/abis";
import { countryName } from "./countries";
import { fmt, short } from "./format";

/** Every custom error a Compliance Curve flow can surface, for decoding revert data. */
export const errorAbi = [
  ...complianceTokenAbi,
  ...tradeModuleAbi,
  ...coreAbi,
  ...openFourErrorsAbi,
  ...validatorAbi,
].filter((x) => x.type === "error") as Abi;

export interface DecodedError {
  name: string;
  message: string;
  rule?: string;
}

type Args = readonly unknown[];
const MESSAGES: Record<string, (a: Args) => Omit<DecodedError, "name">> = {
  ComplianceIdentityNotVerified: (a) => ({
    rule: "Identity verification",
    message: `${short(a[0] as string)} is not a verified identity. Only verified investors can buy, sell or receive this token.`,
  }),
  ComplianceCountryRestricted: (a) => ({
    rule: "Country restriction",
    message: `${short(a[0] as string)} is registered in ${countryName(a[1] as number)}, which this launch restricts.`,
  }),
  ComplianceMaxBalanceExceeded: (a) => ({
    rule: "Max wallet holding",
    message: `This would bring ${short(a[0] as string)} to ${fmt(a[1] as bigint)} tokens; the limit is ${fmt(a[2] as bigint)}.`,
  }),
  ComplianceMaxHoldersReached: (a) => ({
    rule: "Max holders",
    message: `Holder limit reached (${a[0]}/${a[1]}). New wallets cannot receive this token.`,
  }),
  ComplianceWalletFrozen: (a) => ({ rule: "Freeze", message: `Wallet ${short(a[0] as string)} is frozen by a compliance agent.` }),
  ComplianceInsufficientUnfrozenBalance: (a) => ({
    rule: "Frozen / available balance",
    message: `Only ${fmt(a[1] as bigint)} tokens are available to move; ${fmt(a[2] as bigint)} requested.`,
  }),
  ComplianceTokenPaused: () => ({ rule: "Pause", message: "The token is paused by its compliance agent." }),
  ComplianceTransferLocked: () => ({
    rule: "Transfer policy",
    message: "This launch is locked to curve buys and sells. Wallet-to-wallet transfers are disabled.",
  }),
  ComplianceNonCanonicalVaultTransfer: () => ({
    rule: "Vault path",
    message: "Tokens can only enter or leave the launch vault through OpenFour buys and sells.",
  }),
  ComplianceTradeCumulativeBuyLimit: (a) => ({
    rule: "Lifetime buy limit",
    message: `Already bought ${fmt(a[1] as bigint)}, trying ${fmt(a[2] as bigint)} more; the lifetime limit is ${fmt(a[3] as bigint)}.`,
  }),
  ComplianceTradeMissingCustomData: () => ({ message: "Launch is missing its custom-data module." }),
  ComplianceNotAgent: () => ({ message: "Only a compliance agent of this token can do that." }),
  ComplianceNotOwner: () => ({ message: "Only the token owner can change compliance rules." }),
  ComplianceSystemAddress: () => ({ message: "The launch vault and OpenFour Core cannot be frozen or force-transferred." }),
  ComplianceRecoveryIdentityMismatch: () => ({ message: "Both wallets must be registered to the same ONCHAINID first." }),
  ComplianceInvalidConfig: (a) => ({ message: `Invalid configuration: ${a[0]}` }),
  ComplianceValidatorRejected: (a) => ({ rule: "Preset validator", message: `Launch rejected: ${a[0]}.` }),
  CoreErrTradeRejected: () => ({
    rule: "Trade module",
    message: "OpenFour Core's compliance trade module rejected this trade. The wallet fails a launch rule (identity, country, freeze, limits).",
  }),
  CoreErrTradeMax: () => ({ rule: "Per-trade limit", message: "Amount is above the per-trade maximum." }),
  CoreErrTradeMin: () => ({ message: "Amount is below the per-trade minimum." }),
  CoreErrSlippage: () => ({ message: "Price moved past your slippage limit. Try again." }),
  CoreErrBadPhase: () => ({ message: "Curve trading is closed for this launch (sold out or not started)." }),
  CoreErrTokenPaused: () => ({ message: "OpenFour has paused this launch." }),
  CoreErrCurveRejected: () => ({ message: "The curve cannot fill this amount." }),
  CoreErrInsufficientNative: () => ({ message: "Not enough BNB sent for this buy." }),
};

function findRevertData(err: unknown): Hex | undefined {
  const seen = new Set<unknown>();
  const stack: unknown[] = [err];
  while (stack.length) {
    const e = stack.pop() as any;
    if (!e || typeof e !== "object" || seen.has(e)) continue;
    seen.add(e);
    for (const v of [e.data, e.data?.data, e.raw, e.error?.data]) {
      if (typeof v === "string" && /^0x[0-9a-fA-F]{8}/.test(v)) return v as Hex;
    }
    const m = typeof e.message === "string" ? e.message.match(/return data: (0x[0-9a-fA-F]+)/) : null;
    if (m) return m[1] as Hex;
    stack.push(e.cause, e.error, e.data);
  }
  return undefined;
}

export function describeError(err: unknown): DecodedError {
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (reverted?.data?.errorName) return humanize(reverted.data.errorName, reverted.data.args ?? []);
    if (reverted?.reason) return { name: "Error", message: reverted.reason };
  }
  const data = findRevertData(err);
  if (data) {
    try {
      const d = decodeErrorResult({ abi: errorAbi, data });
      return humanize(d.errorName, d.args ?? []);
    } catch {
      /* fall through */
    }
  }
  const msg = (err as any)?.shortMessage ?? (err as any)?.message ?? String(err);
  if (/User rejected|denied/i.test(msg)) return { name: "Rejected", message: "You rejected the request in your wallet." };
  const reason = msg.match(/reverted with reason string '([^']+)'/)?.[1] ?? msg.match(/reason: ([^\n]+)/)?.[1];
  return { name: "Error", message: reason ?? msg.split("\n")[0] };
}

export function humanize(name: string, args: Args): DecodedError {
  const m = MESSAGES[name];
  return m ? { name, ...m(args) } : { name, message: `${name}(${args.map(String).join(", ")})` };
}

/** Decode a rule-check result (`complianceCheckBuy` etc.): empty bytes means allowed. */
export function decodeRuleCheck(data: Hex | undefined): DecodedError | null {
  if (!data || data === "0x") return null;
  try {
    const d = decodeErrorResult({ abi: errorAbi, data });
    return humanize(d.errorName, d.args ?? []);
  } catch {
    return { name: "Unknown", message: `Rejected (${data.slice(0, 10)})` };
  }
}
