"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedrandom = require("seedrandom");
const { buildPoseidon } = require("circomlibjs");

const LEGACY_PROFILE = Object.freeze({
    schemaVersion: 1,
    profileId: "historical-geometric-median-fraud-proof-v1",
    protocolVersion: "2.9.4-fixed-point-deployment-profile",
    runtimeAggregation: "JavaScript float64 geometric median over actor+Q1+Q2 online tensors",
    proofAggregation: "deterministic uint32 fixed-point geometric median",
    numWorkers: 30,
    iterations: 10,
    blockSize: 16,
    modelTreeDepth: 16,
    workerRootTreeDepth: 5,
    traceTreeDepth: 12,
    jointVector: { actorParameters: 21000, q1OnlineParameters: 20609, q2OnlineParameters: 20609, modelSize: 62218 },
    numBlocks: 3889,
    circuitSourceDirectory: "circuits",
    circuits: {
        initial: { circuit: "geometric_median_initial", contract: "GeometricMedianInitialVerifier" },
        distance: { circuit: "geometric_median_distance", contract: "GeometricMedianDistanceVerifier" },
        inverse: { circuit: "geometric_median_inverse", contract: "GeometricMedianInverseVerifier" },
        coordinate: { circuit: "geometric_median_coordinate", contract: "GeometricMedianCoordinateVerifier" },
    },
});

function loadProfile() {
    const configured = process.env.CHARON_GEOMETRIC_MEDIAN_FRAUD_PROFILE;
    if (!configured) return LEGACY_PROFILE;
    const file = path.resolve(configured);
    const profile = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    const modelSize = Number(profile.jointVector?.modelSize);
    const moduleSum = Number(profile.jointVector?.actorParameters)
        + Number(profile.jointVector?.q1OnlineParameters) + Number(profile.jointVector?.q2OnlineParameters);
    if (!Number.isSafeInteger(modelSize) || moduleSum !== modelSize) throw new Error("Invalid fraud-proof joint-vector profile");
    if (profile.numBlocks !== Math.ceil(modelSize / profile.blockSize)) throw new Error("Invalid fraud-proof block count");
    if (2 ** profile.modelTreeDepth < modelSize || 2 ** profile.traceTreeDepth < profile.numBlocks + 1) {
        throw new Error("Fraud-proof Merkle depth does not cover the configured profile");
    }
    return Object.freeze(profile);
}

const PROFILE = loadProfile();
const NUM_WORKERS = PROFILE.numWorkers;
const MODEL_SIZE = PROFILE.jointVector.modelSize;
const MODEL_TREE_DEPTH = PROFILE.modelTreeDepth;
const WORKER_ROOT_TREE_DEPTH = PROFILE.workerRootTreeDepth;
const ITERATIONS = PROFILE.iterations;
const BLOCK_SIZE = PROFILE.blockSize;
const NUM_BLOCKS = PROFILE.numBlocks;
const TRACE_TREE_DEPTH = PROFILE.traceTreeDepth;
const OFFSET = 2 ** 31;
const WEIGHT_SCALE = 1n << 64n;
const DISTANCE_FLOOR = 100_000_000n;

const DOMAINS = Object.freeze({
    workerValue: 2101n,
    workerRoot: 2102n,
    iterateValue: 2103n,
    distanceTrace: 2104n,
    inverseWeight: 2105n,
    distanceRoot: 2106n,
});

function assertInteger(value, min, max, label) {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
        throw new RangeError(`${label} must be a safe integer in [${min}, ${max}]`);
    }
}

function integerSqrt(value) {
    let n = BigInt(value);
    if (n < 0n) throw new RangeError("integerSqrt requires a non-negative value");
    if (n < 2n) return n;
    let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
    for (;;) {
        const next = (x + n / x) >> 1n;
        if (next >= x) return x;
        x = next;
    }
}

function inverseDistanceWeight(distanceSquared) {
    const distance = integerSqrt(distanceSquared);
    const denominator = distance < DISTANCE_FLOOR ? DISTANCE_FLOOR : distance;
    return { distance, inverseWeight: WEIGHT_SCALE / denominator };
}

