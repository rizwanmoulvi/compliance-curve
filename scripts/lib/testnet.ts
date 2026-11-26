/**
 * Shared helpers for the BSC Testnet scripts. They only ever touch a developer-owned OpenFour fork
 * (made with openfour-docs/developer/fork-deploy) and refuse to run on a mainnet chain id.
 */
import fs from "fs";
import path from "path";
import { ethers, network } from "hardhat";

export const ROOT = path.resolve(__dirname, "..", "..");
export const DEPLOYMENT_FILE = path.join(ROOT, "deployments", "bsc-testnet.json");
export const FRONTEND_FILE = path.join(ROOT, "frontend", "src", "config", "deployment.bsctestnet.json");

const MAINNETS = new Set([1, 56, 8453, 42161, 10, 137]);

/** BSC Testnet accepts 0.05 gwei; matches the official starter's overrides. */
export const overrides = () => (network.config.chainId === 97 ? { gasPrice: 50_000_000n } : {});

export const REGISTRY_ABI = [
  "function owner() view returns (address)",
  "function openFourCore() view returns (address)",
  "function openFourTool() view returns (address)",
  "function getPreset(uint256 presetId) view returns (tuple(uint256 id, string name, string description, string version, bool active, bool createEnabled, address validator, bytes32 tokenModuleId, bytes32 vaultModuleId, bytes32 curveModuleId, bytes32 tradeModuleId, bytes32 migrateModuleId, bytes32 tokenImplId, bytes32 customDataId, address author))",
  "function getModuleImplementation(bytes32 moduleKey) view returns (address)",
  "function getTokenImpl(bytes32 tokenImplId) view returns (tuple(address implementation, string version))",
  "function upsertModule(bytes32 moduleKey, address implementation, uint8 kind, tuple(bytes32 moduleId, string version, string name, string description, address author, uint16 feeShareBps) metadata, bool active)",
  "function upsertPreset(tuple(uint256 id, string name, string description, string version, bool active, bool createEnabled, address validator, bytes32 tokenModuleId, bytes32 vaultModuleId, bytes32 curveModuleId, bytes32 tradeModuleId, bytes32 migrateModuleId, bytes32 tokenImplId, bytes32 customDataId, address author) preset)",
  "function upsertTokenImpl(bytes32 tokenImplId, address implementation, string version)",
];

export const CORE_ABI = [
  "function signer() view returns (address)",
  "function wrappedNative() view returns (address)",
  "function createToken(bytes createArgs, bytes signature) payable returns (address)",
  "function tokens(address) view returns (uint32 version,address creator,uint256 presetId,address token,string name,string symbol,uint256 maxSupply,uint256 saleAmount,uint256 raiseAmount,address quoteAsset,address vault,address curveModule,address tradeModule,address migrateModule,address tokenModule,address customData,uint256 createBlock,bool exists,bool paused,bool antiSniperEnabled)",
  "event TokenCreated(uint256 requestId, uint256 indexed presetId, address indexed creator, address indexed token, string name, string symbol, uint256 maxSupply, uint256 saleAmount, uint256 raiseAmount, uint256 initialPrice, address quoteAsset, address vault, address curveModule, address tradeModule, address migrateModule, address customData, address tokenModule, string tokenMetaUri, uint256 flags, bytes encodedTags)",
];

export const FEE_ROUTER_ABI = [
  "function presetFeeConfig(uint256 presetId) view returns (uint16 protocolFeeBps, uint16 developerFeePoolBps, uint16 maxProtocolDevFeeBps, uint16 maxTaxBps, uint8 maxTaxTiers, bool active, uint256 partnerProtocolShareBps)",
  "function setPresetFeeConfig(uint256 presetId, tuple(uint16 protocolFeeBps, uint16 developerFeePoolBps, uint16 maxProtocolDevFeeBps, uint16 maxTaxBps, uint8 maxTaxTiers, bool active, uint256 partnerProtocolShareBps) cfg)",
];

export interface ForkJson {
  chainId?: number;
  deployer?: string;
  addresses: { registry: string; core?: string; tools?: string; feeRouter?: string; wbnb?: string };
  moduleIds?: Record<string, string>;
  presets?: Record<string, string>;
}

