# Compliance flow

## 1. Verification (demo issuer)

```
investor ── desk.requestVerification(country) ──▶ MockVerificationDesk   (status: Pending)
operator ── reads desk.claimDigest(investor, topic, country) ×3
         ── signs each digest (eth_sign prefix) with a key that has purpose 3 on the ClaimIssuer
         ── desk.approve(investor, country, [sig1, sig2, sig3])
                ├─ deploys ONCHAINID IdentityProxy (CREATE2, salt = investor) if missing
                ├─ identity.addClaim(topic, ECDSA, issuer, sig, data) ×3
                └─ identityRegistry.registerIdentity(investor, identity, country)
                   (or updateCountry if already registered)
```

`IdentityRegistry.isVerified(investor)` now returns true. For each required topic it finds a claim from a trusted issuer and asks the issuer `isClaimValid`, which recovers the signer and checks the key and revocation status.

Claim topics are `uint256(keccak256("compliance-curve.claim.<NAME>"))` for `KYC_VERIFIED`, `COUNTRY_ELIGIBLE` and `INVESTOR_ELIGIBLE`. Claim data is `abi.encode(investor, country, nonce)`.

**Revocation.** `desk.revoke(investor)` revokes all three signatures at the ClaimIssuer, deletes the identity from the registry and bumps the nonce. `isVerified` turns false at once for every Compliance Curve token.

The country written on-chain is the one the **operator** approves, not the one the investor asked for.

## 2. Launch

```
creator ── encode CreateTokenArgs (tokenParams = ComplianceConfig, tradeParams = TradeConfig)
        ── Core.signer signs keccak256("createOpenFourToken", chainId, creator, keccak256(args))
        ── Core.createToken(args, sig)
              ├─ ComplianceCurvePresetValidator.validate(...)      reject bad configs
              ├─ clone ComplianceToken; ComplianceTokenModule.createToken → initializeCompliance
              ├─ init vault, curve, ComplianceTradeModule, custom data, settlement migrate
              └─ emit TokenCreated(..., encodedTags)
```

On a developer fork, `Core.signer` is the fork owner, so the owner's wallet launches tokens. On the local node the creator account is the signer.

## 3. Buy

```
Core.buy(token, amount, maxPay, 0, "")
  ├─ trade.evaluate(isBuy) ─▶ token.complianceCheckBuy(trader, amount)
  │                          ─▶ customData.totalPurchased(trader) vs maxCumulativeBuy
  │     rejected → Core reverts (real Core: CoreErrTradeRejected; local: specific error)
  ├─ curve quote, collect BNB/WBNB
  └─ vault.transfer(trader, amount) ─▶ ComplianceToken._transfer
         operator == vault ✓  → receiver checks: paused, frozen, verified, country,
                                 maxBalance, maxHolders
```

## 4. Sell

```
trader.approve(Core, amount)
Core.sell(token, amount, minOut, 0, "")
  ├─ trade.evaluate(isSell) ─▶ token.complianceCheckSell(trader, amount)
  └─ token.transferFrom(trader, vault, amount)   (msg.sender = Core)
         operator == Core ✓ → sender checks: paused, frozen, unfrozen balance, verified, country
```

## 5. Wallet-to-wallet transfer

`transfer` / `transferFrom` between two wallets:

- `Locked` policy → `ComplianceTransferLocked`
- sender: not paused, not frozen, amount ≤ balance − frozen tokens
- receiver: not frozen, verified, country allowed, `balance + amount ≤ maxBalance`, holder cap if new holder

`token.transferCheck(from, to, amount)` and `canTransfer(from, to, amount)` expose the same logic as views.

## 6. Agent and owner controls

| Function | Role | Effect |
| --- | --- | --- |
| `pause` / `unpause` | agent | Blocks all non-agent transfers, buys and sells |
| `setAddressFrozen(wallet, bool)` | agent | Wallet can neither send nor receive |
| `freezePartialTokens` / `unfreezePartialTokens` | agent | Locks part of a balance |
| `forcedTransfer(from, to, amount)` | agent | Moves tokens regardless of the sender's state; receiver must still be eligible; vault and Core are off-limits |
| `recoveryAddress(lost, new, onchainID)` | agent | Both wallets must be registered to the same identity; moves balance and freeze state |
| `setMaxBalance`, `setMaxHolders`, `setCountryRestriction`, `setTransferPolicy` | owner | Change rules after launch |
| `addAgent`, `removeAgent`, `transferOwnership` | owner | Roles |

## 7. Error reference

| Error | Meaning |
| --- | --- |
| `ComplianceIdentityNotVerified(wallet)` | No valid claims set in the identity registry |
| `ComplianceCountryRestricted(wallet, country)` | Registered country is restricted for this launch |
| `ComplianceMaxBalanceExceeded(wallet, after, max)` | Would exceed the per-wallet cap |
| `ComplianceMaxHoldersReached(count, max)` | Holder cap reached; new wallets can't receive |
| `ComplianceWalletFrozen(wallet)` | Wallet frozen by an agent |
| `ComplianceInsufficientUnfrozenBalance(wallet, available, amount)` | Part of the balance is frozen |
| `ComplianceTokenPaused()` | Token paused |
| `ComplianceTransferLocked()` | Locked policy: only curve trades |
| `ComplianceNonCanonicalVaultTransfer()` | Tried to move tokens into or out of the vault outside Core |
| `ComplianceTradeCumulativeBuyLimit(trader, bought, amount, max)` | Lifetime buy cap |
| `CoreErrTradeRejected()` | Real OpenFour Core's wrapper for a trade-module rejection |

## Demo script

Matches the PRD scenario. On the local node: `npx hardhat node`, `npm run local:up`, `npm --prefix frontend run dev`, then use the wallet menu to switch accounts.

| # | Account | Action | Expected |
| --- | --- | --- | --- |
| 1 | Investor A (verified, France) | Token page → Buy 10,000,000 | Succeeds; balance, chart and trades update |
| 2 | Investor A | Buy 45,000,000 | Warning: "Max wallet holding". Click **Send anyway** → reverted on-chain with the same reason |
| 3 | Investor B (unverified) | Token page | Eligibility: "Can't buy: Identity verification"; buy blocked |
| 4 | Investor B | Verification → request (e.g. Singapore) | Status Pending |
| 5 | Compliance admin | Compliance → Approve B | Three claim signatures + one transaction |
| 6 | Investor B | Verification | Verified, three claims valid. Buy now succeeds |
| 7 | Investor D (North Korea, 408) | Token page | "Can't buy: Country restriction" |
| 8 | Compliance admin | Compliance → wallet B → Freeze wallet | B's sell and transfer show "Freeze"; Send anyway reverts |
| 9 | Creator | Create launch → Sign and launch | New token appears on Discover |
| 10 | Investor A | Compliance page | Read-only: "not an agent or the owner" |

`npm run demo` runs the same story in the terminal without a UI.