function roundedWeightedCoordinate(values, inverseWeights) {
    if (values.length !== NUM_WORKERS || inverseWeights.length !== NUM_WORKERS) {
        throw new TypeError(`Expected ${NUM_WORKERS} values and inverse weights`);
    }
    let numerator = 0n;
    let denominator = 0n;
    for (let worker = 0; worker < NUM_WORKERS; worker += 1) {
        const value = BigInt(values[worker]);
        const weight = BigInt(inverseWeights[worker]);
        if (weight <= 0n) throw new RangeError("Inverse weights must be positive");
        numerator += value * weight;
        denominator += weight;
    }
    return (2n * numerator + denominator) / (2n * denominator);
}

function roundedFedAvg(values) {
    if (values.length !== NUM_WORKERS) throw new TypeError(`Expected ${NUM_WORKERS} values`);
    const sum = values.reduce((total, value) => total + BigInt(value), 0n);
    return (sum + 15n) / 30n;
}

function distanceTrace(workerValues, iterateValues) {
    if (workerValues.length !== MODEL_SIZE || iterateValues.length !== MODEL_SIZE) {
        throw new TypeError(`Distance inputs must each contain ${MODEL_SIZE} coordinates`);
    }
    const states = new Array(NUM_BLOCKS + 1);
    let accumulator = 0n;
    states[0] = accumulator;
    for (let block = 0; block < NUM_BLOCKS; block += 1) {
        const end = Math.min(MODEL_SIZE, (block + 1) * BLOCK_SIZE);
        for (let coordinate = block * BLOCK_SIZE; coordinate < end; coordinate += 1) {
            const delta = BigInt(workerValues[coordinate]) - BigInt(iterateValues[coordinate]);
            accumulator += delta * delta;
        }
        states[block + 1] = accumulator;
    }
    return states;
}

function fixedPointGeometricMedian(workerModels, iterations = ITERATIONS) {
    if (!Array.isArray(workerModels) || workerModels.length !== NUM_WORKERS) {
        throw new TypeError(`Expected ${NUM_WORKERS} worker models`);
    }
    workerModels.forEach((model, worker) => {
        if (!(model instanceof Uint32Array) || model.length !== MODEL_SIZE) {
            throw new TypeError(`Worker ${worker} must be a Uint32Array(${MODEL_SIZE})`);
        }
    });
    assertInteger(iterations, 1, ITERATIONS, "iterations");

    const iterates = [];
    const initial = new Uint32Array(MODEL_SIZE);
    const values = new Array(NUM_WORKERS);
    for (let coordinate = 0; coordinate < MODEL_SIZE; coordinate += 1) {
        for (let worker = 0; worker < NUM_WORKERS; worker += 1) values[worker] = workerModels[worker][coordinate];
        initial[coordinate] = Number(roundedFedAvg(values));
    }
    iterates.push(initial);
    const distanceSquared = [];
    const distances = [];
    const inverseWeights = [];

    for (let iteration = 0; iteration < iterations; iteration += 1) {
        const squared = new Array(NUM_WORKERS);
        const distance = new Array(NUM_WORKERS);
        const inverse = new Array(NUM_WORKERS);
        for (let worker = 0; worker < NUM_WORKERS; worker += 1) {
            const trace = distanceTrace(workerModels[worker], iterates[iteration]);
            squared[worker] = trace[NUM_BLOCKS];
            const result = inverseDistanceWeight(squared[worker]);
            distance[worker] = result.distance;
            inverse[worker] = result.inverseWeight;
        }
        const next = new Uint32Array(MODEL_SIZE);
        for (let coordinate = 0; coordinate < MODEL_SIZE; coordinate += 1) {
            for (let worker = 0; worker < NUM_WORKERS; worker += 1) values[worker] = workerModels[worker][coordinate];
            const rounded = roundedWeightedCoordinate(values, inverse);
            if (rounded < 0n || rounded > 0xffffffffn) throw new RangeError("Geometric median left uint32 range");
            next[coordinate] = Number(rounded);
        }
        distanceSquared.push(squared);
        distances.push(distance);
        inverseWeights.push(inverse);
        iterates.push(next);
    }
    return { workerModels, iterates, distanceSquared, distances, inverseWeights };
}

