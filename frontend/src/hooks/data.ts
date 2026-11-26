import { useQuery } from "@tanstack/react-query";
import { readContract, simulateContract } from "@wagmi/core";
import { getAbiItem, parseEther, type AbiEvent, type Address, type Hex } from "viem";
import { wagmiConfig } from "../config/wagmi";
import { deployment, presetId } from "../config";
import { complianceTokenAbi, coreAbi, customDataAbi, deskAbi, identityRegistryAbi, tradeModuleAbi, vaultAbi } from "../contracts/abis";
import { coreSignerAbi, curveAbi, toolsEstimateAbi } from "../contracts/extra";
import { fetchLogs, blockTime } from "../utils/logs";
import { decodeRuleCheck, describeError, type DecodedError } from "../utils/errors";
import { ZERO } from "../utils/format";

const c = () => deployment!.contracts;
const read = <T = any>(address: Address, abi: any, functionName: string, args: readonly unknown[] = []) =>
  readContract(wagmiConfig, { address, abi, functionName, args } as any) as Promise<T>;

const REFRESH = 3_000;

export interface Launch {
  token: Address;
  name: string;
  symbol: string;
  creator: Address;
  vault: Address;
  curve: Address;
  trade: Address;
  customData: Address;
  tokenModule: Address;
  migrate: Address;
  quoteAsset: Address;
  maxSupply: bigint;
  saleAmount: bigint;
  raiseAmount: bigint;
  tokenUri: string;
  blockNumber: bigint;
  txHash: Hex;
}

export interface LaunchState {
  remainingForSale: bigint;
  totalRaised: bigint;
  phase: number;
  lastPrice: bigint;
  compliance: {
    identityRegistry: Address;
    owner: Address;
    requireVerification: boolean;
    maxBalance: bigint;
    maxHolders: bigint;
    holderCount: bigint;
    transferPolicy: number;
    paused: boolean;
    restrictedCountries: readonly number[];
  };
}

async function loadLaunches(): Promise<Launch[]> {
  const event = getAbiItem({ abi: coreAbi, name: "TokenCreated" }) as AbiEvent;
  const logs = await fetchLogs({ address: c().core, events: [event], args: { presetId } });
  return logs
    .map((l) => ({
      token: l.args.token,
      name: l.args.name,
      symbol: l.args.symbol,
      creator: l.args.creator,
      vault: l.args.vault,
      curve: l.args.curveModule,
      trade: l.args.tradeModule,
      customData: l.args.customData,
      tokenModule: l.args.tokenModule,
      migrate: l.args.migrateModule,
      quoteAsset: l.args.quoteAsset,
      maxSupply: l.args.maxSupply,
      saleAmount: l.args.saleAmount,
      raiseAmount: l.args.raiseAmount,
      tokenUri: l.args.tokenMetaUri,
      blockNumber: l.blockNumber!,
      txHash: l.transactionHash!,
    }))
    .reverse();
}

export async function loadLaunchState(l: Launch): Promise<LaunchState> {
  const [remainingForSale, totalRaised, phase, compliance] = await Promise.all([
    read<bigint>(l.vault, vaultAbi, "remainingForSale"),
    read<bigint>(l.vault, vaultAbi, "totalRaised"),
    read<number>(l.vault, vaultAbi, "phase"),
    read<LaunchState["compliance"]>(l.token, complianceTokenAbi, "complianceState"),
  ]);
  const lastPrice = await read<bigint>(l.curve, curveAbi, "getLastPrice", [l.token, remainingForSale, totalRaised]).catch(() => 0n);
  return { remainingForSale, totalRaised, phase: Number(phase), lastPrice, compliance };
}

export function useLaunches() {
  return useQuery({ queryKey: ["launches"], queryFn: loadLaunches, enabled: !!deployment, refetchInterval: 10_000 });
}

export function useLaunch(token?: Address) {
  const launches = useLaunches();
  const launch = launches.data?.find((l) => l.token.toLowerCase() === token?.toLowerCase());
  return { ...launches, launch };
}

