"use strict";

const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { buildPoseidon } = require("circomlibjs");
const { MODEL_PARAMETER_COUNT } = require("./controller-v2");

const NUM_WORKERS = 30;
const MODEL_SIZE = MODEL_PARAMETER_COUNT;
const MODEL_TREE_DEPTH = 13;
const WORKER_ROOT_TREE_DEPTH = 5;
const NUM_MAUT = 5;
const MAUT_SCALE = 100;

const DOMAINS = Object.freeze({
    workerValue: 1001n,
    workerRoot: 1002n,
    globalValue: 1003n,
    maut: 1004n,
});

function assertIntegerRange(value, min, max, label) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new RangeError(`${label} must be an integer in [${min}, ${max}]`);
    }
}

function medianTwice(values) {
    if (!Array.isArray(values) || values.length !== NUM_WORKERS) {
        throw new TypeError(`medianTwice requires exactly ${NUM_WORKERS} values`);
    }
    const sorted = values.map(Number).sort((a, b) => a - b);
    return sorted[14] + sorted[15];
}

function canonicalMautAggregation(workerMautBasisPoints) {
    if (!Array.isArray(workerMautBasisPoints) || workerMautBasisPoints.length !== NUM_WORKERS) {
        throw new TypeError(`Expected ${NUM_WORKERS} worker MAUT vectors`);
    }
    for (let worker = 0; worker < NUM_WORKERS; worker += 1) {
        if (!Array.isArray(workerMautBasisPoints[worker]) || workerMautBasisPoints[worker].length !== NUM_MAUT) {
            throw new TypeError(`Worker ${worker} must contain ${NUM_MAUT} MAUT values`);
        }
        workerMautBasisPoints[worker].forEach((value, objective) =>
            assertIntegerRange(Number(value), 0, 10000, `workerMaut[${worker}][${objective}]`));
    }

    const mediansTwice = Array.from({ length: NUM_MAUT }, (_, objective) =>
        medianTwice(workerMautBasisPoints.map((weights) => Number(weights[objective]))));
    const sumTwice = mediansTwice.reduce((sum, value) => sum + value, 0);
    if (sumTwice <= 0) throw new RangeError("MAUT median sum must be positive");

    const rounded = mediansTwice.map((value) =>
        Number((200n * BigInt(value) + BigInt(sumTwice)) / (2n * BigInt(sumTwice))));
    const total = rounded.reduce((sum, value) => sum + value, 0);
    const proposed = [...rounded];
    proposed[0] += 100 - total;
    if (proposed.some((value) => value < 0 || value > 100) ||
        proposed.reduce((sum, value) => sum + value, 0) !== 100) {
        throw new Error("Canonical MAUT normalization produced invalid weights");
    }
    return { mediansTwice, proposed };
}

function quantizeMautVectors(workerMautWeights) {
    return workerMautWeights.map((weights, worker) => {
        if (!Array.isArray(weights) || weights.length !== NUM_MAUT) {
            throw new TypeError(`Worker ${worker} must contain ${NUM_MAUT} MAUT weights`);
        }
        return weights.map((value, objective) => {
            if (!Number.isFinite(Number(value))) throw new TypeError(`Non-finite MAUT value at ${worker}/${objective}`);
            return Math.max(0, Math.min(10000, Math.round(Number(value) * MAUT_SCALE)));
        });
    });
}

async function poseidonContext() {
    const poseidon = await buildPoseidon();
    const hash = (values) => poseidon.F.toObject(poseidon(values.map(BigInt)));
    return { poseidon, hash };
}

function buildMerkleTree(leaves, depth, hash) {
    const expected = 1 << depth;
    if (!Array.isArray(leaves) || leaves.length !== expected) {
        throw new TypeError(`Merkle tree depth ${depth} requires ${expected} leaves`);
    }
    const levels = [leaves.map(BigInt)];
    for (let level = 0; level < depth; level += 1) {
        const previous = levels[level];
        const next = new Array(previous.length / 2);
        for (let index = 0; index < previous.length; index += 2) {
            next[index / 2] = hash([previous[index], previous[index + 1]]);
        }
        levels.push(next);
    }
    return { depth, levels, root: levels[depth][0] };
}

function merklePath(tree, index) {
    assertIntegerRange(index, 0, tree.levels[0].length - 1, "Merkle leaf index");
    const elements = [];
    const bits = [];
    let cursor = index;
    for (let level = 0; level < tree.depth; level += 1) {
        bits.push(cursor & 1);
        elements.push(tree.levels[level][cursor ^ 1]);
        cursor >>= 1;
    }
    return { elements, bits };
}

