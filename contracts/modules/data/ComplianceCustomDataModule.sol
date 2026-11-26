// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {IOpenFourCustomDataModule} from "../../openfour/interfaces/IOpenFourCustomDataModule.sol";
import {IOpenFourModuleSchema} from "../../openfour/interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "../../openfour/libraries/OpenFourTypes.sol";

/// @title ComplianceCustomDataModule
/// @notice Post-trade facts for a Compliance Curve launch: per-investor cumulative buys and sells,
///         plus launch-wide counters. Read by `ComplianceTradeModule` for the lifetime buy cap.
/// @dev Hooks are Core-only and record facts after execution; they never approve or reject a trade.
contract ComplianceCustomDataModule is Initializable, IOpenFourCustomDataModule, IOpenFourModuleSchema {
    struct InvestorStats {
        uint256 totalPurchased;
        uint256 totalSold;
        uint256 buyCount;
        uint256 sellCount;
        uint256 lastTradeTime;
    }

    address public token;
    address public fourCore;
    uint256 public uniqueBuyers;
    uint256 public totalBuys;
    uint256 public totalSells;
    bool public migrated;
    mapping(address => InvestorStats) public investorStats;
    bytes private _initParams;
    string private _moduleVersion;

    modifier onlyFourCore() {
        require(msg.sender == fourCore, "ComplianceData: only fourCore");
        _;
    }

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function init(address token_, address fourCore_, bytes calldata rawParams, string calldata moduleVersion_)
        external
        override
        initializer
    {
        require(token_ != address(0) && fourCore_ != address(0), "ComplianceData: zero address");
        require(rawParams.length == 0, "ComplianceData: params not empty");
        token = token_;
        fourCore = fourCore_;
        _initParams = rawParams;
        _moduleVersion = moduleVersion_;
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.data.compliance";
        return (bytes8(keccak256(bytes(tag))), tag, _moduleVersion);
    }

    function afterHook(OpenFourTypes.TradeHookContext calldata ctx) external override onlyFourCore {
        require(ctx.token == token, "ComplianceData: wrong token");
        if (ctx.executedAmount == 0) return;
        InvestorStats storage s = investorStats[ctx.trader];
        if (ctx.isBuy) {
            if (s.buyCount == 0) uniqueBuyers += 1;
            s.totalPurchased += ctx.executedAmount;
            s.buyCount += 1;
            totalBuys += 1;
        } else {
            s.totalSold += ctx.executedAmount;
            s.sellCount += 1;
            totalSells += 1;
        }
        s.lastTradeTime = ctx.timestamp;
    }

    function onMigrate(OpenFourTypes.MigrateHookContext calldata ctx) external override onlyFourCore {
        require(ctx.token == token, "ComplianceData: wrong token");
        migrated = true;
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        return ModuleEncodeSchema("customData", 1, new ParamDescriptor[](0));
    }

    function getInitParams() external view returns (bytes memory) {
        return _initParams;
    }

    function totalPurchased(address trader) external view returns (uint256) {
        return investorStats[trader].totalPurchased;
    }

    function totalSold(address trader) external view returns (uint256) {
        return investorStats[trader].totalSold;
    }
}
