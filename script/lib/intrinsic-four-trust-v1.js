"use strict";

const { ethers } = require("ethers");
const {
    SCALE, tanhFixed, validateCanonicalActor,
} = require("./canonical-fixed-actor");
const {
    normalizeFrozenActor, inferIntrinsic, projectIntrinsicWeights, liftIntrinsic,
} = require("./intrinsic-four-fixed-runtime");

const ABI = ethers.AbiCoder.defaultAbiCoder();
const DOMAINS = Object.freeze({
    modelNeuron: ethers.id("CHARON_INTRINSIC_FOUR_MODEL_NEURON_V1"),
    modelNode: ethers.id("CHARON_INTRINSIC_FOUR_MODEL_NODE_V1"),
    modelBinding: ethers.id("CHARON_INTRINSIC_FOUR_MODEL_BINDING_V1"),
    vector: ethers.id("CHARON_INTRINSIC_FOUR_VECTOR_V1"),
    inference: ethers.id("CHARON_INTRINSIC_FOUR_INFERENCE_V1"),
    context: ethers.id("CHARON_INTRINSIC_FOUR_CONTEXT_V1"),
    candidateRoot: ethers.id("CHARON_INTRINSIC_FOUR_CANDIDATE_ROOT_V1"),
    route: ethers.id("CHARON_INTRINSIC_FOUR_ROUTE_V1"),
    daArtifact: "CHARON_INTRINSIC_FOUR_DA_ARTIFACT_V1",
    daChunk: ethers.id("CHARON_INTRINSIC_FOUR_DA_CHUNK_V1"),
    daNode: ethers.id("CHARON_INTRINSIC_FOUR_DA_NODE_V1"),
});

const ARCHITECTURE = Object.freeze([26, 128, 128, 8]);
const PARAMETER_COUNT = 21_000;
const ACTION_COORDINATES = 4;
const CHUNK_SIZE = 1024;

function isNormalizedIntrinsicModel(model) {
    return model?.actionSemantics?.mappingId === "intrinsic_four"
        && model?.modelFormat === "CHARON_INTRINSIC_FOUR_FIXED_ACTOR_V1"
        && model?.inferenceModel;
}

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
    const normalized = isNormalizedIntrinsicModel(model) ? model : normalizeFrozenActor(model);
    const parameters = validateCanonicalActor({
        ...normalized.inferenceModel,
        actionSemantics: { mappingId: "dependent_fifth" },
    });
    if (normalized.actionSemantics?.mappingId !== "intrinsic_four"
        || normalized.parameterCount !== PARAMETER_COUNT
        || JSON.stringify(normalized.architecture) !== JSON.stringify(ARCHITECTURE)) {
        throw new TypeError("V1 requires the frozen 26-128-128-8 intrinsic-four actor");
    }
    const specs = [
        { inputSize: 26, outputSize: 128, relu: true },
        { inputSize: 128, outputSize: 128, relu: true },
        { inputSize: 128, outputSize: 8, relu: false },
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
    if (cursor !== PARAMETER_COUNT || blocks.length !== 264) throw new Error("V1 model layout mismatch");
    return blocks;
}

function buildModelBinding(model) {
    const normalized = isNormalizedIntrinsicModel(model) ? model : normalizeFrozenActor(model);
    const blocks = modelBlocks(normalized);
    const layers = merkleLayers(blocks.map(block => block.leaf));
    const modelNeuronRoot = layers.at(-1)[0];
    const canonicalModelCommitment = asBytes32(normalized.modelCommitmentSha256);
    const modelBindingHash = ethers.sha256(ABI.encode(
        ["bytes32", "bytes32", "bytes32", "uint32", "uint16[4]"],
        [DOMAINS.modelBinding, canonicalModelCommitment, modelNeuronRoot,
            PARAMETER_COUNT, ARCHITECTURE],
    ));
    return { blocks, layers, canonicalModelCommitment, modelNeuronRoot, modelBindingHash };
}

function buildInferenceTrace(model, observation) {
    const normalized = isNormalizedIntrinsicModel(model) ? model : normalizeFrozenActor(model);
    const modelTree = buildModelBinding(normalized);
    const inference = inferIntrinsic(normalized, observation);
    if (inference.intrinsicAction.length !== ACTION_COORDINATES
        || inference.mappedAction.length !== 5
        || inference.quantizedLayerOutputs[2].length !== 8) throw new Error("V1 inference width mismatch");
    const layerInputs = [inference.quantizedObservation,
        inference.quantizedLayerOutputs[0], inference.quantizedLayerOutputs[1]];
    const layerOutputs = inference.quantizedLayerOutputs.map(values => [...values]);
    const intrinsicAction = [...inference.intrinsicAction];
    const mappedAction = [...inference.mappedAction];
    return {
        modelTree,
        observation: [...inference.quantizedObservation],
        observationHash: vectorHash(inference.quantizedObservation),
        layerInputs,
        layerOutputs,
        layerInputHashes: layerInputs.map(vectorHash),
        layerOutputHashes: layerOutputs.map(vectorHash),
        rawAction: intrinsicAction,
        rawActionHash: vectorHash(intrinsicAction),
        centeredAction: mappedAction,
        centeredActionHash: vectorHash(mappedAction),
        intrinsicAction,
        intrinsicActionHash: vectorHash(intrinsicAction),
        mappedAction,
        mappedActionHash: vectorHash(mappedAction),
    };
}

function buildNeuronChallenge(trace, layerIndex, neuronIndex) {
    const leafIndex = trace.modelTree.blocks.findIndex(block =>
        block.layerIndex === layerIndex && block.neuronIndex === neuronIndex);
    if (leafIndex < 0) throw new RangeError("Unknown V1 neuron");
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
        flatParameters: (isNormalizedIntrinsicModel(model)
            ? model.flatParameters : normalizeFrozenActor(model).flatParameters).map(String),
        observation: trace.observation.map(String),
        layerOutputs: trace.layerOutputs.map(layer => layer.map(String)),
        intrinsicAction: trace.intrinsicAction.map(String), mappedAction: trace.mappedAction.map(String),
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
                throw new RangeError("Invalid V1 availability chunk index");
            }
            return { chunkIndex: index, chunk: `0x${chunks[index].toString("hex")}`,
                proof: merkleProof(layers, index) };
        } };
}

function buildPolicyDecision(currentWeights, rawAction, scores, candidateRoot) {
    const projected = projectIntrinsicWeights(currentWeights.map(value => Number(BigInt(value)) / Number(SCALE)),
        rawAction.map(BigInt)).quantizedWeights;
    return applyPolicyGate(currentWeights, projected, scores, candidateRoot);
}

function applyPolicyGate(currentWeights, projectedWeights, scores, candidateRoot) {
    if (!Array.isArray(currentWeights) || currentWeights.length !== 5
        || !Array.isArray(projectedWeights) || projectedWeights.length !== 5) {
        throw new RangeError("Policy gate requires five current and five projected weights");
    }
    const accepted = BigInt(scores.proposedExpectedScore)
        >= BigInt(scores.holdExpectedScore) - BigInt(scores.maximumDegradation);
    const current = currentWeights.map(BigInt);
    const projected = projectedWeights.map(BigInt);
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
    liftIntrinsic, buildInferenceTrace, buildNeuronChallenge,
    canonicalInferenceHash, contextualInferenceHash, candidateSnapshotRoot,
    encodeAvailabilityArtifact, daLeaf, buildAvailabilityArtifact, buildPolicyDecision, applyPolicyGate,
};
