"use strict";

const { ethers } = require("ethers");

const ABI = ethers.AbiCoder.defaultAbiCoder();
const CHUNK_SIZE = 1024;
const DA_CHUNK_DOMAIN = ethers.id("CHARON_INFERENCE_DA_CHUNK_V1");
const DA_NODE_DOMAIN = ethers.id("CHARON_INFERENCE_DA_NODE_V1");

function encodeArtifact(model, trace) {
    const value = {
        schemaVersion: 1,
        domain: "CHARON_INFERENCE_DA_ARTIFACT_V1",
        modelCommitmentSha256: model.modelCommitmentSha256,
        flatParameters: model.flatParameters.map(String),
        observation: trace.observation.map(String),
        layerOutputs: trace.layerOutputs.map(layer => layer.map(String)),
        action: trace.action.map(String),
    };
    return Buffer.from(JSON.stringify(value), "utf8");
}

function chunkLeaf(index, chunk) {
    return ethers.sha256(ABI.encode(
        ["bytes32", "uint32", "bytes"], [DA_CHUNK_DOMAIN, index, chunk],
    ));
}

function nodeHash(left, right) {
    return ethers.sha256(ethers.solidityPacked(
        ["bytes32", "bytes32", "bytes32"], [DA_NODE_DOMAIN, left, right],
    ));
}

function layersFor(leaves) {
    if (!leaves.length) throw new RangeError("Availability artifact must contain data");
    const layers = [[...leaves]];
    while (layers.at(-1).length > 1) {
        const current = layers.at(-1); const next = [];
        for (let index = 0; index < current.length; index += 2) {
            next.push(nodeHash(current[index], current[index + 1] ?? current[index]));
        }
        layers.push(next);
    }
    return layers;
}

function proofFor(layers, leafIndex) {
    const proof = []; let cursor = leafIndex;
    for (let level = 0; level < layers.length - 1; level++) {
        const nodes = layers[level]; const sibling = cursor ^ 1;
        proof.push(nodes[sibling] ?? nodes[cursor]);
        cursor = Math.floor(cursor / 2);
    }
    return proof;
}

function verifyChunk(index, chunk, proof, root) {
    let computed = chunkLeaf(index, chunk); let cursor = index;
    for (const sibling of proof) {
        computed = cursor % 2 === 0 ? nodeHash(computed, sibling) : nodeHash(sibling, computed);
        cursor = Math.floor(cursor / 2);
    }
    return computed === root;
}

function buildAvailabilityArtifact(model, trace, chunkSize = CHUNK_SIZE) {
    if (chunkSize !== CHUNK_SIZE) throw new RangeError(`Canonical chunk size is ${CHUNK_SIZE}`);
    const bytes = encodeArtifact(model, trace);
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
        chunks.push(bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_SIZE)));
    }
    const leaves = chunks.map((chunk, index) => chunkLeaf(index, chunk));
    const layers = layersFor(leaves);
    return {
        bytes,
        artifactHash: ethers.sha256(bytes),
        chunks,
        chunkCount: chunks.length,
        byteLength: bytes.length,
        layers,
        root: layers.at(-1)[0],
        challenge(index) {
            if (!Number.isInteger(index) || index < 0 || index >= chunks.length) {
                throw new RangeError("Invalid availability chunk index");
            }
            return { chunkIndex: index, chunk: `0x${chunks[index].toString("hex")}`,
                proof: proofFor(layers, index) };
        },
    };
}

module.exports = {
    CHUNK_SIZE, DA_CHUNK_DOMAIN, DA_NODE_DOMAIN,
    encodeArtifact, chunkLeaf, nodeHash, layersFor, proofFor, verifyChunk,
    buildAvailabilityArtifact,
};
