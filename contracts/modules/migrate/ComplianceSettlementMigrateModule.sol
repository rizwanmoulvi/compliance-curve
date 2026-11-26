// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IOpenFourMigrateModule} from "../../openfour/interfaces/IOpenFourMigrateModule.sol";
import {IOpenFourModuleSchema} from "../../openfour/interfaces/IOpenFourModuleSchema.sol";
import {IOpenFourVault} from "../../openfour/interfaces/IOpenFourVault.sol";
import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "../../openfour/libraries/OpenFourTypes.sol";

interface IVaultBoundToken {
    function vault() external view returns (address);
}

/// @title ComplianceSettlementMigrateModule
/// @notice Migrate slot for permissioned launches: a sold-out launch settles instead of graduating.
/// @dev No DEX pool is created: a public pool would let unverified wallets trade, and the token would
///      reject the pool's own transfers. Instead, once the sale is sold out, migration:
///      - pays the vault's whole quote balance (the raise) to the launch creator, so it is not stranded;
///      - leaves the unsold `maxSupply - saleAmount` tokens in the vault. After the phase becomes
///        `Migrated` the vault cannot release them (buys need `Trading`, and this module never calls
///        `transferTokenForMigration`), so they are out of circulation. They are not burned to 0xdEaD
///        because the compliance token only delivers to verified wallets.
///      Holders keep a token that still moves only between eligible wallets.
///      Core runs it automatically on the buy that sells out, or anyone can call `Core.migrate` afterwards.
contract ComplianceSettlementMigrateModule is Initializable, IOpenFourMigrateModule, IOpenFourModuleSchema {
    error ComplianceSettlementNotSoldOut();
    error ComplianceSettlementWrongVault();

    event LaunchSettled(address indexed token, address indexed recipient, uint256 quoteAmount, uint256 unsoldTokens);

    uint8 public constant SETTLEMENT_DATA_VERSION = 1;
    string public constant NOT_SOLD_OUT = "Compliance Curve: settles only when the sale is sold out";

    address public boundToken;
    address public fourCore;
    bytes private _initParams;
    string private _moduleVersion;

    modifier onlyFourCore() {
        require(msg.sender == fourCore, "ComplianceSettlement: only fourCore");
        _;
    }

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function init(address token, address fourCore_, address, bytes calldata rawParams, string calldata moduleVersion_)
        external
        override
        initializer
    {
        require(token != address(0) && fourCore_ != address(0), "ComplianceSettlement: zero address");
        require(rawParams.length == 0, "ComplianceSettlement: params not empty");
        boundToken = token;
        fourCore = fourCore_;
        _initParams = rawParams;
        _moduleVersion = moduleVersion_;
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.migrate.compliance_settlement";
        return (bytes8(keccak256(bytes(tag))), tag, _moduleVersion);
    }

    function evaluate(OpenFourTypes.MigrateContext calldata ctx)
        external
        view
        override
        returns (OpenFourTypes.MigrateResult memory)
    {
        require(ctx.token == boundToken, "ComplianceSettlement: wrong token");
        if (!ctx.soldOut) return OpenFourTypes.MigrateResult({canMigrate: false, data: "", reason: NOT_SOLD_OUT});
        return OpenFourTypes.MigrateResult({canMigrate: true, data: "", reason: ""});
    }

    /// @dev Revalidates token, vault and sold-out state (hook data is ignored), then pays the raise.
    /// @return migratedDataVersion 1
    /// @return encodedMigratedData abi.encode(address recipient, uint256 quoteAmount, uint256 unsoldTokens)
    function executeMigration(OpenFourTypes.MigrateHookContext calldata ctx, bytes calldata)
        external
        override
        onlyFourCore
        returns (uint8, bytes memory)
    {
        require(ctx.token == boundToken, "ComplianceSettlement: wrong token");
        if (ctx.vault != IVaultBoundToken(boundToken).vault()) revert ComplianceSettlementWrongVault();
        if (!IOpenFourVault(ctx.vault).isSoldOut()) revert ComplianceSettlementNotSoldOut();

        uint256 quoteAmount = IERC20(ctx.quoteAsset).balanceOf(ctx.vault);
        if (quoteAmount != 0) IOpenFourVault(ctx.vault).transferQuoteForMigration(ctx.creator, quoteAmount);
        uint256 unsold = IERC20(boundToken).balanceOf(ctx.vault);

        emit LaunchSettled(boundToken, ctx.creator, quoteAmount, unsold);
        return (SETTLEMENT_DATA_VERSION, abi.encode(ctx.creator, quoteAmount, unsold));
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        return ModuleEncodeSchema("migrate", 1, new ParamDescriptor[](0));
    }

    function getInitParams() external view returns (bytes memory) {
        return _initParams;
    }
}
