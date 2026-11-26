// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {IOpenFourTradeModule} from "../../openfour/interfaces/IOpenFourTradeModule.sol";
import {IOpenFourModuleSchema} from "../../openfour/interfaces/IOpenFourModuleSchema.sol";
import {IOpenFourToken} from "../../openfour/interfaces/IOpenFourToken.sol";
import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "../../openfour/libraries/OpenFourTypes.sol";

/// @dev Read surface of `ComplianceToken` used by the trade module.
interface IComplianceTokenRules {
    function complianceCheckBuy(address trader, uint256 amount) external view returns (bytes memory);
    function complianceCheckSell(address trader, uint256 amount) external view returns (bytes memory);
}

/// @dev Read surface of `ComplianceCustomDataModule`.
interface IComplianceCustomDataView {
    function totalPurchased(address trader) external view returns (uint256);
}

/// @title ComplianceTradeModule
/// @notice View-only OpenFour trade policy that rejects ineligible buys and sells before execution.
/// @dev Eligibility comes from the token (`complianceCheckBuy` / `complianceCheckSell`) so trades and
///      ordinary transfers apply the same rules; the token re-checks during the vault transfer.
///      Business rejections return `allowed = false` with the token's custom-error payload as
///      `revertData`; Core bubbles it unchanged. Never reverts for business rules, never writes state.
contract ComplianceTradeModule is Initializable, IOpenFourTradeModule, IOpenFourModuleSchema {
    error ComplianceTradeMissingCustomData(address token);
    error ComplianceTradeCumulativeBuyLimit(address trader, uint256 purchased, uint256 amount, uint256 maxCumulativeBuy);

    /// @notice Upper bound on the optional creator fee per side (10%).
    uint16 public constant MAX_FEE_BPS = 1_000;

    /// @param maxBuyPerTx Max tokens per buy (18 decimals). 0 = no per-trade cap.
    /// @param maxSellPerTx Max tokens per sell (18 decimals). 0 = no per-trade cap.
    /// @param maxCumulativeBuy Max tokens one trader may ever buy through the launch. 0 disables.
    ///        Needs the preset's `ComplianceCustomDataModule`.
    /// @param buyFeeBps Optional creator fee on buys, at most `MAX_FEE_BPS`.
    /// @param sellFeeBps Optional creator fee on sells, at most `MAX_FEE_BPS`.
    /// @param feeRecipient Receives the optional fees; required when either fee is non-zero.
    struct TradeConfig {
        uint256 maxBuyPerTx;
        uint256 maxSellPerTx;
        uint256 maxCumulativeBuy;
        uint16 buyFeeBps;
        uint16 sellFeeBps;
        address feeRecipient;
    }

    address public boundToken;
    address public fourCore;
    TradeConfig public config;
    bytes private _initParams;
    string private _moduleVersion;

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function init(address token, address fourCore_, bytes calldata rawParams, string calldata moduleVersion_)
        external
        override
        initializer
    {
        require(token != address(0), "ComplianceTrade: zero token");
        require(fourCore_ != address(0), "ComplianceTrade: zero fourCore");
        TradeConfig memory c = abi.decode(rawParams, (TradeConfig));
        require(c.buyFeeBps <= MAX_FEE_BPS && c.sellFeeBps <= MAX_FEE_BPS, "ComplianceTrade: fee too high");
        require(
            (c.buyFeeBps == 0 && c.sellFeeBps == 0) || c.feeRecipient != address(0),
            "ComplianceTrade: zero feeRecipient"
        );

        boundToken = token;
        fourCore = fourCore_;
        config = c;
        _initParams = rawParams;
        _moduleVersion = moduleVersion_;
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.trade.compliance";
        return (bytes8(keccak256(bytes(tag))), tag, _moduleVersion);
    }

    function evaluate(OpenFourTypes.TradeContext calldata ctx)
        external
        view
        override
        returns (OpenFourTypes.TradeResult memory)
    {
        require(fourCore != address(0), "ComplianceTrade: not initialized");
        require(ctx.token == boundToken, "ComplianceTrade: wrong token");
        return ctx.isBuy ? _evaluateBuy(ctx) : _evaluateSell(ctx);
    }

    function getInitParams() external view returns (bytes memory) {
        return _initParams;
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        ParamDescriptor[] memory p = new ParamDescriptor[](6);
        p[0] = ParamDescriptor({
            name: "maxBuyPerTx",
            abiType: "uint256",
            decimals: 18,
            optional: true,
            title: "Max tokens per buy",
            defaultValue: "0",
            hint: "0 means no per-trade cap.",
            minValue: "0",
            maxValue: ""
        });
        p[1] = ParamDescriptor({
            name: "maxSellPerTx",
            abiType: "uint256",
            decimals: 18,
            optional: true,
            title: "Max tokens per sell",
            defaultValue: "0",
            hint: "0 means no per-trade cap.",
            minValue: "0",
            maxValue: ""
        });
        p[2] = ParamDescriptor({
            name: "maxCumulativeBuy",
            abiType: "uint256",
            decimals: 18,
            optional: true,
            title: "Max tokens bought per investor (lifetime)",
            defaultValue: "0",
            hint: "0 disables. Counted by the Compliance custom-data module.",
            minValue: "0",
            maxValue: ""
        });
        p[3] = ParamDescriptor({
            name: "buyFeeBps",
            abiType: "uint16",
            decimals: 0,
            optional: true,
            title: "Creator buy fee (bps)",
            defaultValue: "0",
            hint: "0-1000 bps.",
            minValue: "0",
            maxValue: "1000"
        });
        p[4] = ParamDescriptor({
            name: "sellFeeBps",
            abiType: "uint16",
            decimals: 0,
            optional: true,
            title: "Creator sell fee (bps)",
            defaultValue: "0",
            hint: "0-1000 bps.",
            minValue: "0",
            maxValue: "1000"
        });
        p[5] = ParamDescriptor({
            name: "feeRecipient",
            abiType: "address",
            decimals: 0,
            optional: true,
            title: "Fee recipient",
            defaultValue: "",
            hint: "Required when a creator fee is set.",
            minValue: "",
            maxValue: ""
        });
        return ModuleEncodeSchema("trade", 1, p);
    }

    function _evaluateBuy(OpenFourTypes.TradeContext calldata ctx)
        internal
        view
        returns (OpenFourTypes.TradeResult memory)
    {
        bytes memory err = IComplianceTokenRules(ctx.token).complianceCheckBuy(ctx.trader, ctx.amount);
        if (err.length != 0) return _blocked(err);

        TradeConfig memory c = config;
        if (c.maxCumulativeBuy != 0) {
            address customData = IOpenFourToken(ctx.token).customData();
            if (customData == address(0)) {
                return _blocked(abi.encodeWithSelector(ComplianceTradeMissingCustomData.selector, ctx.token));
            }
            uint256 purchased = IComplianceCustomDataView(customData).totalPurchased(ctx.trader);
            if (purchased + ctx.amount > c.maxCumulativeBuy) {
                return _blocked(
                    abi.encodeWithSelector(
                        ComplianceTradeCumulativeBuyLimit.selector, ctx.trader, purchased, ctx.amount, c.maxCumulativeBuy
                    )
                );
            }
        }
        return _allowed(c.maxBuyPerTx == 0 ? type(uint256).max : c.maxBuyPerTx, c.buyFeeBps, c.feeRecipient);
    }

    function _evaluateSell(OpenFourTypes.TradeContext calldata ctx)
        internal
        view
        returns (OpenFourTypes.TradeResult memory)
    {
        bytes memory err = IComplianceTokenRules(ctx.token).complianceCheckSell(ctx.trader, ctx.amount);
        if (err.length != 0) return _blocked(err);

        TradeConfig memory c = config;
        return _allowed(c.maxSellPerTx == 0 ? type(uint256).max : c.maxSellPerTx, c.sellFeeBps, c.feeRecipient);
    }

    function _allowed(uint256 maxAmount, uint16 feeBps, address feeRecipient)
        internal
        pure
        returns (OpenFourTypes.TradeResult memory)
    {
        OpenFourTypes.FeeTier[] memory fees;
        if (feeBps != 0) {
            fees = new OpenFourTypes.FeeTier[](1);
            fees[0] = OpenFourTypes.FeeTier({recipient: feeRecipient, bps: feeBps});
        } else {
            fees = new OpenFourTypes.FeeTier[](0);
        }
        return OpenFourTypes.TradeResult({allowed: true, minAmount: 0, maxAmount: maxAmount, fees: fees, revertData: ""});
    }

    function _blocked(bytes memory revertData) internal pure returns (OpenFourTypes.TradeResult memory) {
        return OpenFourTypes.TradeResult({
            allowed: false,
            minAmount: 0,
            maxAmount: 0,
            fees: new OpenFourTypes.FeeTier[](0),
            revertData: revertData
        });
    }
}
