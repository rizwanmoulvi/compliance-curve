# AI security review: Compliance Curve

**What this is:** an automated review by an AI model (Claude), not a professional audit. It was produced as a second, independent read: the reviewing agent was given the code and the stated assumptions, not the author's conclusions. Findings were then re-checked by re-running every proof of concept. Treat it as input for a human audit before any mainnet use.

- **Date:** 2026-11-26
- **Commit:** working tree at submission (no commit hash yet)
- **Result:** 1 High, 1 Medium, 4 Low, 4 Informational. No way found to move tokens to an ineligible wallet under the deployed preset settings (verification required, identity registry pinned).
- **Status:** F3 (High) is fixed: `ComplianceSettlementMigrateModule` replaced the locked migrate module and is live on BSC Testnet. All other findings are open.

## Scope

In scope, read in full:

| Contract | Lines |
| --- | --- |
| `contracts/token/ComplianceToken.sol` | 513 |
| `contracts/modules/token/ComplianceTokenModule.sol` | 167 |
| `contracts/modules/trade/ComplianceTradeModule.sol` | 235 |
| `contracts/modules/data/ComplianceCustomDataModule.sol` | 97 |
| `ComplianceLockedMigrateModule`, `ComplianceCurvePresetValidator` | — |
| `ComplianceSettlementMigrateModule` (added as the F3 fix, after the review) | — |
| `contracts/compliance/MockVerificationDesk.sol` (demo-only issuer) | 231 |

Read as dependencies: the base `OpenFourToken`, `StandardVault`, `LocalOpenFourCore` (local stand-in), the OpenFour module interfaces, T-REX 4.1.6 and ONCHAINID 2.2.1.

Out of scope: OpenFour Core, Registry and Tools (closed source). Where findings depend on their behaviour, that is stated, and F3 was confirmed against the real Core on BSC Testnet.

## Method

- Manual review of every in-scope function: access control, initialisation, every balance-moving path, accounting, fees, external calls, loops, signatures, validator rules.
- 7 proof-of-concept tests, in [`poc/`](poc/), run against the local harness: `npx hardhat test audit/poc/poc.test.ts audit/poc/poc2.test.ts` (7 passing). Each asserts the issue exists, except F3, which now asserts the fix.
- The project suite still passes (57 tests).
- F3 additionally reproduced on the real OpenFour Core on BSC Testnet (`scripts/sellout-migrate-testnet.ts`).

## Findings

| ID | Title | Severity | Status |
| --- | --- | --- | --- |
| F3 | Raised quote locked in the vault after sell-out | High | **Fixed** (settlement module; verified locally and on BSC Testnet) |
| F1 | Desk revocation can be undone on linked wallets | Medium | Confirmed: PoC |
| F2 | Country restrictions skipped for unregistered wallets when verification is off | Low | Confirmed: PoC |
| F4 | Per-wallet caps multiply with extra wallets | Low | Confirmed: PoC |
| F5 | One holder can fill `maxHolders` with dust | Low | Confirmed: PoC |
| F6 | Revoking a linked wallet blocks re-approval of the primary | Low | Confirmed: PoC |
| F7 | Validator pins are optional; some parameters unchecked | Informational | Confirmed by reading |
| F8 | Claim signatures not bound to chain or issuer | Informational | Suspected, not tested |
| F9 | Minor token issues | Informational | Confirmed by reading |
| F10 | Operator and agent trust beyond what SECURITY.md lists | Informational | Confirmed by reading |

### F3: Raised quote is locked in the vault after sell-out (High, fixed)

Every launch that sells out loses access to its whole raise, and to the unsold `maxSupply - saleAmount` tokens. This is a design consequence of disabling migration, not an attack, but any eligible buyer can trigger it by buying the remainder.

- When the sale sells out, the vault moves to SoldOut. Core then rejects sells (`CoreErrBadPhase`), so holders cannot redeem.
- Quote leaves the vault only through Core sells (`transferQuote`, Core-only) or the migrate module (`transferQuoteForMigration`). `ComplianceLockedMigrateModule` never migrates, so there is no exit. No admin path exists.
- References: `ComplianceLockedMigrateModule.sol:49-66`, `StandardVault.sol:127-139`, `LocalOpenFourCore.sol:320-322, 376-382`.

