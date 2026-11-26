import { ethers } from "hardhat";
import { AbiCoder, Signer, getBytes, keccak256 } from "ethers";
import { PRESET_TAGS, encodeCreateArgs, signCreate, CreateInput } from "./encoding";

const coder = AbiCoder.defaultAbiCoder();
export const keyOf = (addr: string) => keccak256(coder.encode(["address"], [addr]));

export const COMPLIANCE_PRESET_ID = 1_778_100_003_643n;

/**
 * Deploys the official ERC-3643 identity stack (T-REX v4 registries + ONCHAINID v2) and the
 * demo verification desk, and wires roles:
 *  - desk is an IdentityRegistry agent (registers / deletes identities)
 *  - desk is a ClaimIssuer management key (revokes claims)
 *  - `claimSigner` is a ClaimIssuer CLAIM key (signs claims) and a desk operator
 */
export async function deployIdentityStack(deployer: Signer, claimSigner: string) {
  const deployerAddr = await deployer.getAddress();
  const dep = async (name: string, args: unknown[] = []) => {
    const c = await ethers.deployContract(name, args, deployer);
    await c.waitForDeployment();
    return c;
  };

  const irStorage = await dep("IdentityRegistryStorage");
  await (await irStorage.getFunction("init")()).wait();
  const trustedIssuers = await dep("TrustedIssuersRegistry");
  await (await trustedIssuers.getFunction("init")()).wait();
  const claimTopics = await dep("ClaimTopicsRegistry");
  await (await claimTopics.getFunction("init")()).wait();
  const identityRegistry = await dep("IdentityRegistry");
  await (await identityRegistry.getFunction("init")(
    await trustedIssuers.getAddress(),
    await claimTopics.getAddress(),
    await irStorage.getAddress(),
  )).wait();
  await (await irStorage.getFunction("bindIdentityRegistry")(await identityRegistry.getAddress())).wait();

  const identityImpl = await dep("Identity", [deployerAddr, true]);
  const implementationAuthority = await dep("ImplementationAuthority", [await identityImpl.getAddress()]);
  const claimIssuer = await dep("ClaimIssuer", [deployerAddr]);

  const desk = await dep("MockVerificationDesk", [
    await identityRegistry.getAddress(),
    await claimIssuer.getAddress(),
    await implementationAuthority.getAddress(),
  ]);

  const topics: bigint[] = [
    await desk.getFunction("KYC_VERIFIED")(),
    await desk.getFunction("COUNTRY_ELIGIBLE")(),
    await desk.getFunction("INVESTOR_ELIGIBLE")(),
  ];
  for (const t of topics) await (await claimTopics.getFunction("addClaimTopic")(t)).wait();
  await (await trustedIssuers.getFunction("addTrustedIssuer")(await claimIssuer.getAddress(), topics)).wait();
  await (await identityRegistry.getFunction("addAgent")(await desk.getAddress())).wait();
  await (await claimIssuer.getFunction("addKey")(keyOf(await desk.getAddress()), 1, 1)).wait();
  await (await claimIssuer.getFunction("addKey")(keyOf(claimSigner), 3, 1)).wait();
  if (claimSigner.toLowerCase() !== deployerAddr.toLowerCase()) {
    await (await desk.getFunction("setOperator")(claimSigner, true)).wait();
  }

  return { identityRegistry, irStorage, trustedIssuers, claimTopics, identityImpl, implementationAuthority, claimIssuer, desk, topics };
}

export type IdentityStack = Awaited<ReturnType<typeof deployIdentityStack>>;

/** Operator signs the three claims for `investor` and approves them on the desk. */
export async function approveInvestor(stack: IdentityStack, operator: Signer, investor: string, country: number) {
  const desk = stack.desk.connect(operator);
  const sigs: string[] = [];
  for (const topic of stack.topics) {
    const digest: string = await desk.getFunction("claimDigest")(investor, topic, country);
    sigs.push(await operator.signMessage(getBytes(digest)));
  }
  await (await desk.getFunction("approve")(investor, country, sigs)).wait();
}

