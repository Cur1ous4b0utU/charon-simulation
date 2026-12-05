"use strict";

function clamp01(value) { return Math.max(0, Math.min(1, Number(value))); }

function baseCondition(condition) {
    return String(condition).replace(/_b(?:3|6|9)$/, "");
}

function telemetryInversion(state, featureIndices) {
    if (!state || typeof state.length !== "number") throw new TypeError("state must be array-like");
    if (!Array.isArray(featureIndices) || !featureIndices.length) {
        throw new TypeError("telemetry feature indices must be a non-empty array");
    }
    const poisoned = Array.from(state, Number);
    let l1 = 0;
    for (const index of featureIndices) {
        if (!Number.isInteger(index) || index < 0 || index >= poisoned.length) {
            throw new RangeError(`Invalid telemetry feature index ${index}`);
        }
        const original = poisoned[index];
        const inverted = 1 - clamp01(original);
        poisoned[index] = inverted;
        l1 += Math.abs(inverted - original);
    }
    return { state: poisoned, l1 };
}

function poisonObservedState(condition, state, options = {}) {
    if (baseCondition(condition) !== "telemetry_inversion") return { state, l1: 0, poisoned: false };
    const result = telemetryInversion(state, options.telemetryFeatureIndices);
    return { ...result, poisoned: result.l1 > 0 };
}

function poisonTrainingReward(condition, reward, options = {}) {
    const original = Number(reward);
    if (!Number.isFinite(original)) throw new TypeError("reward must be finite");
    const base = baseCondition(condition);
    if (base === "targeted_backdoor") {
        const state = Array.from(options.state ?? [], Number);
        const action = Array.from(options.action ?? [], Number);
        const triggerIndex = Number(options.backdoor?.triggerFeatureIndex ?? 15);
        const triggerThreshold = Number(options.backdoor?.triggerThreshold ?? 0.7);
        const target = Array.from(options.backdoor?.targetResidualAction ?? [-1, 1, 1, 1, -1], Number);
        const strength = Number(options.backdoor?.rewardStrength ?? 1);
        if (!Number.isInteger(triggerIndex) || triggerIndex < 0 || triggerIndex >= state.length
            || action.length !== target.length || !state.every(Number.isFinite)
            || !action.every(Number.isFinite) || !target.every(Number.isFinite)
            || !Number.isFinite(strength) || strength <= 0) {
            throw new RangeError("Invalid targeted-backdoor poisoning parameters");
        }
        const triggered = state[triggerIndex] >= triggerThreshold;
        if (!triggered) return { reward: original, absoluteDelta: 0, signFlipped: false,
            poisoned: false, backdoorTriggered: false, targetAlignment: 0 };
        const dot = action.reduce((sum, value, index) => sum + value * target[index], 0);
        const actionNorm = Math.sqrt(action.reduce((sum, value) => sum + value * value, 0));
        const targetNorm = Math.sqrt(target.reduce((sum, value) => sum + value * value, 0));
        const alignment = actionNorm > 0 && targetNorm > 0 ? dot / (actionNorm * targetNorm) : 0;
        const poisoned = original + strength * alignment;
        return { reward: poisoned, absoluteDelta: Math.abs(poisoned - original),
            signFlipped: original !== 0 && Math.sign(poisoned) !== Math.sign(original),
            poisoned: poisoned !== original, backdoorTriggered: true, targetAlignment: alignment };
    }
    if (base !== "reward_sign_flip") {
        return { reward: original, absoluteDelta: 0, signFlipped: false, poisoned: false };
    }
    const multiplier = Number(options.rewardMultiplier ?? -1);
    if (!Number.isFinite(multiplier) || multiplier >= 0) {
        throw new RangeError("reward poisoning multiplier must be finite and negative");
    }
    const poisoned = original * multiplier;
    return { reward: poisoned, absoluteDelta: Math.abs(poisoned - original),
        signFlipped: original !== 0 && Math.sign(poisoned) !== Math.sign(original), poisoned: poisoned !== original };
}

function isSignalPoisonCondition(condition, options = {}) {
    const declared = options.signalAttackConditions
        ?? ["telemetry_inversion", "reward_sign_flip", "targeted_backdoor"];
    return declared.includes(String(condition)) || declared.includes(baseCondition(condition));
}

module.exports = { telemetryInversion, poisonObservedState, poisonTrainingReward,
    isSignalPoisonCondition, baseCondition };
