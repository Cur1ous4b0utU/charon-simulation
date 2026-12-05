pragma circom 2.0.0;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/gates.circom";
include "circomlib/circuits/poseidon.circom";

template GeometricMedianMerklePath(DEPTH) {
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

template GeometricMedianIterationAndWorkerBounds() {
    signal input iteration;
    signal input worker;
    signal output workerBits[5];

    component iterationBits = Num2Bits(4);
    iterationBits.in <== iteration;
    component iterationRange = LessThan(4);
    iterationRange.in[0] <== iteration;
    iterationRange.in[1] <== 10;
    iterationRange.out === 1;

    component workerDecomposition = Num2Bits(5);
    workerDecomposition.in <== worker;
    component workerRange = LessThan(5);
    workerRange.in[0] <== worker;
    workerRange.in[1] <== 30;
    workerRange.out === 1;
    for (var bit = 0; bit < 5; bit++) workerBits[bit] <== workerDecomposition.out[bit];
}

