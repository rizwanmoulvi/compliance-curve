# Architecture

## Overview

```
                    ┌──────────────────────────── OpenFour ────────────────────────────┐
  investor ──buy──▶ │ Core ──evaluate──▶ ComplianceTradeModule (view)                  │
           ◀─token─ │   │                  ├─ token.complianceCheckBuy/Sell(trader,amt) │
                    │   │                  └─ customData.totalPurchased (lifetime cap)  │
                    │   ├──▶ Curve (fork CURVE_BONDING; local: LinearBondingCurveModule)│
                    │   ├──▶ Vault (StandardVault / fork VAULT_BASIC) ──transfer──┐     │
                    │   ├──▶ ComplianceCustomDataModule (post-trade stats)        │     │
                    │   └──▶ ComplianceSettlementMigrateModule (settle on sell-out)│     │
                    └─────────────────────────────────────────────────────────────┼─────┘
                                                                                  ▼
                         ComplianceToken._transfer ── every transfer, any caller
                              │  paused? frozen? unfrozen balance? policy?
                              │  max balance? max holders?
                              ▼
                ERC-3643 IdentityRegistry (official T-REX v4.1.6)
                  isVerified(wallet) ── ONCHAINID identity ── claims signed by
                  investorCountry(wallet)                     trusted ClaimIssuer
                              ▲
                MockVerificationDesk (DEMO) ── operator signs 3 claims, registers identity
```

There are two layers of enforcement:

1. **Pre-trade (OpenFour trade module).** `ComplianceTradeModule.evaluate` is a view function that Core calls before every buy or sell. It asks the token whether the trader may receive or send (`complianceCheckBuy` / `complianceCheckSell`), then applies the per-trade and lifetime caps. A rejection stops the trade before any funds move.
2. **Transfer-level (token).** `ComplianceToken` overrides `_transfer`. Curve deliveries, sells, wallet-to-wallet transfers and `transferFrom` all pass through the same checks. This is the real guarantee: no route through Core, the vault or a DEX can put tokens in an ineligible wallet.

The trade module only exists to give a clean, early rejection and to hold limits that need trade context (per-trade size, lifetime purchases, fees). Removing it would not let ineligible wallets hold the token.

## Contracts

| Contract | Kind | Notes |
| --- | --- | --- |
| `ComplianceToken` | token impl, tag `token.compliance` | Subclass of the starter `OpenFourToken` (OZ 4.9 upgradeable ERC-20, cloned per launch). `initialize()` reverts. `initializeCompliance(InitArgs, ComplianceConfig)` is the only initialiser. Owner = creator; agents = creator plus an optional compliance agent. |
| `ComplianceTokenModule` | token module, `module.token.compliance` | Decodes `tokenParams` as `ComplianceConfig` (7-field tuple) and initialises the clone. |
| `ComplianceTradeModule` | trade module, `module.trade.compliance` | View-only `evaluate`. Config: `maxBuyPerTx`, `maxSellPerTx`, `maxCumulativeBuy`, `buyFeeBps`, `sellFeeBps` (≤ 10%), `feeRecipient`. |
| `ComplianceCustomDataModule` | custom data, `module.data.compliance` | Per-investor `totalPurchased`/`totalSold`/counts. Hooks are `onlyFourCore`. |
| `ComplianceSettlementMigrateModule` | migrate, `module.migrate.compliance_settlement` | `evaluate` allows migration only when the sale is sold out. `executeMigration` (Core only) re-checks token, vault and sold-out state, pays the vault's quote balance to the creator and creates no pool. Unsold tokens stay in the vault, which cannot release them once the phase is Migrated. |
| `ComplianceLockedMigrateModule` (legacy) | migrate, `module.migrate.compliance_locked` | Never migrates. Used by the first two testnet launches (BNB DOGE, Sellout Probe) before the settlement fix; kept so their source stays verifiable. |
| `ComplianceCurvePresetValidator` | validator | Pins preset id, identity registry and WBNB (each pin is a constructor bound; the deploy scripts set all of them, a zero bound would disable that check). Requires verification; bounds `maxBalance` to `[1 token, maxSupply]`, at most 64 restricted countries, fees ≤ 10%, `maxBuyPerTx ≤ maxBalance`, empty migrate/customData params. |
| `MockVerificationDesk` | demo | Applicants request verification. An operator signs the three claims; the desk deploys a CREATE2 ONCHAINID proxy, adds the claims and registers the wallet in the identity registry. `revoke` revokes the claims at the issuer and deletes the identity. A nonce in the claim data means a re-approval never reuses a revoked signature. |

