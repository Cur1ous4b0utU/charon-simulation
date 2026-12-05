pragma circom 2.0.0;

include "geometric_median_common.circom";

/* Proves one rounded fixed-point Weiszfeld coordinate update. */
template GeometricMedianCoordinateTransition() {
    var NUM_WORKERS = 30;
    var MODEL_SIZE = 62218;
    var MODEL_TREE_DEPTH = 16;
    var WORKER_ROOT_TREE_DEPTH = 5;
    var INVERSE_TREE_DEPTH = 5;
    var WORKER_VALUE_DOMAIN = 2101;
    var WORKER_ROOT_DOMAIN = 2102;
    var ITERATE_VALUE_DOMAIN = 2103;
    var INVERSE_WEIGHT_DOMAIN = 2105;

    signal input proofDomain;
    signal input workerModelRootsRoot;
    signal input previousIterateRoot;
    signal input nextIterateRoot;
    signal input inverseWeightRoot;
    signal input iteration;
    signal input challengedCoordinate;

    signal input workerEncodedValues[NUM_WORKERS];
    signal input workerModelPaths[NUM_WORKERS][MODEL_TREE_DEPTH];
    signal input workerRootPaths[NUM_WORKERS][WORKER_ROOT_TREE_DEPTH];
    signal input inverseWeights[NUM_WORKERS];
    signal input inverseWeightPaths[NUM_WORKERS][INVERSE_TREE_DEPTH];
    signal input previousEncodedValue;
    signal input previousIteratePath[MODEL_TREE_DEPTH];
    signal input nextEncodedValue;
    signal input nextIteratePath[MODEL_TREE_DEPTH];

    component iterationBits = Num2Bits(4);
    iterationBits.in <== iteration;
    component iterationRange = LessThan(4);
    iterationRange.in[0] <== iteration;
    iterationRange.in[1] <== 10;
    iterationRange.out === 1;
    component coordinateBits = Num2Bits(MODEL_TREE_DEPTH);
    coordinateBits.in <== challengedCoordinate;
    component coordinateRange = LessThan(MODEL_TREE_DEPTH);
    coordinateRange.in[0] <== challengedCoordinate;
    coordinateRange.in[1] <== MODEL_SIZE;
    coordinateRange.out === 1;

    component workerLeaves[NUM_WORKERS];
    component workerPaths[NUM_WORKERS];
    component workerRootLeaves[NUM_WORKERS];
    component workerOuterPaths[NUM_WORKERS];
    component inverseLeaves[NUM_WORKERS];
    component inversePaths[NUM_WORKERS];
    component workerValueBits[NUM_WORKERS];
    component inverseBits[NUM_WORKERS];
    component inverseNonZero[NUM_WORKERS];
    signal weightedNumerator[NUM_WORKERS + 1];
    signal denominator[NUM_WORKERS + 1];
    weightedNumerator[0] <== 0;
    denominator[0] <== 0;

    for (var worker = 0; worker < NUM_WORKERS; worker++) {
        workerValueBits[worker] = Num2Bits(32);
        workerValueBits[worker].in <== workerEncodedValues[worker];
        inverseBits[worker] = Num2Bits(65);
        inverseBits[worker].in <== inverseWeights[worker];
        inverseNonZero[worker] = IsZero();
        inverseNonZero[worker].in <== inverseWeights[worker];
        inverseNonZero[worker].out === 0;

        workerLeaves[worker] = Poseidon(5);
        workerLeaves[worker].inputs[0] <== WORKER_VALUE_DOMAIN;
        workerLeaves[worker].inputs[1] <== proofDomain;
        workerLeaves[worker].inputs[2] <== worker;
        workerLeaves[worker].inputs[3] <== challengedCoordinate;
        workerLeaves[worker].inputs[4] <== workerEncodedValues[worker];
        workerPaths[worker] = GeometricMedianMerklePath(MODEL_TREE_DEPTH);
        workerPaths[worker].leaf <== workerLeaves[worker].out;
        for (var level = 0; level < MODEL_TREE_DEPTH; level++) {
            workerPaths[worker].pathElements[level] <== workerModelPaths[worker][level];
            workerPaths[worker].pathBits[level] <== coordinateBits.out[level];
        }

        workerRootLeaves[worker] = Poseidon(4);
        workerRootLeaves[worker].inputs[0] <== WORKER_ROOT_DOMAIN;
        workerRootLeaves[worker].inputs[1] <== proofDomain;
        workerRootLeaves[worker].inputs[2] <== worker;
        workerRootLeaves[worker].inputs[3] <== workerPaths[worker].root;
        workerOuterPaths[worker] = GeometricMedianMerklePath(WORKER_ROOT_TREE_DEPTH);
        workerOuterPaths[worker].leaf <== workerRootLeaves[worker].out;
        for (var outer = 0; outer < WORKER_ROOT_TREE_DEPTH; outer++) {
            workerOuterPaths[worker].pathElements[outer] <== workerRootPaths[worker][outer];
            workerOuterPaths[worker].pathBits[outer] <== (worker \ (1 << outer)) % 2;
        }
        workerOuterPaths[worker].root === workerModelRootsRoot;

        inverseLeaves[worker] = Poseidon(5);
        inverseLeaves[worker].inputs[0] <== INVERSE_WEIGHT_DOMAIN;
        inverseLeaves[worker].inputs[1] <== proofDomain;
        inverseLeaves[worker].inputs[2] <== iteration;
        inverseLeaves[worker].inputs[3] <== worker;
        inverseLeaves[worker].inputs[4] <== inverseWeights[worker];
        inversePaths[worker] = GeometricMedianMerklePath(INVERSE_TREE_DEPTH);
        inversePaths[worker].leaf <== inverseLeaves[worker].out;
        for (var inverseLevel = 0; inverseLevel < INVERSE_TREE_DEPTH; inverseLevel++) {
            inversePaths[worker].pathElements[inverseLevel] <== inverseWeightPaths[worker][inverseLevel];
            inversePaths[worker].pathBits[inverseLevel] <== (worker \ (1 << inverseLevel)) % 2;
        }
        inversePaths[worker].root === inverseWeightRoot;

        weightedNumerator[worker + 1] <== weightedNumerator[worker]
            + inverseWeights[worker] * workerEncodedValues[worker];
        denominator[worker + 1] <== denominator[worker] + inverseWeights[worker];
    }

    component previousBits = Num2Bits(32);
    previousBits.in <== previousEncodedValue;
    component nextBits = Num2Bits(32);
    nextBits.in <== nextEncodedValue;
    component previousLeaf = Poseidon(5);
    previousLeaf.inputs[0] <== ITERATE_VALUE_DOMAIN;
    previousLeaf.inputs[1] <== proofDomain;
    previousLeaf.inputs[2] <== iteration;
    previousLeaf.inputs[3] <== challengedCoordinate;
    previousLeaf.inputs[4] <== previousEncodedValue;
    component previousPath = GeometricMedianMerklePath(MODEL_TREE_DEPTH);
    previousPath.leaf <== previousLeaf.out;
    component nextLeaf = Poseidon(5);
    nextLeaf.inputs[0] <== ITERATE_VALUE_DOMAIN;
    nextLeaf.inputs[1] <== proofDomain;
    nextLeaf.inputs[2] <== iteration + 1;
    nextLeaf.inputs[3] <== challengedCoordinate;
    nextLeaf.inputs[4] <== nextEncodedValue;
    component nextPath = GeometricMedianMerklePath(MODEL_TREE_DEPTH);
    nextPath.leaf <== nextLeaf.out;
    for (var level = 0; level < MODEL_TREE_DEPTH; level++) {
        previousPath.pathElements[level] <== previousIteratePath[level];
        previousPath.pathBits[level] <== coordinateBits.out[level];
        nextPath.pathElements[level] <== nextIteratePath[level];
        nextPath.pathBits[level] <== coordinateBits.out[level];
    }
    previousPath.root === previousIterateRoot;
    nextPath.root === nextIterateRoot;

    signal roundingTarget;
    signal roundingDivisor;
    signal remainder;
    roundingTarget <== 2 * weightedNumerator[NUM_WORKERS] + denominator[NUM_WORKERS];
    roundingDivisor <== 2 * denominator[NUM_WORKERS];
    remainder <== roundingTarget - nextEncodedValue * roundingDivisor;
    component remainderBits = Num2Bits(110);
    remainderBits.in <== remainder;
    component divisorBits = Num2Bits(110);
    divisorBits.in <== roundingDivisor;
    component remainderBound = LessThan(110);
    remainderBound.in[0] <== remainder;
    remainderBound.in[1] <== roundingDivisor;
    remainderBound.out === 1;
}

component main { public [proofDomain, workerModelRootsRoot, previousIterateRoot,
    nextIterateRoot, inverseWeightRoot, iteration, challengedCoordinate] }
    = GeometricMedianCoordinateTransition();
