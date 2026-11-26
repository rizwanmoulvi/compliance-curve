import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { parseEther } from "ethers";
import { baseFixture, buy, launch, launchedFixture, COUNTRY, MAX_BALANCE } from "./fixtures";
import { TransferPolicy } from "../scripts/lib/encoding";

async function fundedFixture() {
  const f = await launchedFixture();
  await buy(f, await f.token.getAddress(), f.investorA, parseEther("1000000"));
  return f;
}

describe("Transfer restrictions (ComplianceToken)", () => {
  it("rejects a transfer to an unverified wallet", async () => {
    const f = await loadFixture(fundedFixture);
    await expect(f.token.connect(f.investorA).transfer(f.investorB.address, parseEther("100")))
      .to.be.revertedWithCustomError(f.token, "ComplianceIdentityNotVerified")
      .withArgs(f.investorB.address);
  });

  it("allows a transfer to a verified wallet and updates holder count", async () => {
    const f = await loadFixture(fundedFixture);
    await expect(f.token.connect(f.investorA).transfer(f.investorC.address, parseEther("100"))).to.changeTokenBalances(
      f.token,
      [f.investorA, f.investorC],
      [-parseEther("100"), parseEther("100")],
    );
    expect(await f.token.holderCount()).to.equal(2n);
    await f.token.connect(f.investorC).transfer(f.investorA.address, parseEther("100"));
    expect(await f.token.holderCount()).to.equal(1n);
  });

  it("transferFrom cannot bypass the rules", async () => {
    const f = await loadFixture(fundedFixture);
    await f.token.connect(f.investorA).approve(f.outsider.address, parseEther("100"));
    await expect(f.token.connect(f.outsider).transferFrom(f.investorA.address, f.investorB.address, parseEther("100")))
      .to.be.revertedWithCustomError(f.token, "ComplianceIdentityNotVerified");
    await f.token.connect(f.outsider).transferFrom(f.investorA.address, f.investorC.address, parseEther("100"));
  });

  it("rejects a transfer to a wallet in a restricted country", async () => {
    const f = await loadFixture(fundedFixture);
    await expect(f.token.connect(f.investorA).transfer(f.investorD.address, parseEther("1")))
      .to.be.revertedWithCustomError(f.token, "ComplianceCountryRestricted");
  });

  it("frozen wallets can neither send nor receive", async () => {
    const f = await loadFixture(fundedFixture);
    await f.token.connect(f.admin).setAddressFrozen(f.investorC.address, true);
    await expect(f.token.connect(f.investorA).transfer(f.investorC.address, 1n)).to.be.revertedWithCustomError(f.token, "ComplianceWalletFrozen");
    await f.token.connect(f.admin).setAddressFrozen(f.investorA.address, true);
    await f.token.connect(f.admin).setAddressFrozen(f.investorC.address, false);
    await expect(f.token.connect(f.investorA).transfer(f.investorC.address, 1n))
      .to.be.revertedWithCustomError(f.token, "ComplianceWalletFrozen")
      .withArgs(f.investorA.address);
  });

  it("partially frozen balances are not spendable", async () => {
    const f = await loadFixture(fundedFixture);
    await f.token.connect(f.admin).freezePartialTokens(f.investorA.address, parseEther("999950"));
    expect(await f.token.getFrozenTokens(f.investorA.address)).to.equal(parseEther("999950"));
    await expect(f.token.connect(f.investorA).transfer(f.investorC.address, parseEther("51")))
      .to.be.revertedWithCustomError(f.token, "ComplianceInsufficientUnfrozenBalance");
    await f.token.connect(f.investorA).transfer(f.investorC.address, parseEther("50"));
    await f.token.connect(f.admin).unfreezePartialTokens(f.investorA.address, parseEther("999950"));
    await f.token.connect(f.investorA).transfer(f.investorC.address, parseEther("1"));
  });

  it("pause blocks ordinary transfers", async () => {
    const f = await loadFixture(fundedFixture);
    await expect(f.token.connect(f.admin).pause()).to.emit(f.token, "Paused").withArgs(f.admin.address);
    await expect(f.token.connect(f.investorA).transfer(f.investorC.address, 1n)).to.be.revertedWithCustomError(f.token, "ComplianceTokenPaused");
    await f.token.connect(f.admin).unpause();
    await f.token.connect(f.investorA).transfer(f.investorC.address, 1n);
  });

  it("max wallet holding applies to incoming transfers", async () => {
    const f = await loadFixture(launchedFixture);
    const t = await f.token.getAddress();
    await buy(f, t, f.investorA, MAX_BALANCE);
    await buy(f, t, f.investorC, parseEther("10"));
    await expect(f.token.connect(f.investorC).transfer(f.investorA.address, parseEther("10")))
      .to.be.revertedWithCustomError(f.token, "ComplianceMaxBalanceExceeded");
  });

  it("Locked policy only allows launch buys and sells", async () => {
    const base = await loadFixture(baseFixture);
    const l = await launch(base, { compliance: { transferPolicy: TransferPolicy.Locked } });
    await buy(base, await l.token.getAddress(), base.investorA, parseEther("1000"));
    await expect(l.token.connect(base.investorA).transfer(base.investorC.address, 1n)).to.be.revertedWithCustomError(
      l.token,
      "ComplianceTransferLocked",
    );
    await l.token.connect(base.creator).setTransferPolicy(TransferPolicy.Permissioned);
    await l.token.connect(base.investorA).transfer(base.investorC.address, 1n);
  });

  it("canTransfer / transferCheck report the same decision as transfer", async () => {
    const f = await loadFixture(fundedFixture);
    expect(await f.token.canTransfer(f.investorA.address, f.investorC.address, 1n)).to.equal(true);
    expect(await f.token.canTransfer(f.investorA.address, f.investorB.address, 1n)).to.equal(false);
    const data = await f.token.transferCheck(f.investorA.address, f.investorB.address, 1n);
    expect(f.token.interface.parseError(data)?.name).to.equal("ComplianceIdentityNotVerified");
  });

  describe("vault and Core paths", () => {
    it("tokens cannot be sent to the vault outside a Core sell", async () => {
      const f = await loadFixture(fundedFixture);
      await expect(f.token.connect(f.investorA).transfer(await f.vault.getAddress(), 1n)).to.be.revertedWithCustomError(
        f.token,
        "ComplianceNonCanonicalVaultTransfer",
      );
    });

    it("an unverified wallet cannot buy even by calling the vault directly", async () => {
      const f = await loadFixture(fundedFixture);
      await expect(
        f.vault.connect(f.investorB).onBuy({
          trader: f.investorB.address, tokenAmount: 1, curveQuote: 1, protocolFee: 0, taxFee: 0, devFee: 0, antiSniperQuote: 0,
        }),
      ).to.be.revertedWith("Vault: only fourCore");
    });

    it("agents cannot move or freeze the vault or Core", async () => {
      const f = await loadFixture(fundedFixture);
      const vault = await f.vault.getAddress();
      const core = await f.openfour.core.getAddress();
      await expect(f.token.connect(f.admin).forcedTransfer(vault, f.investorA.address, 1n))
        .to.be.revertedWithCustomError(f.token, "ComplianceSystemAddress").withArgs(vault);
      await expect(f.token.connect(f.admin).forcedTransfer(f.investorA.address, core, 1n))
        .to.be.revertedWithCustomError(f.token, "ComplianceSystemAddress").withArgs(core);
      await expect(f.token.connect(f.admin).setAddressFrozen(vault, true)).to.be.revertedWithCustomError(f.token, "ComplianceSystemAddress");
    });
  });

  describe("agent operations", () => {
    it("forced transfer skips pause and sender freeze but never receiver eligibility", async () => {
      const f = await loadFixture(fundedFixture);
      await f.token.connect(f.admin).pause();
      await f.token.connect(f.admin).setAddressFrozen(f.investorA.address, true);
      await f.token.connect(f.admin).freezePartialTokens(f.investorA.address, parseEther("999990"));
      await expect(f.token.connect(f.admin).forcedTransfer(f.investorA.address, f.investorB.address, parseEther("1")))
        .to.be.revertedWithCustomError(f.token, "ComplianceIdentityNotVerified");
      await expect(f.token.connect(f.admin).forcedTransfer(f.investorA.address, f.investorC.address, parseEther("20")))
        .to.emit(f.token, "ForcedTransfer").withArgs(f.investorA.address, f.investorC.address, parseEther("20"), f.admin.address)
        .and.to.emit(f.token, "TokensUnfrozen").withArgs(f.investorA.address, parseEther("10"));
      expect(await f.token.getFrozenTokens(f.investorA.address)).to.equal(parseEther("999980"));
    });

    it("wallet recovery preserves identity, balance and freeze state", async () => {
      const f = await loadFixture(fundedFixture);
      const [, , , , , , , , newWallet] = await ethers.getSigners();
      await f.token.connect(f.admin).freezePartialTokens(f.investorA.address, parseEther("10"));
      // New wallet not yet linked to the investor's identity.
      const idA = await f.identity.identityRegistry.getFunction("identity")(f.investorA.address);
      await expect(f.token.connect(f.admin).recoveryAddress(f.investorA.address, newWallet.address, idA))
        .to.be.revertedWithCustomError(f.token, "ComplianceRecoveryIdentityMismatch");
      await f.identity.desk.connect(f.admin).getFunction("linkWallet")(f.investorA.address, newWallet.address);
      expect(await f.identity.identityRegistry.getFunction("investorCountry")(newWallet.address)).to.equal(COUNTRY.A);
      await expect(f.token.connect(f.admin).recoveryAddress(f.investorA.address, newWallet.address, idA))
        .to.emit(f.token, "RecoverySuccess").withArgs(f.investorA.address, newWallet.address, idA);
      expect(await f.token.balanceOf(newWallet.address)).to.equal(parseEther("1000000"));
      expect(await f.token.balanceOf(f.investorA.address)).to.equal(0n);
      expect(await f.token.getFrozenTokens(newWallet.address)).to.equal(parseEther("10"));
      expect(await f.token.holderCount()).to.equal(1n);
    });

    it("rejects administrative calls from unauthorised wallets", async () => {
      const f = await loadFixture(fundedFixture);
      const o = f.token.connect(f.outsider);
      for (const call of [
        () => o.pause(),
        () => o.unpause(),
        () => o.setAddressFrozen(f.investorA.address, true),
        () => o.freezePartialTokens(f.investorA.address, 1n),
        () => o.unfreezePartialTokens(f.investorA.address, 1n),
        () => o.forcedTransfer(f.investorA.address, f.investorC.address, 1n),
        () => o.recoveryAddress(f.investorA.address, f.investorC.address, f.outsider.address),
      ]) {
        await expect(call()).to.be.revertedWithCustomError(f.token, "ComplianceNotAgent");
      }
      for (const call of [
        () => o.setMaxBalance(1n),
        () => o.setMaxHolders(1n),
        () => o.setCountryRestriction([1], true),
        () => o.setTransferPolicy(1),
        () => o.addAgent(f.outsider.address),
        () => o.removeAgent(f.admin.address),
        () => o.transferOwnership(f.outsider.address),
      ]) {
        await expect(call()).to.be.revertedWithCustomError(f.token, "ComplianceNotOwner");
      }
      // The compliance agent is not the owner either.
      await expect(f.token.connect(f.admin).setMaxBalance(1n)).to.be.revertedWithCustomError(f.token, "ComplianceNotOwner");
    });

    it("owner can update rules, with events", async () => {
      const f = await loadFixture(fundedFixture);
      await expect(f.token.connect(f.creator).setCountryRestriction([COUNTRY.C], true))
        .to.emit(f.token, "CountryRestrictionUpdated").withArgs(COUNTRY.C, true);
      await expect(f.token.connect(f.investorA).transfer(f.investorC.address, 1n)).to.be.revertedWithCustomError(f.token, "ComplianceCountryRestricted");
      await f.token.connect(f.creator).setCountryRestriction([COUNTRY.C], false);
      expect(await f.token.restrictedCountries()).to.deep.equal([408n]);
      await expect(f.token.connect(f.creator).setMaxBalance(parseEther("2000000000"))).to.be.revertedWithCustomError(
        f.token,
        "ComplianceInvalidConfig",
      );
      await expect(f.token.connect(f.creator).addAgent(f.outsider.address)).to.emit(f.token, "AgentAdded");
      await f.token.connect(f.outsider).pause();
    });
  });
});
