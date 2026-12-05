pragma circom 2.0.0;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/gates.circom";
include "circomlib/circuits/poseidon.circom";

/*
 * Charon robust aggregation fraud-proof circuit.
 *
 * The proposal commits to:
 *   - 30 worker DQN model roots, collected under workerModelRootsRoot;
 *   - the coordinate-wise-median global DQN model under globalModelRoot;
 *   - all 30 x 5 worker MAUT vectors under workerMautCommitment.
 *
 * A challenge selects one of the 5,509 Protocol V2 DQN coordinates. The proof opens that
 * coordinate for every worker and for the global model, proves the even-sample
 * coordinate median exactly as lowerMiddle + upperMiddle (twice the median),
 * and proves all five normalized MAUT weights in the same proof.
 *
 * The construction is an optimistic fraud proof: every incorrect committed
 * DQN coordinate is challengeable without placing the entire model in one
 * circuit. Data availability of the committed updates remains a protocol
 * precondition for an honest challenger.
 */

template CompareSwap(BITS) {
    signal input left;
    signal input right;
    signal output low;
    signal output high;

    component less = LessThan(BITS);
    less.in[0] <== left;
    less.in[1] <== right;

    low <== right + less.out * (left - right);
    high <== left + less.out * (right - left);
}

/*
 * Odd-even transposition is a fixed sorting network. It has deterministic
 * topology, handles duplicate values, and avoids witness-selected branches.
 */
template OddEvenSort(N, BITS) {
    signal input values[N];
    signal output sorted[N];
    signal layers[N + 1][N];

    component valueBits[N];
    for (var i = 0; i < N; i++) {
        valueBits[i] = Num2Bits(BITS);
        valueBits[i].in <== values[i];
        layers[0][i] <== values[i];
    }

    component evenComparators[N \ 2][N \ 2];
    component oddComparators[N \ 2][(N \ 2) - 1];

    for (var phase = 0; phase < N; phase++) {
        if ((phase % 2) == 0) {
            var evenPhase = phase \ 2;
            for (var pair = 0; pair < (N \ 2); pair++) {
                var evenLeft = pair * 2;
                evenComparators[evenPhase][pair] = CompareSwap(BITS);
                evenComparators[evenPhase][pair].left <== layers[phase][evenLeft];
                evenComparators[evenPhase][pair].right <== layers[phase][evenLeft + 1];
                layers[phase + 1][evenLeft] <== evenComparators[evenPhase][pair].low;
                layers[phase + 1][evenLeft + 1] <== evenComparators[evenPhase][pair].high;
            }
        } else {
            var oddPhase = phase \ 2;
            layers[phase + 1][0] <== layers[phase][0];
            layers[phase + 1][N - 1] <== layers[phase][N - 1];
            for (var pair = 0; pair < (N \ 2) - 1; pair++) {
                var oddLeft = 1 + pair * 2;
                oddComparators[oddPhase][pair] = CompareSwap(BITS);
                oddComparators[oddPhase][pair].left <== layers[phase][oddLeft];
                oddComparators[oddPhase][pair].right <== layers[phase][oddLeft + 1];
                layers[phase + 1][oddLeft] <== oddComparators[oddPhase][pair].low;
                layers[phase + 1][oddLeft + 1] <== oddComparators[oddPhase][pair].high;
            }
        }
    }

    for (var i = 0; i < N; i++) {
        sorted[i] <== layers[N][i];
    }
}

template MerklePath(DEPTH) {
    signal input leaf;
    signal input pathElements[DEPTH];
    signal input pathBits[DEPTH];
    signal output root;

    signal state[DEPTH + 1];
    signal left[DEPTH];
    signal right[DEPTH];
    component hashes[DEPTH];

    state[0] <== leaf;
    for (var level = 0; level < DEPTH; level++) {
        pathBits[level] * (pathBits[level] - 1) === 0;
        left[level] <== state[level] + pathBits[level] * (pathElements[level] - state[level]);
        right[level] <== pathElements[level] + pathBits[level] * (state[level] - pathElements[level]);
        hashes[level] = Poseidon(2);
        hashes[level].inputs[0] <== left[level];
        hashes[level].inputs[1] <== right[level];
        state[level + 1] <== hashes[level].out;
    }
    root <== state[DEPTH];
}

