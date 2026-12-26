pragma circom 2.0.0;

include "geometric_median_common.circom";

template GeometricMedianInverseWeight() {
    var NUM_BLOCKS = 3889;
    var TRACE_TREE_DEPTH = 12;
    var INVERSE_TREE_DEPTH = 5;
    var DISTANCE_ROOT_TREE_DEPTH = 5;
    var DISTANCE_TRACE_DOMAIN = 2104;
    var INVERSE_WEIGHT_DOMAIN = 2105;
    var DISTANCE_ROOT_DOMAIN = 2106;
    var WEIGHT_SCALE = 18446744073709551616;
    var DISTANCE_FLOOR = 100000000;

    signal input proofDomain;
    signal input distanceTraceRootsRoot;
    signal input inverseWeightRoot;
    signal input iteration;
    signal input challengedWorker;

    signal input distanceSquared;
    signal input distance;
    signal input inverseWeight;
    signal input finalAccumulatorPath[TRACE_TREE_DEPTH];
    signal input distanceTraceRoot;
    signal input distanceTraceRootPath[DISTANCE_ROOT_TREE_DEPTH];
    signal input inverseWeightPath[INVERSE_TREE_DEPTH];

    component bounds = GeometricMedianIterationAndWorkerBounds();
    bounds.iteration <== iteration;
    bounds.worker <== challengedWorker;
    component accumulatorBits = Num2Bits(96);
    accumulatorBits.in <== distanceSquared;
    component distanceBits = Num2Bits(48);
    distanceBits.in <== distance;
    component inverseBits = Num2Bits(65);
    inverseBits.in <== inverseWeight;
    component inverseNonZero = IsZero();
    inverseNonZero.in <== inverseWeight;
    inverseNonZero.out === 0;

    signal distanceSquaredWitness;
    signal nextDistanceSquaredWitness;
    distanceSquaredWitness <== distance * distance;
    nextDistanceSquaredWitness <== (distance + 1) * (distance + 1);
    component distanceSquaredBits = Num2Bits(96);
    distanceSquaredBits.in <== distanceSquaredWitness;
    component nextDistanceSquaredBits = Num2Bits(96);
    nextDistanceSquaredBits.in <== nextDistanceSquaredWitness;
    component sqrtLower = LessEqThan(96);
    sqrtLower.in[0] <== distanceSquaredWitness;
    sqrtLower.in[1] <== distanceSquared;
    sqrtLower.out === 1;
    component sqrtUpper = LessThan(96);
    sqrtUpper.in[0] <== distanceSquared;
    sqrtUpper.in[1] <== nextDistanceSquaredWitness;
    sqrtUpper.out === 1;

    component belowFloor = LessThan(48);
    belowFloor.in[0] <== distance;
    belowFloor.in[1] <== DISTANCE_FLOOR;
    signal denominator;
    denominator <== distance + belowFloor.out * (DISTANCE_FLOOR - distance);
    signal inverseProduct;
    signal nextInverseProduct;
    inverseProduct <== inverseWeight * denominator;
    nextInverseProduct <== (inverseWeight + 1) * denominator;
    component inverseProductBits = Num2Bits(120);
    inverseProductBits.in <== inverseProduct;
    component nextInverseProductBits = Num2Bits(120);
    nextInverseProductBits.in <== nextInverseProduct;
    component inverseLower = LessEqThan(120);
    inverseLower.in[0] <== inverseProduct;
    inverseLower.in[1] <== WEIGHT_SCALE;
    inverseLower.out === 1;
    component inverseUpper = LessThan(120);
    inverseUpper.in[0] <== WEIGHT_SCALE;
    inverseUpper.in[1] <== nextInverseProduct;
    inverseUpper.out === 1;

    component finalStateBits = Num2Bits(TRACE_TREE_DEPTH);
    finalStateBits.in <== NUM_BLOCKS;
    component finalLeaf = Poseidon(6);
    finalLeaf.inputs[0] <== DISTANCE_TRACE_DOMAIN;
    finalLeaf.inputs[1] <== proofDomain;
    finalLeaf.inputs[2] <== iteration;
    finalLeaf.inputs[3] <== challengedWorker;
    finalLeaf.inputs[4] <== NUM_BLOCKS;
    finalLeaf.inputs[5] <== distanceSquared;
    component finalPath = GeometricMedianMerklePath(TRACE_TREE_DEPTH);
    finalPath.leaf <== finalLeaf.out;
    for (var level = 0; level < TRACE_TREE_DEPTH; level++) {
        finalPath.pathElements[level] <== finalAccumulatorPath[level];
        finalPath.pathBits[level] <== finalStateBits.out[level];
    }
    finalPath.root === distanceTraceRoot;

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

    component inverseLeaf = Poseidon(5);
    inverseLeaf.inputs[0] <== INVERSE_WEIGHT_DOMAIN;
    inverseLeaf.inputs[1] <== proofDomain;
    inverseLeaf.inputs[2] <== iteration;
    inverseLeaf.inputs[3] <== challengedWorker;
    inverseLeaf.inputs[4] <== inverseWeight;
    component inversePath = GeometricMedianMerklePath(INVERSE_TREE_DEPTH);
    inversePath.leaf <== inverseLeaf.out;
    for (var level = 0; level < INVERSE_TREE_DEPTH; level++) {
        inversePath.pathElements[level] <== inverseWeightPath[level];
        inversePath.pathBits[level] <== bounds.workerBits[level];
    }
    inversePath.root === inverseWeightRoot;
}

component main { public [proofDomain, distanceTraceRootsRoot, inverseWeightRoot,
    iteration, challengedWorker] } = GeometricMedianInverseWeight();
