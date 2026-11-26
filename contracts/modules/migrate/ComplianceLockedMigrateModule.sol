// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {IOpenFourMigrateModule} from "../../openfour/interfaces/IOpenFourMigrateModule.sol";
import {IOpenFourModuleSchema} from "../../openfour/interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "../../openfour/libraries/OpenFourTypes.sol";

/// @title ComplianceLockedMigrateModule
/// @notice Migrate slot for permissioned launches: graduation is disabled.
/// @dev A public AMM pool would let unverified wallets receive the token, and the pool, router and
///      LP custody would all need identities. Until a destination venue is proven compatible, this
///      module never allows migration. When sold out the vault moves to `SoldOut`, curve trading
///      stops, and holders keep a token that still transfers only between eligible wallets.
///      A compliant venue ships later as a new migrate module key.
contract ComplianceLockedMigrateModule is Initializable, IOpenFourMigrateModule, IOpenFourModuleSchema {
    error ComplianceMigrationDisabled();

    string public constant DISABLED_REASON = "Compliance Curve: migration disabled until a compliant venue is registered";

    address public boundToken;
    address public fourCore;
    bytes private _initParams;
    string private _moduleVersion;

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function init(address token, address fourCore_, address, bytes calldata rawParams, string calldata moduleVersion_)
        external
        override
        initializer
    {
        require(token != address(0) && fourCore_ != address(0), "ComplianceMigrate: zero address");
        require(rawParams.length == 0, "ComplianceMigrate: params not empty");
        boundToken = token;
        fourCore = fourCore_;
        _initParams = rawParams;
        _moduleVersion = moduleVersion_;
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.migrate.compliance_locked";
        return (bytes8(keccak256(bytes(tag))), tag, _moduleVersion);
    }

    function evaluate(OpenFourTypes.MigrateContext calldata ctx)
        external
        view
        override
        returns (OpenFourTypes.MigrateResult memory)
    {
        require(ctx.token == boundToken, "ComplianceMigrate: wrong token");
        return OpenFourTypes.MigrateResult({canMigrate: false, data: "", reason: DISABLED_REASON});
    }

    function executeMigration(OpenFourTypes.MigrateHookContext calldata, bytes calldata)
        external
        pure
        override
        returns (uint8, bytes memory)
    {
        revert ComplianceMigrationDisabled();
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        return ModuleEncodeSchema("migrate", 1, new ParamDescriptor[](0));
    }

    function getInitParams() external view returns (bytes memory) {
        return _initParams;
    }
}
