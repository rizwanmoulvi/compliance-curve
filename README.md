# Compliance Curve

A permissioned bonding-curve launch mechanism for OpenFour (the Four.meme modular launch engine) on BNB Smart Chain. Tokens are sold on an OpenFour bonding curve, but only to wallets that hold valid ERC-3643 (T-REX) identity claims. The token itself enforces the rules on every transfer, so they hold even when someone skips the frontend and calls the contracts directly.

**Live demo (BSC Testnet):** [compliance-curve.vercel.app](https://compliance-curve.vercel.app). The header toggle, or [`?look=official`](https://compliance-curve.vercel.app/?look=official), switches to the official OpenFour look. Narrated walkthrough: [`media/compliance-curve-demo.mp4`](media/compliance-curve-demo.mp4).

> **Hackathon MVP. Unaudited. Demo verification only.** The verification desk is a mock claim issuer: it checks no documents and must never be used with real personal data. Neither this code nor the OpenFour starter contracts it builds on have been audited.

## What it does

| Rule | Where it is enforced |
| --- | --- |
| Buyer, seller and every receiver must be verified (`KYC_VERIFIED`, `COUNTRY_ELIGIBLE`, `INVESTOR_ELIGIBLE` claims from a trusted issuer) | `ComplianceToken._transfer` → official T-REX `IdentityRegistry.isVerified` |
| Country restrictions (ISO-3166 numeric) | Token, via `IdentityRegistry.investorCountry` |
| Max tokens per wallet, max holders | Token |
| Wallet freeze, partial token freeze, pause | Token (agent role) |
| Forced transfer, wallet recovery | Token (agent role) |
| Per-trade cap, lifetime buy cap per investor, creator fees | `ComplianceTradeModule` (OpenFour trade module, view-only `evaluate`) |
| Graduation / DEX migration | No DEX pool. A sold-out launch settles (`ComplianceSettlementMigrateModule`): the raise goes to the creator and the token stays permissioned |
| Launch parameters are sane and bound to the right identity registry | `ComplianceCurvePresetValidator` |

On top of that, transfers can be set to **Permissioned** (between eligible wallets) or **Locked** (curve buys and sells only).

## Standards: what is and isn't claimed

- **Identity layer:** the unmodified ERC-3643 T-REX v4.1.6 `IdentityRegistry`, `IdentityRegistryStorage`, `TrustedIssuersRegistry` and `ClaimTopicsRegistry`, plus ONCHAINID v2.2.1 identities and `ClaimIssuer`. Claim issuance, verification and revocation are covered by tests.
- **Token:** an OpenFour token (`OpenFourToken` subclass) with T-REX-style agent controls (`setAddressFrozen`, `freezePartialTokens`, `forcedTransfer`, `recoveryAddress`, `pause`) and T-REX event names. It is **not a full ERC-3643 token**: there is no `ModularCompliance` contract, no agent mint or burn, no batch functions and no on-chain `IERC3643` interface. Call it *ERC-3643-compatible identity checks*, not *ERC-3643 compliant*.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains why rules live in the token rather than in T-REX `ModularCompliance`.

## Repository

```
contracts/
  token/ComplianceToken.sol                   OpenFour token + compliance rules
  modules/token/ComplianceTokenModule.sol     decodes rule config, initialises the token
  modules/trade/ComplianceTradeModule.sol     pre-trade eligibility, caps, fees (view-only)
  modules/data/ComplianceCustomDataModule.sol per-investor purchase stats
  modules/migrate/ComplianceSettlementMigrateModule.sol  settle on sell-out (raise to creator, no pool)
  modules/migrate/ComplianceLockedMigrateModule.sol  legacy: never migrates (first two testnet launches)
  validators/ComplianceCurvePresetValidator.sol
  compliance/MockVerificationDesk.sol         DEMO claim issuer front-end (operator-approved)
  compliance/TrexImports.sol                  official T-REX + ONCHAINID contracts
  openfour/                                   vendored OpenFour starter interfaces, token, vault
  local/                                      LOCAL-ONLY stand-ins for the closed-source Core/Tools
scripts/                                      local demo, testnet deploy/register/create/seed/smoke
test/                                         58 Hardhat tests
frontend/                                     React + Vite + wagmi preset UI
docs/                                         architecture, compliance flow, deployment, security, screenshots
records/tokens.json                           create/buy/sell/migrate records from BSC Testnet
audit/                                        AI security review and proof-of-concept tests
media/compliance-curve-demo.mp4               narrated demo walkthrough
```

## Quick start (local)

Requirements: Node 18+ (22 LTS recommended).

```bash
npm install
npm test                       # 58 tests
npm run demo                   # PRD demo scenario in the terminal (in-memory chain)
```

Full UI demo:

```bash
npx hardhat node               # terminal 1
npm run local:up               # terminal 2: deploys everything, verifies A/C/D, launches BNB DOGE
cd frontend && npm install && npm run dev   # http://localhost:5173
```

On the local node the wallet menu has one-click demo accounts: Compliance admin, Creator, and Investors A to D. No browser wallet is needed. See [docs/COMPLIANCE_FLOW.md](docs/COMPLIANCE_FLOW.md#demo-script) for the click-through demo.

The local network uses `LocalOpenFourCore`, a stand-in for the closed-source OpenFour Core. It follows the published integration guide but is not OpenFour's code. The same contracts have also been run against the real OpenFour Core on a fork of BSC Testnet (see below).

## BSC Testnet

Needs a developer-owned OpenFour fork from `openfour-docs/developer/fork-deploy` and test BNB. Step by step: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

```bash
npm run deploy:compliance                  # identity stack + demo desk
FORK_JSON=…/fork-deployment.json npm run register:preset
FORK_JSON=… npm run create:token
INVESTORS="0x…:250,0x…:276" npm run seed:investors
VITE_NETWORK=bsctestnet npm --prefix frontend run dev
```

**Status: live on BSC Testnet.** Preset `1778100003643` is registered on a developer-owned OpenFour fork (Core [`0xEd27…6BBA`](https://testnet.bscscan.com/address/0xEd27A2F02768f8aE8A54c8515245194a85b86BBA)), and the BNB DOGE demo launch is at [`0x2c1b…7D9d`](https://testnet.bscscan.com/address/0x2c1bCBFEDFDd32193900907B44F503ea30917D9d). A verified buy and sell, unverified rejections, a freeze, and a full sell-out that settles (raise paid to the creator in the sell-out transaction) have all been exercised on-chain; records in [`records/tokens.json`](records/tokens.json). Full address list: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#live-bsc-testnet-deployment).

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Compliance flow and demo script](docs/COMPLIANCE_FLOW.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Security assumptions and limitations](docs/SECURITY.md)
- [OpenFour preset submission notes and checklist](docs/OPENFOUR_SUBMISSION.md)
- [AI security review](audit/AI_AUDIT_REPORT.md) (automated, not a professional audit)
