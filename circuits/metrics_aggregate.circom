pragma circom 2.0.0;

include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/poseidon.circom";

/*
 * Fast Loop metrics aggregation circuit.
 *
 * Eight private telemetry samples are aggregated into four public integer
 * means. The sample commitment is domain-separated by the challenge statement,
 * relay, and epoch. The registry supplies the exact same public values while
 * verifying the proof, so the proof cannot be replayed for another challenge.
 */

template MetricsAggregate() {
    var SAMPLE_COUNT = 8;
    var METRIC_COUNT = 4;
    var SAMPLE_DOMAIN = 2001;

    signal input challengeField;
    signal input relayField;
    signal input epoch;
    signal input reportedLoad;
    signal input reportedCost;
    signal input reportedLatency;
    signal input reportedSuccessRate;
    signal input sampleCommitment;

    // samples[i] = [load, cost, latency, successRate]
    signal input samples[SAMPLE_COUNT][METRIC_COUNT];
    signal input salt;

    component epochBits = Num2Bits(32);
    epochBits.in <== epoch;

    component sampleBits[SAMPLE_COUNT][METRIC_COUNT];
    signal sums[METRIC_COUNT];
    var accumulators[METRIC_COUNT];
    for (var metric = 0; metric < METRIC_COUNT; metric++) {
        accumulators[metric] = 0;
        for (var sample = 0; sample < SAMPLE_COUNT; sample++) {
            sampleBits[sample][metric] = Num2Bits(32);
            sampleBits[sample][metric].in <== samples[sample][metric];
            accumulators[metric] += samples[sample][metric];
        }
        sums[metric] <== accumulators[metric];
    }

    signal reported[METRIC_COUNT];
    reported[0] <== reportedLoad;
    reported[1] <== reportedCost;
    reported[2] <== reportedLatency;
    reported[3] <== reportedSuccessRate;

    component reportedBits[METRIC_COUNT];
    signal remainders[METRIC_COUNT];
    component remainderBounds[METRIC_COUNT];
    for (var metric = 0; metric < METRIC_COUNT; metric++) {
        reportedBits[metric] = Num2Bits(32);
        reportedBits[metric].in <== reported[metric];
        remainders[metric] <== sums[metric] - reported[metric] * SAMPLE_COUNT;
        remainderBounds[metric] = LessThan(4);
        remainderBounds[metric].in[0] <== remainders[metric];
        remainderBounds[metric].in[1] <== SAMPLE_COUNT;
        remainderBounds[metric].out === 1;
    }

    component seedHash = Poseidon(4);
    seedHash.inputs[0] <== SAMPLE_DOMAIN;
    seedHash.inputs[1] <== challengeField;
    seedHash.inputs[2] <== relayField;
    seedHash.inputs[3] <== epoch;

    signal commitmentState[SAMPLE_COUNT * METRIC_COUNT + 2];
    commitmentState[0] <== seedHash.out;
    component sampleHashes[SAMPLE_COUNT * METRIC_COUNT];
    for (var sample = 0; sample < SAMPLE_COUNT; sample++) {
        for (var metric = 0; metric < METRIC_COUNT; metric++) {
            var flatIndex = sample * METRIC_COUNT + metric;
            sampleHashes[flatIndex] = Poseidon(2);
            sampleHashes[flatIndex].inputs[0] <== commitmentState[flatIndex];
            sampleHashes[flatIndex].inputs[1] <== samples[sample][metric];
            commitmentState[flatIndex + 1] <== sampleHashes[flatIndex].out;
        }
    }

    component saltHash = Poseidon(2);
    saltHash.inputs[0] <== commitmentState[SAMPLE_COUNT * METRIC_COUNT];
    saltHash.inputs[1] <== salt;
    commitmentState[SAMPLE_COUNT * METRIC_COUNT + 1] <== saltHash.out;
    commitmentState[SAMPLE_COUNT * METRIC_COUNT + 1] === sampleCommitment;
}

component main {
    public [
        challengeField,
        relayField,
        epoch,
        reportedLoad,
        reportedCost,
        reportedLatency,
        reportedSuccessRate,
        sampleCommitment
    ]
} = MetricsAggregate();
