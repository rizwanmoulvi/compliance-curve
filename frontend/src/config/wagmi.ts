import { createConfig, createConnector, http } from "wagmi";
import { injected, mock } from "wagmi/connectors";
import type { Address } from "viem";
import { chain, deployment, isLocal } from "./index";

/** Hardhat's public test accounts, unlocked by `npx hardhat node`. Local network only. */
export const demoAccountList: Address[] = isLocal
  ? (Object.values(deployment?.demoAccounts ?? {}).filter(Boolean) as Address[])
  : [];

const DEMO_KEY = "compliance-curve.demo-account";

/**
 * wagmi's mock connector forwards eth_sendTransaction / personal_sign to the Hardhat node, which signs
 * for its unlocked accounts, so a presenter can switch roles in one click without a wallet extension.
 * Wrapped to give each account its own connector id and to survive page reloads.
 */
function demoConnector(account: Address) {
  return createConnector((config) => {
    const base = mock({ accounts: [account], features: { reconnect: true } })(config);
    return {
      ...base,
      id: `demo-${account.toLowerCase()}`,
      name: `Demo ${account.slice(0, 6)}`,
      async connect(params?: any) {
        const result = await base.connect(params);
        localStorage.setItem(DEMO_KEY, account.toLowerCase());
        return result as any;
      },
      async disconnect() {
        localStorage.removeItem(DEMO_KEY);
        await base.disconnect();
      },
      async isAuthorized() {
        return localStorage.getItem(DEMO_KEY) === account.toLowerCase();
      },
    };
  });
}

export const wagmiConfig = createConfig({
  chains: [chain],
  connectors: [injected({ shimDisconnect: true }), ...demoAccountList.map(demoConnector)],
  transports: {
    // BSC Testnet defaults to publicnode (same RPC as the scripts); viem's default seed node is slow for getLogs.
    [chain.id]: http((import.meta.env.VITE_RPC_URL as string | undefined) || (isLocal ? undefined : "https://bsc-testnet.publicnode.com")),
  },
  pollingInterval: isLocal ? 1_000 : 4_000,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
