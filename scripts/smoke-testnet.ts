/**
 * End-to-end check of a Compliance Curve launch on a real OpenFour fork Core (BSC Testnet, or an
 * anvil fork of it). Runs after create-token.ts and seed-investors.ts.
 *
 *   INVESTOR_A_KEY=0x… INVESTOR_B_KEY=0x… FORK_JSON=… \
 *     npx hardhat run scripts/smoke-testnet.ts --network bsctestnet
 *
 * A must be verified (seed-investors.ts) and hold some test BNB; B must NOT be verified.
 * The deployer key must be a compliance agent of the token (create-token.ts makes it one).
 * Use throwaway test keys only.
 */
import { ethers } from "hardhat";
import { Interface, Wallet, parseEther } from "ethers";
import { CORE_ABI, connectFork, overrides, readDeployment } from "./lib/testnet";

const TOOLS_ABI = [
  "function estimateBuy(address token,address trader,uint256 amount,uint256 options,bytes proof) returns (tuple(uint256 curveQuote, uint256 totalFee, uint256 userPays, uint256 userReceives, uint256 tokenAmount, uint256 executionPrice))",
  "function estimateSell(address token,address trader,uint256 amount,uint256 options,bytes proof) returns (tuple(uint256 curveQuote, uint256 totalFee, uint256 userPays, uint256 userReceives, uint256 tokenAmount, uint256 executionPrice))",
];
const TRADE_ABI = [
  "function buy(address token, uint256 amount, uint256 maxQuotePayAmount, uint256 options, bytes proof) payable",
  "function sell(address token, uint256 amount, uint256 minQuoteRecvAmount, uint256 options, bytes proof)",
];

async function main() {
  const { signer: agent, coreAddr, toolsAddr } = await connectFork();
  const d = readDeployment();
  if (!d.demoToken) throw new Error("Run create-token.ts first.");
  const keyA = process.env.INVESTOR_A_KEY;
  const keyB = process.env.INVESTOR_B_KEY;
  if (!keyA || !keyB) throw new Error("Set INVESTOR_A_KEY (verified) and INVESTOR_B_KEY (unverified) test keys.");
  const A = new Wallet(keyA, ethers.provider);
  const B = new Wallet(keyB, ethers.provider);

  const errs = new Interface([
    ...(await ethers.getContractFactory("ComplianceToken")).interface.fragments.filter((f) => f.type === "error"),
    ...(await ethers.getContractFactory("ComplianceTradeModule")).interface.fragments.filter((f) => f.type === "error"),
    ...(await ethers.getContractFactory("LocalOpenFourCore")).interface.fragments.filter((f) => f.type === "error"),
  ]);
  const reason = (e: any): string => {
    for (let c = e; c; c = c.error ?? c.info?.error ?? c.cause) {
      const data = c.data?.data ?? c.data;
      if (typeof data === "string" && data.length >= 10) {
        try {
          const p = errs.parseError(data)!;
          return `${p.name}(${p.args.map(String).join(", ")})`;
        } catch {
          return `unknown error ${data.slice(0, 10)}`;
        }
      }
    }
    return e.shortMessage ?? e.message;
  };
  const expectRevert = async (label: string, p: Promise<unknown>) => {
    try {
      await p;
      console.log(`✗ ${label}: unexpectedly succeeded`);
      process.exitCode = 1;
    } catch (e) {
      console.log(`✓ ${label}: rejected with ${reason(e)}`);
    }
  };

  const token = await ethers.getContractAt("ComplianceToken", d.demoToken, agent);
  const tools = await ethers.getContractAt(TOOLS_ABI, toolsAddr, agent);
  const core = (who: Wallet) => new ethers.Contract(coreAddr, [...CORE_ABI, ...TRADE_ABI], who);
  const ov = overrides();
  const amount = parseEther(process.env.BUY_AMOUNT || "1000000");

  // 1. Verified investor buys through Core.
  const est = await tools.estimateBuy.staticCall(d.demoToken, A.address, amount, 0, "0x");
  const maxPay = (est.userPays * 105n) / 100n;
  await (await core(A).buy(d.demoToken, amount, maxPay, 0, "0x", { ...ov, value: maxPay })).wait();
  console.log(`✓ A (verified) bought ${ethers.formatEther(amount)}; balance ${ethers.formatEther(await token.balanceOf(A.address))}, paid ≈ ${ethers.formatEther(est.userPays)} BNB`);

  // 2. Unverified investor: rejected by the quote and by a direct Core call.
  const check: string = await token.complianceCheckBuy(B.address, amount);
  if (check === "0x") { console.log("✗ B complianceCheckBuy: allowed"); process.exitCode = 1; }
  else console.log(`✓ B complianceCheckBuy: ${errs.parseError(check)?.name}`);
  await expectRevert("B direct Core.buy", core(B).buy.staticCall(d.demoToken, amount, maxPay, 0, "0x", { value: maxPay }));

  // 3. Secondary transfer to an unverified wallet.
  await expectRevert("A → B transfer", token.connect(A).transfer.staticCall(B.address, parseEther("1")));

  // 4. Verified investor sells part back through Core.
  const sellAmount = amount / 4n;
  await (await token.connect(A).approve(coreAddr, sellAmount, ov)).wait();
  await (await core(A).sell(d.demoToken, sellAmount, 0, 0, "0x", ov)).wait();
  console.log(`✓ A sold ${ethers.formatEther(sellAmount)}; balance ${ethers.formatEther(await token.balanceOf(A.address))}`);

  // 5. Agent freezes A; A can no longer sell or transfer. Then unfreeze.
  await (await token.setAddressFrozen(A.address, true, ov)).wait();
  await (await token.connect(A).approve(coreAddr, sellAmount, ov)).wait();
  await expectRevert("frozen A sell", core(A).sell.staticCall(d.demoToken, sellAmount, 0, 0, "0x"));
  await (await token.setAddressFrozen(A.address, false, ov)).wait();
  console.log("✓ agent froze and unfroze A");

  // 6. Migration stays disabled.
  const state = await token.complianceState();
  console.log(`holders=${state.holderCount} paused=${state.paused} maxBalance=${ethers.formatEther(state.maxBalance)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