template RobustAggregationFraudProof() {
    var NUM_WORKERS = 30;
    var MODEL_SIZE = 5509;
    var MODEL_TREE_DEPTH = 13;
    var WORKER_ROOT_TREE_DEPTH = 5;
    var NUM_MAUT = 5;

    var WORKER_VALUE_DOMAIN = 1001;
    var WORKER_ROOT_DOMAIN = 1002;
    var GLOBAL_VALUE_DOMAIN = 1003;
    var MAUT_DOMAIN = 1004;

    /*
     * Public proposal binding. proofDomain is computed by the registry from
     * chain id, contract, proposer, and proposal id before roots are accepted.
     */
    signal input proofDomain;
    signal input workerModelRootsRoot;
    signal input globalModelRoot;
    signal input workerMautCommitment;
    signal input challengedCoordinate;
    signal input proposedMautWeights[NUM_MAUT];

    // Private DQN coordinate openings.
    signal input workerCoordinateValues[NUM_WORKERS];
    signal input workerModelPaths[NUM_WORKERS][MODEL_TREE_DEPTH];
    signal input workerRootPaths[NUM_WORKERS][WORKER_ROOT_TREE_DEPTH];
    signal input globalCoordinateTwice;
    signal input globalModelPath[MODEL_TREE_DEPTH];

    // Private worker MAUT vectors, quantized to basis points (0..10,000).
    signal input workerMautWeights[NUM_WORKERS][NUM_MAUT];

    component coordinateBits = Num2Bits(MODEL_TREE_DEPTH);
    coordinateBits.in <== challengedCoordinate;
    component coordinateInRange = LessThan(MODEL_TREE_DEPTH);
    coordinateInRange.in[0] <== challengedCoordinate;
    coordinateInRange.in[1] <== MODEL_SIZE;
    coordinateInRange.out === 1;

    // Prove every worker coordinate against its model root and the outer root.
    component workerLeaves[NUM_WORKERS];
    component workerInnerPaths[NUM_WORKERS];
    component workerRootLeaves[NUM_WORKERS];
    component workerOuterPaths[NUM_WORKERS];

    for (var worker = 0; worker < NUM_WORKERS; worker++) {
        workerLeaves[worker] = Poseidon(5);
        workerLeaves[worker].inputs[0] <== WORKER_VALUE_DOMAIN;
        workerLeaves[worker].inputs[1] <== proofDomain;
        workerLeaves[worker].inputs[2] <== worker;
        workerLeaves[worker].inputs[3] <== challengedCoordinate;
        workerLeaves[worker].inputs[4] <== workerCoordinateValues[worker];

        workerInnerPaths[worker] = MerklePath(MODEL_TREE_DEPTH);
        workerInnerPaths[worker].leaf <== workerLeaves[worker].out;
        for (var level = 0; level < MODEL_TREE_DEPTH; level++) {
            workerInnerPaths[worker].pathElements[level] <== workerModelPaths[worker][level];
            workerInnerPaths[worker].pathBits[level] <== coordinateBits.out[level];
        }

        workerRootLeaves[worker] = Poseidon(4);
        workerRootLeaves[worker].inputs[0] <== WORKER_ROOT_DOMAIN;
        workerRootLeaves[worker].inputs[1] <== proofDomain;
        workerRootLeaves[worker].inputs[2] <== worker;
        workerRootLeaves[worker].inputs[3] <== workerInnerPaths[worker].root;

        workerOuterPaths[worker] = MerklePath(WORKER_ROOT_TREE_DEPTH);
        workerOuterPaths[worker].leaf <== workerRootLeaves[worker].out;
        for (var outerLevel = 0; outerLevel < WORKER_ROOT_TREE_DEPTH; outerLevel++) {
            workerOuterPaths[worker].pathElements[outerLevel] <== workerRootPaths[worker][outerLevel];
            workerOuterPaths[worker].pathBits[outerLevel] <== (worker \ (1 << outerLevel)) % 2;
        }
        workerOuterPaths[worker].root === workerModelRootsRoot;
    }

    // Prove that the committed global coordinate is the exact even-sample median.
    component modelSort = OddEvenSort(NUM_WORKERS, 32);
    for (var worker = 0; worker < NUM_WORKERS; worker++) {
        modelSort.values[worker] <== workerCoordinateValues[worker];
    }
    globalCoordinateTwice === modelSort.sorted[14] + modelSort.sorted[15];
    component globalTwiceBits = Num2Bits(33);
    globalTwiceBits.in <== globalCoordinateTwice;

    component globalLeaf = Poseidon(4);
    globalLeaf.inputs[0] <== GLOBAL_VALUE_DOMAIN;
    globalLeaf.inputs[1] <== proofDomain;
    globalLeaf.inputs[2] <== challengedCoordinate;
    globalLeaf.inputs[3] <== globalCoordinateTwice;

    component globalPath = MerklePath(MODEL_TREE_DEPTH);
    globalPath.leaf <== globalLeaf.out;
    for (var level = 0; level < MODEL_TREE_DEPTH; level++) {
        globalPath.pathElements[level] <== globalModelPath[level];
        globalPath.pathBits[level] <== coordinateBits.out[level];
    }
    globalPath.root === globalModelRoot;

    // Bind all 150 worker MAUT inputs to the proposal.
    signal mautCommitmentState[NUM_WORKERS * NUM_MAUT + 1];
    component mautSeed = Poseidon(2);
    mautSeed.inputs[0] <== MAUT_DOMAIN;
    mautSeed.inputs[1] <== proofDomain;
    mautCommitmentState[0] <== mautSeed.out;

    component mautCommitmentHashes[NUM_WORKERS * NUM_MAUT];
    for (var worker = 0; worker < NUM_WORKERS; worker++) {
        for (var objective = 0; objective < NUM_MAUT; objective++) {
            var flatIndex = worker * NUM_MAUT + objective;
            mautCommitmentHashes[flatIndex] = Poseidon(2);
            mautCommitmentHashes[flatIndex].inputs[0] <== mautCommitmentState[flatIndex];
            mautCommitmentHashes[flatIndex].inputs[1] <== workerMautWeights[worker][objective];
            mautCommitmentState[flatIndex + 1] <== mautCommitmentHashes[flatIndex].out;
        }
    }
    mautCommitmentState[NUM_WORKERS * NUM_MAUT] === workerMautCommitment;

    // Coordinate median for all five MAUT objectives.
    component mautSorts[NUM_MAUT];
    signal medianTwice[NUM_MAUT];
    signal medianSumTwice;
    var medianAccumulator = 0;
    for (var objective = 0; objective < NUM_MAUT; objective++) {
        mautSorts[objective] = OddEvenSort(NUM_WORKERS, 14);
        for (var worker = 0; worker < NUM_WORKERS; worker++) {
            mautSorts[objective].values[worker] <== workerMautWeights[worker][objective];
        }
        medianTwice[objective] <== mautSorts[objective].sorted[14] + mautSorts[objective].sorted[15];
        medianAccumulator += medianTwice[objective];
    }
    medianSumTwice <== medianAccumulator;

    component nonZeroMedianSum = IsZero();
    nonZeroMedianSum.in <== medianSumTwice;
    nonZeroMedianSum.out === 0;

    /*
     * Match Math.round((median / sum) * 100) for non-negative values:
     * floor((2 * medianTwice * 100 + medianSumTwice) /
     *       (2 * medianSumTwice)).
     */
    signal divisor;
    divisor <== 2 * medianSumTwice;
    signal rounded[NUM_MAUT];
    signal divisionTarget[NUM_MAUT];
    signal remainder[NUM_MAUT];
    component remainderBounds[NUM_MAUT];
    component roundedBits[NUM_MAUT];
    var roundedAccumulator = 0;

    for (var objective = 0; objective < NUM_MAUT; objective++) {
        divisionTarget[objective] <== 200 * medianTwice[objective] + medianSumTwice;
        rounded[objective] <-- divisionTarget[objective] \ divisor;
        remainder[objective] <== divisionTarget[objective] - rounded[objective] * divisor;
        remainderBounds[objective] = LessThan(32);
        remainderBounds[objective].in[0] <== remainder[objective];
        remainderBounds[objective].in[1] <== divisor;
        remainderBounds[objective].out === 1;
        roundedBits[objective] = Num2Bits(8);
        roundedBits[objective].in <== rounded[objective];
        roundedAccumulator += rounded[objective];
    }

    signal roundedTotal;
    roundedTotal <== roundedAccumulator;
    component firstAdjustmentNonNegative = LessEqThan(9);
    firstAdjustmentNonNegative.in[0] <== roundedTotal;
    firstAdjustmentNonNegative.in[1] <== rounded[0] + 100;
    firstAdjustmentNonNegative.out === 1;

    proposedMautWeights[0] === rounded[0] + 100 - roundedTotal;
    for (var objective = 1; objective < NUM_MAUT; objective++) {
        proposedMautWeights[objective] === rounded[objective];
    }

    component proposedBounds[NUM_MAUT];
    var proposedTotal = 0;
    for (var objective = 0; objective < NUM_MAUT; objective++) {
        proposedBounds[objective] = LessEqThan(8);
        proposedBounds[objective].in[0] <== proposedMautWeights[objective];
        proposedBounds[objective].in[1] <== 100;
        proposedBounds[objective].out === 1;
        proposedTotal += proposedMautWeights[objective];
    }
    proposedTotal === 100;
}

component main {
    public [
        proofDomain,
        workerModelRootsRoot,
        globalModelRoot,
        workerMautCommitment,
        challengedCoordinate,
        proposedMautWeights
    ]
} = RobustAggregationFraudProof();
