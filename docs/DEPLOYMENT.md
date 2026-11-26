# Deployment

## Local

```bash
npm install
npx hardhat node                 # terminal 1 (chain 31337, Hardhat's public test accounts)
npm run local:up                 # terminal 2
cd frontend && npm install && npm run dev
```

`local:up` deploys:

- the identity stack and the desk;
- `LocalOpenFourCore`, `LocalOpenFourTools` and `MockWBNB`;
- every Compliance Curve implementation and the validator.

It then registers the preset (id `1778100003643`), makes the creator account `Core.signer`, verifies Investor A (250), C (276) and D (408, restricted), and launches BNB DOGE. Addresses are written to `deployments/localhost.json` and `frontend/src/config/deployment.local.json`, both gitignored.

Restarting the node wipes the chain. Run `local:up` again after every restart.

## BSC Testnet

All of these scripts refuse to run on a mainnet chain id, and refuse unless your key owns the fork Registry and is `Core.signer`.

### 0. Prerequisites

- Test BNB on the deployer key.
- `.env` in the project root (never commit it):

  ```
  DEPLOYER_PRIVATE_KEY=0x…        # throwaway testnet key
  BSC_TESTNET_RPC_URL=https://bsc-testnet.publicnode.com
  ```

- A developer-owned OpenFour fork, made with the **same key**:

  ```bash
  cd openfour-docs/developer/fork-deploy
  npm install && cp .env.example .env   # same DEPLOYER_PRIVATE_KEY
  npm run fork:dry && npm run fork      # writes out/fork-deployment.json
  ```

### 1. Identity stack

```bash
npm run deploy:compliance
```

Deploys the T-REX registries, ONCHAINID implementation authority, `ClaimIssuer` and `MockVerificationDesk`. Adds the three claim topics and the trusted issuer, makes the desk a registry agent and issuer manager, and gives the claim signer (the deployer, or `CLAIM_SIGNER`) a claim key. Writes `deployments/bsc-testnet.json`.

### 2. Register the preset on your fork

```bash
FORK_JSON=/path/to/fork-deploy/out/fork-deployment.json npm run register:preset
```

- Reuses the fork's `VAULT_BASIC` and `CURVE_BONDING` modules.
- Deploys our modules and calls `Registry.upsertModule` for `module.token.compliance`, `module.trade.compliance`, `module.data.compliance` and `module.migrate.compliance_settlement`. (The first deployment registered `module.migrate.compliance_locked`; `scripts/upgrade-migrate-testnet.ts` switched the preset to the settlement module.)
- Deploys `ComplianceToken` and calls `upsertTokenImpl(keccak256("token.compliance"))`.
- Deploys the validator bound to the step-1 identity registry and the fork's WBNB, then calls `upsertPreset`.
- Copies the bondingV1 FeeRouter config to the new preset if one is active.
- Writes `frontend/src/config/deployment.bsctestnet.json`.

`PRESET_ID` overrides the default id.

### 3. Create the demo launch

```bash
FORK_JSON=… npm run create:token
```

Optional env: `NAME`, `SYMBOL`, `MAX_SUPPLY`, `SALE_AMOUNT`, `RAISE_AMOUNT` (BNB, default 0.1), `MAX_BALANCE`, `RESTRICTED` (default `408`), `AGENT`, `CURVE_PARAMS`, `CREATE_FEE`. The script runs a `staticCall` first, so validator errors surface without spending gas.

### 4. Verify demo investors

```bash
INVESTORS="0xA…:250,0xC…:276,0xD…:408" npm run seed:investors
```

Leave Investor B out to demo an unverified wallet. Use throwaway wallets and synthetic data only.

### 5. Smoke test

```bash
INVESTOR_A_KEY=0x… INVESTOR_B_KEY=0x… FORK_JSON=… npm run smoke:testnet
```

The run checks:

- A (verified) buys and sells through Core.
- B (unverified) is rejected, both by the rule check and by a direct `Core.buy`.
- A cannot transfer to B.
- A frozen A cannot sell, and A unfreezes cleanly.

A needs a little test BNB.

### 6. Frontend

```bash
cd frontend
VITE_NETWORK=bsctestnet npm run dev        # or: npm run build → static dist/
```

Connect a browser wallet on BSC Testnet. Only the fork owner (`Core.signer`) can launch from the Create page. `VITE_RPC_URL` overrides the RPC.

## Live BSC Testnet deployment

