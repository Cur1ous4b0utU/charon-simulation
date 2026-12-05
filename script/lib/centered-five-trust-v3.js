"use strict";

const { ethers } = require("ethers");
const {
    SCALE, roundDiv, tanhFixed, validateCanonicalActor, inferFixed, projectWeightsFixed,
} = require("./canonical-fixed-actor");

const ABI = ethers.AbiCoder.defaultAbiCoder();
const DOMAINS = Object.freeze({
    modelNeuron: ethers.id("CHARON_CENTERED_FIVE_MODEL_NEURON_V3"),
    modelNode: ethers.id("CHARON_CENTERED_FIVE_MODEL_NODE_V3"),
    modelBinding: ethers.id("CHARON_CENTERED_FIVE_MODEL_BINDING_V3"),
    vector: ethers.id("CHARON_CENTERED_FIVE_VECTOR_V3"),
    inference: ethers.id("CHARON_CENTERED_FIVE_INFERENCE_V3"),
    context: ethers.id("CHARON_CENTERED_FIVE_CONTEXT_V3"),
    candidateRoot: ethers.id("CHARON_CENTERED_FIVE_CANDIDATE_ROOT_V3"),
    route: ethers.id("CHARON_CENTERED_FIVE_ROUTE_V3"),
    daArtifact: "CHARON_CENTERED_FIVE_DA_ARTIFACT_V3",
    daChunk: ethers.id("CHARON_CENTERED_FIVE_DA_CHUNK_V3"),
    daNode: ethers.id("CHARON_CENTERED_FIVE_DA_NODE_V3"),
});

const ARCHITECTURE = Object.freeze([26, 128, 128, 10]);
const PARAMETER_COUNT = 21_258;
const ACTION_COORDINATES = 5;
const CHUNK_SIZE = 1024;

function asBytes32(hex) {
    const value = String(hex);
    return value.startsWith("0x") ? value : `0x${value}`;
}

function vectorHash(values) {
    return ethers.sha256(ABI.encode(
        ["bytes32", "int256[]"], [DOMAINS.vector, values.map(BigInt)],
    ));
}

function neuronLeaf(block) {
    return ethers.sha256(ABI.encode(
        ["bytes32", "uint8", "uint16", "uint16", "bool", "int256", "int256[]"],
        [DOMAINS.modelNeuron, block.layerIndex, block.neuronIndex, block.inputSize,
            block.relu, BigInt(block.bias), block.weights.map(BigInt)],
    ));
}

function nodeHash(domain, left, right) {
    return ethers.sha256(ethers.solidityPacked(
        ["bytes32", "bytes32", "bytes32"], [domain, left, right],
    ));
}

function merkleLayers(leaves, domain = DOMAINS.modelNode) {
    if (!Array.isArray(leaves) || leaves.length === 0) throw new RangeError("Merkle tree is empty");
    const layers = [[...leaves]];
    while (layers.at(-1).length > 1) {
        const current = layers.at(-1); const next = [];
        for (let index = 0; index < current.length; index += 2) {
            next.push(nodeHash(domain, current[index], current[index + 1] ?? current[index]));
        }
        layers.push(next);
    }
    return layers;
}

function merkleProof(layers, leafIndex) {
    if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= layers[0].length) {
        throw new RangeError("Invalid Merkle leaf index");
    }
    const proof = []; let cursor = leafIndex;
    for (let level = 0; level < layers.length - 1; level++) {
        const layer = layers[level]; const sibling = cursor ^ 1;
        proof.push(layer[sibling] ?? layer[cursor]);
        cursor = Math.floor(cursor / 2);
    }
    return proof;
}

function modelBlocks(model) {
    const parameters = validateCanonicalActor(model);
    if (model.actionSemantics?.mappingId !== "centered_five"
        || model.parameterCount !== PARAMETER_COUNT
        || JSON.stringify(model.architecture) !== JSON.stringify(ARCHITECTURE)) {
        throw new TypeError("V3 requires the canonical 26-128-128-10 centered-five actor");
    }
    const specs = [
        { inputSize: 26, outputSize: 128, relu: true },
        { inputSize: 128, outputSize: 128, relu: true },
        { inputSize: 128, outputSize: 10, relu: false },
    ];
    const blocks = []; let cursor = 0;
    specs.forEach((spec, layerIndex) => {
        const kernel = parameters.slice(cursor, cursor + spec.inputSize * spec.outputSize);
        cursor += kernel.length;
        const bias = parameters.slice(cursor, cursor + spec.outputSize); cursor += bias.length;
        for (let neuronIndex = 0; neuronIndex < spec.outputSize; neuronIndex++) {
            const weights = Array.from({ length: spec.inputSize }, (_, inputIndex) =>
                kernel[inputIndex * spec.outputSize + neuronIndex]);
            const block = { layerIndex, neuronIndex, inputSize: spec.inputSize,
                relu: spec.relu, bias: bias[neuronIndex], weights };
            blocks.push({ ...block, leaf: neuronLeaf(block) });
        }
    });
    if (cursor !== PARAMETER_COUNT || blocks.length !== 266) throw new Error("V3 model layout mismatch");
    return blocks;
}

