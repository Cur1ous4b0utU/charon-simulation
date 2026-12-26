// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract CanonicalRevertingDestinationTarget {
    error IntentionalDestinationFailure();
    fallback() external payable { revert IntentionalDestinationFailure(); }
}
