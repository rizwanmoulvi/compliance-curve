// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IOpenFourCurveModule} from "../openfour/interfaces/IOpenFourCurveModule.sol";
import {IOpenFourModuleSchema} from "../openfour/interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "../openfour/libraries/OpenFourTypes.sol";

/// @title LinearBondingCurveModule
/// @notice LOCAL HARNESS ONLY. Stand-in for the fork's closed-source `module.curve.bonding`,
///         which the BSC Testnet preset reuses. Compliance does not depend on the curve.
/// @dev Linear price from p0 to 3*p0 across the sale; selling everything raises exactly `raiseAmount`.
///      price(x) = R/(2S) + R*x/S^2, cost(s -> s+a) = R*a*(S + 2s + a) / (2*S^2).
contract LinearBondingCurveModule is Initializable, IOpenFourCurveModule, IOpenFourModuleSchema {
    address public boundToken;
    address public fourCore;
    uint256 public saleAmount;
    uint256 public raiseAmount;
    bytes private _initParams;
    string private _moduleVersion;

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function init(
        address token,
        address fourCore_,
        OpenFourTypes.TokenCreateParams calldata tokenParams,
        bytes calldata rawParams,
        string calldata moduleVersion_
    ) external override initializer {
        require(token != address(0) && fourCore_ != address(0), "LinearCurve: zero address");
        require(tokenParams.saleAmount > 0 && tokenParams.raiseAmount > 0, "LinearCurve: bad sale");
        require(rawParams.length == 0, "LinearCurve: params not empty");
        boundToken = token;
        fourCore = fourCore_;
        saleAmount = tokenParams.saleAmount;
        raiseAmount = tokenParams.raiseAmount;
        _initParams = rawParams;
        _moduleVersion = moduleVersion_;
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.curve.linear_bonding_local";
        return (bytes8(keccak256(bytes(tag))), tag, _moduleVersion);
    }

    function evaluate(OpenFourTypes.CurveContext calldata ctx)
        external
        view
        override
        returns (OpenFourTypes.CurveResult memory r)
    {
        require(ctx.token == boundToken, "LinearCurve: wrong token");
        if (ctx.amount == 0) return OpenFourTypes.CurveResult(false, 0, 0, "zero amount");
        uint256 sold = saleAmount - ctx.remainingForSale;
        if (ctx.isBuy) {
            uint256 amount = ctx.amount;
            uint256 adjusted;
            if (amount > ctx.remainingForSale) {
                if (ctx.remainingForSale == 0) return OpenFourTypes.CurveResult(false, 0, 0, "sold out");
                amount = ctx.remainingForSale;
                adjusted = amount;
            }
            return OpenFourTypes.CurveResult(true, _cost(sold, amount, Math.Rounding.Up), adjusted, "");
        }
        if (ctx.amount > sold) return OpenFourTypes.CurveResult(false, 0, 0, "exceeds sold");
        uint256 quote = _cost(sold - ctx.amount, ctx.amount, Math.Rounding.Down);
        if (quote > ctx.totalRaised) quote = ctx.totalRaised;
        return OpenFourTypes.CurveResult(quote > 0, quote, 0, quote > 0 ? "" : "zero quote");
    }

    function evaluateReverse(address, bool, uint256, uint256, uint256, uint256)
        external
        pure
        override
        returns (uint256, uint256)
    {
        return (0, 0);
    }

    function getInitialPrice() public view override returns (uint256) {
        return Math.mulDiv(raiseAmount, 1e18, 2 * saleAmount);
    }

    function getLastPrice(address, uint256 remainingForSale, uint256) public view override returns (uint256) {
        uint256 sold = saleAmount - remainingForSale;
        return Math.mulDiv(Math.mulDiv(raiseAmount, 1e18, saleAmount), saleAmount + 2 * sold, 2 * saleAmount);
    }

    function getLiquiditySnapshot(address token, uint256 remainingForSale, uint256 totalRaised)
        external
        view
        override
        returns (OpenFourTypes.CurveLiquiditySnapshot memory s)
    {
        s.available = true;
        s.initialTokenLiquidity = saleAmount;
        s.currentTokenLiquidity = remainingForSale;
        s.currentQuoteLiquidity = totalRaised;
        s.remainingForSale = remainingForSale;
        s.totalRaised = totalRaised;
        s.lastPrice = getLastPrice(token, remainingForSale, totalRaised);
    }

    function getInitParams() external view override returns (bytes memory) {
        return _initParams;
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        return ModuleEncodeSchema("curve", 1, new ParamDescriptor[](0));
    }

    function _cost(uint256 sold, uint256 amount, Math.Rounding rounding) internal view returns (uint256) {
        uint256 s = saleAmount;
        return Math.mulDiv(Math.mulDiv(raiseAmount, amount, s, rounding), s + 2 * sold + amount, 2 * s, rounding);
    }
}