| Contract | Address |
| --- | --- |
| OpenFour Registry (fork) | [`0x1844285B5F2f7203338af6EFd5cAAEf00fbCfeF0`](https://testnet.bscscan.com/address/0x1844285B5F2f7203338af6EFd5cAAEf00fbCfeF0) |
| OpenFour Core (fork) | [`0xEd27A2F02768f8aE8A54c8515245194a85b86BBA`](https://testnet.bscscan.com/address/0xEd27A2F02768f8aE8A54c8515245194a85b86BBA) |
| OpenFour Tools (fork) | [`0x1893037f61592BC1CA635585e7ca186aB75541C8`](https://testnet.bscscan.com/address/0x1893037f61592BC1CA635585e7ca186aB75541C8) |
| WBNB | [`0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd`](https://testnet.bscscan.com/address/0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd) |
| Preset id | 1778100003643 |
| ComplianceCurvePresetValidator | [`0x8171f33ec1fB062b5deb022987139d88055717aE`](https://testnet.bscscan.com/address/0x8171f33ec1fB062b5deb022987139d88055717aE) |
| ComplianceToken (impl) | [`0xdb9EA69185bCc5EDD174D5aCa4DCfF2614358C8f`](https://testnet.bscscan.com/address/0xdb9EA69185bCc5EDD174D5aCa4DCfF2614358C8f) |
| ComplianceTokenModule | [`0x3A4126251d2Ac51B2186dC9A552D578B11C492aB`](https://testnet.bscscan.com/address/0x3A4126251d2Ac51B2186dC9A552D578B11C492aB) |
| ComplianceTradeModule | [`0xB761ab032908f207c78c8ed7E98771dB024f6E8F`](https://testnet.bscscan.com/address/0xB761ab032908f207c78c8ed7E98771dB024f6E8F) |
| ComplianceCustomDataModule | [`0xfAeE5565937961C55d20d030b3E906a48F62C43D`](https://testnet.bscscan.com/address/0xfAeE5565937961C55d20d030b3E906a48F62C43D) |
| ComplianceSettlementMigrateModule (current) | [`0xe6c3BAcF5BC898d6253f66dB0793DD186f16d157`](https://testnet.bscscan.com/address/0xe6c3BAcF5BC898d6253f66dB0793DD186f16d157), preset switched in [`0x87f08043…`](https://testnet.bscscan.com/tx/0x87f08043208d7f09df029b418a792ecbd5386cb82b79569805f9d05efa157e08) |
| ComplianceLockedMigrateModule (legacy) | [`0x9B7A172A4954043d757147fFa9b4909c3C6f7be2`](https://testnet.bscscan.com/address/0x9B7A172A4954043d757147fFa9b4909c3C6f7be2) |
| IdentityRegistry | [`0x6C3181505f7AB4a31D7361E2a5F7e760C43b3B5B`](https://testnet.bscscan.com/address/0x6C3181505f7AB4a31D7361E2a5F7e760C43b3B5B) |
| IdentityRegistryStorage | [`0xD311B1c8bBd9353Bd38C97A05e41cBd0123e51aE`](https://testnet.bscscan.com/address/0xD311B1c8bBd9353Bd38C97A05e41cBd0123e51aE) |
| TrustedIssuersRegistry | [`0x68a67B3749Da855b60351B24DF5bcc5b23A7416d`](https://testnet.bscscan.com/address/0x68a67B3749Da855b60351B24DF5bcc5b23A7416d) |
| ClaimTopicsRegistry | [`0x126085654eDad29DA32FEab9bBe43b1aF5f2F823`](https://testnet.bscscan.com/address/0x126085654eDad29DA32FEab9bBe43b1aF5f2F823) |
| ClaimIssuer | [`0xA706Ecc8b2290F4bfB15582e77929C794D067635`](https://testnet.bscscan.com/address/0xA706Ecc8b2290F4bfB15582e77929C794D067635) |
| MockVerificationDesk | [`0x0ceD9d44bF88C234382F4271F8A424217B56E3E8`](https://testnet.bscscan.com/address/0x0ceD9d44bF88C234382F4271F8A424217B56E3E8) |
| BNB DOGE token | [`0x2c1bCBFEDFDd32193900907B44F503ea30917D9d`](https://testnet.bscscan.com/address/0x2c1bCBFEDFDd32193900907B44F503ea30917D9d) |
| BNB DOGE create tx | [`0x0e0e344a…`](https://testnet.bscscan.com/tx/0x0e0e344a55c51a2f7f8241dba5ddb6865fbe97cbdf5ec85a71594441919bec5d) |

Demo investors (throwaway wallets, synthetic identities):

| Role | Address | State |
| --- | --- | --- |
| Deployer / Core.signer / desk operator / token agent | `0x1FD48274fCD9008Ec9155b2925da3F0eb4573605` | Fork owner; creates launches |
| Investor A | `0xd4203556491ca920C6671946fEf98e2Ed23cD846` | Verified, France (250) |
| Investor B | `0xcDdB9D63279971C22aaE502e620FeA4A86F0F194` | Not verified |
| Investor C | `0xB4f184d4bD56B99a5479500A21AC561876C63663` | Verified, Germany (276) |
| Investor D | `0xEE2AE8f4793cECef7e89721cE6900B07aEDf8bD8` | Verified, North Korea (408), restricted |

Addresses are also in `deployments/bsc-testnet.json`, `deployments/openfour-fork.bsctestnet.json` and `frontend/src/config/deployment.bsctestnet.json`.

## Validation status

| Environment | Result |
| --- | --- |
| Hardhat in-memory (`npm test`) | 58 passing |
| Local node + frontend | All five pages exercised in a browser: buy, cap rejection, bypass revert, request, approve, freeze, restricted country, create, read-only dashboard |
| **Anvil fork of BSC Testnet, real OpenFour Core** | Official `fork-deploy` → `deploy-compliance` → `register-preset` → `create-token` → `seed-investors` → `smoke-testnet`: all steps passed. Frontend in `bsctestnet` mode read the launch, trades and rules from the real Core |
| **Public BSC Testnet (chain 97)** | Deployed 2026-11-26: official `fork-deploy` → all five scripts. Smoke test passed on-chain; frontend reads the live launch. Total cost ≈ 0.019 tBNB including 0.015 tBNB sent to demo investors |

## Lifecycle records

Create, buy, sell and migrate on the real OpenFour Core, BSC Testnet. Machine-readable summary: [`records/tokens.json`](../records/tokens.json) (Workbench `tokens.json` format plus a `records` block per token), regenerated from chain logs by `npx hardhat run scripts/export-records.ts --network bsctestnet`.

`scripts/sellout-migrate-testnet.ts` runs the end of the lifecycle on a small launch (1,000 of 1,250 tokens for sale, 600 per wallet). It was run twice.

**With the settlement module (current preset):** "Settlement Probe" `0xDC3914aEdC73823e0Fb850AcdD9B715333730e74`, 0.001 tBNB raise.

| Step | Result | Tx |
| --- | --- | --- |
| Create | SETTLE `0xDC3914aEdC73823e0Fb850AcdD9B715333730e74` | [`0xa384c06a…`](https://testnet.bscscan.com/tx/0xa384c06a5b5ad408889434dc7a15589ba9cbe89e073e40abb085571346855f2c) |
| Buy 500 (investor A, verified) | Succeeded | [`0xd3dda4bd…`](https://testnet.bscscan.com/tx/0xd3dda4bdc98d1e675f5673f0cdaa19b3148ff3e1553c0fcd8676ea93e481ad18) |
| Buy 500 (investor C, verified) | Sold out and settled in the same transaction: `MigrateExecuted` emitted, 0.000999… WBNB paid to the creator, vault quote 0, phase 3 (Migrated) | [`0xa6564ad7…`](https://testnet.bscscan.com/tx/0xa6564ad794ac8cc40c405eefc323bcb573356f499e9c0394411d3dd43ae8691b) |
| Sell, and a second `Core.migrate`, after settlement | Rejected by Core (`CoreErrBadPhase`) | dry run |
| Transfer to an unverified wallet after settlement | Rejected by the token (`ComplianceIdentityNotVerified`) | dry run |

**With the legacy locked module (before the fix):** "Sellout Probe", 0.002 tBNB raise. This run is what showed the raise was stranded.

| Step | Result | Tx |
| --- | --- | --- |
| Create | PROBE `0x92b2652BAb34c8c53F6d2259D48B211F09DD285f` | [`0xa5f6af54…`](https://testnet.bscscan.com/tx/0xa5f6af5485dea3892421632765b658ef57eae172aa949359bf5f1fb849bbfd32) |
| Buy 500 (investor A, verified) | Succeeded | [`0x67bafa63…`](https://testnet.bscscan.com/tx/0x67bafa63b76a488f336c4ec4642784a4aafc5eecefa028a32b630cf5981b6d7f) |
| Buy 500 (investor C, verified) | Succeeded; sale sold out, vault phase 5 (SoldOut) | [`0xee407f56…`](https://testnet.bscscan.com/tx/0xee407f563f67be877ccf35cb0faf5b41e8adc45ad5425f1b8f55e1f0f2e86b1b) |
| Sell after sell-out | Rejected by Core (`CoreErrBadPhase`) | dry run |
| `Core.migrate` | Transaction succeeds as a no-op: no `MigrateExecuted`, vault still holds 250 PROBE and 0.002 WBNB, still phase 5. Nothing migrated | [`0x337f8175…`](https://testnet.bscscan.com/tx/0x337f8175957f2b4d82db37e3d5d911ad1d8bc7dc5e90da55eb0e0fa4b38ca83c) |
| Transfer to an unverified wallet after sell-out | Rejected by the token (`ComplianceIdentityNotVerified`) | dry run |

Buys and sells on the BNB DOGE demo token (smoke test, demo trades) are listed in `records/tokens.json`.

To repeat the fork validation without spending test BNB:

```bash
anvil --fork-url https://bsc-testnet.publicnode.com --port 8546
# fork-deploy with RPC_URL=http://127.0.0.1:8546 and anvil's public test key #0
export BSC_TESTNET_RPC_URL=http://127.0.0.1:8546 DEPLOYER_PRIVATE_KEY=<anvil key #0>
# then steps 1–5 above
```

Smoke-test output from the fork run:

```
✓ A (verified) bought 1000000.0; balance 1750000.0, paid ≈ 0.000032281741554556 BNB
✓ B complianceCheckBuy: ComplianceIdentityNotVerified
✓ B direct Core.buy: rejected with CoreErrTradeRejected()
✓ A → B transfer: rejected with ComplianceIdentityNotVerified(0x90F7…b906)
✓ A sold 250000.0; balance 1500000.0
✓ frozen A sell: rejected with CoreErrTradeRejected()
✓ agent froze and unfroze A
```

(A's balance includes a buy from an earlier run of the same script.)
