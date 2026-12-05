"use strict";

const crypto = require("crypto");
const { ethers } = require("ethers");
const {
    SCALE, roundDiv, tanhFixed, validateCanonicalActor, inferFixed,
} = require("./canonical-fixed-actor");

const ABI = ethers.AbiCoder.defaultAbiCoder();
const MODEL_NEURON_DOMAIN = ethers.id("CHARON_MODEL_NEURON_V1");
const MODEL_NODE_DOMAIN = ethers.id("CHARON_MODEL_NODE_V1");
const VECTOR_DOMAIN = ethers.id("CHARON_INFERENCE_VECTOR_V1");
const MODEL_BINDING_DOMAIN = ethers.id("CHARON_INFERENCE_MODEL_BINDING_V1");
const DATA_AVAILABILITY_DOMAIN = "CHARON_INFERENCE_DA_V1";

function vectorHash(values) {
    return ethers.sha256(ABI.encode(["bytes32", "int256[]"], [VECTOR_DOMAIN, values.map(BigInt)]));
}

function neuronLeaf(block) {
    return ethers.sha256(ABI.encode(
        ["bytes32", "uint8", "uint16", "uint16", "bool", "int256", "int256[]"],
        [MODEL_NEURON_DOMAIN, block.layerIndex, block.neuronIndex, block.inputSize,
            block.relu, BigInt(block.bias), block.weights.map(BigInt)],
    ));
}

function nodeHash(left, right) {
    return ethers.sha256(ethers.solidityPacked(
        ["bytes32", "bytes32", "bytes32"], [MODEL_NODE_DOMAIN, left, right],
    ));
}

