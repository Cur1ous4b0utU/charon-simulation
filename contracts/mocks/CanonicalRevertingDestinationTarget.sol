// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Public-testnet failure fixture. Every application call reverts, so
/// the receiver must roll back its replay marker and permit a later valid retry.
contract CanonicalRevertingDestinationTarget {
    error IntentionalDestinationFailure();
    fallback() external payable { revert IntentionalDestinationFailure(); }
}
