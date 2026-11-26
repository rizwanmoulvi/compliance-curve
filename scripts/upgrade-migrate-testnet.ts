/**
 * BSC Testnet: switch the Compliance Curve preset's migrate slot from the locked module to
 * ComplianceSettlementMigrateModule (fix for the stranded-raise finding, F3).
 *
 * Deploys the module, upserts it under `module.migrate.compliance_settlement`, and re-upserts the
 * same preset id with only `migrateModuleId` and the description changed. Launches created earlier
 * keep their own locked migrate clone; launches created from now on settle when sold out.
 *
 *   set -a; source .env; set +a
 *   npx hardhat run scripts/upgrade-migrate-testnet.ts --network bsctestnet
 */
import { ethers } from "hardhat";
import { PRESET_TAGS, moduleKey } from "./lib/encoding";
import { connectFork, overrides, readDeployment, writeDeployment, writeFrontendConfig } from "./lib/testnet";

const KIND_MIGRATE = 4;
const VERSION = "1.1.0";
const DESCRIPTION = "Permissioned bonding-curve launch: ERC-3643 identity checks on every transfer; a sold-out launch settles (raise to creator, no DEX pool).";

async function main() {
  const { signer, registry } = await connectFork();
  const d = readDeployment();
  if (!d.presetId) throw new Error("No presetId in deployments/bsc-testnet.json; run register-preset.ts first.");
  const presetId = BigInt(d.presetId);
  const ov = overrides();

  const current = await registry.getPreset(presetId);
  const key = moduleKey(PRESET_TAGS.migrate);
  if (current.migrateModuleId === key) {
    console.log(`preset ${presetId} already uses ${PRESET_TAGS.migrate}`);
    return;
  }

  const module = await ethers.deployContract("ComplianceSettlementMigrateModule", [], { ...ov });
  await module.waitForDeployment();
  const impl = await module.getAddress();
  const meta = { moduleId: key, version: VERSION, name: "ComplianceSettlementMigrateModule", description: "Compliance Curve ComplianceSettlementMigrateModule", author: signer.address, feeShareBps: 0 };
  await (await registry.upsertModule(key, impl, KIND_MIGRATE, meta, true, ov)).wait();
  console.log(`registered ${PRESET_TAGS.migrate} -> ${impl}`);

  const tx = await registry.upsertPreset({
    id: current.id,
    name: current.name,
    description: DESCRIPTION,
    version: VERSION,
    active: current.active,
    createEnabled: current.createEnabled,
    validator: current.validator,
    tokenModuleId: current.tokenModuleId,
    vaultModuleId: current.vaultModuleId,
    curveModuleId: current.curveModuleId,
    tradeModuleId: current.tradeModuleId,
    migrateModuleId: key,
    tokenImplId: current.tokenImplId,
    customDataId: current.customDataId,
    author: current.author,
  }, ov);
  const rc = await tx.wait();
  const after = await registry.getPreset(presetId);
  if (after.migrateModuleId !== key) throw new Error("preset still points at the old migrate module");
  console.log(`preset ${presetId} now uses ${PRESET_TAGS.migrate} (tx ${rc!.hash})`);

  const updated = writeDeployment({
    modules: { ...d.modules, migrate: { key, impl, keySource: PRESET_TAGS.migrate }, migrateLocked: d.modules.migrateLocked ?? d.modules.migrate },
    migrateUpgradeTx: rc!.hash,
  });
  writeFrontendConfig(updated);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
