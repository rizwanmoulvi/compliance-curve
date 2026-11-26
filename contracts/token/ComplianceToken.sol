// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {OpenFourToken} from "../openfour/token/OpenFourToken.sol";
import {IOpenFourVault} from "../openfour/interfaces/IOpenFourVault.sol";
import {IIdentityRegistryView} from "../interfaces/IIdentityRegistryView.sol";

/// @title ComplianceToken
/// @notice OpenFour token implementation that enforces ERC-3643-style eligibility on every transfer.
/// @dev Inherits `OpenFourToken` so Core, modules, tools and indexers keep their standard getters.
///      Identity comes from an official T-REX `IdentityRegistry` (ONCHAINID claims from trusted
///      issuers). The transfer-rule engine is embedded here instead of using T-REX
///      `ModularCompliance`, because the OpenFour base token mints the whole supply to a vault
///      that has no identity, and T-REX modules assume every holder is registered.
///
///      Transfer paths:
///      - vault -> investor, `msg.sender == vault`: launch buy delivery. Receiver must be eligible.
///      - investor -> vault, `msg.sender == Core`: launch sell intake. Seller must be eligible.
///      - any other vault path: rejected (`ComplianceNonCanonicalVaultTransfer`).
///      - investor -> investor: rejected when the transfer policy is Locked; otherwise
///        the sender must be unfrozen with enough free balance and the receiver must be eligible.
///      - agent `forcedTransfer` / `recoveryAddress`: skip pause and sender freeze, never skip
///        receiver eligibility, and can never touch the vault or Core.
contract ComplianceToken is OpenFourToken {
    /// @notice Shape of `TokenCreateParams.tokenParams`, decoded by `ComplianceTokenModule`.
    /// @param identityRegistry Official T-REX IdentityRegistry used for `isVerified` / `investorCountry`.
    /// @param complianceAgent Optional extra agent (freeze / pause / forced transfer). Creator is always an agent.
    /// @param requireVerification When true, receivers and sellers must be `isVerified`. Immutable after launch.
    /// @param maxBalance Max tokens one wallet may hold (18 decimals). 0 disables the limit.
    /// @param maxHolders Max wallets with a non-zero balance (vault and Core excluded). 0 disables the limit.
    /// @param restrictedCountries ISO-3166 numeric codes that may not receive, buy or sell.
    /// @param transferPolicy 0 = Permissioned (eligible-to-eligible transfers), 1 = Locked (launch trades only).
    struct ComplianceConfig {
        address identityRegistry;
        address complianceAgent;
        bool requireVerification;
        uint256 maxBalance;
        uint256 maxHolders;
        uint16[] restrictedCountries;
        uint8 transferPolicy;
    }

    /// @notice Snapshot for frontends and indexers.
    struct ComplianceState {
        address identityRegistry;
        address owner;
        bool requireVerification;
        uint256 maxBalance;
        uint256 maxHolders;
        uint256 holderCount;
        uint8 transferPolicy;
        bool paused;
        uint16[] restrictedCountries;
    }

    uint8 public constant POLICY_PERMISSIONED = 0;
    uint8 public constant POLICY_LOCKED = 1;
    uint256 public constant MAX_RESTRICTED_COUNTRIES = 64;

    // ── Compliance rejections (also returned verbatim by the trade module as `revertData`) ──
    error ComplianceTokenPaused();
    error ComplianceWalletFrozen(address wallet);
    error ComplianceInsufficientUnfrozenBalance(address wallet, uint256 available, uint256 amount);
    error ComplianceIdentityNotVerified(address wallet);
    error ComplianceCountryRestricted(address wallet, uint16 country);
    error ComplianceMaxBalanceExceeded(address wallet, uint256 balanceAfter, uint256 maxBalance);
    error ComplianceMaxHoldersReached(uint256 holderCount, uint256 maxHolders);
    error ComplianceTransferLocked();
    error ComplianceNonCanonicalVaultTransfer();

    // ── Admin / configuration errors ──
    error ComplianceUseInitializeCompliance();
    error ComplianceNotOwner(address caller);
    error ComplianceNotAgent(address caller);
    error ComplianceInvalidConfig(string reason);
    error ComplianceSystemAddress(address account);
    error ComplianceRecoveryIdentityMismatch(address lostWallet, address newWallet);

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event AgentAdded(address indexed agent);
    event AgentRemoved(address indexed agent);
    event IdentityRegistryAdded(address indexed identityRegistry);
    event Paused(address indexed agent);
    event Unpaused(address indexed agent);
    event AddressFrozen(address indexed userAddress, bool indexed isFrozen, address indexed agent);
    event TokensFrozen(address indexed userAddress, uint256 amount);
    event TokensUnfrozen(address indexed userAddress, uint256 amount);
    event ForcedTransfer(address indexed from, address indexed to, uint256 amount, address indexed agent);
    event RecoverySuccess(address indexed lostWallet, address indexed newWallet, address indexed investorOnchainID);
    event MaxBalanceUpdated(uint256 maxBalance);
    event MaxHoldersUpdated(uint256 maxHolders);
    event CountryRestrictionUpdated(uint16 indexed country, bool restricted);
    event TransferPolicyUpdated(uint8 policy);

    address public owner;
    mapping(address => bool) public isAgent;

    IIdentityRegistryView private _identityRegistry;
    bool public requireVerification;
    uint256 public maxBalance;
    uint256 public maxHolders;
    uint256 public holderCount;
    uint8 public transferPolicy;
    bool public paused;

    mapping(uint16 => bool) public isCountryRestricted;
    uint16[] private _restrictedCountries;

    mapping(address => bool) private _frozen;
    mapping(address => uint256) private _frozenTokens;

    /// @dev True only inside agent forced transfers / recovery, so `_transfer` skips the user-path checks.
    bool private _agentTransfer;

    modifier onlyOwner() {
        if (msg.sender != owner) revert ComplianceNotOwner(msg.sender);
        _;
    }

    modifier onlyAgent() {
        if (!isAgent[msg.sender]) revert ComplianceNotAgent(msg.sender);
        _;
    }

    // ─────────────────────────────── initialisation ───────────────────────────────

    /// @dev The plain OpenFour initializer would create a token with no compliance rules.
    function initialize(InitArgs calldata) external pure override {
        revert ComplianceUseInitializeCompliance();
    }

    /// @notice Called once by `ComplianceTokenModule.createToken` inside Core's create transaction.
    function initializeCompliance(InitArgs calldata c, ComplianceConfig calldata cfg) external initializer {
        __OpenFourToken_init(c);
        _initCompliance(c.creator, cfg);
    }

    function _initCompliance(address creator, ComplianceConfig calldata cfg) internal {
        if (creator == address(0)) revert ComplianceInvalidConfig("zero creator");
        if (cfg.identityRegistry == address(0) || cfg.identityRegistry.code.length == 0) {
            revert ComplianceInvalidConfig("identity registry");
        }
        if (cfg.transferPolicy > POLICY_LOCKED) revert ComplianceInvalidConfig("transfer policy");
        if (cfg.maxBalance != 0 && cfg.maxBalance > maxSupply) revert ComplianceInvalidConfig("max balance");
        if (cfg.restrictedCountries.length > MAX_RESTRICTED_COUNTRIES) revert ComplianceInvalidConfig("too many countries");

        _identityRegistry = IIdentityRegistryView(cfg.identityRegistry);
        requireVerification = cfg.requireVerification;
        maxBalance = cfg.maxBalance;
        maxHolders = cfg.maxHolders;
        transferPolicy = cfg.transferPolicy;
        emit IdentityRegistryAdded(cfg.identityRegistry);

        owner = creator;
        emit OwnershipTransferred(address(0), creator);
        _addAgent(creator);
        if (cfg.complianceAgent != address(0) && cfg.complianceAgent != creator) _addAgent(cfg.complianceAgent);

        for (uint256 i = 0; i < cfg.restrictedCountries.length; i++) {
            _setCountry(cfg.restrictedCountries[i], true);
        }
    }

    function _descriptorTag() internal pure override returns (string memory) {
        return "token.compliance";
    }

    // ─────────────────────────────── transfer enforcement ───────────────────────────────

    function _transfer(address from, address to, uint256 amount) internal override {
        if (!_agentTransfer) {
            bytes memory err = _checkTransfer(msg.sender, from, to, amount);
            if (err.length != 0) _revertWith(err);
        }
        super._transfer(from, to, amount);
    }

    function _afterTokenTransfer(address from, address to, uint256 amount) internal override {
        super._afterTokenTransfer(from, to, amount);
        if (from == to || amount == 0) return;
        if (from != address(0) && !_isSystem(from) && balanceOf(from) == 0) holderCount -= 1;
        if (to != address(0) && !_isSystem(to) && balanceOf(to) == amount) holderCount += 1;
    }

    /// @dev Returns empty bytes when allowed, otherwise an ABI-encoded custom error.
    function _checkTransfer(address operator, address from, address to, uint256 amount)
        internal
        view
        returns (bytes memory)
    {
        address vault_ = vault;
        if (from == vault_) {
            if (operator != vault_) return abi.encodeWithSelector(ComplianceNonCanonicalVaultTransfer.selector);
            return _checkReceiver(to, amount, false);
        }
        if (to == vault_) {
            if (operator != _fourCore()) return abi.encodeWithSelector(ComplianceNonCanonicalVaultTransfer.selector);
            return _checkSender(from, amount, true);
        }
        if (transferPolicy == POLICY_LOCKED) return abi.encodeWithSelector(ComplianceTransferLocked.selector);
        bytes memory err = _checkSender(from, amount, false);
        if (err.length != 0) return err;
        return _checkReceiver(to, amount, false);
    }

    /// @dev Sender side. `isSell` adds identity eligibility, as required for selling into the launch.
    function _checkSender(address from, uint256 amount, bool isSell) internal view returns (bytes memory) {
        if (paused) return abi.encodeWithSelector(ComplianceTokenPaused.selector);
        if (_frozen[from]) return abi.encodeWithSelector(ComplianceWalletFrozen.selector, from);
        uint256 available = _unfrozenBalance(from);
        if (amount > available) {
            return abi.encodeWithSelector(ComplianceInsufficientUnfrozenBalance.selector, from, available, amount);
        }
        if (isSell) return _checkIdentity(from);
        return "";
    }

    /// @dev Receiver side: eligibility, freeze and holding rules.
    function _checkReceiver(address to, uint256 amount, bool ignorePause) internal view returns (bytes memory) {
        if (!ignorePause && paused) return abi.encodeWithSelector(ComplianceTokenPaused.selector);
        if (_frozen[to]) return abi.encodeWithSelector(ComplianceWalletFrozen.selector, to);
        bytes memory err = _checkIdentity(to);
        if (err.length != 0) return err;

        uint256 balance = balanceOf(to);
        uint256 cap = maxBalance;
        if (cap != 0 && balance + amount > cap) {
            return abi.encodeWithSelector(ComplianceMaxBalanceExceeded.selector, to, balance + amount, cap);
        }
        uint256 holderCap = maxHolders;
        if (holderCap != 0 && amount != 0 && balance == 0 && holderCount >= holderCap) {
            return abi.encodeWithSelector(ComplianceMaxHoldersReached.selector, holderCount, holderCap);
        }
        return "";
    }

    function _checkIdentity(address wallet) internal view returns (bytes memory) {
        IIdentityRegistryView registry = _identityRegistry;
        if (requireVerification && !registry.isVerified(wallet)) {
            return abi.encodeWithSelector(ComplianceIdentityNotVerified.selector, wallet);
        }
        if (_restrictedCountries.length != 0) {
            uint16 country = registry.investorCountry(wallet);
            if (isCountryRestricted[country]) {
                return abi.encodeWithSelector(ComplianceCountryRestricted.selector, wallet, country);
            }
        }
        return "";
    }

    // ─────────────────────────────── public compliance views ───────────────────────────────

    /// @notice Rule check for a launch buy of `amount` to `trader`. Empty bytes = allowed.
    /// @dev Used by `ComplianceTradeModule.evaluate` so trades and transfers share one rule source.
    function complianceCheckBuy(address trader, uint256 amount) external view returns (bytes memory) {
        return _checkReceiver(trader, amount, false);
    }

    /// @notice Rule check for a launch sell of `amount` by `trader`. Empty bytes = allowed.
    function complianceCheckSell(address trader, uint256 amount) external view returns (bytes memory) {
        return _checkSender(trader, amount, true);
    }

    /// @notice Rule check for an ordinary wallet-to-wallet transfer. Empty bytes = allowed.
    function transferCheck(address from, address to, uint256 amount) public view returns (bytes memory) {
        if (from == vault || to == vault) return abi.encodeWithSelector(ComplianceNonCanonicalVaultTransfer.selector);
        return _checkTransfer(from, from, to, amount);
    }

    /// @notice ERC-3643-style boolean transfer check for wallet-to-wallet transfers.
    function canTransfer(address from, address to, uint256 amount) external view returns (bool) {
        return transferCheck(from, to, amount).length == 0;
    }

    /// @notice ERC-3643 getter for the identity registry.
    function identityRegistry() external view returns (address) {
        return address(_identityRegistry);
    }

    /// @notice True when the wallet is fully frozen.
    function isFrozen(address userAddress) external view returns (bool) {
        return _frozen[userAddress];
    }

    /// @notice Partially frozen amount for the wallet.
    function getFrozenTokens(address userAddress) external view returns (uint256) {
        return _frozenTokens[userAddress];
    }

    function restrictedCountries() external view returns (uint16[] memory) {
        return _restrictedCountries;
    }

    /// @notice All compliance settings in one call.
    function complianceState() external view returns (ComplianceState memory s) {
        s.identityRegistry = address(_identityRegistry);
        s.owner = owner;
        s.requireVerification = requireVerification;
        s.maxBalance = maxBalance;
        s.maxHolders = maxHolders;
        s.holderCount = holderCount;
        s.transferPolicy = transferPolicy;
        s.paused = paused;
        s.restrictedCountries = _restrictedCountries;
    }

    // ─────────────────────────────── agent actions ───────────────────────────────

    function pause() external onlyAgent {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyAgent {
        paused = false;
        emit Unpaused(msg.sender);
    }

    function setAddressFrozen(address userAddress, bool freeze) external onlyAgent {
        if (_isSystem(userAddress)) revert ComplianceSystemAddress(userAddress);
        _frozen[userAddress] = freeze;
        emit AddressFrozen(userAddress, freeze, msg.sender);
    }

    function freezePartialTokens(address userAddress, uint256 amount) external onlyAgent {
        if (_isSystem(userAddress)) revert ComplianceSystemAddress(userAddress);
        uint256 available = _unfrozenBalance(userAddress);
        if (amount > available) {
            revert ComplianceInsufficientUnfrozenBalance(userAddress, available, amount);
        }
        _frozenTokens[userAddress] += amount;
        emit TokensFrozen(userAddress, amount);
    }

    function unfreezePartialTokens(address userAddress, uint256 amount) external onlyAgent {
        uint256 frozenAmount = _frozenTokens[userAddress];
        if (amount > frozenAmount) revert ComplianceInvalidConfig("amount exceeds frozen");
        _frozenTokens[userAddress] = frozenAmount - amount;
        emit TokensUnfrozen(userAddress, amount);
    }

    /// @notice ERC-3643 forced transfer. Skips pause and sender freeze, never receiver eligibility.
    /// @dev Unfreezes partially frozen tokens when needed, as in T-REX. Vault and Core are off limits
    ///      so an agent can never move sale inventory or bypass launch accounting.
    function forcedTransfer(address from, address to, uint256 amount) external onlyAgent returns (bool) {
        if (_isSystem(from)) revert ComplianceSystemAddress(from);
        if (_isSystem(to)) revert ComplianceSystemAddress(to);
        _releaseFrozenFor(from, amount);
        bytes memory err = _checkReceiver(to, amount, true);
        if (err.length != 0) _revertWith(err);
        _agentMove(from, to, amount);
        emit ForcedTransfer(from, to, amount, msg.sender);
        return true;
    }

    /// @notice ERC-3643 wallet recovery: move a lost wallet's position to a new wallet of the same investor.
    /// @dev Both wallets must be registered to `investorOnchainID` in the identity registry, so
    ///      recovery preserves identity. Freeze status and partial freezes move with the balance.
    function recoveryAddress(address lostWallet, address newWallet, address investorOnchainID)
        external
        onlyAgent
        returns (bool)
    {
        if (_isSystem(lostWallet)) revert ComplianceSystemAddress(lostWallet);
        if (_isSystem(newWallet)) revert ComplianceSystemAddress(newWallet);
        if (
            investorOnchainID == address(0)
                || _identityRegistry.identity(lostWallet) != investorOnchainID
                || _identityRegistry.identity(newWallet) != investorOnchainID
        ) revert ComplianceRecoveryIdentityMismatch(lostWallet, newWallet);

        uint256 amount = balanceOf(lostWallet);
        uint256 frozenAmount = _frozenTokens[lostWallet];
        bool wasFrozen = _frozen[lostWallet];

        bytes memory err = _checkReceiverIgnoringFreeze(newWallet, amount);
        if (err.length != 0) _revertWith(err);

        _frozenTokens[lostWallet] = 0;
        _frozen[lostWallet] = false;
        if (amount != 0) _agentMove(lostWallet, newWallet, amount);
        if (frozenAmount != 0) {
            _frozenTokens[newWallet] += frozenAmount;
            emit TokensFrozen(newWallet, frozenAmount);
        }
        if (wasFrozen) {
            _frozen[newWallet] = true;
            emit AddressFrozen(newWallet, true, msg.sender);
        }
        emit RecoverySuccess(lostWallet, newWallet, investorOnchainID);
        return true;
    }

    // ─────────────────────────────── owner configuration ───────────────────────────────

    function setMaxBalance(uint256 newMaxBalance) external onlyOwner {
        if (newMaxBalance != 0 && newMaxBalance > maxSupply) revert ComplianceInvalidConfig("max balance");
        maxBalance = newMaxBalance;
        emit MaxBalanceUpdated(newMaxBalance);
    }

    function setMaxHolders(uint256 newMaxHolders) external onlyOwner {
        maxHolders = newMaxHolders;
        emit MaxHoldersUpdated(newMaxHolders);
    }

    function setCountryRestriction(uint16[] calldata countries, bool restricted) external onlyOwner {
        for (uint256 i = 0; i < countries.length; i++) {
            _setCountry(countries[i], restricted);
        }
        if (_restrictedCountries.length > MAX_RESTRICTED_COUNTRIES) revert ComplianceInvalidConfig("too many countries");
    }

    function setTransferPolicy(uint8 policy) external onlyOwner {
        if (policy > POLICY_LOCKED) revert ComplianceInvalidConfig("transfer policy");
        transferPolicy = policy;
        emit TransferPolicyUpdated(policy);
    }

    function addAgent(address agent) external onlyOwner {
        if (agent == address(0)) revert ComplianceInvalidConfig("zero agent");
        _addAgent(agent);
    }

    function removeAgent(address agent) external onlyOwner {
        if (isAgent[agent]) {
            isAgent[agent] = false;
            emit AgentRemoved(agent);
        }
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ComplianceInvalidConfig("zero owner");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    // ─────────────────────────────── internals ───────────────────────────────

    function _addAgent(address agent) internal {
        if (!isAgent[agent]) {
            isAgent[agent] = true;
            emit AgentAdded(agent);
        }
    }

    function _setCountry(uint16 country, bool restricted) internal {
        if (isCountryRestricted[country] == restricted) return;
        isCountryRestricted[country] = restricted;
        if (restricted) {
            _restrictedCountries.push(country);
        } else {
            uint256 n = _restrictedCountries.length;
            for (uint256 i = 0; i < n; i++) {
                if (_restrictedCountries[i] == country) {
                    _restrictedCountries[i] = _restrictedCountries[n - 1];
                    _restrictedCountries.pop();
                    break;
                }
            }
        }
        emit CountryRestrictionUpdated(country, restricted);
    }

    function _releaseFrozenFor(address from, uint256 amount) internal {
        uint256 balance = balanceOf(from);
        if (amount > balance) revert ComplianceInsufficientUnfrozenBalance(from, balance, amount);
        uint256 free = balance - _frozenTokens[from];
        if (amount > free) {
            uint256 release = amount - free;
            _frozenTokens[from] -= release;
            emit TokensUnfrozen(from, release);
        }
    }

    function _checkReceiverIgnoringFreeze(address to, uint256 amount) internal view returns (bytes memory) {
        // Recovery moves the lost wallet's freeze state onto `to`; only identity and holding rules apply.
        bytes memory err = _checkIdentity(to);
        if (err.length != 0) return err;
        uint256 cap = maxBalance;
        uint256 balance = balanceOf(to);
        if (cap != 0 && balance + amount > cap) {
            return abi.encodeWithSelector(ComplianceMaxBalanceExceeded.selector, to, balance + amount, cap);
        }
        return "";
    }

    function _agentMove(address from, address to, uint256 amount) internal {
        _agentTransfer = true;
        _transfer(from, to, amount);
        _agentTransfer = false;
    }

    function _unfrozenBalance(address wallet) internal view returns (uint256) {
        uint256 balance = balanceOf(wallet);
        uint256 frozenAmount = _frozenTokens[wallet];
        return balance > frozenAmount ? balance - frozenAmount : 0;
    }

    function _fourCore() internal view returns (address) {
        return IOpenFourVault(vault).fourCore();
    }

    function _isSystem(address account) internal view returns (bool) {
        return account == vault || account == _fourCore();
    }

    function _revertWith(bytes memory data) private pure {
        assembly ("memory-safe") {
            revert(add(data, 0x20), mload(data))
        }
    }
}