function buildModelBinding(model) {
    const blocks = modelBlocks(model);
    const layers = merkleLayers(blocks.map(block => block.leaf));
    const modelNeuronRoot = layers.at(-1)[0];
    const canonicalModelCommitment = asBytes32(model.modelCommitmentSha256);
    const modelBindingHash = ethers.sha256(ABI.encode(
        ["bytes32", "bytes32", "bytes32", "uint32", "uint16[4]"],
        [DOMAINS.modelBinding, canonicalModelCommitment, modelNeuronRoot,
            PARAMETER_COUNT, ARCHITECTURE],
    ));
    return { blocks, layers, canonicalModelCommitment, modelNeuronRoot, modelBindingHash };
}

function centeredAction(rawAction) {
    if (!Array.isArray(rawAction) || rawAction.length !== ACTION_COORDINATES) {
        throw new RangeError("V3 action must have five coordinates");
    }
    const values = rawAction.map(BigInt);
    const sum = values.reduce((total, value) => total + value, 0n);
    return values.map(value => roundDiv(5n * value - sum, 5n));
}

function buildInferenceTrace(model, observation) {
    const modelTree = buildModelBinding(model);
    const inference = inferFixed(model, observation);
    if (inference.quantizedResidualAction.length !== ACTION_COORDINATES
        || inference.quantizedLayerOutputs[2].length !== 10) throw new Error("V3 inference width mismatch");
    const layerInputs = [inference.quantizedObservation,
        inference.quantizedLayerOutputs[0], inference.quantizedLayerOutputs[1]];
    const layerOutputs = inference.quantizedLayerOutputs.map(values => [...values]);
    const rawAction = [...inference.quantizedResidualAction];
    const centered = centeredAction(rawAction);
    return {
        modelTree,
        observation: [...inference.quantizedObservation],
        observationHash: vectorHash(inference.quantizedObservation),
        layerInputs,
        layerOutputs,
        layerInputHashes: layerInputs.map(vectorHash),
        layerOutputHashes: layerOutputs.map(vectorHash),
        rawAction,
        rawActionHash: vectorHash(rawAction),
        centeredAction: centered,
        centeredActionHash: vectorHash(centered),
    };
}

function buildNeuronChallenge(trace, layerIndex, neuronIndex) {
    const leafIndex = trace.modelTree.blocks.findIndex(block =>
        block.layerIndex === layerIndex && block.neuronIndex === neuronIndex);
    if (leafIndex < 0) throw new RangeError("Unknown V3 neuron");
    const block = trace.modelTree.blocks[leafIndex];
    return { layerIndex, neuronIndex, relu: block.relu, bias: block.bias,
        neuronWeights: [...block.weights], inputVector: [...trace.layerInputs[layerIndex]],
        outputVector: [...trace.layerOutputs[layerIndex]], modelLeafIndex: leafIndex,
        modelProof: merkleProof(trace.modelTree.layers, leafIndex) };
}

function canonicalInferenceHash(fields) {
    return ethers.sha256(ABI.encode(
        ["bytes32", "bytes32", "bytes32", "bytes32", "bytes32[3]", "bytes32", "bytes32",
            "bytes32", "bytes32", "bytes32", "int256", "int256", "int256", "bool",
            "bytes32", "uint64"],
        [DOMAINS.inference, fields.canonicalModelCommitment, fields.modelBindingHash,
            fields.observationHash, fields.layerOutputHashes, fields.rawActionHash,
            fields.centeredActionHash, fields.currentWeightHash, fields.projectedWeightHash,
            fields.acceptedWeightHash, fields.holdExpectedScore, fields.proposedExpectedScore,
            fields.maximumDegradation, fields.accepted, fields.candidateSnapshotRoot,
            fields.routeEpoch],
    ));
}

