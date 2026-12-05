pragma circom 2.0.0;

include "geometric_median_common.circom";

/*
 * Proves one coordinate of the deterministic initialization used by the
 * fixed-point deployment profile: round-half-up FedAvg over 30 workers.
 */
template GeometricMedianInitialCoordinate() {
    var NUM_WORKERS = 30;
    var MODEL_SIZE = 62218;
    var MODEL_TREE_DEPTH = 16;
    var WORKER_ROOT_TREE_DEPTH = 5;
    var WORKER_VALUE_DOMAIN = 2101;
    var WORKER_ROOT_DOMAIN = 2102;
    var ITERATE_VALUE_DOMAIN = 2103;

    signal input proofDomain;
    signal input workerModelRootsRoot;
    signal input initialIterateRoot;
    signal input challengedCoordinate;

    signal input workerEncodedValues[NUM_WORKERS];
    signal input workerModelPaths[NUM_WORKERS][MODEL_TREE_DEPTH];
    signal input workerRootPaths[NUM_WORKERS][WORKER_ROOT_TREE_DEPTH];
    signal input initialEncodedValue;
    signal input initialIteratePath[MODEL_TREE_DEPTH];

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
    component workerValueBits[NUM_WORKERS];
    signal sum[NUM_WORKERS + 1];
    sum[0] <== 0;
    for (var worker = 0; worker < NUM_WORKERS; worker++) {
        workerValueBits[worker] = Num2Bits(32);
        workerValueBits[worker].in <== workerEncodedValues[worker];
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
        sum[worker + 1] <== sum[worker] + workerEncodedValues[worker];
    }

    component initialValueBits = Num2Bits(32);
    initialValueBits.in <== initialEncodedValue;
    signal roundedTarget;
    signal remainder;
    roundedTarget <== sum[NUM_WORKERS] + 15;
    remainder <== roundedTarget - initialEncodedValue * NUM_WORKERS;
    component remainderBits = Num2Bits(6);
    remainderBits.in <== remainder;
    component remainderBound = LessThan(6);
    remainderBound.in[0] <== remainder;
    remainderBound.in[1] <== NUM_WORKERS;
    remainderBound.out === 1;

    component initialLeaf = Poseidon(5);
    initialLeaf.inputs[0] <== ITERATE_VALUE_DOMAIN;
    initialLeaf.inputs[1] <== proofDomain;
    initialLeaf.inputs[2] <== 0;
    initialLeaf.inputs[3] <== challengedCoordinate;
    initialLeaf.inputs[4] <== initialEncodedValue;
    component initialPath = GeometricMedianMerklePath(MODEL_TREE_DEPTH);
    initialPath.leaf <== initialLeaf.out;
    for (var level = 0; level < MODEL_TREE_DEPTH; level++) {
        initialPath.pathElements[level] <== initialIteratePath[level];
        initialPath.pathBits[level] <== coordinateBits.out[level];
    }
    initialPath.root === initialIterateRoot;
}

component main { public [proofDomain, workerModelRootsRoot, initialIterateRoot,
    challengedCoordinate] } = GeometricMedianInitialCoordinate();
