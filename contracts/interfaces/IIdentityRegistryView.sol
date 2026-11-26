// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IIdentityRegistryView
/// @notice Read surface of the ERC-3643 (T-REX v4) `IIdentityRegistry` used by Compliance Curve.
/// @dev T-REX pins solc 0.8.17, while OpenFour modules must compile with 0.8.24, so the
///      0.8.24 side talks to the deployed official registry through this ABI-compatible subset.
interface IIdentityRegistryView {
    /// @notice True when the wallet has an ONCHAINID holding a valid claim, from a trusted
    ///         issuer, for every required claim topic.
    function isVerified(address userAddress) external view returns (bool);

    /// @notice ISO-3166 numeric country code stored for the wallet by an authorised agent.
    function investorCountry(address userAddress) external view returns (uint16);

    /// @notice ONCHAINID contract bound to the wallet (zero when unregistered).
    function identity(address userAddress) external view returns (address);

    /// @notice True when the wallet is registered (whether or not its claims are valid).
    function contains(address userAddress) external view returns (bool);
}
