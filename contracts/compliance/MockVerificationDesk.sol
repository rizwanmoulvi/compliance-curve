// SPDX-License-Identifier: MIT
pragma solidity 0.8.17;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@onchain-id/solidity/contracts/interface/IIdentity.sol";
import "@onchain-id/solidity/contracts/interface/IClaimIssuer.sol";
import "@onchain-id/solidity/contracts/proxy/IdentityProxy.sol";
import "@tokenysolutions/t-rex/contracts/registry/interface/IIdentityRegistry.sol";

/// @title MockVerificationDesk
/// @notice DEMO ONLY. Simulates a KYC provider's back office for the hackathon. It is not KYC:
///         nobody checks documents, and the country code is whatever the operator approves.
/// @dev What is real: claims are ECDSA signatures from a key held on an official ONCHAINID
///      `ClaimIssuer`, attached to an official ONCHAINID identity, and verified by the official
///      T-REX `IdentityRegistry`. The desk only automates the plumbing:
///        1. An investor calls `requestVerification(country)`.
///        2. An operator signs one claim per required topic for the investor's identity address
///           (`identityAddressOf`) and calls `approve`.
///        3. `approve` deploys the identity (CREATE2, deterministic), attaches the claims and
///           registers the wallet in the identity registry with the approved country.
///      The desk must be an agent of the IdentityRegistry and a management key of the ClaimIssuer.
contract MockVerificationDesk is Ownable {
    enum Status {
        None,
        Pending,
        Approved,
        Rejected,
        Revoked
    }

    struct Request {
        Status status;
        uint16 requestedCountry;
        uint16 approvedCountry;
        uint64 requestedAt;
        uint64 decidedAt;
    }

    uint256 public constant KYC_VERIFIED = uint256(keccak256("compliance-curve.claim.KYC_VERIFIED"));
    uint256 public constant COUNTRY_ELIGIBLE = uint256(keccak256("compliance-curve.claim.COUNTRY_ELIGIBLE"));
    uint256 public constant INVESTOR_ELIGIBLE = uint256(keccak256("compliance-curve.claim.INVESTOR_ELIGIBLE"));
    uint256 public constant ECDSA_SCHEME = 1;

    IIdentityRegistry public immutable identityRegistry;
    IClaimIssuer public immutable claimIssuer;
    address public immutable implementationAuthority;

    mapping(address => bool) public isOperator;
    mapping(address => Request) public requests;
    /// @notice Bumped on every revocation so fresh claims never reuse a revoked signature.
    mapping(address => uint256) public claimNonce;
    address[] private _applicants;

    event OperatorSet(address indexed operator, bool enabled);
    event VerificationRequested(address indexed investor, uint16 country);
    event VerificationApproved(address indexed investor, address indexed identity, uint16 country, address operator);
    event VerificationRejected(address indexed investor, address operator);
    event VerificationRevoked(address indexed investor, address indexed identity, address operator);
    event WalletLinked(address indexed existingWallet, address indexed newWallet, address indexed identity);

    modifier onlyOperator() {
        require(isOperator[msg.sender] || msg.sender == owner(), "Desk: not operator");
        _;
    }

    constructor(IIdentityRegistry identityRegistry_, IClaimIssuer claimIssuer_, address implementationAuthority_) {
        require(
            address(identityRegistry_) != address(0) && address(claimIssuer_) != address(0)
                && implementationAuthority_ != address(0),
            "Desk: zero address"
        );
        identityRegistry = identityRegistry_;
        claimIssuer = claimIssuer_;
        implementationAuthority = implementationAuthority_;
    }

    // ─────────────────────────────── investor side ───────────────────────────────

    /// @notice Ask the demo issuer to verify the caller. The country is a request, not a fact:
    ///         the operator decides the country that ends up in the identity registry.
    function requestVerification(uint16 country) external {
        Request storage r = requests[msg.sender];
        require(r.status != Status.Pending, "Desk: already pending");
        require(r.status != Status.Approved, "Desk: already approved");
        if (r.status == Status.None) _applicants.push(msg.sender);
        r.status = Status.Pending;
        r.requestedCountry = country;
        r.requestedAt = uint64(block.timestamp);
        r.decidedAt = 0;
        emit VerificationRequested(msg.sender, country);
    }

    // ─────────────────────────────── operator side ───────────────────────────────

    function setOperator(address operator, bool enabled) external onlyOwner {
        isOperator[operator] = enabled;
        emit OperatorSet(operator, enabled);
    }

    /// @notice Bytes the operator signs for `topic`: the ONCHAINID claim digest, before the
    ///         "\x19Ethereum Signed Message" prefix (sign it with `personal_sign` / `signMessage`).
    function claimDigest(address investor, uint256 topic, uint16 country) public view returns (bytes32) {
        return keccak256(abi.encode(identityAddressOf(investor), topic, claimData(investor, country)));
    }

    /// @notice Claim payload stored on the identity: who was verified, for which country, which round.
    function claimData(address investor, uint16 country) public view returns (bytes memory) {
        return abi.encode(investor, country, claimNonce[investor]);
    }

    /// @notice Approve an investor: deploy their identity if needed, attach the three signed
    ///         claims and register the wallet. Signatures must come from a CLAIM key of `claimIssuer`.
    /// @param signatures Signatures over `claimDigest` for KYC_VERIFIED, COUNTRY_ELIGIBLE, INVESTOR_ELIGIBLE.
    function approve(address investor, uint16 country, bytes[3] calldata signatures) external onlyOperator {
        require(investor != address(0), "Desk: zero investor");
        IIdentity id = IIdentity(_ensureIdentity(investor));
        bytes memory data = claimData(investor, country);
        uint256[3] memory topics = [KYC_VERIFIED, COUNTRY_ELIGIBLE, INVESTOR_ELIGIBLE];
        for (uint256 i = 0; i < 3; i++) {
            // ONCHAINID re-verifies each signature against the issuer and reverts "invalid claim".
            id.addClaim(topics[i], ECDSA_SCHEME, address(claimIssuer), signatures[i], data, "");
        }

        if (address(identityRegistry.identity(investor)) == address(0)) {
            identityRegistry.registerIdentity(investor, id, country);
        } else {
            require(address(identityRegistry.identity(investor)) == address(id), "Desk: wallet bound elsewhere");
            identityRegistry.updateCountry(investor, country);
        }

        Request storage r = requests[investor];
        if (r.status == Status.None) _applicants.push(investor);
        r.status = Status.Approved;
        r.approvedCountry = country;
        r.decidedAt = uint64(block.timestamp);
        emit VerificationApproved(investor, address(id), country, msg.sender);
    }

    function reject(address investor) external onlyOperator {
        Request storage r = requests[investor];
        require(r.status == Status.Pending, "Desk: not pending");
        r.status = Status.Rejected;
        r.decidedAt = uint64(block.timestamp);
        emit VerificationRejected(investor, msg.sender);
    }

    /// @notice Revoke an investor: the issuer revokes every claim it signed, and the wallet is
    ///         removed from the identity registry. `isVerified` turns false immediately.
    function revoke(address investor) external onlyOperator {
        address id = address(identityRegistry.identity(investor));
        require(id != address(0), "Desk: not registered");
        uint256[3] memory topics = [KYC_VERIFIED, COUNTRY_ELIGIBLE, INVESTOR_ELIGIBLE];
        for (uint256 i = 0; i < 3; i++) {
            bytes32 claimId = keccak256(abi.encode(address(claimIssuer), topics[i]));
            (uint256 topic,,,bytes memory sig,,) = IIdentity(id).getClaim(claimId);
            if (topic == topics[i] && !claimIssuer.isClaimRevoked(sig)) {
                claimIssuer.revokeClaimBySignature(sig);
            }
        }
        identityRegistry.deleteIdentity(investor);
        claimNonce[investor] += 1;
        Request storage r = requests[investor];
        r.status = Status.Revoked;
        r.decidedAt = uint64(block.timestamp);
        emit VerificationRevoked(investor, id, msg.sender);
    }

    /// @notice Register an extra wallet of an approved investor against the same identity, e.g.
    ///         before an agent runs `ComplianceToken.recoveryAddress(lost, new, identity)`.
    function linkWallet(address existingWallet, address newWallet) external onlyOperator {
        IIdentity id = identityRegistry.identity(existingWallet);
        require(address(id) != address(0), "Desk: existing wallet not registered");
        require(address(identityRegistry.identity(newWallet)) == address(0), "Desk: new wallet registered");
        id.addKey(keccak256(abi.encode(newWallet)), 1, 1);
        identityRegistry.registerIdentity(newWallet, id, identityRegistry.investorCountry(existingWallet));
        Request storage r = requests[newWallet];
        if (r.status == Status.None) _applicants.push(newWallet);
        r.status = Status.Approved;
        r.approvedCountry = identityRegistry.investorCountry(existingWallet);
        r.decidedAt = uint64(block.timestamp);
        emit WalletLinked(existingWallet, newWallet, address(id));
    }

    // ─────────────────────────────── views ───────────────────────────────

    /// @notice Deterministic identity address for an investor (deployed or not yet).
    function identityAddressOf(address investor) public view returns (address) {
        bytes32 codeHash = keccak256(_identityInitCode());
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), _salt(investor), codeHash))))
        );
    }

    function applicantCount() external view returns (uint256) {
        return _applicants.length;
    }

    function applicants(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 n = _applicants.length;
        if (offset >= n) return new address[](0);
        uint256 end = offset + limit > n ? n : offset + limit;
        page = new address[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            page[i - offset] = _applicants[i];
        }
    }

    // ─────────────────────────────── internals ───────────────────────────────

    function _ensureIdentity(address investor) internal returns (address id) {
        id = identityAddressOf(investor);
        if (id.code.length != 0) return id;
        bytes memory initCode = _identityInitCode();
        bytes32 salt = _salt(investor);
        address deployed;
        assembly {
            deployed := create2(0, add(initCode, 0x20), mload(initCode), salt)
        }
        require(deployed == id && deployed != address(0), "Desk: identity deploy failed");
        // The investor also controls their identity (they may add keys, or remove claims and lose eligibility).
        IIdentity(id).addKey(keccak256(abi.encode(investor)), 1, 1);
    }

    function _identityInitCode() internal view returns (bytes memory) {
        return abi.encodePacked(type(IdentityProxy).creationCode, abi.encode(implementationAuthority, address(this)));
    }

    function _salt(address investor) internal pure returns (bytes32) {
        return keccak256(abi.encode("compliance-curve.identity", investor));
    }
}
