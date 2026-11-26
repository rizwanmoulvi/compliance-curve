// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IOpenFourPresetValidator} from "../openfour/interfaces/IOpenFourPresetValidator.sol";
import {OpenFourTypes} from "../openfour/libraries/OpenFourTypes.sol";
import {ComplianceToken} from "../token/ComplianceToken.sol";
import {ComplianceTradeModule} from "../modules/trade/ComplianceTradeModule.sol";

/// @title ComplianceCurvePresetValidator
/// @notice Cross-module create-time checks for the Compliance Curve preset.
/// @dev Each module validates its own params in `init`; this validator checks relationships
///      across token, compliance and trade params before Core creates anything.
contract ComplianceCurvePresetValidator is IOpenFourPresetValidator {
    error ComplianceValidatorRejected(string reason);

    /// @param expectedPresetId Non-zero: creation must use this preset id.
    /// @param identityRegistry Non-zero: launches must use this identity registry.
    /// @param requiredQuoteAsset Non-zero: launches must use this quote asset (MVP: one quote asset).
    /// @param requireVerification True: launches cannot opt out of identity verification.
    struct Bounds {
        uint256 expectedPresetId;
        address identityRegistry;
        address requiredQuoteAsset;
        bool requireVerification;
    }

    uint16 private constant MAX_FEE_BPS = 1_000;

    Bounds public bounds;

    constructor(Bounds memory bounds_) {
        bounds = bounds_;
    }

    function validate(uint256 presetId, OpenFourTypes.TokenInitParams calldata p) external view override {
        Bounds memory b = bounds;
        if (b.expectedPresetId != 0 && presetId != b.expectedPresetId) _reject("wrong preset");
        if (bytes(p.name).length == 0 || bytes(p.symbol).length == 0) _reject("empty name or symbol");
        if (p.maxSupply == 0) _reject("zero max supply");
        if (p.saleAmount == 0 || p.saleAmount > p.maxSupply) _reject("sale amount must be in (0, maxSupply]");
        if (p.raiseAmount == 0) _reject("zero raise amount");
        if (p.quoteAsset == address(0)) _reject("zero quote asset");
        if (b.requiredQuoteAsset != address(0) && p.quoteAsset != b.requiredQuoteAsset) _reject("quote asset not allowed");

        ComplianceToken.ComplianceConfig memory cfg = abi.decode(p.tokenParams, (ComplianceToken.ComplianceConfig));
        if (cfg.identityRegistry == address(0) || cfg.identityRegistry.code.length == 0) _reject("identity registry");
        if (b.identityRegistry != address(0) && cfg.identityRegistry != b.identityRegistry) {
            _reject("identity registry not allowed");
        }
        if (b.requireVerification && !cfg.requireVerification) _reject("verification is mandatory");
        if (cfg.transferPolicy > 1) _reject("transfer policy");
        if (cfg.maxBalance != 0 && (cfg.maxBalance < 1e18 || cfg.maxBalance > p.maxSupply)) {
            _reject("max balance must be in [1 token, maxSupply]");
        }
        if (cfg.restrictedCountries.length > 64) _reject("too many restricted countries");

        ComplianceTradeModule.TradeConfig memory t = abi.decode(p.tradeParams, (ComplianceTradeModule.TradeConfig));
        if (t.buyFeeBps > MAX_FEE_BPS || t.sellFeeBps > MAX_FEE_BPS) _reject("fee too high");
        if ((t.buyFeeBps != 0 || t.sellFeeBps != 0) && t.feeRecipient == address(0)) _reject("zero fee recipient");
        if (cfg.maxBalance != 0 && t.maxBuyPerTx > cfg.maxBalance) _reject("max buy per tx exceeds max balance");
        if (t.maxBuyPerTx > p.saleAmount) _reject("max buy per tx exceeds sale amount");

        if (p.migrateParams.length != 0) _reject("migrate params must be empty");
        if (p.customDataParams.length != 0) _reject("custom data params must be empty");
    }

    function _reject(string memory reason) private pure {
        revert ComplianceValidatorRejected(reason);
    }
}
