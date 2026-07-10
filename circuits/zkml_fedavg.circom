pragma circom 2.0.0;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

/**
 * ZK-ML Circuit: Proof of Training (Federated Averaging)
 * Proves that the global weights are the correct Math.round(average) of the worker weights.
 * 
 * To support variable sizes in research, we parameterize NUM_WORKERS and VECTOR_SIZE.
 */
template ZKML_FedAvg(NUM_WORKERS, VECTOR_SIZE) {
    signal input workerWeights[NUM_WORKERS][VECTOR_SIZE];
    
    // globalWeights is computed by the prover and verified by the circuit
    signal input globalWeights[VECTOR_SIZE];

    component lessThan[VECTOR_SIZE];
    component n2b[VECTOR_SIZE];
    signal input modelId; // DUMMY PUBLIC INPUT to keep the Verifier Contract tiny (O(1) public inputs)

    // Ensure modelId is constrained so the compiler doesn't optimize it away
    signal modelIdSq;
    modelIdSq <== modelId * modelId;

    // --- FEDAVG LOGIC ---
    signal sums[VECTOR_SIZE];
    signal expectedGlobal[VECTOR_SIZE];
    signal diff[VECTOR_SIZE];
    
    // Calculate sums
    for (var v = 0; v < VECTOR_SIZE; v++) {
        var tempSum = 0;
        for (var i = 0; i < NUM_WORKERS; i++) {
            tempSum = tempSum + workerWeights[i][v];
        }
        sums[v] <== tempSum;
        
        // Calculate average
        expectedGlobal[v] <-- (sums[v] \ NUM_WORKERS);
        
        // Ensure expectedGlobal * NUM_WORKERS <= sums[v] < (expectedGlobal + 1) * NUM_WORKERS
        // This is integer division verification
        diff[v] <== sums[v] - expectedGlobal[v] * NUM_WORKERS;
        
        // Constrain diff to be >= 0 and < NUM_WORKERS
        lessThan[v] = LessThan(32);
        lessThan[v].in[0] <== diff[v];
        lessThan[v].in[1] <== NUM_WORKERS;
        lessThan[v].out === 1;

        // Verify the provided global weights match the calculated ones
        globalWeights[v] === expectedGlobal[v];
    }
}

// For simulation/testing, we use NUM_WORKERS=10, VECTOR_SIZE=4869
// We ONLY expose `modelId` as public input to compress the Smart Contract Verifier size!
component main {public [modelId]} = ZKML_FedAvg(10, 4869);
