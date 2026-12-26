"use strict";

const { rolloutExpectedAction } = require("./scenario1-v2-audit");
const { assertWeights, smoothTargetWeights } = require("./controller-v23");

function delayMatchedContinuousOracle({
    workload,
    decisionIndex,
    currentWeights,
    availability,
    candidateTargets,
    config,
    includeCurrentHold = false,
}) {
    assertWeights(currentWeights, config.controller.actionBounds, "currentWeights");
    if (!Array.isArray(candidateTargets) || !candidateTargets.length) throw new RangeError("candidateTargets must be non-empty");
    const activationDelay = config.controller.activationDelayRequests;
    const horizon = config.controller.updateCadenceRequests;
    const entries = candidateTargets.map((targetWeights, candidateId) => ({ targetWeights, candidateId, isExactHold: false }));
    if (includeCurrentHold && !entries.some(entry => entry.targetWeights.every(
        (value, index) => Math.abs(value - currentWeights[index]) < 1e-10
    ))) entries.unshift({ targetWeights: [...currentWeights], candidateId: -1, isExactHold: true });
    else if (includeCurrentHold) for (const entry of entries) if (entry.targetWeights.every(
        (value, index) => Math.abs(value - currentWeights[index]) < 1e-10
    )) entry.isExactHold = true;
    const candidates = entries.map(({ targetWeights, candidateId, isExactHold }) => {
        assertWeights(targetWeights, config.controller.actionBounds, `candidateTargets[${candidateId}]`);
        const smoothed = smoothTargetWeights(currentWeights, targetWeights, {
            bounds: config.controller.actionBounds,
            beta: config.controller.smoothing.beta,
            maxDelta: config.controller.smoothing.maxDeltaPerDecision,
        });
        const rollout = rolloutExpectedAction({
            workload, decisionIndex, baseWeights: currentWeights,
            candidateWeights: smoothed.weights, availability, config,
            activationDelay, horizon,
        });
        return {
            candidateId, targetWeights: [...targetWeights], appliedWeights: smoothed.weights, isExactHold,
            smoothingScale: smoothed.scale, activationDelay, horizon,
            expectedMeanReward: rollout.cumulativeReward / rollout.affectedRequests,
            affectedRequests: rollout.affectedRequests, selectedRelays: rollout.selectedRelays,
        };
    });
    candidates.sort((left, right) => right.expectedMeanReward - left.expectedMeanReward || left.candidateId - right.candidateId);
    return { ...candidates[0], candidates };
}

module.exports = { delayMatchedContinuousOracle };
