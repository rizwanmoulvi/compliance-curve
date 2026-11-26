/**
 * Step 1 on BSC Testnet: deploy the ERC-3643 identity stack (T-REX registries + ONCHAINID) and the
 * demo verification desk. The deployer becomes the claim signer and desk operator.
 *
 *   npx hardhat run scripts/deploy-compliance.ts --network bsctestnet
 *
 * Optional: CLAIM_SIGNER=0x... to use a separate operator key for signing claims.
 */
import { ethers } from "hardhat";
import { connect, writeDeployment, DEPLOYMENT_FILE } from "./lib/testnet";
import { deployIdentityStack } from "./lib/deploy";

async function main() {
  const { signer, chainId } = await connect();
  const claimSigner = process.env.CLAIM_SIGNER || signer.address;
  const startBlock = await ethers.provider.getBlockNumber();
  console.log(`Deploying identity stack on chain ${chainId} from ${signer.address} (claim signer ${claimSigner})…`);

  const s = await deployIdentityStack(signer, claimSigner);
  const identity = {
    identityRegistry: await s.identityRegistry.getAddress(),
    identityRegistryStorage: await s.irStorage.getAddress(),
    trustedIssuersRegistry: await s.trustedIssuers.getAddress(),
    claimTopicsRegistry: await s.claimTopics.getAddress(),
    identityImplementation: await s.identityImpl.getAddress(),
    implementationAuthority: await s.implementationAuthority.getAddress(),
    claimIssuer: await s.claimIssuer.getAddress(),
    verificationDesk: await s.desk.getAddress(),
    claimTopics: s.topics.map(String),
    claimSigner,
  };
  writeDeployment({ network: "bsctestnet", chainId, deployer: signer.address, startBlock, identity });
  console.log(JSON.stringify(identity, null, 2));
  console.log(`Written ${DEPLOYMENT_FILE}. Next: FORK_JSON=… npx hardhat run scripts/register-preset.ts --network bsctestnet`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