**On the real Core (BSC Testnet):** launch "Sellout Probe" `0x92b2652BAb34c8c53F6d2259D48B211F09DD285f` sold out after two buys. A sell was rejected with `CoreErrBadPhase`. `Core.migrate` ([`0x337f8175…`](https://testnet.bscscan.com/tx/0x337f8175957f2b4d82db37e3d5d911ad1d8bc7dc5e90da55eb0e0fa4b38ca83c)) succeeded as a no-op. The vault still holds 0.002 WBNB and 250 PROBE.

**Recommended fix:** give the locked migrate module a controlled exit: in `executeMigration`, pay the raise to the creator or an escrow without creating a pool, and mark the launch Migrated. Alternatives are a holder redemption path or keeping sells open after SoldOut. Document the behaviour either way.

**Fix applied:** `contracts/modules/migrate/ComplianceSettlementMigrateModule.sol` (`module.migrate.compliance_settlement`). `evaluate` allows migration only when sold out; `executeMigration` is Core-only, re-checks the token, its vault and the sold-out state, and pays the vault's whole quote balance to the creator. No pool is created. Unsold tokens stay in the vault, which cannot release them after the phase is Migrated (they are not sent to `0xdEaD` because the token only delivers to verified wallets). Tests: `test/OpenFourIntegration.test.ts` "migration (settlement)". On BSC Testnet the preset was switched to the new module, and "Settlement Probe" `0xDC3914aEdC73823e0Fb850AcdD9B715333730e74` settled inside the buy that sold it out ([`0xa6564ad7…`](https://testnet.bscscan.com/tx/0xa6564ad794ac8cc40c405eefc323bcb573356f499e9c0394411d3dd43ae8691b)): `MigrateExecuted` emitted, raise paid to the creator, vault quote 0. Residual: the two launches created before the fix keep the locked module; buyers now trust the creator with proceeds, as in any primary sale.

### F1: Desk revocation can be undone on linked wallets (Medium)

The docs say claim revocation immediately blocks buys and receipts. With linked wallets, it can be undone.

- The desk makes the investor a MANAGEMENT key on their own identity (`MockVerificationDesk.sol:221`), and a management key can add and remove claims (ONCHAINID `Identity.sol:489`).
- `revoke` reads the signatures to revoke from the identity (line 155) and deletes only the one wallet (line 160). Linked wallets (`linkWallet`, lines 170-182) stay registered.
- The issuer revokes by raw signature bytes (ONCHAINID `ClaimIssuer.sol:16-22, 65`), while signature recovery accepts `v` as 0/1 or 27/28 (`Identity.sol:559-563`).
- **Scenario A:** W2 is linked to W1. The operator revokes W1. The investor re-adds the three claims with the same signatures but `v` changed to 0/1. The bytes differ, so they are not revoked, and W2 is verified again.
- **Scenario B:** the investor front-runs `revoke` with `removeClaim` for all three topics, so `revoke` finds nothing to revoke, then re-adds the claims.

Capped at Medium because the desk is demo-only and the attack needs a linked wallet.

**Recommended fix:** record the signatures the desk attaches in `approve` and revoke those; delete every wallet linked to the identity on revoke; do not give investors a management or claim key; revoke old signatures when `approve` overwrites claims. A production issuer should normalise signatures or revoke by claim hash.

### F2: Country restrictions skipped for unregistered wallets when verification is off (Low)

With `requireVerification == false`, only `investorCountry` is checked (`ComplianceToken.sol:237-249`), and T-REX returns country 0 for unregistered wallets. A fresh wallet can then buy a launch that restricts country 408. The deployed preset pins `requireVerification = true`, so this needs a different validator configuration.

**Recommended fix:** when `restrictedCountries` is non-empty, require `registry.contains(wallet)` or treat country 0 as restricted; or reject that configuration at init and in the validator.

### F4: Per-wallet caps multiply with extra wallets (Low)

`maxBalance` and `maxCumulativeBuy` are per wallet (`ComplianceTradeModule.sol:182-195`, `ComplianceCustomDataModule.sol:63-67`, `ComplianceToken.sol:225-229`). An investor with a linked wallet, or two cooperating eligible wallets, can buy the cap on each and consolidate (PoC ends with twice the cap in one wallet). The docs admit this only for the holder cap.

**Recommended fix:** key caps on `identityRegistry.identity(wallet)`, or document them as per wallet.

### F5: One holder can fill `maxHolders` with dust (Low)

Under the Permissioned policy, a holder can send 1 wei to other verified wallets in the shared registry until `holderCount` reaches `maxHolders`; then every new buyer reverts with `ComplianceMaxHoldersReached` (`ComplianceToken.sol:182, 200-203, 230-233`). The attacker is identifiable, the cap must be set, and agents can clean up with forced transfers.

**Recommended fix:** a minimum transfer or holding amount, a dust threshold for counting, or letting only buys create new holders near the cap.

### F6: Revoking a linked wallet blocks re-approval of the primary (Low)

`claimNonce` is per wallet but claims are per identity (`MockVerificationDesk.sol:107-109, 117-122, 161`). Revoking a linked wallet revokes the shared identity's signatures but bumps only that wallet's nonce, so re-approving the primary re-creates the revoked signatures and `addClaim` fails. Workaround: revoke the primary first.

**Recommended fix:** key the nonce on the identity, and update every linked wallet's status on revoke.

### F7: Validator pins are optional; some parameters unchecked (Informational)

A zero bound disables its check (`ComplianceCurvePresetValidator.sol:37, 43, 47, 50`). With the identity registry unpinned, a creator could supply a registry that verifies everyone. `maxHolders`, `maxCumulativeBuy` vs `maxBalance`, `maxSellPerTx` and `complianceAgent` are never bounded. The deploy scripts set every pin, so the deployed preset is not affected.

**Recommended fix:** make the registry and verification pins mandatory in the constructor.

### F8: Claim signatures not bound to chain or issuer (Informational, suspected)

The claim digest is the ONCHAINID-standard `(identity, topic, data)`, and identity addresses are CREATE2-derived from the desk address (`MockVerificationDesk.sol:102-109, 187-192, 224-230`). If the same deployer reproduced the desk at the same address on another chain and reused the claim key, claims could carry over.

**Recommended fix:** include chain id and issuer in `claimData`; use separate claim keys per chain.

### F9: Minor token issues (Informational)

- Single-step `transferOwnership` (`ComplianceToken.sol:432-436`).
- The holder-cap check rejects moving a full balance to a new wallet at the cap, though the count would not change (`230-233`).
- A self-transfer counts against `maxBalance` (`225-229`).
- Per-transaction caps can be split across transactions (inherent).

### F10: Operator and agent trust (Informational)

`linkWallet` (`MockVerificationDesk.sol:174`) gives an operator-chosen address a management key over an investor's identity without their consent; a token agent could then use recovery to move that investor's tokens. Agents (the creator by default) can pause, freeze and force-transfer, which is documented.

## Checked and found sound

- **Initialisation and access control:** implementations call `_disableInitializers`; every init is one-shot; custom-data hooks are Core-only; owner and agent functions are gated; agents cannot freeze or force-transfer the vault or Core.
- **Transfer paths:** `_transfer` is the only balance-moving path; no public mint or burn; `transferFrom` is checked like `transfer`; vault outbound requires the vault, inbound requires Core; buys re-check the receiver and sells the sender at transfer time.
- **Accounting:** frozen ≤ balance holds across freeze, sell, forced transfer and recovery; `holderCount` cannot underflow.
- **Reentrancy:** the token makes only view calls to the registry and vault; the trade module is view-only.
- **Fees:** capped at 10% per side, recipient required, fixed after init; Core rounds fees down.
- **Denial of service:** restricted countries capped at 64; bounded loops; paginated applicant list.
- **Desk signatures:** no replay across investors or topics; CREATE2 identity addresses cannot be front-run.

## Assumptions the design relies on

1. The real Core creates and initialises the token and all modules in one transaction (the init functions have no caller checks).
2. The real Core and vault move tokens the way the harness does (vault `transfer` on buys, Core `transferFrom(trader, vault)` on sells, fixed `vault.fourCore()`, the trade-context trader is the recipient). Buys, sells and the sell-out were exercised on the real Core on BSC Testnet.
3. The identity registry is pinned and trusted, with a non-empty claim-topics list and small topic and issuer lists.
4. Holders trust the creator, agents and desk operators.
