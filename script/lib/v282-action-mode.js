"use strict";

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function median(values) {
    if (!values.length) return 0;
    const ordered = [...values].sort((left, right) => left - right);
    const middle = Math.floor(ordered.length / 2);
    return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function entropy(probabilities) {
    return -probabilities.reduce((sum, probability) =>
        probability > 0 ? sum + probability * Math.log(probability) : sum, 0);
}

function softTargets(scores, temperature) {
    if (!Array.isArray(scores) || !scores.length || !scores.every(Number.isFinite)) {
        throw new TypeError("Soft targets require finite scores");
    }
    if (!Number.isFinite(temperature) || temperature <= 0) {
        throw new RangeError("Soft-target temperature must be positive");
    }
    const maximum = Math.max(...scores);
    const exponentials = scores.map(score => Math.exp((score - maximum) / temperature));
    const total = exponentials.reduce((sum, value) => sum + value, 0);
    return exponentials.map(value => value / total);
}

function l1(left, right) {
    return left.reduce((sum, value, index) => sum + Math.abs(value - right[index]), 0);
}

function euclideanSquared(left, right) {
    return left.reduce((sum, value, index) => sum + (value - right[index]) ** 2, 0);
}

function topIndices(values, count) {
    return values.map((value, index) => ({ value, index }))
        .sort((left, right) => right.value - left.value || left.index - right.index)
        .slice(0, count).map(item => item.index);
}

function temperatureFromMargins(records, floor = 1e-4) {
    const positive = records.map(record => record.margin).filter(value => value > 0);
    return Math.max(floor, median(positive));
}

function summarizeModes(records, classCount) {
    const counts = Array(classCount).fill(0);
    for (const record of records) counts[record.hardClassId]++;
    const probabilities = counts.map(count => count / Math.max(1, records.length));
    const active = counts.filter(Boolean).length;
    const normalizedEntropy = active > 1 ? entropy(probabilities) / Math.log(active) : 0;
    const topTwoL1 = records.map(record => record.topTwoL1);
    const margins = records.map(record => record.margin);
    return {
        observations: records.length,
        activeClasses: active,
        classCounts: counts,
        classProbabilities: probabilities,
        entropy: entropy(probabilities),
        normalizedEntropy,
        meanTop1Top2Margin: mean(margins),
        medianTop1Top2Margin: median(margins),
        meanTopTwoEffectiveWeightL1: mean(topTwoL1),
        medianTopTwoEffectiveWeightL1: median(topTwoL1),
    };
}

function nearestNeighborDisagreement(training, evaluation) {
    if (!training.length || !evaluation.length) return 0;
    let disagree = 0;
    for (const item of evaluation) {
        let nearest = training[0]; let distance = euclideanSquared(item.state, nearest.state);
        for (let index = 1; index < training.length; index++) {
            const candidateDistance = euclideanSquared(item.state, training[index].state);
            if (candidateDistance < distance) {
                nearest = training[index]; distance = candidateDistance;
            }
        }
        if (nearest.hardClassId !== item.hardClassId) disagree++;
    }
    return disagree / evaluation.length;
}

module.exports = {
    mean, median, entropy, softTargets, l1, topIndices, temperatureFromMargins,
    summarizeModes, nearestNeighborDisagreement,
};
