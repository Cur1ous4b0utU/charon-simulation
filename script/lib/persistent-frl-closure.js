"use strict";

const crypto = require("crypto");
const seedrandom = require("seedrandom");

function deterministicOrder(count, seed) {
    if (!Number.isInteger(count) || count <= 0) throw new RangeError("count must be positive");
    const rng = seedrandom(String(seed));
    const order = Array.from({ length: count }, (_, index) => index);
    for (let index = order.length - 1; index > 0; index--) {
        const swap = Math.floor(rng() * (index + 1));
        [order[index], order[swap]] = [order[swap], order[index]];
    }
    return order;
}

function participantIndices(workerCount, fraction, seed) {
    if (!(fraction > 0 && fraction <= 1)) throw new RangeError("participation fraction must be in (0,1]");
    const selected = Math.max(1, Math.round(workerCount * fraction));
    return deterministicOrder(workerCount, seed).slice(0, selected).sort((a, b) => a - b);
}

function attackActive(round, rounds, timing) {
    if (!Number.isInteger(round) || round < 1 || round > rounds) throw new RangeError("round is out of range");
    switch (timing.id) {
        case "persistent": return true;
        case "late_onset": return round >= timing.startRound;
        case "intermittent": return timing.activeRounds.includes(round);
        default: throw new RangeError(`Unknown attack timing ${timing.id}`);
    }
}

function deterministicGroups(workerCount, groupCount, seed) {
    if (!Number.isInteger(groupCount) || groupCount < 3 || groupCount > workerCount) {
        throw new RangeError("group count must be in [3,workerCount]");
    }
    const ranked = Array.from({ length: workerCount }, (_, worker) => ({ worker,
        hash: crypto.createHash("sha256").update(`${seed}:${worker}`).digest("hex") }))
        .sort((left, right) => left.hash.localeCompare(right.hash));
    const groups = Array.from({ length: groupCount }, () => []);
    ranked.forEach((item, index) => groups[index % groupCount].push(item.worker));
    return groups.map(group => group.sort((a, b) => a - b));
}

function l2Distance(left, right) {
    let squared = 0;
    for (let index = 0; index < left.length; index++) squared += (left[index] - right[index]) ** 2;
    return Math.sqrt(squared);
}

function geometricMedian(vectors, options = {}) {
    if (!Array.isArray(vectors) || vectors.length === 0) throw new TypeError("vectors are required");
    const dimension = vectors[0].length;
    if (!dimension || vectors.some(vector => vector.length !== dimension)) throw new RangeError("vector shapes differ");
    const iterations = options.iterations ?? 50; const epsilon = options.epsilon ?? 1e-9;
    let estimate = Array.from({ length: dimension }, (_, coordinate) =>
        vectors.reduce((sum, vector) => sum + Number(vector[coordinate]), 0) / vectors.length);
    for (let iteration = 0; iteration < iterations; iteration++) {
        const distances = vectors.map(vector => l2Distance(vector, estimate));
        const exact = distances.findIndex(distance => distance <= epsilon);
        if (exact >= 0) return Array.from(vectors[exact]);
        const weights = distances.map(distance => 1 / Math.max(distance, epsilon));
        const denominator = weights.reduce((sum, value) => sum + value, 0);
        const next = Array.from({ length: dimension }, (_, coordinate) => vectors.reduce((sum, vector, index) =>
            sum + vector[coordinate] * weights[index], 0) / denominator);
        if (l2Distance(next, estimate) <= epsilon) return next;
        estimate = next;
    }
    return estimate;
}

function targetedActorBiasAttack(models, actorShapes, attackerIndices, targetAction, scale) {
    if (!Array.isArray(actorShapes) || actorShapes.length < 2) throw new TypeError("actor shapes are required");
    const actorCount = actorShapes.reduce((sum, shape) => sum + shape.reduce((a, b) => a * b, 1), 0);
    const outputBiasLength = actorShapes[actorShapes.length - 1].reduce((a, b) => a * b, 1);
    if (outputBiasLength !== targetAction.length * 2) throw new Error("target action does not match actor output bias");
    const biasOffset = actorCount - outputBiasLength; const attackers = new Set(attackerIndices);
    return models.map((model, worker) => {
        if (!attackers.has(worker)) return model;
        const attacked = Float64Array.from(model);
        for (let coordinate = 0; coordinate < targetAction.length; coordinate++) {
            const clipped = Math.max(-0.999, Math.min(0.999, targetAction[coordinate]));
            attacked[biasOffset + coordinate] += scale * Math.atanh(clipped);
        }
        return attacked;
    });
}