function sha256Json(value) {
    return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function makeSeededAggregationData(seed) {
    const rng = seedrandom(String(seed));
    const workerModelValues = Array.from({ length: NUM_WORKERS }, () =>
        Array.from({ length: MODEL_SIZE }, () => Math.floor(rng() * 200001) + 900000));
    const workerMautBasisPoints = Array.from({ length: NUM_WORKERS }, () => {
        const raw = Array.from({ length: NUM_MAUT }, () => 1 + rng());
        const sum = raw.reduce((total, value) => total + value, 0);
        return raw.map((value) => Math.round((value / sum) * 10000));
    });
    const globalModelTwice = Array.from({ length: MODEL_SIZE }, (_, coordinate) =>
        medianTwice(workerModelValues.map((worker) => worker[coordinate])));
    return { workerModelValues, workerMautBasisPoints, globalModelTwice };
}

async function buildAggregationCommitments(data, proofDomain, existingPoseidon = null) {
    if (!data || !Array.isArray(data.workerModelValues) ||
        data.workerModelValues.length !== NUM_WORKERS ||
        !Array.isArray(data.globalModelTwice) ||
        data.globalModelTwice.length !== MODEL_SIZE) {
        throw new TypeError("Invalid robust aggregation data shape");
    }
    const context = existingPoseidon || await poseidonContext();
    const { hash } = context;
    const domain = BigInt(proofDomain);
    const workerTrees = [];
    const workerRootLeaves = [];

    for (let worker = 0; worker < NUM_WORKERS; worker += 1) {
        if (data.workerModelValues[worker].length !== MODEL_SIZE) {
            throw new TypeError(`Worker ${worker} model must contain ${MODEL_SIZE} coordinates`);
        }
        const leaves = new Array(1 << MODEL_TREE_DEPTH);
        for (let coordinate = 0; coordinate < leaves.length; coordinate += 1) {
            const value = coordinate < MODEL_SIZE ? data.workerModelValues[worker][coordinate] : 0;
            assertIntegerRange(Number(value), 0, 0xffffffff, `workerModel[${worker}][${coordinate}]`);
            leaves[coordinate] = hash([
                DOMAINS.workerValue, domain, BigInt(worker), BigInt(coordinate), BigInt(value),
            ]);
        }
        const tree = buildMerkleTree(leaves, MODEL_TREE_DEPTH, hash);
        workerTrees.push(tree);
        workerRootLeaves.push(hash([DOMAINS.workerRoot, domain, BigInt(worker), tree.root]));
    }

    while (workerRootLeaves.length < (1 << WORKER_ROOT_TREE_DEPTH)) {
        const worker = workerRootLeaves.length;
        workerRootLeaves.push(hash([DOMAINS.workerRoot, domain, BigInt(worker), 0n]));
    }
    const workerRootTree = buildMerkleTree(workerRootLeaves, WORKER_ROOT_TREE_DEPTH, hash);

    const globalLeaves = new Array(1 << MODEL_TREE_DEPTH);
    for (let coordinate = 0; coordinate < globalLeaves.length; coordinate += 1) {
        const value = coordinate < MODEL_SIZE ? data.globalModelTwice[coordinate] : 0;
        assertIntegerRange(Number(value), 0, 0x1ffffffff, `globalModelTwice[${coordinate}]`);
        globalLeaves[coordinate] = hash([
            DOMAINS.globalValue, domain, BigInt(coordinate), BigInt(value),
        ]);
    }
    const globalTree = buildMerkleTree(globalLeaves, MODEL_TREE_DEPTH, hash);

    let workerMautCommitment = hash([DOMAINS.maut, domain]);
    for (const weights of data.workerMautBasisPoints) {
        for (const value of weights) workerMautCommitment = hash([workerMautCommitment, BigInt(value)]);
    }

    const maut = canonicalMautAggregation(data.workerMautBasisPoints);
    return {
        poseidon: context,
        proofDomain: domain,
        data,
        workerTrees,
        workerRootTree,
        globalTree,
        workerModelRootsRoot: workerRootTree.root,
        globalModelRoot: globalTree.root,
        workerMautCommitment,
        proposedMautWeights: maut.proposed,
        commitmentDigestSha256: sha256Json({
            proofDomain: domain.toString(),
            workerModelRootsRoot: workerRootTree.root.toString(),
            globalModelRoot: globalTree.root.toString(),
            workerMautCommitment: workerMautCommitment.toString(),
            proposedMautWeights: maut.proposed,
        }),
    };
}

function makeChallengeWitness(commitments, challengedCoordinate) {
    assertIntegerRange(challengedCoordinate, 0, MODEL_SIZE - 1, "challengedCoordinate");
    const workerModelPaths = [];
    const workerRootPaths = [];
    const workerCoordinateValues = [];
    for (let worker = 0; worker < NUM_WORKERS; worker += 1) {
        workerCoordinateValues.push(commitments.data.workerModelValues[worker][challengedCoordinate]);
        workerModelPaths.push(merklePath(commitments.workerTrees[worker], challengedCoordinate).elements);
        workerRootPaths.push(merklePath(commitments.workerRootTree, worker).elements);
    }
    return {
        proofDomain: commitments.proofDomain.toString(),
        workerModelRootsRoot: commitments.workerModelRootsRoot.toString(),
        globalModelRoot: commitments.globalModelRoot.toString(),
        workerMautCommitment: commitments.workerMautCommitment.toString(),
        challengedCoordinate,
        proposedMautWeights: commitments.proposedMautWeights,
        workerCoordinateValues,
        workerModelPaths: workerModelPaths.map((path) => path.map(String)),
        workerRootPaths: workerRootPaths.map((path) => path.map(String)),
        globalCoordinateTwice: commitments.data.globalModelTwice[challengedCoordinate],
        globalModelPath: merklePath(commitments.globalTree, challengedCoordinate).elements.map(String),
        workerMautWeights: commitments.data.workerMautBasisPoints,
    };
}

module.exports = {
    DOMAINS,
    MAUT_SCALE,
    MODEL_SIZE,
    MODEL_TREE_DEPTH,
    NUM_MAUT,
    NUM_WORKERS,
    WORKER_ROOT_TREE_DEPTH,
    buildAggregationCommitments,
    buildMerkleTree,
    canonicalMautAggregation,
    makeChallengeWitness,
    makeSeededAggregationData,
    medianTwice,
    merklePath,
    poseidonContext,
    quantizeMautVectors,
};