export function loadFork(): ForkJson {
  const p = process.env.FORK_JSON;
  if (!p) throw new Error("Set FORK_JSON to your fork-deploy output (out/fork-deployment.json).");
  const fork = JSON.parse(fs.readFileSync(path.resolve(p), "utf8")) as ForkJson;
  if (!fork.addresses?.registry) throw new Error(`${p} has no addresses.registry`);
  return fork;
}

export function readDeployment(): any {
  return fs.existsSync(DEPLOYMENT_FILE) ? JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, "utf8")) : {};
}

export function writeDeployment(patch: Record<string, unknown>) {
  const next = { ...readDeployment(), ...patch, updatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(DEPLOYMENT_FILE), { recursive: true });
  fs.writeFileSync(DEPLOYMENT_FILE, JSON.stringify(next, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  return next;
}

/** Signer + chain safety checks shared by every testnet script. */
export async function connect() {
  const [signer] = await ethers.getSigners();
  if (!signer) throw new Error("No account. Set DEPLOYER_PRIVATE_KEY in .env (never commit it).");
  const { chainId } = await ethers.provider.getNetwork();
  if (MAINNETS.has(Number(chainId))) throw new Error(`Refusing to run on mainnet chain ${chainId}.`);
  return { signer, chainId: Number(chainId) };
}

/** Connects to the fork Registry/Core and checks the signer owns it, like the official startup scripts. */
export async function connectFork() {
  const { signer, chainId } = await connect();
  const fork = loadFork();
  if (fork.chainId && Number(fork.chainId) !== chainId) throw new Error(`fork.json is for chain ${fork.chainId}, connected to ${chainId}`);
  if (fork.deployer && fork.deployer.toLowerCase() !== signer.address.toLowerCase()) {
    throw new Error(`Signer ${signer.address} is not the fork deployer ${fork.deployer}. Use the same key.`);
  }
  const registry = await ethers.getContractAt(REGISTRY_ABI, fork.addresses.registry, signer);
  const owner: string = await registry.owner();
  if (owner.toLowerCase() !== signer.address.toLowerCase()) throw new Error(`Registry.owner is ${owner}, not ${signer.address}`);
  const coreAddr = fork.addresses.core || (await registry.openFourCore());
  const toolsAddr = fork.addresses.tools || (await registry.openFourTool());
  const core = await ethers.getContractAt(CORE_ABI, coreAddr, signer);
  const coreSigner: string = await core.signer();
  if (coreSigner.toLowerCase() !== signer.address.toLowerCase()) {
    throw new Error(`Core.signer is ${coreSigner}; createToken must be signed by it.`);
  }
  const wbnb = fork.addresses.wbnb || (await core.wrappedNative());
  return { signer, chainId, fork, registry, core, coreAddr, toolsAddr, wbnb };
}

/** Writes the frontend config for VITE_NETWORK=bsctestnet from deployments/bsc-testnet.json. */
export function writeFrontendConfig(d: any) {
  const out = {
    network: "bsctestnet",
    chainId: 97,
    harness: "openfour-fork",
    startBlock: d.startBlock ?? 0,
    presetId: String(d.presetId ?? "0"),
    contracts: {
      core: d.core,
      tools: d.tools,
      wbnb: d.wbnb,
      validator: d.validator,
      identityRegistry: d.identity?.identityRegistry,
      identityRegistryStorage: d.identity?.identityRegistryStorage,
      trustedIssuersRegistry: d.identity?.trustedIssuersRegistry,
      claimTopicsRegistry: d.identity?.claimTopicsRegistry,
      claimIssuer: d.identity?.claimIssuer,
      implementationAuthority: d.identity?.implementationAuthority,
      verificationDesk: d.identity?.verificationDesk,
    },
    claimTopics: d.identity?.claimTopics ?? [],
    demoAccounts: {},
    demoToken: d.demoToken ?? "0x0000000000000000000000000000000000000000",
  };
  fs.writeFileSync(FRONTEND_FILE, JSON.stringify(out, null, 2));
  return FRONTEND_FILE;
}
