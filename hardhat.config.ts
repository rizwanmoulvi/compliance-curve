import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const BSC_TESTNET_RPC = process.env.BSC_TESTNET_RPC_URL || "https://bsc-testnet.publicnode.com";
const accounts = process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [];

const config: HardhatUserConfig = {
  solidity: {
    compilers: [
      // OpenFour modules and token: the official OpenFour compile environment. Do not change.
      { version: "0.8.24", settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true } },
      // Official ERC-3643 (T-REX v4) and ONCHAINID v2 sources pin solc 0.8.17.
      { version: "0.8.17", settings: { optimizer: { enabled: true, runs: 200 } } },
    ],
  },
  networks: {
    hardhat: { chainId: 31337, initialBaseFeePerGas: 0 },
    localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },
    bsctestnet: { url: BSC_TESTNET_RPC, chainId: 97, accounts },
  },
  mocha: { timeout: 120_000 },
};

export default config;
