/**
 * Step 4 on BSC Testnet: verify demo investor wallets through the mock desk (DEMO ONLY, not KYC).
 *
 *   INVESTORS="0xA…:250,0xC…:276,0xD…:408" npx hardhat run scripts/seed-investors.ts --network bsctestnet
 *
 * The connected key must be the desk's claim signer (the deployer by default). Leave Investor B out to
 * demo an unverified wallet. Synthetic identities only: never use real personal data.
 */
import { ethers } from "hardhat";
import { getBytes } from "ethers";
import { connect, overrides, readDeployment } from "./lib/testnet";

async function main() {
  const { signer } = await connect();
  const d = readDeployment();
  if (!d.identity?.verificationDesk) throw new Error("Run deploy-compliance.ts first.");
  const list = (process.env.INVESTORS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!list.length) throw new Error('Set INVESTORS="0xaddr:country,…"');

  const desk = await ethers.getContractAt("MockVerificationDesk", d.identity.verificationDesk, signer);
  const ir = await ethers.getContractAt("IIdentityRegistryView", d.identity.identityRegistry, signer);
  for (const row of list) {
    const [wallet, c] = row.split(":");
    const country = Number(c);
    if (!ethers.isAddress(wallet) || !Number.isInteger(country) || country <= 0 || country > 65535) throw new Error(`Bad entry ${row}`);
    const sigs: string[] = [];
    for (const topic of d.identity.claimTopics as string[]) {
      sigs.push(await signer.signMessage(getBytes(await desk.claimDigest(wallet, topic, country))));
    }
    await (await desk.approve(wallet, country, sigs as [string, string, string], overrides())).wait();
    console.log(`${wallet} verified=${await ir.isVerified(wallet)} country=${await ir.investorCountry(wallet)}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
