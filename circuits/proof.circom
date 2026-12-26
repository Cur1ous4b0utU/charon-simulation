pragma circom 2.0.0;

include "circomlib/circuits/poseidon.circom";

template MerkleProof(DEPTH) {
    signal input leaf;
    signal input pathElements[DEPTH];
    signal input pathIndices[DEPTH];
    signal output root;

    component hashers[DEPTH];
    signal intermediate[DEPTH + 1];
    signal left[DEPTH];
    signal right[DEPTH];

    intermediate[0] <== leaf;

    for (var i = 0; i < DEPTH; i++) {
        hashers[i] = Poseidon(2);
        
        left[i] <== intermediate[i] + (pathElements[i] - intermediate[i]) * pathIndices[i];
        right[i] <== pathElements[i] + (intermediate[i] - pathElements[i]) * pathIndices[i];

        hashers[i].inputs[0] <== left[i];
        hashers[i].inputs[1] <== right[i];
        intermediate[i + 1] <== hashers[i].out;
    }

    root <== intermediate[DEPTH];
}

template BatchMerkleProof(BATCH_SIZE, TREE_DEPTH) {
    signal input merkleRoot;
    signal input leaves[BATCH_SIZE];
    signal input pathElements[BATCH_SIZE][TREE_DEPTH];
    signal input pathIndices[BATCH_SIZE][TREE_DEPTH];

    component proofs[BATCH_SIZE];

    for (var i = 0; i < BATCH_SIZE; i++) {
        proofs[i] = MerkleProof(TREE_DEPTH);
        proofs[i].leaf <== leaves[i];

        for (var j = 0; j < TREE_DEPTH; j++) {
            proofs[i].pathElements[j] <== pathElements[i][j];
            proofs[i].pathIndices[j] <== pathIndices[i][j];
        }

        proofs[i].root === merkleRoot;
    }
}

component main {public [merkleRoot]} = BatchMerkleProof(10, 20);