function contextualInferenceHash(canonicalHash, chainId, registryAddress, contextNonce) {
    return ethers.sha256(ABI.encode(
        ["bytes32", "uint256", "address", "bytes32", "bytes32"],
        [DOMAINS.context, chainId, registryAddress, canonicalHash, contextNonce],
    ));
}

const CANDIDATE_TYPE = "tuple(bytes32 relayId,bytes32 adapterId,uint16 securityBps,uint32 latencyMs,uint32 costGwei,uint16 loadBps,uint16 reliabilityBps,uint64 metricEpoch,bool eligible)[]";

function candidateSnapshotRoot(candidates, metadata) {
    const recordRoot = ethers.sha256(ABI.encode([CANDIDATE_TYPE], [candidates]));
    const root = ethers.sha256(ABI.encode(
        ["bytes32", "bytes32", "bytes32", "uint64", "uint64", "uint64", "uint64", "uint64", "uint64"],
        [DOMAINS.candidateRoot, recordRoot, metadata.substrateAdapterId, metadata.version,
            metadata.sourceChainId, metadata.destinationChainId, metadata.validFrom,
            metadata.validUntil, metadata.maximumStaleness],
    ));
    return { recordRoot, root };
}

function encodeAvailabilityArtifact(model, trace, decision) {
    const value = {
        schemaVersion: 3, domain: DOMAINS.daArtifact,
        canonicalModelCommitment: trace.modelTree.canonicalModelCommitment,
        modelBindingHash: trace.modelTree.modelBindingHash,
        parameterCount: PARAMETER_COUNT,
        flatParameters: model.flatParameters.map(String),
        observation: trace.observation.map(String),
        layerOutputs: trace.layerOutputs.map(layer => layer.map(String)),
        rawAction: trace.rawAction.map(String), centeredAction: trace.centeredAction.map(String),
        currentWeights: decision.currentWeights.map(String),
        projectedWeights: decision.projectedWeights.map(String),
        acceptedWeights: decision.acceptedWeights.map(String),
        candidateSnapshotRoot: decision.candidateSnapshotRoot,
    };
    return Buffer.from(JSON.stringify(value), "utf8");
}

function daLeaf(index, chunk) {
    return ethers.sha256(ABI.encode(["bytes32", "uint32", "bytes"],
        [DOMAINS.daChunk, index, chunk]));
}

function buildAvailabilityArtifact(model, trace, decision) {
    const bytes = encodeAvailabilityArtifact(model, trace, decision);
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
        chunks.push(bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_SIZE)));
    }
    const layers = merkleLayers(chunks.map((chunk, index) => daLeaf(index, chunk)), DOMAINS.daNode);
    return { bytes, artifactHash: ethers.sha256(bytes), chunks, chunkCount: chunks.length,
        byteLength: bytes.length, root: layers.at(-1)[0],
        challenge(index) {
            if (!Number.isInteger(index) || index < 0 || index >= chunks.length) {
                throw new RangeError("Invalid V3 availability chunk index");
            }
            return { chunkIndex: index, chunk: `0x${chunks[index].toString("hex")}`,
                proof: merkleProof(layers, index) };
        } };
}

function buildPolicyDecision(currentWeights, rawAction, scores, candidateRoot) {
    const projected = projectWeightsFixed(currentWeights.map(value => Number(BigInt(value)) / Number(SCALE)),
        rawAction.map(BigInt), { actionMapping: "centered_five" }).quantizedWeights;
    const accepted = BigInt(scores.proposedExpectedScore)
        >= BigInt(scores.holdExpectedScore) - BigInt(scores.maximumDegradation);
    const current = currentWeights.map(BigInt);
    return { currentWeights: current, projectedWeights: projected,
        acceptedWeights: accepted ? projected : current,
        holdExpectedScore: BigInt(scores.holdExpectedScore),
        proposedExpectedScore: BigInt(scores.proposedExpectedScore),
        maximumDegradation: BigInt(scores.maximumDegradation), accepted,
        candidateSnapshotRoot: candidateRoot };
}

module.exports = {
    DOMAINS, ARCHITECTURE, PARAMETER_COUNT, ACTION_COORDINATES, CHUNK_SIZE,
    vectorHash, neuronLeaf, merkleLayers, merkleProof, modelBlocks, buildModelBinding,
    centeredAction, buildInferenceTrace, buildNeuronChallenge,
    canonicalInferenceHash, contextualInferenceHash, candidateSnapshotRoot,
    encodeAvailabilityArtifact, daLeaf, buildAvailabilityArtifact, buildPolicyDecision,
};
