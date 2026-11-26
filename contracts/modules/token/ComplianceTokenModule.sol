// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {IOpenFourTokenModule} from "../../openfour/interfaces/IOpenFourTokenModule.sol";
import {IOpenFourModuleSchema} from "../../openfour/interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ParamDescriptor, ModuleEncodeSchema} from "../../openfour/libraries/OpenFourTypes.sol";
import {OpenFourToken} from "../../openfour/token/OpenFourToken.sol";
import {ComplianceToken} from "../../token/ComplianceToken.sol";

/// @title ComplianceTokenModule
/// @notice OpenFour token module that initialises a `ComplianceToken` with its compliance configuration.
/// @dev `tokenParams.tokenParams` must be `abi.encode(ComplianceToken.ComplianceConfig)` (one tuple).
contract ComplianceTokenModule is Initializable, IOpenFourTokenModule, IOpenFourModuleSchema {
    address public token;
    bytes private _initParams;
    string private _moduleVersion;

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.token.compliance";
        return (bytes8(keccak256(bytes(tag))), tag, _moduleVersion);
    }

    /// @inheritdoc IOpenFourTokenModule
    /// @dev `initializer` makes this one-shot per module instance; the token itself is also one-shot.
    function createToken(
        address creator,
        address token_,
        address vault,
        address curveModule,
        address tradeModule,
        address migrateModule,
        address customDataModule,
        OpenFourTypes.TokenCreateParams calldata tokenParams,
        string calldata tokenImplVersion,
        string calldata tokenModuleVersion
    ) external override initializer returns (uint256 maxSupply, string memory name, string memory symbol) {
        require(token_ != address(0), "ComplianceTokenModule: zero token");
        require(creator != address(0), "ComplianceTokenModule: zero creator");
        require(bytes(tokenParams.name).length != 0, "ComplianceTokenModule: empty name");
        require(bytes(tokenParams.symbol).length != 0, "ComplianceTokenModule: empty symbol");
        require(tokenParams.maxSupply > 0, "ComplianceTokenModule: zero supply");

        ComplianceToken.ComplianceConfig memory cfg =
            abi.decode(tokenParams.tokenParams, (ComplianceToken.ComplianceConfig));

        token = token_;
        _initParams = tokenParams.tokenParams;
        _moduleVersion = tokenModuleVersion;
        name = tokenParams.name;
        symbol = tokenParams.symbol;
        maxSupply = tokenParams.maxSupply;

        ComplianceToken(token_).initializeCompliance(
            OpenFourToken.InitArgs({
                requestId: tokenParams.requestId,
                name: name,
                symbol: symbol,
                vault: vault,
                maxSupply: maxSupply,
                tokenUri: tokenParams.tokenUri,
                curveModule: curveModule,
                tradeModule: tradeModule,
                migrateModule: migrateModule,
                tokenModule: address(this),
                customDataModule: customDataModule,
                creator: creator,
                quoteAsset: tokenParams.quoteAsset,
                tokenParams: tokenParams.tokenParams,
                tokenImplVersion: tokenImplVersion
            }),
            cfg
        );
    }

    function getInitParams() external view returns (bytes memory) {
        return _initParams;
    }

    /// @notice Field order matches `ComplianceToken.ComplianceConfig`.
    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        ParamDescriptor[] memory p = new ParamDescriptor[](7);
        p[0] = ParamDescriptor({
            name: "identityRegistry",
            abiType: "address",
            decimals: 0,
            optional: false,
            title: "Identity registry",
            defaultValue: "",
            hint: "ERC-3643 IdentityRegistry that decides who is verified.",
            minValue: "",
            maxValue: ""
        });
        p[1] = ParamDescriptor({
            name: "complianceAgent",
            abiType: "address",
            decimals: 0,
            optional: true,
            title: "Compliance agent",
            defaultValue: "",
            hint: "Extra wallet allowed to freeze, pause and force-transfer. The creator is always an agent.",
            minValue: "",
            maxValue: ""
        });
        p[2] = ParamDescriptor({
            name: "requireVerification",
            abiType: "bool",
            decimals: 0,
            optional: false,
            title: "Require verified identity",
            defaultValue: "true",
            hint: "Buyers, sellers and transfer receivers must hold valid claims. Cannot be changed after launch.",
            minValue: "",
            maxValue: ""
        });
        p[3] = ParamDescriptor({
            name: "maxBalance",
            abiType: "uint256",
            decimals: 18,
            optional: true,
            title: "Max tokens per wallet",
            defaultValue: "0",
            hint: "0 means no limit.",
            minValue: "0",
            maxValue: ""
        });
        p[4] = ParamDescriptor({
            name: "maxHolders",
            abiType: "uint256",
            decimals: 0,
            optional: true,
            title: "Max number of holders",
            defaultValue: "0",
            hint: "0 means no limit.",
            minValue: "0",
            maxValue: ""
        });
        p[5] = ParamDescriptor({
            name: "restrictedCountries",
            abiType: "uint16[]",
            decimals: 0,
            optional: true,
            title: "Restricted countries",
            defaultValue: "",
            hint: "ISO-3166 numeric codes, comma separated (e.g. 408,364).",
            minValue: "",
            maxValue: "64"
        });
        p[6] = ParamDescriptor({
            name: "transferPolicy",
            abiType: "uint8",
            decimals: 0,
            optional: false,
            title: "Transfer policy",
            defaultValue: "0",
            hint: "0 = verified wallets may transfer to each other, 1 = launch buys and sells only.",
            minValue: "0",
            maxValue: "1"
        });
        return ModuleEncodeSchema("token", 1, p);
    }
}
