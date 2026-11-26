// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "../openfour/libraries/OpenFourTypes.sol";
import {TradeEstimate} from "../openfour/interfaces/IOpenFourTools.sol";
import {IOpenFourModuleSchema} from "../openfour/interfaces/IOpenFourModuleSchema.sol";
import {IOpenFourVault} from "../openfour/interfaces/IOpenFourVault.sol";
import {IOpenFourCurveModule} from "../openfour/interfaces/IOpenFourCurveModule.sol";
import {IOpenFourTradeModule} from "../openfour/interfaces/IOpenFourTradeModule.sol";
import {LocalOpenFourCore} from "./LocalOpenFourCore.sol";

/// @title LocalOpenFourTools
/// @notice LOCAL HARNESS ONLY. Implements the subset of `IOpenFourTools` the frontend uses
///         (schemas, estimates, liquidity snapshot) against `LocalOpenFourCore`.
/// @dev Estimates bubble the trade module's `revertData`, so a frontend sees the same
///      compliance error it would get from the real trade.
contract LocalOpenFourTools {
    uint256 private constant BPS = 10_000;
    LocalOpenFourCore public immutable core;

    constructor(LocalOpenFourCore core_) {
        core = core_;
    }

    function getTokenBaseSchema() external pure returns (ParamDescriptor[] memory p) {
        p = new ParamDescriptor[](6);
        p[0] = ParamDescriptor("name", "string", 0, false, "Token name", "", "", "1", "32");
        p[1] = ParamDescriptor("symbol", "string", 0, false, "Symbol", "", "", "1", "16");
        p[2] = ParamDescriptor("tokenUri", "string", 0, true, "Metadata URI", "", "", "", "");
        p[3] = ParamDescriptor("maxSupply", "uint256", 18, false, "Total supply", "1000000000", "", "1", "");
        p[4] = ParamDescriptor("saleAmount", "uint256", 18, false, "Sale allocation", "800000000", "", "1", "");
        p[5] = ParamDescriptor("raiseAmount", "uint256", 18, false, "Raise target", "10", "", "0.1", "");
    }

    function getPresetEncodeSchemas(uint256 presetId)
        external
        view
        returns (
            ModuleEncodeSchema memory tokenSchema,
            ModuleEncodeSchema memory vaultSchema,
            ModuleEncodeSchema memory curveSchema,
            ModuleEncodeSchema memory tradeSchema,
            ModuleEncodeSchema memory migrateSchema,
            ModuleEncodeSchema memory customDataSchema
        )
    {
        LocalOpenFourCore.PresetImpls memory p = core.getPresetImpls(presetId);
        tokenSchema = _schema(p.tokenModule, "token");
        vaultSchema = _schema(p.vault, "vault");
        curveSchema = _schema(p.curve, "curve");
        tradeSchema = _schema(p.trade, "trade");
        migrateSchema = _schema(p.migrate, "migrate");
        customDataSchema = _schema(p.customData, "customData");
    }

    function estimateBuy(address token, address trader, uint256 amount, uint256, bytes calldata proof)
        external
        view
        returns (TradeEstimate memory e)
    {
        return _estimate(token, trader, amount, true, proof);
    }

    function estimateSell(address token, address trader, uint256 amount, uint256, bytes calldata proof)
        external
        view
        returns (TradeEstimate memory e)
    {
        return _estimate(token, trader, amount, false, proof);
    }

    function getCurveLiquiditySnapshot(address token)
        external
        view
        returns (OpenFourTypes.CurveLiquiditySnapshot memory)
    {
        (address vault, address curve,) = _modules(token);
        IOpenFourVault v = IOpenFourVault(vault);
        return IOpenFourCurveModule(curve).getLiquiditySnapshot(token, v.remainingForSale(), v.totalRaised());
    }

    function _estimate(address token, address trader, uint256 amount, bool isBuy, bytes calldata proof)
        internal
        view
        returns (TradeEstimate memory e)
    {
        (address vault, address curve, address trade) = _modules(token);
        IOpenFourVault v = IOpenFourVault(vault);
        uint256 remaining = v.remainingForSale();
        uint256 raised = v.totalRaised();
        OpenFourTypes.CurveResult memory cr = IOpenFourCurveModule(curve).evaluate(
            OpenFourTypes.CurveContext(token, trader, amount, isBuy, remaining, raised, block.timestamp, proof)
        );
        require(cr.executable, cr.reason);
        uint256 executed = cr.adjustedAmount != 0 ? cr.adjustedAmount : amount;
        OpenFourTypes.TradeResult memory tr = IOpenFourTradeModule(trade).evaluate(
            OpenFourTypes.TradeContext(
                token, trader, executed, isBuy, block.timestamp, block.number, remaining, raised, cr.quoteAmount, proof
            )
        );
        OpenFourTypes.revertIfDisallowed(tr);
        uint256 fee;
        for (uint256 i = 0; i < tr.fees.length; i++) {
            fee += (cr.quoteAmount * tr.fees[i].bps) / BPS;
        }
        e.curveQuote = cr.quoteAmount;
        e.totalFee = fee;
        e.tokenAmount = executed;
        e.executionPrice = executed == 0 ? 0 : (cr.quoteAmount * 1e18) / executed;
        if (isBuy) e.userPays = cr.quoteAmount + fee;
        else e.userReceives = cr.quoteAmount - fee;
    }

    function _modules(address token) internal view returns (address vault, address curve, address trade) {
        bool exists;
        (,,,,,,,,,, vault, curve, trade,,,,, exists,,) = core.tokens(token);
        require(exists, "LocalTools: unknown token");
    }

    function _schema(address impl, string memory kind) internal pure returns (ModuleEncodeSchema memory s) {
        if (impl == address(0)) return ModuleEncodeSchema(kind, 1, new ParamDescriptor[](0));
        try IOpenFourModuleSchema(impl).moduleEncodeSchema() returns (ModuleEncodeSchema memory got) {
            return got;
        } catch {
            return ModuleEncodeSchema(kind, 1, new ParamDescriptor[](0));
        }
    }
}
