/**
 * Step 3 on BSC Testnet: create the BNB DOGE demo launch through your fork's Core.
 *
 *   FORK_JSON=… npx hardhat run scripts/create-token.ts --network bsctestnet
 *
 * Env (all optional): NAME, SYMBOL, MAX_SUPPLY, SALE_AMOUNT, RAISE_AMOUNT (BNB), MAX_BALANCE,
 * RESTRICTED (comma list of ISO numeric codes, default 408), AGENT (compliance agent address),
 * CURVE_PARAMS (hex, if the fork curve schema needs params), CREATE_FEE (wei).
 */
import { ethers } from "hardhat";
import { parseEther } from "ethers";
import { encodeCreateArgs, signCreate, TransferPolicy } from "./lib/encoding";
import { connectFork, overrides, readDeployment, writeDeployment, writeFrontendConfig } from "./lib/testnet";

const TOOLS_SCHEMA_ABI = ["function getPresetEncodeSchemas(uint256 presetId) view returns (string[] memory)"];

async function main() {
  const { signer, chainId, core, toolsAddr, wbnb } = await connectFork();
  const d = readDeployment();
  if (!d.presetId || !d.identity?.identityRegistry) throw new Error("Run deploy-compliance.ts and register-preset.ts first.");
  const presetId = BigInt(d.presetId);

  // Show the curve schema the fork expects so a mismatch is obvious before signing.
  try {
    const tools = await ethers.getContractAt(TOOLS_SCHEMA_ABI, toolsAddr, signer);
    console.log("preset encode schemas:", await tools.getPresetEncodeSchemas(presetId));
  } catch {
    console.log("(fork Tools did not return preset schemas; continuing)");
  }

  const maxSupply = parseEther(process.env.MAX_SUPPLY || "1000000000");
  const saleAmount = parseEther(process.env.SALE_AMOUNT || "800000000");
  const raiseAmount = parseEther(process.env.RAISE_AMOUNT || "0.1");
  const block = await ethers.provider.getBlock("latest");
  const createFee = BigInt(process.env.CREATE_FEE || "0");
  const createArgs = encodeCreateArgs({
    requestId: BigInt(Date.now()) * 1000n,
    presetId,
    validTimestamp: BigInt(block!.timestamp + 1800),
    name: process.env.NAME || "BNB DOGE",
    symbol: process.env.SYMBOL || "BDOGE",
    tokenUri: "",
    maxSupply,
    saleAmount,
    raiseAmount,
    quoteAsset: wbnb,
    createFee,
    curveParams: process.env.CURVE_PARAMS || "0x",
    compliance: {
      identityRegistry: d.identity.identityRegistry,
      complianceAgent: process.env.AGENT || signer.address,
      requireVerification: true,
      maxBalance: parseEther(process.env.MAX_BALANCE || "50000000"),
      maxHolders: 0n,
      restrictedCountries: (process.env.RESTRICTED || "408").split(",").filter(Boolean).map(Number),
      transferPolicy: TransferPolicy.Permissioned,
    },
  });
  const signature = await signCreate(signer, signer.address, BigInt(chainId), createArgs);
  const ov = { ...overrides(), value: createFee };
  await core.createToken.staticCall(createArgs, signature, ov); // surfaces validator errors without spending gas
  const receipt = await (await core.createToken(createArgs, signature, ov)).wait();
  const ev = receipt!.logs.map((l: any) => { try { return core.interface.parseLog(l); } catch { return null; } }).find((x: any) => x?.name === "TokenCreated");
  if (!ev) throw new Error("TokenCreated not found");
  const token: string = ev.args.token;
  const out = writeDeployment({ demoToken: token, demoTokenTx: receipt!.hash });
  writeFrontendConfig(out);
  console.log(JSON.stringify({ token, vault: ev.args.vault, trade: ev.args.tradeModule, tx: receipt!.hash }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