function merkleLayers(leaves) {
    if (!Array.isArray(leaves) || !leaves.length) throw new RangeError("Merkle tree requires at least one leaf");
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

function merkleProof(layers, index) {
    if (!Number.isInteger(index) || index < 0 || index >= layers[0].length) {
        throw new RangeError("Invalid Merkle leaf index");
    }
    const proof = []; let cursor = index;
    for (let level = 0; level < layers.length - 1; level++) {
        const nodes = layers[level];
        const sibling = cursor ^ 1;
        proof.push(nodes[sibling] ?? nodes[cursor]);
        cursor = Math.floor(cursor / 2);
    }
    return proof;
}

function verifyMerkleProof(leaf, proof, index, root) {
    let computed = leaf; let cursor = index;
    for (const sibling of proof) {
        computed = cursor % 2 === 0 ? nodeHash(computed, sibling) : nodeHash(sibling, computed);
        cursor = Math.floor(cursor / 2);
    }
    return computed === root;
}

function modelBlocks(model) {
    const parameters = validateCanonicalActor(model);
    const specifications = [
        { inputSize: 26, outputSize: 128, relu: true },
        { inputSize: 128, outputSize: 128, relu: true },
        { inputSize: 128, outputSize: 8, relu: false },
    ];
    const blocks = []; let cursor = 0;
    specifications.forEach((specification, layerIndex) => {
        const kernelLength = specification.inputSize * specification.outputSize;
        const kernel = parameters.slice(cursor, cursor + kernelLength); cursor += kernelLength;
        const bias = parameters.slice(cursor, cursor + specification.outputSize); cursor += specification.outputSize;
        for (let neuronIndex = 0; neuronIndex < specification.outputSize; neuronIndex++) {
            const weights = Array.from({ length: specification.inputSize }, (_, inputIndex) =>
                kernel[inputIndex * specification.outputSize + neuronIndex]);
            const block = { layerIndex, neuronIndex, inputSize: specification.inputSize,
                relu: specification.relu, bias: bias[neuronIndex], weights };
            blocks.push({ ...block, leaf: neuronLeaf(block) });
        }
    });
    if (cursor !== parameters.length || blocks.length !== 264) throw new Error("Optimistic model block layout mismatch");
    return blocks;
}

function buildModelCommitment(model) {
    const blocks = modelBlocks(model);
    const layers = merkleLayers(blocks.map(block => block.leaf));
    const modelNeuronRoot = layers.at(-1)[0];
    const modelBindingHash = ethers.sha256(ABI.encode(
        ["bytes32", "bytes32", "bytes32"],
        [MODEL_BINDING_DOMAIN, `0x${model.modelCommitmentSha256}`, modelNeuronRoot],
    ));
    return { blocks, layers, modelNeuronRoot, modelBindingHash };
}

function dataAvailabilityArtifactHash(model, observation, layerOutputs, action) {
    const artifact = JSON.stringify({
        modelCommitmentSha256: model.modelCommitmentSha256,
        observation: observation.map(String),
        layerOutputs: layerOutputs.map(layer => layer.map(String)),
        action: action.map(String),
    });
    return crypto.createHash("sha256").update(`${DATA_AVAILABILITY_DOMAIN}\0${artifact}`).digest("hex");
}

function buildInferenceTrace(model, observation) {
    const modelTree = buildModelCommitment(model);
    const inference = inferFixed(model, observation);
    const layerInputs = [inference.quantizedObservation,
        inference.quantizedLayerOutputs[0], inference.quantizedLayerOutputs[1]];
    const layerOutputs = inference.quantizedLayerOutputs;
    const action = inference.quantizedResidualAction;
    return {
        model,
        modelTree,
        observation: inference.quantizedObservation,
        observationHash: vectorHash(inference.quantizedObservation),
        canonicalObservationHash: inference.observationHash,
        layerInputs,
        layerOutputs,
        layerInputHashes: layerInputs.map(vectorHash),
        layerOutputHashes: layerOutputs.map(vectorHash),
        action,
        actionVectorHash: vectorHash(action),
        dataAvailabilityArtifactHash: dataAvailabilityArtifactHash(model,
            inference.quantizedObservation, layerOutputs, action),
    };
}

function blockIndexFor(modelTree, layerIndex, neuronIndex) {
    return modelTree.blocks.findIndex(block => block.layerIndex === layerIndex && block.neuronIndex === neuronIndex);
}

function buildNeuronChallenge(trace, layerIndex, neuronIndex, mutations = {}) {
    const leafIndex = blockIndexFor(trace.modelTree, layerIndex, neuronIndex);
    if (leafIndex < 0) throw new RangeError("Unknown layer/neuron challenge target");
    const block = trace.modelTree.blocks[leafIndex];
    const inputVector = [...trace.layerInputs[layerIndex]];
    const outputVector = [...trace.layerOutputs[layerIndex]];
    if (mutations.outputDelta !== undefined) outputVector[neuronIndex] += BigInt(mutations.outputDelta);
    return {
        layerIndex,
        neuronIndex,
        relu: block.relu,
        bias: block.bias,
        neuronWeights: [...block.weights],
        inputVector,
        outputVector,
        modelLeafIndex: leafIndex,
        modelProof: merkleProof(trace.modelTree.layers, leafIndex),
    };
}

function buildActionChallenge(trace, mutations = {}) {
    const linearOutput = [...trace.layerOutputs[2]];
    const action = [...trace.action];
    if (mutations.actionDelta !== undefined) action[mutations.coordinate ?? 0] += BigInt(mutations.actionDelta);
    return { linearOutput, action };
}

function withFraudulentNeuronOutput(trace, layerIndex, neuronIndex, delta = 1n) {
    const copy = { ...trace,
        layerInputs: trace.layerInputs.map(values => [...values]),
        layerOutputs: trace.layerOutputs.map(values => [...values]),
        layerInputHashes: [...trace.layerInputHashes],
        layerOutputHashes: [...trace.layerOutputHashes] };
    copy.layerOutputs[layerIndex][neuronIndex] += BigInt(delta);
    copy.layerOutputHashes[layerIndex] = vectorHash(copy.layerOutputs[layerIndex]);
    if (layerIndex + 1 < copy.layerInputs.length) {
        copy.layerInputs[layerIndex + 1] = [...copy.layerOutputs[layerIndex]];
        copy.layerInputHashes[layerIndex + 1] = copy.layerOutputHashes[layerIndex];
    }
    return copy;
}

function withFraudulentAction(trace, coordinate = 0, delta = 1n) {
    const copy = { ...trace, action: [...trace.action] };
    copy.action[coordinate] += BigInt(delta);
    copy.actionVectorHash = vectorHash(copy.action);
    return copy;
}

function recomputeNeuron(challenge) {
    if (challenge.inputVector.length !== challenge.neuronWeights.length) throw new RangeError("Neuron input/weight width mismatch");
    let accumulator = BigInt(challenge.bias) * SCALE;
    for (let index = 0; index < challenge.inputVector.length; index++) {
        accumulator += BigInt(challenge.inputVector[index]) * BigInt(challenge.neuronWeights[index]);
    }
    const linear = roundDiv(accumulator, SCALE);
    return challenge.relu && linear < 0n ? 0n : linear;
}

function neuronClaimIsFraudulent(trace, challenge) {
    const block = { layerIndex: challenge.layerIndex, neuronIndex: challenge.neuronIndex,
        inputSize: challenge.inputVector.length, relu: challenge.relu,
        bias: BigInt(challenge.bias), weights: challenge.neuronWeights.map(BigInt) };
    if (!verifyMerkleProof(neuronLeaf(block), challenge.modelProof,
        challenge.modelLeafIndex, trace.modelTree.modelNeuronRoot)) {
        throw new Error("Neuron model proof mismatch");
    }
    if (vectorHash(challenge.inputVector) !== trace.layerInputHashes[challenge.layerIndex]
        || vectorHash(challenge.outputVector) !== trace.layerOutputHashes[challenge.layerIndex]) {
        throw new Error("Neuron vector commitment mismatch");
    }
    return recomputeNeuron(challenge) !== BigInt(challenge.outputVector[challenge.neuronIndex]);
}

function actionClaimIsFraudulent(trace, challenge) {
    if (vectorHash(challenge.linearOutput) !== trace.layerOutputHashes[2]
        || vectorHash(challenge.action) !== trace.actionVectorHash) {
        throw new Error("Action vector commitment mismatch");
    }
    return challenge.action.some((value, index) => BigInt(value) !== tanhFixed(BigInt(challenge.linearOutput[index])));
}

module.exports = {
    MODEL_NEURON_DOMAIN, MODEL_NODE_DOMAIN, VECTOR_DOMAIN, MODEL_BINDING_DOMAIN,
    vectorHash, neuronLeaf, nodeHash, merkleLayers, merkleProof, verifyMerkleProof,
    modelBlocks, buildModelCommitment, buildInferenceTrace,
    buildNeuronChallenge, buildActionChallenge, withFraudulentNeuronOutput, withFraudulentAction,
    recomputeNeuron,
    neuronClaimIsFraudulent, actionClaimIsFraudulent,
};