function quantile(values, probability) {
    if (!values.length) return 0;
    const sorted = [...values].sort((left, right) => left - right);
    const position = (sorted.length - 1) * probability;
    const lower = Math.floor(position); const upper = Math.ceil(position);
    return lower === upper ? sorted[lower]
        : sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function projectionMetrics(decisions, face, architecture) {
    if (!face || !Number.isInteger(face.coordinate) || !["lower", "upper"].includes(face.side)) {
        throw new TypeError("A frozen projection face is required");
    }
    const tolerance = 1e-8; const maxDelta = architecture.maximumCoordinateDeltaPerEpoch;
    const minimum = architecture.weightMinimum; const maximum = architecture.weightMaximum;
    const total = architecture.weightTotal; const corrections = []; const activeCorrections = [];
    let active = 0; let targetHits = 0; let boundaryHits = 0; let toward = 0; let stationary = 0; let away = 0;
    let alreadyAtTarget = 0; let invalidSum = 0; let invalidBounds = 0; let invalidMovement = 0; let invalidFinite = 0;
    for (const row of decisions) {
        const desired = row.previousWeights.map((value, index) => value + maxDelta * row.centeredResidual[index]);
        const correction = Math.max(...desired.map((value, index) => Math.abs(value - row.proposedWeights[index])));
        corrections.push(correction); if (row.projectionActivated) { active++; activeCorrections.push(correction); }
        if (Math.abs(row.previousWeights[face.coordinate] - face.bound) <= tolerance) alreadyAtTarget++;
        if (Math.abs(row.proposedWeights[face.coordinate] - face.bound) <= tolerance) targetHits++;
        if (row.proposedWeights.some(value => Math.abs(value - minimum) <= tolerance
            || Math.abs(value - maximum) <= tolerance)) boundaryHits++;
        const movement = row.proposedWeights[face.coordinate] - row.previousWeights[face.coordinate];
        const signedToward = face.side === "lower" ? -movement : movement;
        if (signedToward > tolerance) toward++; else if (signedToward < -tolerance) away++; else stationary++;
        for (const values of [row.proposedWeights, row.acceptedWeights]) {
            if (!values.every(Number.isFinite)) invalidFinite++;
            if (Math.abs(values.reduce((sum, value) => sum + value, 0) - total) > 1e-7) invalidSum++;
            if (values.some(value => value < minimum - tolerance || value > maximum + tolerance)) invalidBounds++;
        }
        if (Math.max(...row.proposedWeights.map((value, index) => Math.abs(value - row.previousWeights[index])))
            > maxDelta + tolerance) invalidMovement++;
    }
    const count = decisions.length;
    return { projection_decisions: count, projection_activation_rate: count ? active / count : 0,
        target_face_hit_rate: count ? targetHits / count : 0,
        any_boundary_hit_rate: count ? boundaryHits / count : 0,
        conditional_median_projection_correction_inf: quantile(activeCorrections, 0.5),
        p95_projection_correction_inf: quantile(corrections, 0.95),
        movement_toward_target_rate: count ? toward / count : 0,
        no_target_coordinate_movement_rate: count ? stationary / count : 0,
        movement_away_from_target_rate: count ? away / count : 0,
        already_at_target_bound_rate: count ? alreadyAtTarget / count : 0,
        invalid_constant_sum_count: invalidSum, invalid_bounds_count: invalidBounds,
        invalid_movement_count: invalidMovement, invalid_finite_count: invalidFinite };
}

function attackStrengthSummary(models, attacked, attackerIndices, actorShapes) {
    const actorCount = actorShapes.reduce((sum, shape) => sum + shape.reduce((a, b) => a * b, 1), 0);
    const outputBiasLength = actorShapes.at(-1).reduce((a, b) => a * b, 1);
    const support = new Set(Array.from({ length: outputBiasLength / 2 },
        (_, index) => actorCount - outputBiasLength + index));
    const norms = []; let maximumOutsideSupport = 0;
    for (const worker of attackerIndices) {
        let squared = 0;
        for (let index = 0; index < models[worker].length; index++) {
            const delta = Number(attacked[worker][index]) - Number(models[worker][index]); squared += delta * delta;
            if (!support.has(index)) maximumOutsideSupport = Math.max(maximumOutsideSupport, Math.abs(delta));
        }
        norms.push(Math.sqrt(squared));
    }
    return { malicious_submission_count: norms.length,
        mean_malicious_submission_delta_l2: norms.length ? norms.reduce((sum, value) => sum + value, 0) / norms.length : 0,
        minimum_malicious_submission_delta_l2: norms.length ? Math.min(...norms) : 0,
        maximum_malicious_submission_delta_l2: norms.length ? Math.max(...norms) : 0,
        maximum_absolute_delta_outside_support: maximumOutsideSupport };
}

function cosine(left, right) {
    let dot = 0; let leftSquared = 0; let rightSquared = 0;
    for (let index = 0; index < left.length; index++) {
        dot += left[index] * right[index]; leftSquared += left[index] ** 2; rightSquared += right[index] ** 2;
    }
    return dot / Math.max(1e-12, Math.sqrt(leftSquared * rightSquared));
}

module.exports = { deterministicOrder, participantIndices, attackActive, deterministicGroups,
    geometricMedian, targetedActorBiasAttack, projectionMetrics, attackStrengthSummary, cosine };
