# Security assumptions and limitations

**This is an unaudited hackathon MVP.** It builds on the OpenFour starter contracts, which are unaudited too. Do not use it with real funds or real personal data.

## Trust assumptions

| Party | Can | Mitigation / note |
| --- | --- | --- |
| Identity registry owner (deployer) | Change trusted issuers and claim topics, add registry agents. This affects every launch that uses the registry | Use a multisig in anything beyond a demo |
| Claim issuer keys / desk operators | Verify any wallet with any country | Demo only. A real deployment needs a regulated KYC provider as issuer |
| `MockVerificationDesk` | Registers and deletes identities (registry agent), revokes claims (issuer management key) | Replace with the issuer's own onboarding flow |
| Token agents | Pause, freeze, partially freeze, force-transfer, recover wallets | Standard for regulated tokens (mirrors T-REX), but holders are trusting the agent |
| Token owner (creator) | Change max balance, holder cap, restricted countries and transfer policy after launch | Rules can tighten after people have bought |
| OpenFour Core / Registry owner | Upgrade or replace modules for the preset, pause launches, rotate `Core.signer` | On a developer fork that is you |

## Known limitations

- **Mock KYC.** No identity proofing. Anyone an operator approves is "verified".
- **Holders can be trapped.** Sells require the seller to still be verified and in an allowed country. If claims are revoked, or the owner restricts the holder's country after purchase, the holder cannot sell or transfer until an agent uses `forcedTransfer` or `recoveryAddress`.
- **No graduation, and the raise is locked after sell-out.** Once a launch sells out, curve trading ends (sells revert `CoreErrBadPhase`) and there is no DEX pool. Holders can then only transfer to other eligible wallets (Permissioned policy) or hold. Because the locked migrate module never runs, the raised quote and the unsold `maxSupply - saleAmount` tokens stay in the vault with no exit for anyone, creator included. Confirmed on the real Core on BSC Testnet (see [DEPLOYMENT.md](DEPLOYMENT.md#lifecycle-records)). This is the main open finding (F3) in the [AI review](../audit/AI_AUDIT_REPORT.md); a controlled exit in the migrate module is the planned fix.
- **Not a full ERC-3643 token.** The identity layer is official T-REX/ONCHAINID; the token is not `IERC3643` and has no `ModularCompliance`, agent mint/burn or batch operations.
- **Caps count wallets, not people.** `maxHolders`, `maxBalance` and `maxCumulativeBuy` are per wallet. One investor with several linked wallets, or cooperating eligible wallets, gets each cap once per wallet. A verified holder can also fill `maxHolders` by sending dust to other verified wallets.
- **Demo desk revocation is incomplete for linked wallets.** Revoking one wallet leaves wallets linked to the same identity registered, and the investor holds a management key on their identity, so they can re-add claims with re-encoded signatures (AI review F1). The mock desk is demo-only; a real issuer must revoke by claim, not signature bytes.
- **Country restrictions assume verification.** With `requireVerification` off, an unregistered wallet reads as country 0 and passes country checks. The deployed validator forces verification on.
- **Identity reads cost gas on every transfer.** `isVerified` walks claim topics and issuers, so transfers cost more than a plain ERC-20.
- **Real-Core error reporting.** The real OpenFour Core reports trade-module rejections as `CoreErrTradeRejected()`. The specific reason comes from `complianceCheckBuy/Sell`.
- **Local harness.** `LocalOpenFourCore`/`LocalOpenFourTools` are stand-ins written from the integration guide and are not OpenFour code. They are for tests and the demo only.
- **Frontend checks are advisory.** The contracts enforce the rules; the UI only predicts them, and offers a "send anyway" path to prove that.

## Tested properties

- Ineligible receivers (unverified, restricted country, frozen) cannot receive through buys, transfers or `transferFrom`.
- Tokens cannot enter or leave the vault except through Core.
- Agents cannot freeze or force-transfer the vault or Core.
- Partial freezes limit spendable balance; forced transfers release frozen tokens as needed.
- Recovery requires both wallets to be bound to the same identity.
- Claim revocation immediately blocks buys and receipts for the revoked wallet (see the linked-wallet limitation above).
- Re-approval after revocation uses fresh claim data (no signature replay).
- Validator rejects opting out of verification, a foreign identity registry, and inconsistent limits or fees. The country-count and empty-params checks exist in code but have no dedicated test.
- Migration cannot execute (local tests; on the real Core, `migrate` on a sold-out launch is a no-op, recorded on BSC Testnet).

## Before production

- Fix the open findings in the [AI review](../audit/AI_AUDIT_REPORT.md), starting with the locked raise (F3).
- Professional audit, including the OpenFour starter code.
- A real claim issuer, issuer key management, and multisig ownership of the registry and tokens.
- A policy for trapped holders: automatic redemption, or a guaranteed agent process.
- A decision on whether to adopt full ERC-3643 (`IToken`, `ModularCompliance`, with the vault and Core given system identities).
