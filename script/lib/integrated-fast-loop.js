"use strict";

const { buildPoseidon } = require("circomlibjs");
const { keccak256, solidityPacked } = require("ethers");

const SNARK_FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const SAMPLE_COUNT = 8;
const METRIC_COUNT = 4;
const SAMPLE_DOMAIN = 2001n;
const STATEMENT_DOMAIN = keccak256(Buffer.from("CHARON_INTEGRATED_FAST_LOOP_V1", "utf8"));

function meanFloor(values) {
    return Math.floor(values.reduce((sum, value) => sum + Number(value), 0) / values.length);
}

async function makeMetricsWitness({ challengeBinding, relayId, epoch, samples, salt }) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(challengeBinding)) throw new TypeError("challengeBinding must be bytes32");
    if (!/^0x[0-9a-fA-F]{64}$/.test(relayId)) throw new TypeError("relayId must be bytes32");
    if (!Number.isInteger(epoch) || epoch < 0 || epoch > 0xffffffff) throw new RangeError("Invalid epoch");
    if (!Array.isArray(samples) || samples.length !== SAMPLE_COUNT ||
        samples.some((row) => !Array.isArray(row) || row.length !== METRIC_COUNT)) {
        throw new TypeError(`Expected ${SAMPLE_COUNT} x ${METRIC_COUNT} telemetry samples`);
    }
    for (const row of samples) {
        for (const value of row) {
            if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
                throw new RangeError("Telemetry samples must be uint32 integers");
            }
        }
    }

    const challengeField = BigInt(challengeBinding) % SNARK_FIELD;
    const relayField = BigInt(relayId) % SNARK_FIELD;
    const poseidon = await buildPoseidon();
    const hash = (values) => poseidon.F.toObject(poseidon(values.map(BigInt)));
    let sampleCommitment = hash([SAMPLE_DOMAIN, challengeField, relayField, BigInt(epoch)]);
    for (const row of samples) for (const value of row) sampleCommitment = hash([sampleCommitment, BigInt(value)]);
    sampleCommitment = hash([sampleCommitment, BigInt(salt)]);

    const reported = {
        load: meanFloor(samples.map((row) => row[0])),
        cost: meanFloor(samples.map((row) => row[1])),
        latency: meanFloor(samples.map((row) => row[2])),
        successRate: meanFloor(samples.map((row) => row[3])),
    };
    return {
        input: {
            challengeField: challengeField.toString(),
            relayField: relayField.toString(),
            epoch,
            reportedLoad: reported.load,
            reportedCost: reported.cost,
            reportedLatency: reported.latency,
            reportedSuccessRate: reported.successRate,
            sampleCommitment: sampleCommitment.toString(),
            samples,
            salt: BigInt(salt).toString(),
        },
        reported,
        sampleCommitment: sampleCommitment.toString(),
    };
}

function computeChallengeBinding({
    chainId,
    registryAddress,
    watchtower,
    relayId,
    nonce,
    epoch,
}) {
    return keccak256(solidityPacked(
        ["bytes32", "uint256", "address", "address", "bytes32", "uint256", "uint256"],
        [STATEMENT_DOMAIN, chainId, registryAddress, watchtower, relayId, nonce, epoch],
    ));
}

function computeStatementHash({
    challengeBinding,
    latency,
    load,
    cost,
    successRate,
    sampleCommitment,
}) {
    return keccak256(solidityPacked(
        [
            "bytes32", "uint256", "uint256", "uint256", "uint256", "uint256",
        ],
        [
            challengeBinding, latency, load, cost, successRate, sampleCommitment,
        ],
    ));
}

function statementNeedle(statementHash) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(statementHash)) throw new TypeError("statementHash must be bytes32");
    return statementHash.slice(2).toLowerCase();
}

module.exports = {
    METRIC_COUNT,
    SAMPLE_COUNT,
    SAMPLE_DOMAIN,
    SNARK_FIELD,
    STATEMENT_DOMAIN,
    computeChallengeBinding,
    computeStatementHash,
    makeMetricsWitness,
    meanFloor,
    statementNeedle,
};
