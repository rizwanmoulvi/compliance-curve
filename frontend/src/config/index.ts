import { type Address, type Chain, defineChain } from "viem";
import { bscTestnet } from "viem/chains";

export interface Deployment {
  network: string;
  chainId: number;
  harness: "local" | "openfour-fork";
  startBlock: number;
  presetId: string;
  contracts: {
    core: Address;
    tools: Address;
    wbnb: Address;
    validator: Address;
    identityRegistry: Address;
    identityRegistryStorage: Address;
    trustedIssuersRegistry: Address;
    claimTopicsRegistry: Address;
    claimIssuer: Address;
    implementationAuthority: Address;
    verificationDesk: Address;
  };
  claimTopics: string[];
  demoAccounts: Partial<Record<"admin" | "creator" | "investorA" | "investorB" | "investorC" | "investorD", Address>>;
  demoToken: Address;
}

// Deployment files are written by scripts/local-up.ts and scripts/register-preset.ts.
const files = import.meta.glob<{ default: Deployment }>("./deployment.*.json", { eager: true });

export const NETWORK = (import.meta.env.VITE_NETWORK as string | undefined) ?? "local";
const file = files[`./deployment.${NETWORK}.json`];

export const deployment: Deployment | null = file?.default ?? null;
export const isConfigured =
  !!deployment && deployment.contracts.core !== "0x0000000000000000000000000000000000000000";
export const isLocal = NETWORK === "local";

export const hardhatLocal = defineChain({
  id: 31337,
  name: "Hardhat (local)",
  nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
  testnet: true,
});

export const chain: Chain = isLocal ? hardhatLocal : bscTestnet;
export const explorer = isLocal ? null : "https://testnet.bscscan.com";
export const presetId = BigInt(deployment?.presetId ?? "0");

export const DEMO_ROLES: { key: keyof Deployment["demoAccounts"]; label: string; hint: string }[] = [
  { key: "admin", label: "Compliance admin", hint: "Desk operator, claim signer, token agent" },
  { key: "creator", label: "Creator", hint: "Launches tokens (Core signer on the dev fork)" },
  { key: "investorA", label: "Investor A", hint: "Verified, country 250" },
  { key: "investorB", label: "Investor B", hint: "Not verified" },
  { key: "investorC", label: "Investor C", hint: "Verified, country 276" },
  { key: "investorD", label: "Investor D", hint: "Verified, restricted country 408" },
];