function makeSeededWorkerModels(seed) {
    const rng = seedrandom(String(seed));
    return Array.from({ length: NUM_WORKERS }, (_, worker) => {
        const model = new Uint32Array(MODEL_SIZE);
        const workerBias = Math.round((worker - (NUM_WORKERS - 1) / 2) * 300);
        for (let coordinate = 0; coordinate < MODEL_SIZE; coordinate += 1) {
            const signed = workerBias + Math.round((rng() - 0.5) * 200000);
            model[coordinate] = OFFSET + signed;
        }
        return model;
    });
}

async function poseidonContext() {
    const poseidon = await buildPoseidon();
    return { hash: (values) => poseidon.F.toObject(poseidon(values.map(BigInt))) };
}

function buildMerkleTree(leaves, depth, hash) {
    const expected = 2 ** depth;
    if (!Array.isArray(leaves) || leaves.length !== expected) {
        throw new TypeError(`Merkle tree depth ${depth} requires ${expected} leaves`);
    }
    const levels = [leaves.map(BigInt)];
    for (let level = 0; level < depth; level += 1) {
        const prior = levels[level];
        const next = new Array(prior.length / 2);
        for (let index = 0; index < prior.length; index += 2) {
            next[index / 2] = hash([prior[index], prior[index + 1]]);
        }
        levels.push(next);
    }
    return { depth, levels, root: levels[depth][0] };
}

function merklePath(tree, index) {
    assertInteger(index, 0, tree.levels[0].length - 1, "Merkle index");
    const elements = [];
    const bits = [];
    let cursor = index;
    for (let level = 0; level < tree.depth; level += 1) {
        elements.push(tree.levels[level][cursor ^ 1]);
        bits.push(cursor & 1);
        cursor >>= 1;
    }
    return { elements, bits };
}

function modelTree(values, proofDomain, leafFactory, hash) {
    const leaves = new Array(2 ** MODEL_TREE_DEPTH);
    for (let coordinate = 0; coordinate < leaves.length; coordinate += 1) {
        const value = coordinate < MODEL_SIZE ? values[coordinate] : 0;
        leaves[coordinate] = leafFactory(coordinate, value);
    }
    return buildMerkleTree(leaves, MODEL_TREE_DEPTH, hash);
}

function traceTree(states, proofDomain, iteration, worker, hash) {
    const leaves = new Array(2 ** TRACE_TREE_DEPTH);
    for (let state = 0; state < leaves.length; state += 1) {
        const value = state <= NUM_BLOCKS ? states[state] : 0n;
        leaves[state] = hash([
            DOMAINS.distanceTrace, proofDomain, BigInt(iteration), BigInt(worker), BigInt(state), value,
        ]);
    }
    return buildMerkleTree(leaves, TRACE_TREE_DEPTH, hash);
}

