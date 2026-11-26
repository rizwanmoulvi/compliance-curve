import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { getBytes } from "ethers";
import { baseFixture, COUNTRY } from "./fixtures";
import { approveInvestor, keyOf } from "../scripts/lib/deploy";

describe("Identity registry (ERC-3643 / ONCHAINID)", () => {
  it("treats an unregistered wallet as unverified", async () => {
    const { identity, investorB } = await loadFixture(baseFixture);
    expect(await identity.identityRegistry.getFunction("isVerified")(investorB.address)).to.equal(false);
    expect(await identity.identityRegistry.getFunction("contains")(investorB.address)).to.equal(false);
  });

  it("treats a registered wallet without the required claims as unverified", async () => {
    const { identity, admin, outsider } = await loadFixture(baseFixture);
    // Register an identity that holds no claims, through an agent other than the desk.
    const bare = await ethers.deployContract("IdentityProxy", [
      await identity.implementationAuthority.getAddress(),
      outsider.address,
    ]);
    await identity.identityRegistry.getFunction("addAgent")(admin.address);
    await identity.identityRegistry.getFunction("registerIdentity")(outsider.address, await bare.getAddress(), COUNTRY.A);
    expect(await identity.identityRegistry.getFunction("contains")(outsider.address)).to.equal(true);
    expect(await identity.identityRegistry.getFunction("isVerified")(outsider.address)).to.equal(false);
  });

  it("verifies a wallet whose identity holds valid claims from the trusted issuer", async () => {
    const { identity, investorA } = await loadFixture(baseFixture);
    expect(await identity.identityRegistry.getFunction("isVerified")(investorA.address)).to.equal(true);
    expect(await identity.identityRegistry.getFunction("investorCountry")(investorA.address)).to.equal(COUNTRY.A);
    const id = await identity.desk.getFunction("identityAddressOf")(investorA.address);
    expect(await identity.identityRegistry.getFunction("identity")(investorA.address)).to.equal(id);
    // The investor is a management key on their own identity.
    const idc = await ethers.getContractAt("Identity", id);
    expect(await idc.keyHasPurpose(keyOf(investorA.address), 1)).to.equal(true);
  });

  it("rejects claims signed by a key that is not a CLAIM key of the trusted issuer", async () => {
    const { identity, admin, outsider, investorB } = await loadFixture(baseFixture);
    const sigs: string[] = [];
    for (const t of identity.topics) {
      const digest = await identity.desk.getFunction("claimDigest")(investorB.address, t, COUNTRY.A);
      sigs.push(await outsider.signMessage(getBytes(digest)));
    }
    await expect(identity.desk.connect(admin).getFunction("approve")(investorB.address, COUNTRY.A, sigs)).to.be.revertedWith(
      "invalid claim",
    );
  });

  it("does not accept a claim from an issuer that is not trusted", async () => {
    const { identity, admin, outsider } = await loadFixture(baseFixture);
    // A second, untrusted issuer and a self-managed identity carrying its claim.
    const rogue = await ethers.deployContract("ClaimIssuer", [outsider.address]);
    const id = await ethers.deployContract("IdentityProxy", [await identity.implementationAuthority.getAddress(), outsider.address]);
    const idc = await ethers.getContractAt("Identity", await id.getAddress());
    const data = "0x1234";
    for (const topic of identity.topics) {
      const digest = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256", "bytes"], [await id.getAddress(), topic, data]));
      const sig = await outsider.signMessage(getBytes(digest));
      await idc.connect(outsider).addClaim(topic, 1, await rogue.getAddress(), sig, data, "");
    }
    await identity.identityRegistry.getFunction("addAgent")(admin.address);
    await identity.identityRegistry.getFunction("registerIdentity")(outsider.address, await id.getAddress(), COUNTRY.A);
    expect(await identity.identityRegistry.getFunction("isVerified")(outsider.address)).to.equal(false);
  });

  it("revocation invalidates verification, and a fresh approval restores it", async () => {
    const { identity, admin, investorA } = await loadFixture(baseFixture);
    await identity.desk.connect(admin).getFunction("revoke")(investorA.address);
    expect(await identity.identityRegistry.getFunction("isVerified")(investorA.address)).to.equal(false);
    expect(await identity.identityRegistry.getFunction("contains")(investorA.address)).to.equal(false);

    await approveInvestor(identity, admin, investorA.address, COUNTRY.A);
    expect(await identity.identityRegistry.getFunction("isVerified")(investorA.address)).to.equal(true);
  });

  it("a revoked claim signature fails verification even while the wallet stays registered", async () => {
    const { identity, investorC } = await loadFixture(baseFixture);
    const id = await identity.desk.getFunction("identityAddressOf")(investorC.address);
    const claimId = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [await identity.claimIssuer.getAddress(), identity.topics[0]]),
    );
    const [, , , sig] = await (await ethers.getContractAt("Identity", id)).getClaim(claimId);
    // The deployer is a management key of the issuer and revokes one claim directly.
    await identity.claimIssuer.getFunction("revokeClaimBySignature")(sig);
    expect(await identity.identityRegistry.getFunction("contains")(investorC.address)).to.equal(true);
    expect(await identity.identityRegistry.getFunction("isVerified")(investorC.address)).to.equal(false);
  });

  it("records verification requests and restricts approvals to operators", async () => {
    const { identity, investorB, outsider } = await loadFixture(baseFixture);
    await expect(identity.desk.connect(investorB).getFunction("requestVerification")(COUNTRY.A))
      .to.emit(identity.desk, "VerificationRequested")
      .withArgs(investorB.address, COUNTRY.A);
    await expect(identity.desk.connect(investorB).getFunction("requestVerification")(COUNTRY.A)).to.be.revertedWith(
      "Desk: already pending",
    );
    const req = await identity.desk.getFunction("requests")(investorB.address);
    expect(req.status).to.equal(1n); // Pending
    await expect(
      identity.desk.connect(outsider).getFunction("approve")(investorB.address, COUNTRY.A, ["0x", "0x", "0x"]),
    ).to.be.revertedWith("Desk: not operator");
    await expect(identity.desk.connect(outsider).getFunction("reject")(investorB.address)).to.be.revertedWith("Desk: not operator");
    await expect(identity.desk.connect(outsider).getFunction("revoke")(investorB.address)).to.be.revertedWith("Desk: not operator");
  });

  it("only the registry owner can change trusted issuers and claim topics", async () => {
    const { identity, outsider } = await loadFixture(baseFixture);
    await expect(identity.trustedIssuers.connect(outsider).getFunction("addTrustedIssuer")(outsider.address, [1]))
      .to.be.revertedWith("Ownable: caller is not the owner");
    await expect(identity.claimTopics.connect(outsider).getFunction("addClaimTopic")(1))
      .to.be.revertedWith("Ownable: caller is not the owner");
    await expect(identity.identityRegistry.connect(outsider).getFunction("deleteIdentity")(outsider.address))
      .to.be.revertedWith("AgentRole: caller does not have the Agent role");
  });
});
