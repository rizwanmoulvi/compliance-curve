// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import {OpenFourTypes} from "../openfour/libraries/OpenFourTypes.sol";
import {IOpenFourErrors} from "../openfour/interfaces/IOpenFourErrors.sol";
import {IOpenFourTokenModule} from "../openfour/interfaces/IOpenFourTokenModule.sol";
import {IOpenFourVault} from "../openfour/interfaces/IOpenFourVault.sol";
import {IOpenFourCurveModule} from "../openfour/interfaces/IOpenFourCurveModule.sol";
import {IOpenFourTradeModule} from "../openfour/interfaces/IOpenFourTradeModule.sol";
import {IOpenFourMigrateModule} from "../openfour/interfaces/IOpenFourMigrateModule.sol";
import {IOpenFourCustomDataModule} from "../openfour/interfaces/IOpenFourCustomDataModule.sol";
import {IOpenFourPresetValidator} from "../openfour/interfaces/IOpenFourPresetValidator.sol";
import {ITagDescriptor} from "../openfour/interfaces/ITagDescriptor.sol";

interface IWrappedNativeLocal {
    function deposit() external payable;
    function withdraw(uint256 amount) external;
}

/// @title LocalOpenFourCore
/// @notice LOCAL HARNESS ONLY. A stand-in for the closed-source `OpenFourCore`, written from the
///         OpenFour Developer Guide lifecycle (create / buy / sell / migrate call order), the public
///         `IOpenFourCore` ABI, and the create-signature format used by the official starter scripts.
/// @dev Lets tests and the local frontend exercise real module code end to end. Simplifications:
///      no protocol / developer fees (trade-module fee tiers are paid), no anti-sniper, no zap,
///      no presale, no `buyByBudget`, modules are EIP-1167 clones instead of beacon proxies.
///      Never deploy this as production infrastructure.
contract LocalOpenFourCore is IOpenFourErrors, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct PresetImpls {
        address tokenImpl;
        address tokenModule;
        address vault;
        address curve;
        address trade;
        address migrate;
        address customData;
        address validator;
        bool active;
        bool createEnabled;
    }

    uint256 private constant BPS = 10_000;

    address public owner;
    address public signer;
    address public wrappedNative;
    mapping(uint256 => PresetImpls) private _presets;
    mapping(address => OpenFourTypes.RuntimeConfig) public tokens;
    mapping(uint256 => bool) public usedRequestIds;
    address[] private _allTokens;

    event TokenCreated(
        uint256 requestId,
        uint256 indexed presetId,
        address indexed creator,
        address indexed token,
        string name,
        string symbol,
        uint256 maxSupply,
        uint256 saleAmount,
        uint256 raiseAmount,
        uint256 initialPrice,
        address quoteAsset,
        address vault,
        address curveModule,
        address tradeModule,
        address migrateModule,
        address customData,
        address tokenModule,
        string tokenMetaUri,
        uint256 flags,
        bytes encodedTags
    );

    event TradeExecuted(
        address indexed token,
        address indexed trader,
        uint256 indexed presetId,
        bool isBuy,
        address quoteAsset,
        address vault,
        uint256 requestedTokenAmount,
        uint256 tokenAmount,
        uint256 curveQuoteAmount,
        uint256 traderQuoteAmount,
        uint256 lastPrice,
        uint256 slippageLimit,
        uint256 protocolFee,
        uint256 taxFee,
        uint256 devFee,
        uint256 antiSniperFee,
        uint256 totalRaised,
        uint256 remainingForSale
    );

    event PhaseTransition(address indexed token, OpenFourTypes.Phase from, OpenFourTypes.Phase to, address operator);
    event TokenPaused(address indexed token, bool paused);
    event PresetRegistered(uint256 indexed presetId);

    modifier onlyOwner() {
        require(msg.sender == owner, "LocalCore: only owner");
        _;
    }

    constructor(address wrappedNative_, address signer_) {
        if (wrappedNative_ == address(0)) revert CoreErrZeroWrappedNative();
        owner = msg.sender;
        wrappedNative = wrappedNative_;
        signer = signer_;
    }

    receive() external payable {
        require(msg.sender == wrappedNative, "LocalCore: native only from WBNB");
    }

    // ─────────────────────────────── admin ───────────────────────────────

    function registerPreset(uint256 presetId, PresetImpls calldata impls) external onlyOwner {
        require(
            impls.tokenImpl != address(0) && impls.tokenModule != address(0) && impls.vault != address(0)
                && impls.curve != address(0) && impls.trade != address(0) && impls.migrate != address(0),
            "LocalCore: zero impl"
        );
        _presets[presetId] = impls;
        emit PresetRegistered(presetId);
    }

    function getPresetImpls(uint256 presetId) external view returns (PresetImpls memory) {
        return _presets[presetId];
    }

    function setSigner(address signer_) external onlyOwner {
        signer = signer_;
    }

    function setTokenPaused(address token, bool paused_) external onlyOwner {
        if (!tokens[token].exists) revert CoreErrTokenNotFound();
        tokens[token].paused = paused_;
        emit TokenPaused(token, paused_);
    }

    function allTokens() external view returns (address[] memory) {
        return _allTokens;
    }

    // ─────────────────────────────── create ───────────────────────────────

    function createToken(bytes memory createArgs, bytes memory signature) external payable nonReentrant returns (address token) {
        bytes32 digest = keccak256(
            abi.encodePacked("createOpenFourToken", block.chainid, msg.sender, keccak256(createArgs))
        );
        require(ECDSA.recover(ECDSA.toEthSignedMessageHash(digest), signature) == signer, "LocalCore: bad signature");

        OpenFourTypes.CreateTokenArgs memory a = abi.decode(createArgs, (OpenFourTypes.CreateTokenArgs));
        if (a.validTimestamp < block.timestamp) revert CoreErrRequestExpired();
        if (usedRequestIds[a.requestId]) revert CoreErrRequestAlreadyUsed();
        usedRequestIds[a.requestId] = true;
        require(a.presaleQuote == 0 && a.createFee == 0 && msg.value == 0, "LocalCore: no presale / fee");

        PresetImpls memory p = _presets[a.presetId];
        if (!p.active) revert CoreErrPresetInactive();
        if (!p.createEnabled) revert CoreErrPresetCreateDisabled();
        if (p.validator == address(0)) revert CoreErrPresetValidatorNotFound();
        IOpenFourPresetValidator(p.validator).validate(a.presetId, a.initParams);

        OpenFourTypes.RuntimeConfig storage rc = _deploy(p, a);
        token = rc.token;
        _initModules(a, rc);

        IOpenFourVault(rc.vault).setPhase(OpenFourTypes.Phase.Trading);
        emit PhaseTransition(token, OpenFourTypes.Phase.Created, OpenFourTypes.Phase.Trading, msg.sender);
        _emitCreated(a, rc);
    }

    function _deploy(PresetImpls memory p, OpenFourTypes.CreateTokenArgs memory a)
        internal
        returns (OpenFourTypes.RuntimeConfig storage rc)
    {
        address token = Clones.clone(p.tokenImpl);
        rc = tokens[token];
        if (rc.exists) revert CoreErrDuplicateToken();
        rc.version = 1;
        rc.creator = msg.sender;
        rc.presetId = a.presetId;
        rc.token = token;
        rc.name = a.initParams.name;
        rc.symbol = a.initParams.symbol;
        rc.maxSupply = a.initParams.maxSupply;
        rc.saleAmount = a.initParams.saleAmount;
        rc.raiseAmount = a.initParams.raiseAmount;
        rc.quoteAsset = a.initParams.quoteAsset;
        rc.vault = Clones.clone(p.vault);
        rc.curveModule = Clones.clone(p.curve);
        rc.tradeModule = Clones.clone(p.trade);
        rc.migrateModule = Clones.clone(p.migrate);
        rc.tokenModule = Clones.clone(p.tokenModule);
        rc.customData = p.customData == address(0) ? address(0) : Clones.clone(p.customData);
        rc.createBlock = block.number;
        rc.exists = true;
        _allTokens.push(token);
    }

    function _initModules(OpenFourTypes.CreateTokenArgs memory a, OpenFourTypes.RuntimeConfig storage rc)
        internal
    {
        OpenFourTypes.TokenCreateParams memory tcp = OpenFourTypes.TokenCreateParams({
            requestId: a.requestId,
            name: a.initParams.name,
            symbol: a.initParams.symbol,
            maxSupply: a.initParams.maxSupply,
            saleAmount: a.initParams.saleAmount,
            raiseAmount: a.initParams.raiseAmount,
            quoteAsset: a.initParams.quoteAsset,
            tokenUri: a.initParams.tokenUri,
            tokenParams: a.initParams.tokenParams,
            tokenSalt: a.initParams.tokenSalt
        });
        IOpenFourTokenModule(rc.tokenModule).createToken(
            msg.sender, rc.token, rc.vault, rc.curveModule, rc.tradeModule, rc.migrateModule, rc.customData,
            tcp, "1.0.0", "1.0.0"
        );
        IOpenFourVault(rc.vault).init(rc.token, address(this), msg.sender, rc.migrateModule, tcp, a.initParams.vaultParams, "1.0.0");
        IOpenFourCurveModule(rc.curveModule).init(rc.token, address(this), tcp, a.initParams.curveParams, "1.0.0");
        IOpenFourTradeModule(rc.tradeModule).init(rc.token, address(this), a.initParams.tradeParams, "1.0.0");
        IOpenFourMigrateModule(rc.migrateModule).init(rc.token, address(this), address(this), a.initParams.migrateParams, "1.0.0");
        if (rc.customData != address(0)) {
            IOpenFourCustomDataModule(rc.customData).init(rc.token, address(this), a.initParams.customDataParams, "1.0.0");
        }
    }

    function _emitCreated(OpenFourTypes.CreateTokenArgs memory a, OpenFourTypes.RuntimeConfig storage rc) internal {
        emit TokenCreated(
            a.requestId,
            a.presetId,
            rc.creator,
            rc.token,
            rc.name,
            rc.symbol,
            rc.maxSupply,
            rc.saleAmount,
            rc.raiseAmount,
            IOpenFourCurveModule(rc.curveModule).getInitialPrice(),
            rc.quoteAsset,
            rc.vault,
            rc.curveModule,
            rc.tradeModule,
            rc.migrateModule,
            rc.customData,
            rc.tokenModule,
            a.initParams.tokenUri,
            0,
            _encodeTags(rc)
        );
    }

    function _encodeTags(OpenFourTypes.RuntimeConfig storage rc) internal view returns (bytes memory) {
        return abi.encodePacked(
            OpenFourTypes.CREATION_TAGS_SCHEMA_V1,
            _tag(rc.token),
            _tag(rc.tokenModule),
            _tag(rc.vault),
            _tag(rc.curveModule),
            _tag(rc.tradeModule),
            _tag(rc.migrateModule),
            _tag(rc.customData)
        );
    }

    function _tag(address inst) internal view returns (bytes8 tagId) {
        if (inst == address(0)) return bytes8(0);
        (tagId,,) = ITagDescriptor(inst).descriptor();
    }

    // ─────────────────────────────── trade ───────────────────────────────

    function buy(address token, uint256 amount, uint256 maxPayAmount, uint256, bytes calldata proof)
        external
        payable
        nonReentrant
    {
        OpenFourTypes.RuntimeConfig storage rc = _tradable(token);
        IOpenFourVault vault = IOpenFourVault(rc.vault);
        uint256 remaining = vault.remainingForSale();
        uint256 raised = vault.totalRaised();

        OpenFourTypes.CurveResult memory cr = IOpenFourCurveModule(rc.curveModule).evaluate(
            OpenFourTypes.CurveContext(token, msg.sender, amount, true, remaining, raised, block.timestamp, proof)
        );
        if (!cr.executable) revert CoreErrCurveRejected();
        uint256 executed = cr.adjustedAmount != 0 ? cr.adjustedAmount : amount;

        OpenFourTypes.TradeResult memory tr = IOpenFourTradeModule(rc.tradeModule).evaluate(
            OpenFourTypes.TradeContext(
                token, msg.sender, executed, true, block.timestamp, block.number, remaining, raised, cr.quoteAmount, proof
            )
        );
        OpenFourTypes.revertIfDisallowed(tr);
        if (executed > tr.maxAmount) revert CoreErrTradeMax();
        if (executed < tr.minAmount) revert CoreErrTradeMin();

        uint256 fee = _feeTotal(tr.fees, cr.quoteAmount);
        uint256 total = cr.quoteAmount + fee;
        if (total > maxPayAmount) revert CoreErrSlippage();
        _collectQuote(rc.quoteAsset, total);

        IERC20 quote = IERC20(rc.quoteAsset);
        quote.safeTransfer(rc.vault, cr.quoteAmount);
        _payFees(quote, tr.fees, cr.quoteAmount);

        vault.onBuy(OpenFourTypes.VaultTradeParams(msg.sender, executed, cr.quoteAmount, 0, 0, fee, 0));
        _afterTrade(rc, amount, executed, true, cr.quoteAmount, total, proof);

        if (vault.isSoldOut()) {
            vault.setPhase(OpenFourTypes.Phase.SoldOut);
            emit PhaseTransition(token, OpenFourTypes.Phase.Trading, OpenFourTypes.Phase.SoldOut, msg.sender);
        }
        _emitTrade(rc, true, amount, executed, cr.quoteAmount, total, maxPayAmount, fee);
        _tryMigrate(rc);
    }

    function sell(address token, uint256 amount, uint256 minReceiveAmount, uint256 options, bytes calldata proof)
        external
        nonReentrant
    {
        OpenFourTypes.RuntimeConfig storage rc = _tradable(token);
        IOpenFourVault vault = IOpenFourVault(rc.vault);
        uint256 remaining = vault.remainingForSale();
        uint256 raised = vault.totalRaised();

        OpenFourTypes.CurveResult memory cr = IOpenFourCurveModule(rc.curveModule).evaluate(
            OpenFourTypes.CurveContext(token, msg.sender, amount, false, remaining, raised, block.timestamp, proof)
        );
        if (!cr.executable) revert CoreErrCurveRejected();

        OpenFourTypes.TradeResult memory tr = IOpenFourTradeModule(rc.tradeModule).evaluate(
            OpenFourTypes.TradeContext(
                token, msg.sender, amount, false, block.timestamp, block.number, remaining, raised, cr.quoteAmount, proof
            )
        );
        OpenFourTypes.revertIfDisallowed(tr);
        if (amount > tr.maxAmount) revert CoreErrTradeMax();
        if (amount < tr.minAmount) revert CoreErrTradeMin();

        uint256 fee = _feeTotal(tr.fees, cr.quoteAmount);
        uint256 net = cr.quoteAmount - fee;
        if (net < minReceiveAmount) revert CoreErrSlippage();

        // Same intake path as OpenFourCore: Core pulls the seller's tokens straight into the vault.
        IERC20(token).safeTransferFrom(msg.sender, rc.vault, amount);
        vault.onSell(OpenFourTypes.VaultTradeParams(msg.sender, amount, cr.quoteAmount, 0, 0, fee, 0));
        vault.transferQuote(address(this), cr.quoteAmount);

        IERC20 quote = IERC20(rc.quoteAsset);
        _payFees(quote, tr.fees, cr.quoteAmount);
        _payOut(rc.quoteAsset, net, options);

        _afterTrade(rc, amount, amount, false, cr.quoteAmount, net, proof);
        _emitTrade(rc, false, amount, amount, cr.quoteAmount, net, minReceiveAmount, fee);
    }

    function migrate(address token) external nonReentrant {
        OpenFourTypes.RuntimeConfig storage rc = tokens[token];
        if (!rc.exists) revert CoreErrTokenNotFound();
        if (!_tryMigrate(rc)) revert CoreErrBadPhase();
    }

    // ─────────────────────────────── internals ───────────────────────────────

    function _tradable(address token) internal view returns (OpenFourTypes.RuntimeConfig storage rc) {
        rc = tokens[token];
        if (!rc.exists) revert CoreErrTokenNotFound();
        if (rc.paused) revert CoreErrTokenPaused();
        if (!_presets[rc.presetId].active) revert CoreErrPresetInactive();
        if (IOpenFourVault(rc.vault).phase() != OpenFourTypes.Phase.Trading) revert CoreErrBadPhase();
    }

    function _collectQuote(address quoteAsset, uint256 total) internal {
        if (msg.value != 0) {
            if (quoteAsset != wrappedNative) revert CoreErrNativeOnlyWrapped();
            if (msg.value < total) revert CoreErrInsufficientNative();
            IWrappedNativeLocal(wrappedNative).deposit{value: total}();
            uint256 refund = msg.value - total;
            if (refund != 0) {
                (bool ok,) = msg.sender.call{value: refund}("");
                if (!ok) revert CoreErrNativeRefundFailed();
            }
        } else {
            IERC20(quoteAsset).safeTransferFrom(msg.sender, address(this), total);
        }
    }

    function _payOut(address quoteAsset, uint256 net, uint256 options) internal {
        bool keepWrapped = options & OpenFourTypes.TRADE_OPTION_RECEIVE_WRAPPED_NATIVE != 0;
        if (quoteAsset == wrappedNative && !keepWrapped) {
            IWrappedNativeLocal(wrappedNative).withdraw(net);
            (bool ok,) = msg.sender.call{value: net}("");
            if (!ok) revert CoreErrNativeRefundFailed();
        } else {
            IERC20(quoteAsset).safeTransfer(msg.sender, net);
        }
    }

    function _feeTotal(OpenFourTypes.FeeTier[] memory fees, uint256 curveQuote) internal pure returns (uint256 total) {
        for (uint256 i = 0; i < fees.length; i++) {
            if (fees[i].recipient == address(0) || fees[i].bps > BPS) revert CoreErrBadTax();
            total += (curveQuote * fees[i].bps) / BPS;
        }
    }

    function _payFees(IERC20 quote, OpenFourTypes.FeeTier[] memory fees, uint256 curveQuote) internal {
        for (uint256 i = 0; i < fees.length; i++) {
            uint256 amt = (curveQuote * fees[i].bps) / BPS;
            if (amt != 0) quote.safeTransfer(fees[i].recipient, amt);
        }
    }

    function _afterTrade(
        OpenFourTypes.RuntimeConfig storage rc,
        uint256 requested,
        uint256 executed,
        bool isBuy,
        uint256 curveQuote,
        uint256 traderQuote,
        bytes calldata proof
    ) internal {
        if (rc.customData == address(0)) return;
        IOpenFourCustomDataModule(rc.customData).afterHook(
            OpenFourTypes.TradeHookContext(
                rc.token, msg.sender, requested, executed, isBuy, block.timestamp, block.number, curveQuote, traderQuote, proof
            )
        );
    }

    function _tryMigrate(OpenFourTypes.RuntimeConfig storage rc) internal returns (bool) {
        IOpenFourVault vault = IOpenFourVault(rc.vault);
        OpenFourTypes.Phase from = vault.phase();
        if (from != OpenFourTypes.Phase.Trading && from != OpenFourTypes.Phase.SoldOut) return false;
        OpenFourTypes.MigrateResult memory mr = IOpenFourMigrateModule(rc.migrateModule).evaluate(
            OpenFourTypes.MigrateContext(rc.token, vault.totalRaised(), vault.remainingForSale(), vault.isSoldOut(), block.timestamp)
        );
        if (!mr.canMigrate) return false;
        vault.setPhase(OpenFourTypes.Phase.MigratePending);
        OpenFourTypes.MigrateHookContext memory ctx = OpenFourTypes.MigrateHookContext(
            rc.vault, rc.token, rc.quoteAsset, rc.creator, vault.totalRaised(), vault.remainingForSale(), block.timestamp
        );
        IOpenFourMigrateModule(rc.migrateModule).executeMigration(ctx, mr.data);
        if (rc.customData != address(0)) IOpenFourCustomDataModule(rc.customData).onMigrate(ctx);
        vault.setPhase(OpenFourTypes.Phase.Migrated);
        emit PhaseTransition(rc.token, from, OpenFourTypes.Phase.Migrated, msg.sender);
        return true;
    }

    function _emitTrade(
        OpenFourTypes.RuntimeConfig storage rc,
        bool isBuy,
        uint256 requested,
        uint256 executed,
        uint256 curveQuote,
        uint256 traderQuote,
        uint256 slippageLimit,
        uint256 fee
    ) internal {
        IOpenFourVault vault = IOpenFourVault(rc.vault);
        uint256 remaining = vault.remainingForSale();
        uint256 raised = vault.totalRaised();
        emit TradeExecuted(
            rc.token,
            msg.sender,
            rc.presetId,
            isBuy,
            rc.quoteAsset,
            rc.vault,
            requested,
            executed,
            curveQuote,
            traderQuote,
            IOpenFourCurveModule(rc.curveModule).getLastPrice(rc.token, remaining, raised),
            slippageLimit,
            0,
            0,
            fee,
            0,
            raised,
            remaining
        );
    }
}
