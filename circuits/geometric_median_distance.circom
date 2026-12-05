pragma circom 2.0.0;

include "geometric_median_common.circom";

/*
 * Optimistic geometric-median distance-trace transition.
 *
 * The deployment representation quantizes every signed SAC parameter to a
 * uint32 by adding 2^31. Distances are unaffected by that common offset.
 * A challenge opens one 16-coordinate block and proves the exact transition
 * of the squared-distance prefix accumulator for one worker and one of the
 * ten fixed Weiszfeld iterations.
 */
template GeometricMedianDistanceTransition() {
    var MODEL_SIZE = 62218;
    var MODEL_TREE_DEPTH = 16;
    var WORKER_ROOT_TREE_DEPTH = 5;
    var BLOCK_SIZE = 16;
    var NUM_BLOCKS = 3889;
    var TRACE_TREE_DEPTH = 12;
    var DISTANCE_ROOT_TREE_DEPTH = 5;
    var WORKER_VALUE_DOMAIN = 2101;
    var WORKER_ROOT_DOMAIN = 2102;
    var ITERATE_VALUE_DOMAIN = 2103;
    var DISTANCE_TRACE_DOMAIN = 2104;
    var DISTANCE_ROOT_DOMAIN = 2106;

    signal input proofDomain;
    signal input workerModelRootsRoot;
    signal input previousIterateRoot;
    signal input distanceTraceRootsRoot;
    signal input iteration;
    signal input challengedWorker;
    signal input challengedBlock;

    signal input workerEncodedValues[BLOCK_SIZE];
    signal input workerModelPaths[BLOCK_SIZE][MODEL_TREE_DEPTH];
    signal input workerRootPath[WORKER_ROOT_TREE_DEPTH];
    signal input previousEncodedValues[BLOCK_SIZE];
    signal input previousIteratePaths[BLOCK_SIZE][MODEL_TREE_DEPTH];
    signal input priorAccumulator;
    signal input nextAccumulator;
    signal input priorAccumulatorPath[TRACE_TREE_DEPTH];
    signal input nextAccumulatorPath[TRACE_TREE_DEPTH];
    signal input distanceTraceRoot;
    signal input distanceTraceRootPath[DISTANCE_ROOT_TREE_DEPTH];

    component bounds = GeometricMedianIterationAndWorkerBounds();
    bounds.iteration <== iteration;
    bounds.worker <== challengedWorker;

    component blockBits = Num2Bits(12);
    blockBits.in <== challengedBlock;
    component blockRange = LessThan(12);
    blockRange.in[0] <== challengedBlock;
    blockRange.in[1] <== NUM_BLOCKS;
    blockRange.out === 1;

    component priorBits = Num2Bits(96);
    priorBits.in <== priorAccumulator;
    component nextBits = Num2Bits(96);
    nextBits.in <== nextAccumulator;

    component workerLeaves[BLOCK_SIZE];
    component workerPaths[BLOCK_SIZE];
    component previousLeaves[BLOCK_SIZE];
    component previousPaths[BLOCK_SIZE];
    component coordinateBits[BLOCK_SIZE];
    component coordinateActive[BLOCK_SIZE];
    component workerValueBits[BLOCK_SIZE];
    component previousValueBits[BLOCK_SIZE];
    signal coordinate[BLOCK_SIZE];
    signal squaredDelta[BLOCK_SIZE];
    signal contribution[BLOCK_SIZE];
    signal accumulator[BLOCK_SIZE + 1];

    // This is the anchor of the prefix-reduction trace.  Without it a
    // proposer could add the same non-zero offset to every committed prefix
    // state: every local block transition would still verify but the terminal
    // value used by the inverse-weight circuit would not be the L2 sum.
    // For all non-zero blocks this product is vacuous; for block zero it
    // forces S[i,0] = 0.
    component firstBlock = IsZero();
    firstBlock.in <== challengedBlock;
    priorAccumulator * firstBlock.out === 0;
    accumulator[0] <== priorAccumulator;

    for (var slot = 0; slot < BLOCK_SIZE; slot++) {
        coordinate[slot] <== challengedBlock * BLOCK_SIZE + slot;
        coordinateBits[slot] = Num2Bits(MODEL_TREE_DEPTH);
        coordinateBits[slot].in <== coordinate[slot];
        coordinateActive[slot] = LessThan(17);
        coordinateActive[slot].in[0] <== coordinate[slot];
        coordinateActive[slot].in[1] <== MODEL_SIZE;

        workerValueBits[slot] = Num2Bits(32);
        workerValueBits[slot].in <== workerEncodedValues[slot];
        previousValueBits[slot] = Num2Bits(32);
        previousValueBits[slot].in <== previousEncodedValues[slot];

        workerLeaves[slot] = Poseidon(5);
        workerLeaves[slot].inputs[0] <== WORKER_VALUE_DOMAIN;
        workerLeaves[slot].inputs[1] <== proofDomain;
        workerLeaves[slot].inputs[2] <== challengedWorker;
        workerLeaves[slot].inputs[3] <== coordinate[slot];
        workerLeaves[slot].inputs[4] <== workerEncodedValues[slot];
        workerPaths[slot] = GeometricMedianMerklePath(MODEL_TREE_DEPTH);
        workerPaths[slot].leaf <== workerLeaves[slot].out;

        previousLeaves[slot] = Poseidon(5);
        previousLeaves[slot].inputs[0] <== ITERATE_VALUE_DOMAIN;
        previousLeaves[slot].inputs[1] <== proofDomain;
        previousLeaves[slot].inputs[2] <== iteration;
        previousLeaves[slot].inputs[3] <== coordinate[slot];
        previousLeaves[slot].inputs[4] <== previousEncodedValues[slot];
        previousPaths[slot] = GeometricMedianMerklePath(MODEL_TREE_DEPTH);
        previousPaths[slot].leaf <== previousLeaves[slot].out;

        for (var level = 0; level < MODEL_TREE_DEPTH; level++) {
            workerPaths[slot].pathElements[level] <== workerModelPaths[slot][level];
            workerPaths[slot].pathBits[level] <== coordinateBits[slot].out[level];
            previousPaths[slot].pathElements[level] <== previousIteratePaths[slot][level];
            previousPaths[slot].pathBits[level] <== coordinateBits[slot].out[level];
        }
        workerPaths[slot].root === workerPaths[0].root;
        previousPaths[slot].root === previousIterateRoot;
        squaredDelta[slot] <== (workerEncodedValues[slot] - previousEncodedValues[slot])
            * (workerEncodedValues[slot] - previousEncodedValues[slot]);
        contribution[slot] <== coordinateActive[slot].out * squaredDelta[slot];
        accumulator[slot + 1] <== accumulator[slot] + contribution[slot];
    }
    accumulator[BLOCK_SIZE] === nextAccumulator;

    component workerRootLeaf = Poseidon(4);
    workerRootLeaf.inputs[0] <== WORKER_ROOT_DOMAIN;
    workerRootLeaf.inputs[1] <== proofDomain;
    workerRootLeaf.inputs[2] <== challengedWorker;
    workerRootLeaf.inputs[3] <== workerPaths[0].root;
    component workerOuterPath = GeometricMedianMerklePath(WORKER_ROOT_TREE_DEPTH);
    workerOuterPath.leaf <== workerRootLeaf.out;
    for (var level = 0; level < WORKER_ROOT_TREE_DEPTH; level++) {
        workerOuterPath.pathElements[level] <== workerRootPath[level];
        workerOuterPath.pathBits[level] <== bounds.workerBits[level];
    }
    workerOuterPath.root === workerModelRootsRoot;

    component priorLeaf = Poseidon(6);
    priorLeaf.inputs[0] <== DISTANCE_TRACE_DOMAIN;
    priorLeaf.inputs[1] <== proofDomain;
    priorLeaf.inputs[2] <== iteration;
    priorLeaf.inputs[3] <== challengedWorker;
    priorLeaf.inputs[4] <== challengedBlock;
    priorLeaf.inputs[5] <== priorAccumulator;
    component priorPath = GeometricMedianMerklePath(TRACE_TREE_DEPTH);
    priorPath.leaf <== priorLeaf.out;
    for (var level = 0; level < TRACE_TREE_DEPTH; level++) {
        priorPath.pathElements[level] <== priorAccumulatorPath[level];
        priorPath.pathBits[level] <== blockBits.out[level];
    }
    priorPath.root === distanceTraceRoot;

    signal nextStateIndex;
    nextStateIndex <== challengedBlock + 1;
    component nextStateBits = Num2Bits(TRACE_TREE_DEPTH);
    nextStateBits.in <== nextStateIndex;
    component nextLeaf = Poseidon(6);
    nextLeaf.inputs[0] <== DISTANCE_TRACE_DOMAIN;
    nextLeaf.inputs[1] <== proofDomain;
    nextLeaf.inputs[2] <== iteration;
    nextLeaf.inputs[3] <== challengedWorker;
    nextLeaf.inputs[4] <== nextStateIndex;
    nextLeaf.inputs[5] <== nextAccumulator;
    component nextPath = GeometricMedianMerklePath(TRACE_TREE_DEPTH);
    nextPath.leaf <== nextLeaf.out;
    for (var level = 0; level < TRACE_TREE_DEPTH; level++) {
        nextPath.pathElements[level] <== nextAccumulatorPath[level];
        nextPath.pathBits[level] <== nextStateBits.out[level];
    }
    nextPath.root === distanceTraceRoot;

    component traceRootLeaf = Poseidon(5);
    traceRootLeaf.inputs[0] <== DISTANCE_ROOT_DOMAIN;
    traceRootLeaf.inputs[1] <== proofDomain;
    traceRootLeaf.inputs[2] <== iteration;
    traceRootLeaf.inputs[3] <== challengedWorker;
    traceRootLeaf.inputs[4] <== distanceTraceRoot;
    component traceRootOuterPath = GeometricMedianMerklePath(DISTANCE_ROOT_TREE_DEPTH);
    traceRootOuterPath.leaf <== traceRootLeaf.out;
    for (var level = 0; level < DISTANCE_ROOT_TREE_DEPTH; level++) {
        traceRootOuterPath.pathElements[level] <== distanceTraceRootPath[level];
        traceRootOuterPath.pathBits[level] <== bounds.workerBits[level];
    }
    traceRootOuterPath.root === distanceTraceRootsRoot;
}

component main { public [proofDomain, workerModelRootsRoot, previousIterateRoot,
    distanceTraceRootsRoot, iteration, challengedWorker, challengedBlock] }
    = GeometricMedianDistanceTransition();