async function buildFraudProofCommitments(transcript, proofDomain, context = null) {
    const poseidon = context || await poseidonContext();
    const { hash } = poseidon;
    const domain = BigInt(proofDomain);
    const workerTrees = transcript.workerModels.map((model, worker) => modelTree(
        model,
        domain,
        (coordinate, value) => hash([
            DOMAINS.workerValue, domain, BigInt(worker), BigInt(coordinate), BigInt(value),
        ]),
        hash,
    ));
    const workerRootLeaves = workerTrees.map((tree, worker) => hash([
        DOMAINS.workerRoot, domain, BigInt(worker), tree.root,
    ]));
    while (workerRootLeaves.length < 2 ** WORKER_ROOT_TREE_DEPTH) {
        workerRootLeaves.push(hash([DOMAINS.workerRoot, domain, BigInt(workerRootLeaves.length), 0n]));
    }
    const workerRootTree = buildMerkleTree(workerRootLeaves, WORKER_ROOT_TREE_DEPTH, hash);

    const iterateTrees = transcript.iterates.map((iterate, iteration) => modelTree(
        iterate,
        domain,
        (coordinate, value) => hash([
            DOMAINS.iterateValue, domain, BigInt(iteration), BigInt(coordinate), BigInt(value),
        ]),
        hash,
    ));

    const iterationCommitments = [];
    for (let iteration = 0; iteration < transcript.inverseWeights.length; iteration += 1) {
        const traceTrees = [];
        const distanceRootLeaves = [];
        for (let worker = 0; worker < NUM_WORKERS; worker += 1) {
            const states = distanceTrace(transcript.workerModels[worker], transcript.iterates[iteration]);
            const tree = traceTree(states, domain, iteration, worker, hash);
            traceTrees.push(tree);
            distanceRootLeaves.push(hash([
                DOMAINS.distanceRoot, domain, BigInt(iteration), BigInt(worker), tree.root,
            ]));
        }
        while (distanceRootLeaves.length < 32) {
            distanceRootLeaves.push(hash([
                DOMAINS.distanceRoot, domain, BigInt(iteration), BigInt(distanceRootLeaves.length), 0n,
            ]));
        }
        const distanceRootTree = buildMerkleTree(distanceRootLeaves, 5, hash);
        const inverseLeaves = transcript.inverseWeights[iteration].map((weight, worker) => hash([
            DOMAINS.inverseWeight, domain, BigInt(iteration), BigInt(worker), weight,
        ]));
        while (inverseLeaves.length < 32) {
            inverseLeaves.push(hash([
                DOMAINS.inverseWeight, domain, BigInt(iteration), BigInt(inverseLeaves.length), 0n,
            ]));
        }
        const inverseTree = buildMerkleTree(inverseLeaves, 5, hash);
        iterationCommitments.push({ traceTrees, distanceRootTree, inverseTree });
    }

    return {
        proofDomain: domain,
        poseidon,
        transcript,
        workerTrees,
        workerRootTree,
        iterateTrees,
        iterationCommitments,
        digest: crypto.createHash("sha256").update(JSON.stringify({
            proofDomain: domain.toString(),
            workerModelRootsRoot: workerRootTree.root.toString(),
            iterateRoots: iterateTrees.map((tree) => tree.root.toString()),
            distanceTraceRoots: iterationCommitments.map((entry) => entry.distanceRootTree.root.toString()),
            inverseWeightRoots: iterationCommitments.map((entry) => entry.inverseTree.root.toString()),
        })).digest("hex"),
    };
}

const strings = (values) => values.map(String);

function initialWitness(commitments, coordinate) {
    const { transcript, workerTrees, workerRootTree, iterateTrees } = commitments;
    return {
        proofDomain: String(commitments.proofDomain),
        workerModelRootsRoot: String(workerRootTree.root),
        initialIterateRoot: String(iterateTrees[0].root),
        challengedCoordinate: coordinate,
        workerEncodedValues: transcript.workerModels.map((model) => model[coordinate]),
        workerModelPaths: workerTrees.map((tree) => strings(merklePath(tree, coordinate).elements)),
        workerRootPaths: workerTrees.map((_, worker) => strings(merklePath(workerRootTree, worker).elements)),
        initialEncodedValue: transcript.iterates[0][coordinate],
        initialIteratePath: strings(merklePath(iterateTrees[0], coordinate).elements),
    };
}

function distanceWitness(commitments, iteration, worker, block) {
    const { transcript, workerTrees, workerRootTree, iterateTrees } = commitments;
    const entry = commitments.iterationCommitments[iteration];
    const states = entry.traceTrees[worker].levels[0];
    const start = block * BLOCK_SIZE;
    const workerValues = [];
    const iterateValues = [];
    const workerPaths = [];
    const iteratePaths = [];
    for (let slot = 0; slot < BLOCK_SIZE; slot += 1) {
        const coordinate = start + slot;
        workerValues.push(coordinate < MODEL_SIZE ? transcript.workerModels[worker][coordinate] : 0);
        iterateValues.push(coordinate < MODEL_SIZE ? transcript.iterates[iteration][coordinate] : 0);
        workerPaths.push(strings(merklePath(workerTrees[worker], coordinate).elements));
        iteratePaths.push(strings(merklePath(iterateTrees[iteration], coordinate).elements));
    }
    const actualTrace = distanceTrace(transcript.workerModels[worker], transcript.iterates[iteration]);
    return {
        proofDomain: String(commitments.proofDomain),
        workerModelRootsRoot: String(workerRootTree.root),
        previousIterateRoot: String(iterateTrees[iteration].root),
        distanceTraceRootsRoot: String(entry.distanceRootTree.root),
        iteration,
        challengedWorker: worker,
        challengedBlock: block,
        workerEncodedValues: workerValues,
        workerModelPaths: workerPaths,
        workerRootPath: strings(merklePath(workerRootTree, worker).elements),
        previousEncodedValues: iterateValues,
        previousIteratePaths: iteratePaths,
        priorAccumulator: String(actualTrace[block]),
        nextAccumulator: String(actualTrace[block + 1]),
        priorAccumulatorPath: strings(merklePath(entry.traceTrees[worker], block).elements),
        nextAccumulatorPath: strings(merklePath(entry.traceTrees[worker], block + 1).elements),
        distanceTraceRoot: String(entry.traceTrees[worker].root),
        distanceTraceRootPath: strings(merklePath(entry.distanceRootTree, worker).elements),
    };
}