/** Local OpenFour stand-in (Core + Tools + WBNB) with the Compliance Curve preset registered. */
export async function deployLocalOpenFour(deployer: Signer, identityRegistry: string) {
  const dep = async (name: string, args: unknown[] = []) => {
    const c = await ethers.deployContract(name, args, deployer);
    await c.waitForDeployment();
    return c;
  };
  const wbnb = await dep("MockWBNB");
  const core = await dep("LocalOpenFourCore", [await wbnb.getAddress(), await deployer.getAddress()]);
  const tools = await dep("LocalOpenFourTools", [await core.getAddress()]);

  const impls = {
    tokenImpl: await dep("ComplianceToken"),
    tokenModule: await dep("ComplianceTokenModule"),
    vault: await dep("StandardVault"),
    curve: await dep("LinearBondingCurveModule"),
    trade: await dep("ComplianceTradeModule"),
    migrate: await dep("ComplianceSettlementMigrateModule"),
    customData: await dep("ComplianceCustomDataModule"),
  };
  const validator = await dep("ComplianceCurvePresetValidator", [{
    expectedPresetId: COMPLIANCE_PRESET_ID,
    identityRegistry,
    requiredQuoteAsset: await wbnb.getAddress(),
    requireVerification: true,
  }]);

  await (await core.getFunction("registerPreset")(COMPLIANCE_PRESET_ID, {
    tokenImpl: await impls.tokenImpl.getAddress(),
    tokenModule: await impls.tokenModule.getAddress(),
    vault: await impls.vault.getAddress(),
    curve: await impls.curve.getAddress(),
    trade: await impls.trade.getAddress(),
    migrate: await impls.migrate.getAddress(),
    customData: await impls.customData.getAddress(),
    validator: await validator.getAddress(),
    active: true,
    createEnabled: true,
  })).wait();

  return { wbnb, core, tools, impls, validator, presetId: COMPLIANCE_PRESET_ID, tags: PRESET_TAGS };
}

export type LocalOpenFour = Awaited<ReturnType<typeof deployLocalOpenFour>>;

/** Encodes, signs (as Core.signer) and submits `createToken`; returns the new token's runtime config. */
export async function createComplianceToken(
  core: LocalOpenFour["core"] | any,
  creator: Signer,
  coreSigner: Signer,
  input: Omit<CreateInput, "requestId" | "validTimestamp"> & { requestId?: bigint; validTimestamp?: bigint },
) {
  const block = await ethers.provider.getBlock("latest");
  const createArgs = encodeCreateArgs({
    requestId: input.requestId ?? BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000)),
    validTimestamp: input.validTimestamp ?? BigInt(block!.timestamp + 3600),
    ...input,
  } as CreateInput);
  const { chainId } = await ethers.provider.getNetwork();
  const creatorAddr = await creator.getAddress();
  const signature = await signCreate(coreSigner, creatorAddr, chainId, createArgs);
  const tx = await core.connect(creator).getFunction("createToken")(createArgs, signature);
  const receipt = await tx.wait();
  const parsed = receipt.logs
    .map((l: any) => { try { return core.interface.parseLog(l); } catch { return null; } })
    .find((l: any) => l?.name === "TokenCreated");
  if (!parsed) throw new Error("TokenCreated not emitted");
  const tokenAddress: string = parsed.args.token;
  const rc = await core.getFunction("tokens")(tokenAddress);
  return {
    receipt,
    token: await ethers.getContractAt("ComplianceToken", tokenAddress),
    vault: await ethers.getContractAt("StandardVault", rc.vault),
    trade: await ethers.getContractAt("ComplianceTradeModule", rc.tradeModule),
    customData: await ethers.getContractAt("ComplianceCustomDataModule", rc.customData),
    migrate: await ethers.getContractAt("ComplianceSettlementMigrateModule", rc.migrateModule),
    curve: await ethers.getContractAt("LinearBondingCurveModule", rc.curveModule),
    tokenModule: await ethers.getContractAt("ComplianceTokenModule", rc.tokenModule),
  };
}
