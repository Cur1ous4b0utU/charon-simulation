// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./NewRelayRegistry.sol";

/**
 * @title AcheronDAO
 * @notice Governance contract for the Charon routing network.
 * @dev Provides governor-controlled access to critical registry operations:
 *      relay registration/activation, watchtower whitelisting, weight updates.
 */
contract AcheronDAO {
    NewRelayRegistry public registry;
    address public governor;

    event WeightChangeProposalExecuted(NewRelayRegistry.MautWeights newWeights);

    constructor(address _registryAddress) {
        require(_registryAddress != address(0), "Invalid Registry address");
        registry = NewRelayRegistry(_registryAddress);
        governor = msg.sender;
    }

    modifier onlyGovernor() {
        require(msg.sender == governor, "Only governor");
        _;
    }

    function changeGovernor(address _newGovernor) external onlyGovernor {
        require(_newGovernor != address(0), "Invalid governor");
        governor = _newGovernor;
    }

    function executeWeightChangeProposal(
        uint256 _securityWeight, uint256 _latencyWeight, uint256 _costWeight,
        uint256 _loadWeight, uint256 _reliabilityWeight
    ) external onlyGovernor {
        NewRelayRegistry.MautWeights memory newWeights = NewRelayRegistry.MautWeights({
            securityWeight: _securityWeight,
            latencyWeight: _latencyWeight,
            costWeight: _costWeight,
            loadWeight: _loadWeight,
            reliabilityWeight: _reliabilityWeight
        });
        registry.updateMautWeights(newWeights);
        emit WeightChangeProposalExecuted(newWeights);
    }

    function daoActivateRelay(bytes32 _relayId) external onlyGovernor {
        registry.activateRelay(_relayId);
    }

    function daoDeactivateRelay(bytes32 _relayId) external onlyGovernor {
        registry.deactivateRelay(_relayId);
    }

    function daoSetWatchtowerStatus(address _watchtower, bool _isRegistered) external onlyGovernor {
        registry.setWatchtowerStatus(_watchtower, _isRegistered);
    }

    function daoRegisterRelay(
        bytes32 _id, address payable _operator,
        string calldata _endpoint, uint256 _totalStake
    ) external onlyGovernor {
        registry.registerRelay(_id, _operator, _endpoint, _totalStake);
    }
}
