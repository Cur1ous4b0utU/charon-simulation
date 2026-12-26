pragma circom 2.0.0;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

template ZKML_FedAvg(NUM_WORKERS, VECTOR_SIZE) {
    signal input workerWeights[NUM_WORKERS][VECTOR_SIZE];
    
    signal input globalWeights[VECTOR_SIZE];

    component lessThan[VECTOR_SIZE];
    component n2b[VECTOR_SIZE];
    signal input modelId;

    signal modelIdSq;
    modelIdSq <== modelId * modelId;

    signal sums[VECTOR_SIZE];
    signal expectedGlobal[VECTOR_SIZE];
    signal diff[VECTOR_SIZE];
    
    for (var v = 0; v < VECTOR_SIZE; v++) {
        var tempSum = 0;
        for (var i = 0; i < NUM_WORKERS; i++) {
            tempSum = tempSum + workerWeights[i][v];
        }
        sums[v] <== tempSum;
        
        expectedGlobal[v] <-- (sums[v] \ NUM_WORKERS);
        
        diff[v] <== sums[v] - expectedGlobal[v] * NUM_WORKERS;
        
        lessThan[v] = LessThan(32);
        lessThan[v].in[0] <== diff[v];
        lessThan[v].in[1] <== NUM_WORKERS;
        lessThan[v].out === 1;

        globalWeights[v] === expectedGlobal[v];
    }
}

component main {public [modelId]} = ZKML_FedAvg(10, 4869);
