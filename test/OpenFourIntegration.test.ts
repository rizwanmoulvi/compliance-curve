import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { keccak256, parseEther, toUtf8Bytes } from "ethers";
import { baseFixture, buy, launch, launchedFixture, rawBuy, sell, MAX_SUPPLY, SALE_AMOUNT, RAISE_AMOUNT } from "./fixtures";
import { encodeCreateArgs, signCreate, PRESET_TAGS } from "../scripts/lib/encoding";
import { createComplianceToken } from "../scripts/lib/deploy";

const tagId = (tag: string) => keccak256(toUtf8Bytes(tag)).slice(0, 18);

describe("OpenFour integration", () => {
  it("creates a compliance token through Core and wires every module", async () => {
    const f = await loadFixture(launchedFixture);
    const t = await f.token.getAddress();
    expect(await f.token.name()).to.equal("BNB DOGE");
    expect(await f.token.totalSupply()).to.equal(MAX_SUPPLY);
    expect(await f.token.balanceOf(await f.vault.getAddress())).to.equal(MAX_SUPPLY);
    expect(await f.token.vault()).to.equal(await f.vault.getAddress());
    expect(await f.token.tradeModule()).to.equal(await f.trade.getAddress());
    expect(await f.token.customData()).to.equal(await f.customData.getAddress());
    expect(await f.token.owner()).to.equal(f.creator.address);
    expect(await f.token.isAgent(f.creator.address)).to.equal(true);
    expect(await f.token.isAgent(f.admin.address)).to.equal(true);
    expect(await f.token.identityRegistry()).to.equal(await f.identity.identityRegistry.getAddress());
    expect(await f.vault.phase()).to.equal(1n); // Trading
    expect(await f.vault.remainingForSale()).to.equal(SALE_AMOUNT);
    expect(await f.trade.boundToken()).to.equal(t);

    const [, tag] = await f.token.descriptor();
    expect(tag).to.equal(PRESET_TAGS.tokenImpl);
    expect((await f.tokenModule.descriptor())[1]).to.equal(PRESET_TAGS.tokenModule);
    expect((await f.trade.descriptor())[1]).to.equal(PRESET_TAGS.trade);
    expect((await f.migrate.descriptor())[1]).to.equal(PRESET_TAGS.migrate);
    expect((await f.customData.descriptor())[1]).to.equal(PRESET_TAGS.customData);

    const state = await f.token.complianceState();
    expect(state.requireVerification).to.equal(true);
    expect(state.restrictedCountries).to.deep.equal([408n]);
  });

  it("emits TokenCreated with the compliance tags in encodedTags", async () => {
    const f = await loadFixture(launchedFixture);
    const ev = f.receipt.logs.map((l: any) => { try { return f.openfour.core.interface.parseLog(l); } catch { return null; } })
      .find((e: any) => e?.name === "TokenCreated");
    const tags: string = ev!.args.encodedTags;
    expect(ethers.dataLength(tags)).to.equal(57);
    expect(ethers.dataSlice(tags, 1, 9)).to.equal(tagId(PRESET_TAGS.tokenImpl));
    expect(ethers.dataSlice(tags, 9, 17)).to.equal(tagId(PRESET_TAGS.tokenModule));
    expect(ethers.dataSlice(tags, 33, 41)).to.equal(tagId(PRESET_TAGS.trade));
  });

  it("exposes the token module schema in tuple order", async () => {
    const f = await loadFixture(launchedFixture);
    const [tokenSchema, , , tradeSchema] = await f.openfour.tools.getFunction("getPresetEncodeSchemas")(f.openfour.presetId);
    expect(tokenSchema.params.map((p: any) => p.name)).to.deep.equal([
      "identityRegistry", "complianceAgent", "requireVerification", "maxBalance", "maxHolders", "restrictedCountries", "transferPolicy",
    ]);
    expect(tradeSchema.params.map((p: any) => p.name)).to.deep.equal([
      "maxBuyPerTx", "maxSellPerTx", "maxCumulativeBuy", "buyFeeBps", "sellFeeBps", "feeRecipient",
    ]);
  });

  describe("validator", () => {
    it("rejects a foreign identity registry", async () => {
      const base = await loadFixture(baseFixture);
      const other = await ethers.deployContract("IdentityRegistry");
      await expect(launch(base, { compliance: { identityRegistry: await other.getAddress() } }))
        .to.be.revertedWithCustomError(base.openfour.validator, "ComplianceValidatorRejected")
        .withArgs("identity registry not allowed");
    });

    it("rejects opting out of verification on this preset", async () => {
      const base = await loadFixture(baseFixture);
      await expect(launch(base, { compliance: { requireVerification: false } }))
        .to.be.revertedWithCustomError(base.openfour.validator, "ComplianceValidatorRejected")
        .withArgs("verification is mandatory");
    });

    it("rejects inconsistent limits and fees", async () => {
      const base = await loadFixture(baseFixture);
      await expect(launch(base, { compliance: { maxBalance: MAX_SUPPLY + 1n } })).to.be.revertedWithCustomError(
        base.openfour.validator, "ComplianceValidatorRejected",
      );
      await expect(launch(base, { trade: { maxBuyPerTx: parseEther("60000000") } }))
        .to.be.revertedWithCustomError(base.openfour.validator, "ComplianceValidatorRejected")
        .withArgs("max buy per tx exceeds max balance");
      await expect(launch(base, { trade: { buyFeeBps: 50 } }))
        .to.be.revertedWithCustomError(base.openfour.validator, "ComplianceValidatorRejected")
        .withArgs("zero fee recipient");
    });

    it("rejects a create that is not signed by Core.signer", async () => {
      const base = await loadFixture(baseFixture);
      const { openfour, creator, identity } = base;
      const block = await ethers.provider.getBlock("latest");
      const args = encodeCreateArgs({
        requestId: 1n, presetId: openfour.presetId, validTimestamp: BigInt(block!.timestamp + 600),
        name: "X", symbol: "X", maxSupply: MAX_SUPPLY, saleAmount: SALE_AMOUNT, raiseAmount: RAISE_AMOUNT,
        quoteAsset: await openfour.wbnb.getAddress(),
        compliance: { identityRegistry: await identity.identityRegistry.getAddress() },
      });
      const sig = await signCreate(creator, creator.address, 31337n, args);
      await expect(openfour.core.connect(creator).getFunction("createToken")(args, sig)).to.be.revertedWith("LocalCore: bad signature");
    });
  });

  describe("token implementation", () => {
    it("cannot be initialised through the plain OpenFour initializer or twice", async () => {
      const f = await loadFixture(launchedFixture);
      const args = {
        requestId: 0, name: "x", symbol: "x", vault: f.outsider.address, maxSupply: 1, tokenUri: "",
        curveModule: f.outsider.address, tradeModule: f.outsider.address, migrateModule: f.outsider.address,
        tokenModule: f.outsider.address, customDataModule: f.outsider.address, creator: f.outsider.address,
        quoteAsset: f.outsider.address, tokenParams: "0x", tokenImplVersion: "",
      };
      await expect(f.token.initialize(args)).to.be.revertedWithCustomError(f.token, "ComplianceUseInitializeCompliance");
      await expect(
        f.token.initializeCompliance(args, {
          identityRegistry: f.outsider.address, complianceAgent: f.outsider.address, requireVerification: false,
          maxBalance: 0, maxHolders: 0, restrictedCountries: [], transferPolicy: 0,
        }),
      ).to.be.revertedWith("Initializable: contract is already initialized");
    });

    it("token module creates exactly once", async () => {
      const f = await loadFixture(launchedFixture);
      await expect(
        f.tokenModule.createToken(f.outsider.address, await f.token.getAddress(), f.outsider.address, f.outsider.address,
          f.outsider.address, f.outsider.address, f.outsider.address,
          { requestId: 0, name: "x", symbol: "x", maxSupply: 1, saleAmount: 1, raiseAmount: 1, quoteAsset: f.outsider.address,
            tokenUri: "", tokenParams: "0x", tokenSalt: ethers.ZeroHash }, "", ""),
      ).to.be.revertedWith("Initializable: contract is already initialized");
    });
  });

  describe("migration (settlement)", () => {
    const smallLaunch = async (base: any) =>
      createComplianceToken(base.openfour.core, base.creator, base.admin, {
        presetId: base.openfour.presetId, name: "Small", symbol: "SML",
        maxSupply: parseEther("2000"), saleAmount: parseEther("1000"), raiseAmount: parseEther("1"),
        quoteAsset: await base.openfour.wbnb.getAddress(),
        compliance: { identityRegistry: await base.identity.identityRegistry.getAddress(), maxBalance: parseEther("600") },
      });

    it("waits for sell-out: evaluate says no, Core.migrate reverts, only Core can execute", async () => {
      const f = await loadFixture(launchedFixture);
      const t = await f.token.getAddress();
      const res = await f.migrate.evaluate({ token: t, totalRaised: 0, remainingForSale: SALE_AMOUNT, soldOut: false, timestamp: 0 });
      expect(res.canMigrate).to.equal(false);
      expect(res.reason).to.equal(await f.migrate.NOT_SOLD_OUT());
      expect((await f.migrate.evaluate({ token: t, totalRaised: 0, remainingForSale: 0, soldOut: true, timestamp: 0 })).canMigrate).to.equal(true);
      await expect(
        f.migrate.connect(f.outsider).executeMigration({ vault: await f.vault.getAddress(), token: t, quoteAsset: await f.openfour.wbnb.getAddress(),
          creator: f.outsider.address, totalRaised: 0, remainingForSale: 0, timestamp: 0 }, "0x"),
      ).to.be.revertedWith("ComplianceSettlement: only fourCore");
      await buy(f, t, f.investorA, parseEther("1000000"));
      await expect(f.openfour.core.getFunction("migrate")(t)).to.be.revertedWithCustomError(f.openfour.core, "CoreErrBadPhase");
      expect(await f.vault.phase()).to.equal(1n);
    });

    it("the buy that sells out settles: raise to creator, no pool, transfers stay permissioned", async () => {
      const base = await loadFixture(baseFixture);
      const l = await smallLaunch(base);
      const t = await l.token.getAddress();
      const vault = await l.vault.getAddress();
      const wbnb = base.openfour.wbnb.getFunction("balanceOf");
      const creatorBefore = await wbnb(base.creator.address);
      await buy(base, t, base.investorA, parseEther("500"));
      const raisedBeforeLast = await l.vault.totalRaised();
      await expect(buy(base, t, base.investorC, parseEther("500"))).to.emit(l.migrate, "LaunchSettled");
      const raised = await l.vault.totalRaised();
      expect(raised).to.be.greaterThan(raisedBeforeLast);

      expect(await l.vault.phase()).to.equal(3n); // Migrated (settled)
      expect(await wbnb(vault)).to.equal(0n);
      expect((await wbnb(base.creator.address)) - creatorBefore).to.equal(raised);
      expect(await l.token.balanceOf(vault)).to.equal(parseEther("1000")); // unsold, stays locked in the vault
      expect(await l.customData.migrated()).to.equal(true);

      await expect(rawBuy(base, t, base.investorA, parseEther("1"))).to.be.revertedWithCustomError(base.openfour.core, "CoreErrBadPhase");
      await expect(sell(base, t, base.investorA, parseEther("1"))).to.be.revertedWithCustomError(base.openfour.core, "CoreErrBadPhase");
      await expect(base.openfour.core.getFunction("migrate")(t)).to.be.revertedWithCustomError(base.openfour.core, "CoreErrBadPhase");
      await expect(l.token.connect(base.investorA).transfer(base.investorB.address, 1n)).to.be.revertedWithCustomError(
        l.token, "ComplianceIdentityNotVerified",
      );
      await l.token.connect(base.investorA).transfer(base.investorC.address, parseEther("50"));
    });

    it("legacy locked module (launches created before settlement) never migrates", async () => {
      const locked = await ethers.deployContract("ComplianceLockedMigrateModule");
      const res = await locked.evaluate({ token: ethers.ZeroAddress, totalRaised: 0, remainingForSale: 0, soldOut: true, timestamp: 0 });
      expect(res.canMigrate).to.equal(false);
      await expect(
        locked.executeMigration({ vault: ethers.ZeroAddress, token: ethers.ZeroAddress, quoteAsset: ethers.ZeroAddress,
          creator: ethers.ZeroAddress, totalRaised: 0, remainingForSale: 0, timestamp: 0 }, "0x"),
      ).to.be.revertedWithCustomError(locked, "ComplianceMigrationDisabled");
    });
  });

  it("full buy / sell loop keeps vault accounting consistent", async () => {
    const f = await loadFixture(launchedFixture);
    const t = await f.token.getAddress();
    await buy(f, t, f.investorA, parseEther("3000000"));
    await buy(f, t, f.investorC, parseEther("2000000"));
    await sell(f, t, f.investorA, parseEther("1000000"));
    expect(await f.vault.remainingForSale()).to.equal(SALE_AMOUNT - parseEther("4000000"));
    expect(await f.openfour.wbnb.getFunction("balanceOf")(await f.vault.getAddress())).to.equal(await f.vault.totalRaised());
    expect(await f.customData.uniqueBuyers()).to.equal(2n);
    expect(await f.customData.totalSells()).to.equal(1n);
  });
});
