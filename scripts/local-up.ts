/**
 * Local demo environment for the frontend:
 *   terminal 1: npx hardhat node
 *   terminal 2: npm run local:up
 *
 * Deploys the official identity stack, the local OpenFour harness and the Compliance Curve preset,
 * verifies investors A, C, D (D is in a restricted country), leaves B unverified, launches BNB DOGE,
 * and writes deployments/localhost.json + frontend/src/config/deployment.local.json.
 */
import { ethers, network } from "hardhat";
import fs from "fs";
import path from "path";
import { parseEther } from "ethers";
import { approveInvestor, createComplianceToken, deployIdentityStack, deployLocalOpenFour } from "./lib/deploy";
import { TransferPolicy } from "./lib/encoding";

async function main() {
  const [admin, creator, investorA, investorB, investorC, investorD] = await ethers.getSigners();
  const startBlock = await ethers.provider.getBlockNumber();

  const identity = await deployIdentityStack(admin, admin.address);
  const of = await deployLocalOpenFour(admin, await identity.identityRegistry.getAddress());
  // On a developer-owned OpenFour fork the developer is Core.signer and creates tokens; mirror that.
  await (await of.core.getFunction("setSigner")(creator.address)).wait();

  await approveInvestor(identity, admin, investorA.address, 250);
  await approveInvestor(identity, admin, investorC.address, 276);
  await approveInvestor(identity, admin, investorD.address, 408);

  const launched = await createComplianceToken(of.core, creator, creator, {
    presetId: of.presetId,
    name: "BNB DOGE",
    symbol: "BDOGE",
    tokenUri: "",
    maxSupply: parseEther("1000000000"),
    saleAmount: parseEther("800000000"),
    raiseAmount: parseEther("10"),
    quoteAsset: await of.wbnb.getAddress(),
    compliance: {
      identityRegistry: await identity.identityRegistry.getAddress(),
      complianceAgent: admin.address,
      requireVerification: true,
      maxBalance: parseEther("50000000"),
      restrictedCountries: [408],
      transferPolicy: TransferPolicy.Permissioned,
    },
  });

  const addr = async (c: { getAddress(): Promise<string> }) => c.getAddress();
  const deployment = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    harness: "local",
    startBlock,
    presetId: of.presetId.toString(),
    contracts: {
      core: await addr(of.core),
      tools: await addr(of.tools),
      wbnb: await addr(of.wbnb),
      validator: await addr(of.validator),
      identityRegistry: await addr(identity.identityRegistry),
      identityRegistryStorage: await addr(identity.irStorage),
      trustedIssuersRegistry: await addr(identity.trustedIssuers),
      claimTopicsRegistry: await addr(identity.claimTopics),
      claimIssuer: await addr(identity.claimIssuer),
      implementationAuthority: await addr(identity.implementationAuthority),
      verificationDesk: await addr(identity.desk),
    },
    implementations: Object.fromEntries(
      await Promise.all(Object.entries(of.impls).map(async ([k, c]) => [k, await c.getAddress()])),
    ),
    claimTopics: identity.topics.map((t) => t.toString()),
    demoAccounts: {
      admin: admin.address,
      creator: creator.address,
      investorA: investorA.address,
      investorB: investorB.address,
      investorC: investorC.address,
      investorD: investorD.address,
    },
    demoToken: await launched.token.getAddress(),
  };

  const json = JSON.stringify(deployment, null, 2);
  const root = path.join(__dirname, "..");
  fs.mkdirSync(path.join(root, "deployments"), { recursive: true });
  fs.writeFileSync(path.join(root, "deployments/localhost.json"), json + "\n");
  fs.writeFileSync(path.join(root, "frontend/src/config/deployment.local.json"), json + "\n");
  console.log(json);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