Reused, not reimplemented: the T-REX registries, ONCHAINID `Identity`/`ClaimIssuer`/`IdentityProxy`, the starter `StandardVault` (and on the fork, the fork's `VAULT_BASIC` and `CURVE_BONDING` modules).

## Key decisions

**Rules in the token instead of T-REX `ModularCompliance`.** On an OpenFour launch the vault holds the whole sale supply and Core moves tokens in and out of it. Vault and Core have no ONCHAINID identity, so a stock T-REX token with `ModularCompliance` would reject the initial mint and every curve trade. The token therefore recognises exactly two system addresses: the launch vault, and Core as read from `vault.fourCore()`. Everything else, including the creator, must pass the identity checks.

**Canonical vault paths only.** Tokens may leave the vault only when the vault itself is the caller (a Core-driven buy). They may enter the vault only when Core is the caller (a sell). A direct `transfer(vault, …)` reverts with `ComplianceNonCanonicalVaultTransfer`, so nobody can push tokens into the curve's inventory outside OpenFour accounting. Agents cannot freeze or force-transfer the vault or Core.

**Identity registry is shared and external.** One registry can serve many launches, so an investor verifies once. The token reads it through a minimal `IIdentityRegistryView` interface (0.8.24 code talking to 0.8.17 T-REX contracts).

**Settlement instead of graduation.** Graduating to an open DEX pool would let unverified wallets trade through the pool's own transfers. That would be blocked by the token anyway, which would leave a broken pool. So a sold-out launch settles: Core runs the migrate module in the buy that sells out (or anyone calls `Core.migrate` later), the raise goes to the creator, the phase becomes Migrated, and holders keep a token that still moves only between eligible wallets. This is how a permissioned sale normally ends: proceeds to the issuer, no public market. A compliant venue can ship later as another migrate module key. An earlier version kept migration fully locked, which stranded the raise in the vault (AI review F3).

**Sells need a verified seller.** Selling back to the curve sends quote to the trader, so the seller must still be eligible. A wallet whose claims were revoked, or whose country was later restricted, cannot sell until an agent acts (`forcedTransfer` or `recoveryAddress`). See [SECURITY.md](SECURITY.md).

## Local harness vs. real OpenFour

OpenFour Core, Registry and Tools are closed source. Three paths exist:

| Path | Core | Used for |
| --- | --- | --- |
| Tests and `npm run local:up` | `contracts/local/LocalOpenFourCore.sol`, a stand-in written from the published integration guide | Fast tests, UI demo with one-click accounts |
| Anvil fork of BSC Testnet + official `fork-deploy` | Real OpenFour implementations behind your own proxies | Validating the testnet scripts (done) |
| BSC Testnet | Our fork-deploy proxy set (Core `0xEd27…6BBA`) | Public demo (live) |

Known differences between the stand-in and the real Core (found by running against the fork):

- The real Core reverts a rejected trade with the generic `CoreErrTradeRejected()`. The stand-in bubbles the trade module's specific error. The frontend gets the specific reason from `token.complianceCheckBuy/Sell` either way.
- The real `Tools.estimateBuy` does not run the trade module's eligibility check, so a quote can succeed for an ineligible wallet. The trade itself is still rejected.
- `Core.migrate` when the module says `canMigrate = false` (legacy locked module, or settlement before sell-out): the stand-in reverts with `CoreErrBadPhase`; the real Core returns without doing anything (the transaction succeeds, no `MigrateExecuted`). Both run migration automatically in the buy that sells out, which is where the settlement module settles. Recorded on BSC Testnet by `scripts/sellout-migrate-testnet.ts` (see [DEPLOYMENT.md](DEPLOYMENT.md#lifecycle-records)).
- The stand-in does not implement `buyByBudget`, protocol fees, presale or anti-sniper.

## Frontend

`frontend/` is a Vite + React 18 + wagmi 2 + viem 2 app with its own "frontier" theme (`src/styles/frontier.css`: a Wild West notice-board look built around the line "No more meme Wild West"). A header toggle (or `?look=official`) switches to the official OpenFour website look from `openfour-docs/developer/frontend-style`: `src/styles/official.css` carries that pack's tokens and button, input and panel styles, scoped to `html[data-look="official"]`, by remapping the theme's variables (the frontier theme exposes them to Tailwind as semantic tokens) and hiding the western artwork. The choice is saved in `localStorage` and applied before first paint. The testnet build is hosted on Vercel (`frontend/vercel.json`, env `VITE_NETWORK=bsctestnet`). Its artwork (desert horizon, wanted-poster outlaws, tumbleweed, paper and wood textures) is vector SVG generated by `frontend/scripts/make-assets.py` into `frontend/src/assets/`; the social preview `public/og.png` and `public/apple-touch-icon.png` are screenshots of the templates in `frontend/scripts/og/`. It has no backend. Launch discovery comes from `TokenCreated` logs filtered by preset id; history from `TradeExecuted` and token events. Every action is a direct contract call. Simulation decodes the contract's custom errors into a plain-language reason before the wallet opens, and a "send anyway" button skips the frontend checks to show the contract rejecting the transaction itself.