export function useLaunchState(l?: Launch) {
  return useQuery({
    queryKey: ["launchState", l?.token],
    queryFn: () => loadLaunchState(l!),
    enabled: !!l,
    refetchInterval: REFRESH,
  });
}

export function useAllLaunchStates(launches?: Launch[]) {
  return useQuery({
    queryKey: ["launchStates", launches?.map((l) => l.token).join(",")],
    queryFn: async () => Object.fromEntries(await Promise.all((launches ?? []).map(async (l) => [l.token, await loadLaunchState(l)]))),
    enabled: !!launches?.length,
    refetchInterval: 6_000,
  });
}

export interface Identity {
  registered: boolean;
  verified: boolean;
  country: number;
  identity: Address;
  request: { status: number; requestedCountry: number; approvedCountry: number; requestedAt: bigint; decidedAt: bigint };
  claims: { topic: bigint; label: string; present: boolean; valid: boolean }[];
}

export const CLAIM_LABELS = ["KYC_VERIFIED", "COUNTRY_ELIGIBLE", "INVESTOR_ELIGIBLE"];
const identityAbi = [
  {
    type: "function", name: "getClaim", stateMutability: "view",
    inputs: [{ name: "_claimId", type: "bytes32" }],
    outputs: [
      { name: "topic", type: "uint256" }, { name: "scheme", type: "uint256" }, { name: "issuer", type: "address" },
      { name: "signature", type: "bytes" }, { name: "data", type: "bytes" }, { name: "uri", type: "string" },
    ],
  },
] as const;
const issuerAbi = [
  {
    type: "function", name: "isClaimValid", stateMutability: "view",
    inputs: [{ name: "identity", type: "address" }, { name: "topic", type: "uint256" }, { name: "sig", type: "bytes" }, { name: "data", type: "bytes" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export async function loadIdentity(wallet: Address): Promise<Identity> {
  const { encodeAbiParameters, keccak256 } = await import("viem");
  const [verified, registered, country, identity, req] = await Promise.all([
    read<boolean>(c().identityRegistry, identityRegistryAbi, "isVerified", [wallet]),
    read<boolean>(c().identityRegistry, identityRegistryAbi, "contains", [wallet]),
    read<number>(c().identityRegistry, identityRegistryAbi, "investorCountry", [wallet]),
    read<Address>(c().identityRegistry, identityRegistryAbi, "identity", [wallet]),
    read<readonly [number, number, number, bigint, bigint]>(c().verificationDesk, deskAbi, "requests", [wallet]),
  ]);
  const idAddr = identity !== ZERO ? identity : await read<Address>(c().verificationDesk, deskAbi, "identityAddressOf", [wallet]);
  const claims = await Promise.all(
    deployment!.claimTopics.map(async (t, i) => {
      const topic = BigInt(t);
      const claimId = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [c().claimIssuer, topic]));
      try {
        const [foundTopic, , , sig, data] = await read<readonly [bigint, bigint, Address, Hex, Hex, string]>(idAddr, identityAbi, "getClaim", [claimId]);
        const present = foundTopic === topic;
        const valid = present && (await read<boolean>(c().claimIssuer, issuerAbi, "isClaimValid", [idAddr, topic, sig, data]));
        return { topic, label: CLAIM_LABELS[i] ?? `TOPIC_${i}`, present, valid };
      } catch {
        return { topic, label: CLAIM_LABELS[i] ?? `TOPIC_${i}`, present: false, valid: false };
      }
    }),
  );
  return {
    verified,
    registered,
    country: Number(country),
    identity,
    request: { status: Number(req[0]), requestedCountry: Number(req[1]), approvedCountry: Number(req[2]), requestedAt: req[3], decidedAt: req[4] },
    claims,
  };
}

export function useIdentity(wallet?: Address) {
  return useQuery({ queryKey: ["identity", wallet], queryFn: () => loadIdentity(wallet!), enabled: !!wallet && !!deployment, refetchInterval: REFRESH });
}

export interface Holding {
  balance: bigint;
  frozen: boolean;
  frozenTokens: bigint;
  isAgent: boolean;
  isOwner: boolean;
  /** Why a 1-token buy would fail right now, or null when the wallet may buy. */
  buyBlock: DecodedError | null;
  sellBlock: DecodedError | null;
  bought: bigint;
}

export function useHolding(l?: Launch, wallet?: Address) {
  return useQuery({
    queryKey: ["holding", l?.token, wallet],
    enabled: !!l && !!wallet,
    refetchInterval: REFRESH,
    queryFn: async (): Promise<Holding> => {
      const t = l!.token;
      const w = wallet!;
      const [balance, frozen, frozenTokens, isAgent, owner, buyCheck, bought] = await Promise.all([
        read<bigint>(t, complianceTokenAbi, "balanceOf", [w]),
        read<boolean>(t, complianceTokenAbi, "isFrozen", [w]),
        read<bigint>(t, complianceTokenAbi, "getFrozenTokens", [w]),
        read<boolean>(t, complianceTokenAbi, "isAgent", [w]),
        read<Address>(t, complianceTokenAbi, "owner"),
        read<Hex>(t, complianceTokenAbi, "complianceCheckBuy", [w, parseEther("1")]),
        read<bigint>(l!.customData, customDataAbi, "totalPurchased", [w]).catch(() => 0n),
      ]);
      const sellCheck = await read<Hex>(t, complianceTokenAbi, "complianceCheckSell", [w, balance > 0n ? 1n : 0n]);
      return {
        balance, frozen, frozenTokens, isAgent, isOwner: owner.toLowerCase() === w.toLowerCase(),
        buyBlock: decodeRuleCheck(buyCheck), sellBlock: balance > 0n ? decodeRuleCheck(sellCheck) : null, bought,
      };
    },
  });
}

export function useTradeConfig(l?: Launch) {
  return useQuery({
    queryKey: ["tradeConfig", l?.trade],
    enabled: !!l,
    queryFn: async () => {
      const r = await read<readonly [bigint, bigint, bigint, number, number, Address]>(l!.trade, tradeModuleAbi, "config");
      return { maxBuyPerTx: r[0], maxSellPerTx: r[1], maxCumulativeBuy: r[2], buyFeeBps: r[3], sellFeeBps: r[4], feeRecipient: r[5] };
    },
  });
}

const descriptorAbi = [
  { type: "function", name: "descriptor", stateMutability: "view", inputs: [], outputs: [{ type: "bytes8" }, { type: "string" }, { type: "string" }] },
] as const;

/** Which migrate module this launch was created with: settlement (current) or the legacy locked one. */
export function useMigratePolicy(l?: Launch) {
  return useQuery({
    queryKey: ["migratePolicy", l?.migrate],
    enabled: !!l,
    staleTime: Infinity,
    queryFn: async () => {
      const r = await read<readonly [Hex, string, string]>(l!.migrate, descriptorAbi, "descriptor");
      return { tag: r[1], settles: r[1] === "module.migrate.compliance_settlement" };
    },
  });
}

export interface Estimate {
  curveQuote: bigint;
  totalFee: bigint;
  userPays: bigint;
  userReceives: bigint;
  tokenAmount: bigint;
  executionPrice: bigint;
}

/** Calls Tools.estimateBuy/Sell; a compliance rejection comes back as a decoded error. */
export async function estimate(isBuy: boolean, token: Address, trader: Address, amount: bigint): Promise<{ est?: Estimate; error?: DecodedError }> {
  try {
    const { result } = await simulateContract(wagmiConfig, {
      address: c().tools, abi: toolsEstimateAbi, functionName: isBuy ? "estimateBuy" : "estimateSell",
      args: [token, trader, amount, 0n, "0x"], account: trader,
    } as any);
    return { est: result as unknown as Estimate };
  } catch (e) {
    return { error: describeError(e) };
  }
}

export function useCoreSigner() {
  return useQuery({ queryKey: ["coreSigner"], enabled: !!deployment, queryFn: () => read<Address>(c().core, coreSignerAbi, "signer") });
}

export interface ActivityItem {
  kind: string;
  blockNumber: bigint;
  txHash: Hex;
  time?: number;
  args: any;
}

const TOKEN_EVENTS = [
  "AddressFrozen", "TokensFrozen", "TokensUnfrozen", "Paused", "Unpaused", "ForcedTransfer", "RecoverySuccess",
  "CountryRestrictionUpdated", "MaxBalanceUpdated", "MaxHoldersUpdated", "TransferPolicyUpdated", "AgentAdded", "AgentRemoved", "Transfer",
] as const;

export function useActivity(l?: Launch) {
  return useQuery({
    queryKey: ["activity", l?.token],
    enabled: !!l,
    refetchInterval: 5_000,
    queryFn: async (): Promise<{ trades: ActivityItem[]; events: ActivityItem[] }> => {
      const tradeEvent = getAbiItem({ abi: coreAbi, name: "TradeExecuted" }) as AbiEvent;
      const tokenEvents = TOKEN_EVENTS.map((n) => getAbiItem({ abi: complianceTokenAbi, name: n }) as AbiEvent);
      const [tradeLogs, tokenLogs] = await Promise.all([
        fetchLogs({ address: c().core, events: [tradeEvent], args: { token: l!.token }, fromBlock: l!.blockNumber }),
        fetchLogs({ address: l!.token, events: tokenEvents, fromBlock: l!.blockNumber }),
      ]);
      const times = new Map<bigint, number>();
      const blocks = [...new Set([...tradeLogs, ...tokenLogs].map((x) => x.blockNumber!))];
      await Promise.all(blocks.map(async (b) => times.set(b, await blockTime(b))));
      const map = (x: any): ActivityItem => ({ kind: x.eventName, blockNumber: x.blockNumber, txHash: x.transactionHash, time: times.get(x.blockNumber), args: x.args });
      const vault = l!.vault.toLowerCase();
      return {
        trades: tradeLogs.map(map).reverse(),
        // Wallet-to-wallet transfers only; vault buy/sell legs are already shown as trades.
        events: tokenLogs
          .filter((x) => x.eventName !== "Transfer" || (x.args.from !== ZERO && x.args.from.toLowerCase() !== vault && x.args.to.toLowerCase() !== vault))
          .map(map)
          .reverse(),
      };
    },
  });
}

export interface Applicant {
  wallet: Address;
  status: number;
  requestedCountry: number;
  approvedCountry: number;
  requestedAt: number;
  verified: boolean;
  country: number;
}

export const REQUEST_STATUS = ["None", "Pending", "Approved", "Rejected", "Revoked"] as const;

export function useApplicants() {
  return useQuery({
    queryKey: ["applicants"],
    enabled: !!deployment,
    refetchInterval: REFRESH,
    queryFn: async (): Promise<Applicant[]> => {
      const list = await read<Address[]>(c().verificationDesk, deskAbi, "applicants", [0n, 500n]);
      return Promise.all(
        list.map(async (wallet) => {
          const [r, verified, country] = await Promise.all([
            read<readonly [number, number, number, bigint, bigint]>(c().verificationDesk, deskAbi, "requests", [wallet]),
            read<boolean>(c().identityRegistry, identityRegistryAbi, "isVerified", [wallet]),
            read<number>(c().identityRegistry, identityRegistryAbi, "investorCountry", [wallet]),
          ]);
          return { wallet, status: Number(r[0]), requestedCountry: Number(r[1]), approvedCountry: Number(r[2]), requestedAt: Number(r[3]), verified, country: Number(country) };
        }),
      );
    },
  });
}

export function useDeskRole(wallet?: Address) {
  return useQuery({
    queryKey: ["deskRole", wallet],
    enabled: !!wallet && !!deployment,
    queryFn: async () => {
      const [isOperator, owner] = await Promise.all([
        read<boolean>(c().verificationDesk, deskAbi, "isOperator", [wallet!]),
        read<Address>(c().verificationDesk, deskAbi, "owner"),
      ]);
      return { isOperator: isOperator || owner.toLowerCase() === wallet!.toLowerCase() };
    },
  });
}
