import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { parseEther } from "ethers";
import { encodeTradeConfig } from "../scripts/lib/encoding";
import { baseFixture, buy, launch, launchedFixture, rawBuy, sell, MAX_BALANCE, RESTRICTED } from "./fixtures";

describe("Compliance-aware trading (ComplianceTradeModule + OpenFour Core)", () => {
  describe("buy", () => {
    it("verified investor can buy when every rule passes", async () => {
      const f = await loadFixture(launchedFixture);
      const t = await f.token.getAddress();
      const amount = parseEther("1000000");
      await expect(buy(f, t, f.investorA, amount)).to.emit(f.openfour.core, "TradeExecuted");
      expect(await f.token.balanceOf(f.investorA.address)).to.equal(amount);
      expect(await f.token.holderCount()).to.equal(1n);
      expect(await f.customData.totalPurchased(f.investorA.address)).to.equal(amount);
    });

    it("unverified investor is rejected by the trade module with a typed error", async () => {
      const f = await loadFixture(launchedFixture);
      const t = await f.token.getAddress();
      await expect(rawBuy(f, t, f.investorB, parseEther("1000")))
        .to.be.revertedWithCustomError(f.token, "ComplianceIdentityNotVerified")
        .withArgs(f.investorB.address);
      expect(await f.token.balanceOf(f.investorB.address)).to.equal(0n);
    });

    it("estimate surfaces the same rejection before a wallet signs anything", async () => {
      const f = await loadFixture(launchedFixture);
      await expect(
        f.openfour.tools.getFunction("estimateBuy")(await f.token.getAddress(), f.investorB.address, parseEther("1"), 0, "0x"),
      ).to.be.revertedWithCustomError(f.token, "ComplianceIdentityNotVerified");
    });

    it("investor from a restricted country is rejected", async () => {
      const f = await loadFixture(launchedFixture);
      await expect(rawBuy(f, await f.token.getAddress(), f.investorD, parseEther("1000")))
        .to.be.revertedWithCustomError(f.token, "ComplianceCountryRestricted")
        .withArgs(f.investorD.address, RESTRICTED);
    });

    it("enforces the max wallet holding (95% held + 10% more fails)", async () => {
      const f = await loadFixture(launchedFixture);
      const t = await f.token.getAddress();
      const ninetyFive = (MAX_BALANCE * 95n) / 100n;
      await buy(f, t, f.investorA, ninetyFive);
      await expect(rawBuy(f, t, f.investorA, MAX_BALANCE / 10n))
        .to.be.revertedWithCustomError(f.token, "ComplianceMaxBalanceExceeded")
        .withArgs(f.investorA.address, ninetyFive + MAX_BALANCE / 10n, MAX_BALANCE);
      // Topping up exactly to the limit is fine.
      await buy(f, t, f.investorA, MAX_BALANCE - ninetyFive);
      expect(await f.token.balanceOf(f.investorA.address)).to.equal(MAX_BALANCE);
    });

    it("enforces the maximum holder count for new holders only", async () => {
      const base = await loadFixture(baseFixture);
      const l = await launch(base, { compliance: { maxHolders: 1n } });
      const t = await l.token.getAddress();
      await buy(base, t, base.investorA, parseEther("1000"));
      await expect(rawBuy(base, t, base.investorC, parseEther("1000")))
        .to.be.revertedWithCustomError(l.token, "ComplianceMaxHoldersReached")
        .withArgs(1n, 1n);
      // The existing holder can keep buying.
      await buy(base, t, base.investorA, parseEther("1000"));
    });

    it("rejects buys while the token is paused or the buyer is frozen", async () => {
      const f = await loadFixture(launchedFixture);
      const t = await f.token.getAddress();
      await f.token.connect(f.admin).pause();
      await expect(rawBuy(f, t, f.investorA, parseEther("1000"))).to.be.revertedWithCustomError(f.token, "ComplianceTokenPaused");
      await f.token.connect(f.admin).unpause();
      await f.token.connect(f.admin).setAddressFrozen(f.investorA.address, true);
      await expect(rawBuy(f, t, f.investorA, parseEther("1000")))
        .to.be.revertedWithCustomError(f.token, "ComplianceWalletFrozen")
        .withArgs(f.investorA.address);
    });

    it("rejects buys when Core pauses the launch", async () => {
      const f = await loadFixture(launchedFixture);
      await f.openfour.core.getFunction("setTokenPaused")(await f.token.getAddress(), true);
      await expect(rawBuy(f, await f.token.getAddress(), f.investorA, parseEther("1")))
        .to.be.revertedWithCustomError(f.openfour.core, "CoreErrTokenPaused");
    });

    it("enforces the per-trade cap and the lifetime cumulative cap", async () => {
      const base = await loadFixture(baseFixture);
      const l = await launch(base, { trade: { maxBuyPerTx: parseEther("10000"), maxCumulativeBuy: parseEther("15000") } });
      const t = await l.token.getAddress();
      await expect(rawBuy(base, t, base.investorA, parseEther("10001"))).to.be.revertedWithCustomError(
        base.openfour.core,
        "CoreErrTradeMax",
      );
      await buy(base, t, base.investorA, parseEther("10000"));
      await sell(base, t, base.investorA, parseEther("10000"));
      // Selling does not reset the lifetime cap.
      await expect(rawBuy(base, t, base.investorA, parseEther("6000")))
        .to.be.revertedWithCustomError(l.trade, "ComplianceTradeCumulativeBuyLimit")
        .withArgs(base.investorA.address, parseEther("10000"), parseEther("6000"), parseEther("15000"));
      await buy(base, t, base.investorA, parseEther("5000"));
    });

    it("pays the optional creator fee tier", async () => {
      const base = await loadFixture(baseFixture);
      const l = await launch(base, { trade: { buyFeeBps: 200, feeRecipient: base.feeSink.address } });
      const t = await l.token.getAddress();
      const est = await base.openfour.tools.getFunction("estimateBuy")(t, base.investorA.address, parseEther("1000000"), 0, "0x");
      expect(est.totalFee).to.equal((est.curveQuote * 200n) / 10_000n);
      await buy(base, t, base.investorA, parseEther("1000000"));
      expect(await base.openfour.wbnb.getFunction("balanceOf")(base.feeSink.address)).to.equal(est.totalFee);
    });
  });

  describe("sell", () => {
    it("verified holder can sell back into the curve", async () => {
      const f = await loadFixture(launchedFixture);
      const t = await f.token.getAddress();
      await buy(f, t, f.investorA, parseEther("2000000"));
      const raisedBefore = await f.vault.totalRaised();
      await expect(sell(f, t, f.investorA, parseEther("500000"))).to.changeEtherBalance(f.investorA, (v: bigint) => v > 0n);
      expect(await f.token.balanceOf(f.investorA.address)).to.equal(parseEther("1500000"));
      expect(await f.vault.totalRaised()).to.be.lessThan(raisedBefore);
    });

    it("frozen seller cannot sell, partially frozen seller cannot sell frozen tokens", async () => {
      const f = await loadFixture(launchedFixture);
      const t = await f.token.getAddress();
      await buy(f, t, f.investorA, parseEther("1000"));
      await f.token.connect(f.admin).freezePartialTokens(f.investorA.address, parseEther("600"));
      await expect(sell(f, t, f.investorA, parseEther("500")))
        .to.be.revertedWithCustomError(f.token, "ComplianceInsufficientUnfrozenBalance")
        .withArgs(f.investorA.address, parseEther("400"), parseEther("500"));
      await sell(f, t, f.investorA, parseEther("400"));
      await f.token.connect(f.admin).setAddressFrozen(f.investorA.address, true);
      await expect(sell(f, t, f.investorA, parseEther("1")))
        .to.be.revertedWithCustomError(f.token, "ComplianceWalletFrozen");
    });

    it("seller whose verification was revoked cannot sell", async () => {
      const f = await loadFixture(launchedFixture);
      const t = await f.token.getAddress();
      await buy(f, t, f.investorA, parseEther("1000"));
      await f.identity.desk.connect(f.admin).getFunction("revoke")(f.investorA.address);
      await expect(sell(f, t, f.investorA, parseEther("1000")))
        .to.be.revertedWithCustomError(f.token, "ComplianceIdentityNotVerified");
    });

    it("cannot sell more than the available balance", async () => {
      const f = await loadFixture(launchedFixture);
      const t = await f.token.getAddress();
      await buy(f, t, f.investorA, parseEther("1000"));
      await buy(f, t, f.investorC, parseEther("5000")); // so the curve itself could absorb the sell
      await expect(sell(f, t, f.investorA, parseEther("1001"))).to.be.revertedWithCustomError(
        f.token,
        "ComplianceInsufficientUnfrozenBalance",
      );
    });
  });

  describe("module properties", () => {
    it("evaluate is view-only and returns revertData instead of reverting", async () => {
      const f = await loadFixture(launchedFixture);
      const frag = f.trade.interface.getFunction("evaluate");
      expect(frag.stateMutability).to.equal("view");
      const res = await f.trade.evaluate({
        token: await f.token.getAddress(),
        trader: f.investorB.address,
        amount: parseEther("1"),
        isBuy: true,
        timestamp: 0,
        blockNumber: 0,
        remainingForSale: 0,
        totalRaised: 0,
        curveQuote: 0,
        proof: "0x",
      });
      expect(res.allowed).to.equal(false);
      const decoded = f.token.interface.parseError(res.revertData);
      expect(decoded?.name).to.equal("ComplianceIdentityNotVerified");
      const ok = await f.trade.evaluate({
        token: await f.token.getAddress(), trader: f.investorA.address, amount: parseEther("1"), isBuy: true,
        timestamp: 0, blockNumber: 0, remainingForSale: 0, totalRaised: 0, curveQuote: 0, proof: "0x",
      });
      expect(ok.allowed).to.equal(true);
      expect(ok.revertData).to.equal("0x");
    });

    it("rejects contexts for a different token", async () => {
      const f = await loadFixture(launchedFixture);
      await expect(
        f.trade.evaluate({
          token: f.outsider.address, trader: f.investorA.address, amount: 1, isBuy: true,
          timestamp: 0, blockNumber: 0, remainingForSale: 0, totalRaised: 0, curveQuote: 0, proof: "0x",
        }),
      ).to.be.revertedWith("ComplianceTrade: wrong token");
    });

    it("custom data hooks are Core-only", async () => {
      const f = await loadFixture(launchedFixture);
      await expect(
        f.customData.connect(f.investorA).afterHook({
          token: await f.token.getAddress(), trader: f.investorA.address, requestedAmount: 1, executedAmount: 1,
          isBuy: true, timestamp: 0, blockNumber: 0, curveQuote: 0, traderQuote: 0, proof: "0x",
        }),
      ).to.be.revertedWith("ComplianceData: only fourCore");
    });

    it("modules cannot be initialised twice", async () => {
      const f = await loadFixture(launchedFixture);
      await expect(f.trade.init(await f.token.getAddress(), f.admin.address, "0x", "x")).to.be.revertedWith(
        "Initializable: contract is already initialized",
      );
      await expect(f.customData.init(await f.token.getAddress(), f.admin.address, "0x", "x")).to.be.revertedWith(
        "Initializable: contract is already initialized",
      );
    });

    it("trade module init rejects unsafe fee settings, and implementations are locked", async () => {
      const f = await loadFixture(launchedFixture);
      const impl = await ethers.deployContract("ComplianceTradeModule");
      await expect(impl.init(f.admin.address, f.admin.address, encodeTradeConfig(), "x")).to.be.revertedWith(
        "Initializable: contract is already initialized",
      );
      const factory = await ethers.deployContract("TestCloneFactory");
      const cloneOf = async () => {
        const rc = await (await factory.clone(await impl.getAddress())).wait();
        return ethers.getContractAt("ComplianceTradeModule", factory.interface.parseLog(rc!.logs[0])!.args.instance);
      };
      const t = await f.token.getAddress();
      await expect((await cloneOf()).init(t, f.admin.address, encodeTradeConfig({ buyFeeBps: 1001, feeRecipient: f.feeSink.address }), "x"))
        .to.be.revertedWith("ComplianceTrade: fee too high");
      await expect((await cloneOf()).init(t, f.admin.address, encodeTradeConfig({ sellFeeBps: 10 }), "x"))
        .to.be.revertedWith("ComplianceTrade: zero feeRecipient");
    });
  });
});
