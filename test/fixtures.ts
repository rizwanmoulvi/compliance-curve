import { ethers } from "hardhat";
import { parseEther } from "ethers";
import { approveInvestor, createComplianceToken, deployIdentityStack, deployLocalOpenFour } from "../scripts/lib/deploy";
import { ComplianceConfig, TradeConfig, TransferPolicy } from "../scripts/lib/encoding";

export const COUNTRY = { A: 250, C: 276, D: 408 } as const; // synthetic test identities
export const RESTRICTED = 408;
export const MAX_SUPPLY = parseEther("1000000000");
export const SALE_AMOUNT = parseEther("800000000");
export const RAISE_AMOUNT = parseEther("10");
export const MAX_BALANCE = parseEther("50000000");

/** Admin (Core signer + compliance operator + claim signer), creator, investors A/C/D verified, B not. */
export async function baseFixture() {
  const [admin, creator, investorA, investorB, investorC, investorD, outsider, feeSink] = await ethers.getSigners();
  const identity = await deployIdentityStack(admin, admin.address);
  const openfour = await deployLocalOpenFour(admin, await identity.identityRegistry.getAddress());

  await approveInvestor(identity, admin, investorA.address, COUNTRY.A);
  await approveInvestor(identity, admin, investorC.address, COUNTRY.C);
  await approveInvestor(identity, admin, investorD.address, COUNTRY.D);

  return { admin, creator, investorA, investorB, investorC, investorD, outsider, feeSink, identity, openfour };
}

export type Base = Awaited<ReturnType<typeof baseFixture>>;

export async function launch(
  base: Base,
  overrides: { compliance?: Partial<ComplianceConfig>; trade?: TradeConfig; name?: string; symbol?: string } = {},
) {
  const { openfour, identity, admin, creator } = base;
  return createComplianceToken(openfour.core, creator, admin, {
    presetId: openfour.presetId,
    name: overrides.name ?? "BNB DOGE",
    symbol: overrides.symbol ?? "BDOGE",
    tokenUri: "ipfs://compliance-curve/bnb-doge.json",
    maxSupply: MAX_SUPPLY,
    saleAmount: SALE_AMOUNT,
    raiseAmount: RAISE_AMOUNT,
    quoteAsset: await openfour.wbnb.getAddress(),
    compliance: {
      identityRegistry: await identity.identityRegistry.getAddress(),
      complianceAgent: admin.address,
      requireVerification: true,
      maxBalance: MAX_BALANCE,
      maxHolders: 0n,
      restrictedCountries: [RESTRICTED],
      transferPolicy: TransferPolicy.Permissioned,
      ...overrides.compliance,
    },
    trade: overrides.trade,
  });
}

export async function launchedFixture() {
  const base = await baseFixture();
  const launched = await launch(base);
  return { ...base, ...launched };
}

/** Buy `amount` tokens through Core paying native BNB (quote is WBNB), with 5% slippage room. */
export async function buy(base: Base, token: string, who: any, amount: bigint) {
  const est = await base.openfour.tools.getFunction("estimateBuy")(token, who.address, amount, 0, "0x");
  const maxPay = (est.userPays * 105n) / 100n;
  return base.openfour.core.connect(who).getFunction("buy")(token, amount, maxPay, 0, "0x", { value: maxPay });
}

/** Buy without a pre-estimate, so the trade module's rejection surfaces from Core itself. */
export async function rawBuy(base: Base, token: string, who: any, amount: bigint, value = parseEther("1")) {
  return base.openfour.core.connect(who).getFunction("buy")(token, amount, value, 0, "0x", { value });
}

export async function sell(base: Base, token: string, who: any, amount: bigint) {
  const t = await ethers.getContractAt("ComplianceToken", token);
  await (await t.connect(who).approve(await base.openfour.core.getAddress(), amount)).wait();
  return base.openfour.core.connect(who).getFunction("sell")(token, amount, 0, 0, "0x");
}
