# OpenFour preset submission notes

## Submission checklist

| Item | Where |
| --- | --- |
| Gameplay proposal, description, composition, risk notes | [Gameplay](#gameplay), [Composition](#composition) and [Risk notes](#risk-notes) below; detail in [ARCHITECTURE.md](ARCHITECTURE.md), [COMPLIANCE_FLOW.md](COMPLIANCE_FLOW.md), [SECURITY.md](SECURITY.md) |
| Modules, preset, token, validator: source and commit | `contracts/` (token, modules, validator, mock issuer), `presets/compliance-curve.json`, `test/` (58 tests), `scripts/`. GitHub: [github.com/rizwanmoulvi/compliance-curve](https://github.com/rizwanmoulvi/compliance-curve) (branch `main`) |
| Create / buy / sell / migrate records (`tokens.json`) | [`records/tokens.json`](../records/tokens.json), regenerated from chain logs by `npm run export:records`; summary in [DEPLOYMENT.md](DEPLOYMENT.md#lifecycle-records) |
| Fork development Registry address | BSC Testnet (97): Registry `0x1844285B5F2f7203338af6EFd5cAAEf00fbCfeF0`, Core `0xEd27A2F02768f8aE8A54c8515245194a85b86BBA`, Tools `0x1893037f61592BC1CA635585e7ca186aB75541C8`, preset id `1778100003643`. All addresses in [DEPLOYMENT.md](DEPLOYMENT.md#live-bsc-testnet-deployment) |
| AI audit report | [`audit/AI_AUDIT_REPORT.md`](../audit/AI_AUDIT_REPORT.md) with runnable proofs of concept in `audit/poc/` |
| Demo frontend, screenshots, demo link | `frontend/` (five pages, local and `bsctestnet` modes), [`docs/screenshots/`](screenshots/), narrated walkthrough [`media/compliance-curve-demo.mp4`](../media/compliance-curve-demo.mp4). Live demo on BSC Testnet: [compliance-curve.vercel.app](https://compliance-curve.vercel.app); official OpenFour look: [compliance-curve.vercel.app/?look=official](https://compliance-curve.vercel.app/?look=official) |

## Gameplay

Compliance Curve is a launch where only verified wallets can hold the token. A creator picks the rules when launching: identity verification, restricted countries, a per-wallet balance cap, a holder cap, per-trade and lifetime buy limits, creator fees, and a transfer policy (Permissioned: verified wallets only; or Locked: no wallet-to-wallet transfers). Buyers get verified once with an issuer, and that verification counts for every Compliance Curve launch, because all launches share one ERC-3643 identity registry.

Trading runs on OpenFour's own vault and bonding curve. The rules are enforced in the token contract on every transfer, so they hold for Core buys and sells, for direct wallet transfers and for `transferFrom`; the trade module adds the buy limits and fees before Core prices the trade. Agents (the creator by default) can freeze, unfreeze, force-transfer and recover tokens to a wallet bound to the same identity.

There is no graduation to a DEX: an open pool would let unverified wallets trade. Instead, the buy that sells out settles the launch: the raise is paid to the creator, the phase becomes Migrated, and holders keep a token that still moves only between eligible wallets.

## Composition

**Preset:** Compliance Curve, version 1.0.0, default id `1778100003643` (override with `PRESET_ID`).

| Slot | Implementation | Key source / tag | Params |
| --- | --- | --- | --- |
| tokenImpl | `ComplianceToken` | `token.compliance` | — |
| token | `ComplianceTokenModule` | `module.token.compliance` | `tuple(address identityRegistry, address complianceAgent, bool requireVerification, uint256 maxBalance, uint256 maxHolders, uint16[] restrictedCountries, uint8 transferPolicy)` |
| vault | reused `VAULT_BASIC` | fork module id | none |
| curve | reused `CURVE_BONDING` | fork module id | none passed (`CURVE_PARAMS` env if needed) |
| trade | `ComplianceTradeModule` | `module.trade.compliance` | `tuple(uint256 maxBuyPerTx, uint256 maxSellPerTx, uint256 maxCumulativeBuy, uint16 buyFeeBps, uint16 sellFeeBps, address feeRecipient)` |
| migrate | `ComplianceSettlementMigrateModule` | `module.migrate.compliance_settlement` | must be empty |
| customData | `ComplianceCustomDataModule` | `module.data.compliance` | must be empty |
| validator | `ComplianceCurvePresetValidator` | — | constructor bounds `{expectedPresetId, identityRegistry, requiredQuoteAsset, requireVerification}` |

Each module returns its schema from `moduleEncodeSchema()` and its tag from `descriptor()`.

- **Quote asset:** WBNB only (pinned by the validator).
- **Create authorization:** standard `createOpenFourToken` digest signed by `Core.signer`.
- **Fees:** creator buy and sell fees ≤ 10%, paid to `feeRecipient` through the trade module's fee tiers. Protocol fees follow the FeeRouter config copied from bondingV1 at registration.
- **Compatibility:** registered, created, bought, sold and frozen against the real OpenFour Core/Registry/Tools on a developer fork made with the official `fork-deploy`: first on an anvil fork, then live on BSC Testnet (Core `0xEd27A2F02768f8aE8A54c8515245194a85b86BBA`, demo token `0x2c1bCBFEDFDd32193900907B44F503ea30917D9d`). See [DEPLOYMENT.md](DEPLOYMENT.md#live-bsc-testnet-deployment).
- **UI:** `frontend/` is a temporary reference UI. It ships two looks over the same pages: the project's Wild West theme ("No more meme Wild West"), and the official OpenFour website look from `developer/frontend-style` (header toggle, or `?look=official`) for audit review. OpenFour ports production UIs, and the contracts do not depend on the UI.

Machine-readable form: [`presets/compliance-curve.json`](../presets/compliance-curve.json), in the starter's preset format.

## Risk notes

- **Proceeds go to the creator at sell-out.** Settlement pays the raise to the creator with no pool, so buyers trust the creator as in any primary sale, and there is no curve to sell back into afterwards. This replaced a fully locked migrate module that stranded the raise in the vault (AI review F3, found and fixed; two early testnet launches still use the old module).
- **Mock identity issuer.** `MockVerificationDesk` approves whoever an operator approves; it is demo-only, and its revocation does not cover linked wallets. A real deployment needs a real claim issuer.
- **Caps are per wallet.** Balance, lifetime-buy and holder caps count wallets, not people.
- **Holders can be trapped.** A holder whose claims are revoked, or whose country is restricted after buying, cannot sell or transfer until an agent moves the tokens.
- **Creator and agent power.** Agents can pause, freeze and force-transfer. This is how ERC-3643-style tokens work, and buyers must trust the creator.
- **Not full ERC-3643.** Identity uses official T-REX and ONCHAINID contracts; the token is not `IERC3643` and has no `ModularCompliance`.
- **Unaudited by humans.** Testnet only.

Full list: [SECURITY.md](SECURITY.md).
