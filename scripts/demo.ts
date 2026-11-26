/**
 * PRD §10 demo, end to end, against the local OpenFour harness:
 *   npx hardhat run scripts/demo.ts            (in-memory network)
 *   npx hardhat run scripts/demo.ts --network localhost
 */
import { ethers } from "hardhat";
import { Interface, parseEther, formatEther } from "ethers";
import { approveInvestor, createComplianceToken, deployIdentityStack, deployLocalOpenFour } from "./lib/deploy";
import { TransferPolicy } from "./lib/encoding";

const step = (n: number, title: string) => console.log(`\nStep ${n} — ${title}`);
const ok = (msg: string) => console.log(`  ✔ ${msg}`);

async function expectRevert(label: string, p: Promise<unknown>, iface: Interface) {
  try {
    await p;
    throw new Error(`${label}: expected a revert`);
  } catch (e: any) {
    const data = e?.data ?? e?.error?.data ?? e?.info?.error?.data;
    const parsed = typeof data === "string" ? iface.parseError(data) : null;
    const reason = parsed ? `${parsed.name}(${parsed.args.join(", ")})` : e.shortMessage ?? e.message;
    console.log(`  ✖ ${label} — rejected: ${reason}`);
  }
}

async function main() {
  const [admin, creator, investorA, investorB, investorC] = await ethers.getSigners();
  console.log("Compliance Curve demo (local OpenFour harness — mock KYC, synthetic identities)");

  const identity = await deployIdentityStack(admin, admin.address);
  const of = await deployLocalOpenFour(admin, await identity.identityRegistry.getAddress());
  const tokenIface = (await ethers.getContractFactory("ComplianceToken")).interface;

  step(1, "Creator launches BNB DOGE (verification required, 5% wallet cap, permissioned transfers)");
  const l = await createComplianceToken(of.core, creator, admin, {
    presetId: of.presetId,
    name: "BNB DOGE",
    symbol: "BDOGE",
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
  const token = l.token;
  const t = await token.getAddress();
  ok(`token ${t}, vault ${await l.vault.getAddress()}, tx ${l.receipt.hash}`);

  step(2, "Investor A completes mock verification");
  await (await identity.desk.connect(investorA).getFunction("requestVerification")(250)).wait();
  await approveInvestor(identity, admin, investorA.address, 250);
  ok(`A verified: ${await identity.identityRegistry.getFunction("isVerified")(investorA.address)}`);

  step(3, "Investor B connects without verification");
  ok(`B verified: ${await identity.identityRegistry.getFunction("isVerified")(investorB.address)}`);
  await expectRevert("B estimate", of.tools.getFunction("estimateBuy")(t, investorB.address, parseEther("1000"), 0, "0x"), tokenIface);

  step(4, "Investor A buys through the OpenFour launch");
  const amount = parseEther("2000000");
  const est = await of.tools.getFunction("estimateBuy")(t, investorA.address, amount, 0, "0x");
  const buyTx = await of.core.connect(investorA).getFunction("buy")(t, amount, est.userPays, 0, "0x", { value: est.userPays });
  await buyTx.wait();
  ok(`A paid ${formatEther(est.userPays)} BNB, balance ${formatEther(await token.balanceOf(investorA.address))} BDOGE, tx ${buyTx.hash}`);

  step(5, "Investor B bypasses the frontend and calls Core.buy directly");
  await expectRevert(
    "B direct buy",
    of.core.connect(investorB).getFunction("buy")(t, parseEther("1000"), parseEther("1"), 0, "0x", { value: parseEther("1") }),
    tokenIface,
  );

  step(6, "Investor A transfers 100 BDOGE to unverified Investor B");
  await expectRevert("A -> B transfer", token.connect(investorA).transfer(investorB.address, parseEther("100")), tokenIface);

  step(7, "Investor A transfers 100 BDOGE to verified Investor C");
  await approveInvestor(identity, admin, investorC.address, 276);
  const tx7 = await token.connect(investorA).transfer(investorC.address, parseEther("100"));
  await tx7.wait();
  ok(`C balance ${formatEther(await token.balanceOf(investorC.address))} BDOGE, tx ${tx7.hash}`);

  step(8, "Compliance admin freezes Investor C");
  await (await token.connect(admin).setAddressFrozen(investorC.address, true)).wait();
  ok(`C frozen: ${await token.isFrozen(investorC.address)}`);
  await expectRevert("C -> A transfer", token.connect(investorC).transfer(investorA.address, parseEther("1")), tokenIface);
  await expectRevert("A -> C transfer", token.connect(investorA).transfer(investorC.address, parseEther("1")), tokenIface);

  step(9, "Bonus — agent pause blocks ordinary transfers");
  await (await token.connect(admin).pause()).wait();
  await expectRevert("A -> C while paused", token.connect(investorA).transfer(investorC.address, 1n), tokenIface);
  await (await token.connect(admin).unpause()).wait();
  ok("unpaused");
  console.log("\nDone.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
