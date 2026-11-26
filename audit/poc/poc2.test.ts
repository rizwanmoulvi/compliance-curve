import { expect } from "chai";
import { ethers } from "hardhat";
import { getBytes, parseEther } from "ethers";
import { baseFixture, launch, buy, rawBuy, COUNTRY } from "../../test/fixtures";
import { approveInvestor } from "../../scripts/lib/deploy";

describe("PoC 2", () => {
  it("F5: one holder fills maxHolders with 1-wei dust transfers; new investors cannot buy", async () => {
    const f = await baseFixture();
    await approveInvestor(f.identity, f.admin, f.outsider.address, COUNTRY.A);
    const l = await launch(f, { compliance: { maxHolders: 2n } });
    const t = await l.token.getAddress();
    await buy(f, t, f.investorA, parseEther("10"));
    await (await l.token.connect(f.investorA).transfer(f.investorC.address, 1n)).wait(); // unsolicited dust
    expect(await l.token.holderCount()).to.equal(2n);
    await expect(rawBuy(f, t, f.outsider, parseEther("10"))).to.be.revertedWithCustomError(l.token, "ComplianceMaxHoldersReached");
  });

  it("F6: revoking a linked wallet bricks re-approval of the primary (same claim data -> revoked sigs)", async () => {
    const f = await baseFixture();
    const desk = f.identity.desk.connect(f.admin);
    await (await desk.linkWallet(f.investorA.address, f.outsider.address)).wait();
    await (await desk.revoke(f.outsider.address)).wait();
    expect(await f.identity.identityRegistry.isVerified(f.investorA.address)).to.equal(false);
    const sigs: string[] = [];
    for (const topic of f.identity.topics) sigs.push(await f.admin.signMessage(getBytes(await desk.claimDigest(f.investorA.address, topic, COUNTRY.A))));
    await expect(desk.approve(f.investorA.address, COUNTRY.A, sigs)).to.be.revertedWith("invalid claim");
    expect((await desk.requests(f.investorA.address)).status).to.equal(2n); // still "Approved" in desk bookkeeping
  });
});
