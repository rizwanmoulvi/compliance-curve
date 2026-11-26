/**
 * Step 2 on BSC Testnet: register the Compliance Curve preset on YOUR OpenFour fork Registry.
 *
 *   FORK_JSON=../openfour-docs/developer/fork-deploy/out/fork-deployment.json \
 *     npx hardhat run scripts/register-preset.ts --network bsctestnet
 *
 * - Reuses the fork's VAULT_BASIC and CURVE_BONDING modules (no custom vault or curve).
 * - Deploys and upserts: token impl (token.compliance), token / trade / custom-data / settlement-migrate modules.
 * - Deploys ComplianceCurvePresetValidator bound to the identity registry from step 1, then upsertPreset.
 * - Copies the fork's bondingV1 FeeRouter config to the new preset when present (as the starter's register.js does).
 * - Writes deployments/bsc-testnet.json and frontend/src/config/deployment.bsctestnet.json.
 *
 * Mirrors openfour-docs/developer/startup/scripts/register.js. Not yet run against a live fork; see docs/DEPLOYMENT.md.
 */
import { ethers } from "hardhat";
import { ZeroHash } from "ethers";
import { COMPLIANCE_PRESET_ID } from "./lib/deploy";
import { PRESET_TAGS, moduleKey } from "./lib/encoding";
import { FEE_ROUTER_ABI, connectFork, overrides, readDeployment, writeDeployment, writeFrontendConfig } from "./lib/testnet";

const KIND = { token: 0, vault: 1, curve: 2, trade: 3, migrate: 4, customData: 5 } as const;
const VERSION = "1.0.0";

async function main() {
  const { signer, chainId, fork, registry, coreAddr, toolsAddr, wbnb } = await connectFork();
  const prior = readDeployment();
  const identityRegistry: string | undefined = prior.identity?.identityRegistry;
  if (!identityRegistry) throw new Error("Run scripts/deploy-compliance.ts first (no identity registry in deployments/bsc-testnet.json).");
  const presetId = BigInt(process.env.PRESET_ID || prior.presetId || COMPLIANCE_PRESET_ID);
  const ov = overrides();

  // Reused fork modules.
  const reuse = async (alias: string) => {
    const key = fork.moduleIds?.[alias];
    if (!key) throw new Error(`fork.json has no moduleIds.${alias}`);
    const impl: string = await registry.getModuleImplementation(key);
    if (impl === ethers.ZeroAddress) throw new Error(`${alias} is not registered on this fork`);
    console.log(`reuse ${alias} -> ${impl}`);
    return { key, impl };
  };
  const vault = await reuse("VAULT_BASIC");
  const curve = await reuse("CURVE_BONDING");

  // Our modules.
  const deploy = async (name: string, args: unknown[] = []) => {
    const c = await ethers.deployContract(name, args, { ...ov });
    await c.waitForDeployment();
    return c.getAddress();
  };
  const register = async (contract: string, keySource: string, kind: number) => {
    const impl = await deploy(contract);
    const key = moduleKey(keySource);
    const meta = { moduleId: key, version: VERSION, name: contract, description: `Compliance Curve ${contract}`, author: signer.address, feeShareBps: 0 };
    await (await registry.upsertModule(key, impl, kind, meta, true, ov)).wait();
    console.log(`registered ${keySource} -> ${impl}`);
    return { key, impl, keySource };
  };
  const token = await register("ComplianceTokenModule", PRESET_TAGS.tokenModule, KIND.token);
  const trade = await register("ComplianceTradeModule", PRESET_TAGS.trade, KIND.trade);
  const migrate = await register("ComplianceSettlementMigrateModule", PRESET_TAGS.migrate, KIND.migrate);
  const customData = await register("ComplianceCustomDataModule", PRESET_TAGS.customData, KIND.customData);

  const tokenImplId = moduleKey(PRESET_TAGS.tokenImpl);
  const tokenImpl = await deploy("ComplianceToken");
  await (await registry.upsertTokenImpl(tokenImplId, tokenImpl, VERSION, ov)).wait();
  console.log(`registered token impl ${PRESET_TAGS.tokenImpl} -> ${tokenImpl}`);

  const validator = await deploy("ComplianceCurvePresetValidator", [
    { expectedPresetId: presetId, identityRegistry, requiredQuoteAsset: wbnb, requireVerification: true },
  ]);

  await (await registry.upsertPreset({
    id: presetId,
    name: "Compliance Curve",
    description: "Permissioned bonding-curve launch: ERC-3643 identity checks on every transfer; a sold-out launch settles (raise to creator, no DEX pool).",
    version: VERSION,
    active: true,
    createEnabled: true,
    validator,
    tokenModuleId: token.key,
    vaultModuleId: vault.key,
    curveModuleId: curve.key,
    tradeModuleId: trade.key,
    migrateModuleId: migrate.key,
    tokenImplId,
    customDataId: customData.key ?? ZeroHash,
    author: signer.address,
  }, ov)).wait();

  if (fork.addresses.feeRouter && fork.presets?.bondingV1) {
    try {
      const feeRouter = await ethers.getContractAt(FEE_ROUTER_ABI, fork.addresses.feeRouter, signer);
      const cfg = await feeRouter.presetFeeConfig(fork.presets.bondingV1);
      if (cfg.active) {
        await (await feeRouter.setPresetFeeConfig(presetId, {
          protocolFeeBps: cfg.protocolFeeBps, developerFeePoolBps: cfg.developerFeePoolBps, maxProtocolDevFeeBps: cfg.maxProtocolDevFeeBps,
          maxTaxBps: cfg.maxTaxBps, maxTaxTiers: cfg.maxTaxTiers, active: true, partnerProtocolShareBps: cfg.partnerProtocolShareBps,
        }, ov)).wait();
        console.log("copied bondingV1 fee config");
      }
    } catch (e) {
      console.warn(`fee config copy skipped: ${(e as Error).message}`);
    }
  }

  const onChain = await registry.getPreset(presetId);
  if (!onChain.active || !onChain.createEnabled) throw new Error("preset not active after upsert");

  const d = writeDeployment({
    chainId,
    registry: fork.addresses.registry,
    core: coreAddr,
    tools: toolsAddr,
    wbnb,
    presetId: presetId.toString(),
    validator,
    tokenImplId,
    tokenImpl,
    modules: { token, trade, migrate, customData, vault, curve },
  });
  console.log(`preset ${presetId} registered; frontend config -> ${writeFrontendConfig(d)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