function inverseWitness(commitments, iteration, worker) {
    const entry = commitments.iterationCommitments[iteration];
    const squared = commitments.transcript.distanceSquared[iteration][worker];
    return {
        proofDomain: String(commitments.proofDomain),
        distanceTraceRootsRoot: String(entry.distanceRootTree.root),
        inverseWeightRoot: String(entry.inverseTree.root),
        iteration,
        challengedWorker: worker,
        distanceSquared: String(squared),
        distance: String(commitments.transcript.distances[iteration][worker]),
        inverseWeight: String(commitments.transcript.inverseWeights[iteration][worker]),
        finalAccumulatorPath: strings(merklePath(entry.traceTrees[worker], NUM_BLOCKS).elements),
        distanceTraceRoot: String(entry.traceTrees[worker].root),
        distanceTraceRootPath: strings(merklePath(entry.distanceRootTree, worker).elements),
        inverseWeightPath: strings(merklePath(entry.inverseTree, worker).elements),
    };
}

function coordinateWitness(commitments, iteration, coordinate) {
    const { transcript, workerTrees, workerRootTree, iterateTrees } = commitments;
    const entry = commitments.iterationCommitments[iteration];
    return {
        proofDomain: String(commitments.proofDomain),
        workerModelRootsRoot: String(workerRootTree.root),
        previousIterateRoot: String(iterateTrees[iteration].root),
        nextIterateRoot: String(iterateTrees[iteration + 1].root),
        inverseWeightRoot: String(entry.inverseTree.root),
        iteration,
        challengedCoordinate: coordinate,
        workerEncodedValues: transcript.workerModels.map((model) => model[coordinate]),
        workerModelPaths: workerTrees.map((tree) => strings(merklePath(tree, coordinate).elements)),
        workerRootPaths: workerTrees.map((_, worker) => strings(merklePath(workerRootTree, worker).elements)),
        inverseWeights: transcript.inverseWeights[iteration].map(String),
        inverseWeightPaths: transcript.inverseWeights[iteration].map((_, worker) =>
            strings(merklePath(entry.inverseTree, worker).elements)),
        previousEncodedValue: transcript.iterates[iteration][coordinate],
        previousIteratePath: strings(merklePath(iterateTrees[iteration], coordinate).elements),
        nextEncodedValue: transcript.iterates[iteration + 1][coordinate],
        nextIteratePath: strings(merklePath(iterateTrees[iteration + 1], coordinate).elements),
    };
}

module.exports = {
    BLOCK_SIZE,
    DISTANCE_FLOOR,
    DOMAINS,
    ITERATIONS,
    MODEL_SIZE,
    MODEL_TREE_DEPTH,
    NUM_BLOCKS,
    NUM_WORKERS,
    OFFSET,
    PROFILE,
    TRACE_TREE_DEPTH,
    WEIGHT_SCALE,
    buildFraudProofCommitments,
    buildMerkleTree,
    coordinateWitness,
    distanceTrace,
    distanceWitness,
    fixedPointGeometricMedian,
    initialWitness,
    integerSqrt,
    inverseDistanceWeight,
    inverseWitness,
    makeSeededWorkerModels,
    merklePath,
    poseidonContext,
    roundedFedAvg,
    roundedWeightedCoordinate,
};
