"use strict";

const crypto = require("crypto");

const MODEL_FORMAT = "charon.fixed-actor.v1";
const MODEL_DOMAIN = "CHARON_FIXED_ACTOR_V1";
const OBSERVATION_DOMAIN = "CHARON_OBSERVATION_V1";
const WEIGHT_DOMAIN = "CHARON_WEIGHT_VECTOR_V1";
const INFERENCE_DOMAIN = "CHARON_INFERENCE_V1";
const SCALE = 1_000_000_000n;
const SCALE_NUMBER = Number(SCALE);
const LN2 = 693_147_181n;
const TANH_CLAMP = 8n * SCALE;
const EXP_TAYLOR_TERMS = 18;
const EXPECTED_SHAPES = [[26,128],[128],[128,128],[128],[128,8],[8]];
const CENTERED_FIVE_SHAPES = [[26,128],[128],[128,128],[128],[128,10],[10]];
const compiledModels = new WeakMap();

function sha256(buffer) {
    return crypto.createHash("sha256").update(buffer).digest("hex");
}

function roundDiv(numerator, denominator) {
    if (denominator === 0n) throw new RangeError("Fixed-point division by zero");
    const negative = (numerator < 0n) !== (denominator < 0n);
    const n = numerator < 0n ? -numerator : numerator;
    const d = denominator < 0n ? -denominator : denominator;
    let quotient = n / d;
    const remainder = n % d;
    if (remainder * 2n >= d) quotient += 1n;
    return negative ? -quotient : quotient;
}

function quantize(value) {
    if (!Number.isFinite(value)) throw new TypeError("Cannot quantize a non-finite value");
    const scaled = value * SCALE_NUMBER;
    if (!Number.isSafeInteger(Math.trunc(scaled))) {
        throw new RangeError(`Fixed-point value exceeds the safe conversion range: ${value}`);
    }
    return BigInt(scaled >= 0 ? Math.floor(scaled + 0.5) : Math.ceil(scaled - 0.5));
}

function dequantize(value) {
    return Number(value) / SCALE_NUMBER;
}

function clamp(value, lower, upper) {
    return value < lower ? lower : value > upper ? upper : value;
}

function expFixed(value) {
    const exponent = roundDiv(value, LN2);
    const remainder = value - exponent * LN2;
    let term = SCALE;
    let sum = SCALE;
    for (let order = 1; order <= EXP_TAYLOR_TERMS; order++) {
        term = roundDiv(term * remainder, SCALE * BigInt(order));
        sum += term;
    }
    if (sum <= 0n) throw new Error("Canonical fixed-point exponential became non-positive");
    if (exponent >= 0n) return sum << exponent;
    return roundDiv(sum, 1n << (-exponent));
}

function tanhFixed(value) {
    if (value >= TANH_CLAMP) return SCALE;
    if (value <= -TANH_CLAMP) return -SCALE;
    const exponential = expFixed(2n * value);
    return clamp(roundDiv((exponential - SCALE) * SCALE, exponential + SCALE), -SCALE, SCALE);
}

function shapeEquals(left, right) {
    return Array.isArray(left) && left.length === right.length
        && left.every((value, index) => value === right[index]);
}

function actorSpecForMapping(actionMapping = "dependent_fifth") {
    if (actionMapping === "dependent_fifth") {
        return { actionMapping, shapes: EXPECTED_SHAPES, architecture: [26,128,128,8],
            parameterCount: 21_000, actionCoordinates: 4 };
    }
    if (actionMapping === "centered_five") {
        return { actionMapping, shapes: CENTERED_FIVE_SHAPES, architecture: [26,128,128,10],
            parameterCount: 21_258, actionCoordinates: 5 };
    }
    throw new RangeError(`Unsupported canonical actor action mapping ${actionMapping}`);
}

function validateSourceActor(source, actionMapping = "dependent_fifth") {
    const spec = actorSpecForMapping(actionMapping);
    if (!source || !Array.isArray(source.flatActor) || !source.flatActor.every(Number.isFinite)) {
        throw new TypeError("Frozen actor must expose a finite flatActor array");
    }
    if (!Array.isArray(source.actorShapes) || source.actorShapes.length !== spec.shapes.length
        || !source.actorShapes.every((shape, index) => shapeEquals(shape, spec.shapes[index]))) {
        throw new RangeError(`Frozen actor must use the canonical ${spec.architecture.join("-")} architecture`);
    }
    if (source.flatActor.length !== spec.parameterCount || source.actorParameterCount !== spec.parameterCount) {
        throw new RangeError(`Frozen actor must contain exactly ${spec.parameterCount.toLocaleString("en-US")} parameters`);
    }
    return spec;
}

function uint32(value) {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32BE(Number(value));
    return buffer;
}

function uint64(value) {
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64BE(BigInt(value));
    return buffer;
}

function int64(value) {
    const integer = BigInt(value);
    if (integer < -(1n << 63n) || integer >= (1n << 63n)) {
        throw new RangeError("Canonical fixed-point integer does not fit int64");
    }
    const buffer = Buffer.alloc(8);
    buffer.writeBigInt64BE(integer);
    return buffer;
}

function domainBuffer(domain) {
    const encoded = Buffer.from(domain, "utf8");
    return Buffer.concat([uint32(encoded.length), encoded]);
}

function encodeIntegerVector(domain, values) {
    return Buffer.concat([domainBuffer(domain), uint32(values.length), ...values.map(int64)]);
}

function modelCommitment(parameters, shapes = EXPECTED_SHAPES) {
    const shapeParts = shapes.flatMap(shape => [uint32(shape.length), ...shape.map(uint32)]);
    return sha256(Buffer.concat([
        domainBuffer(MODEL_DOMAIN),
        uint64(SCALE),
        uint32(EXP_TAYLOR_TERMS),
        int64(LN2),
        int64(TANH_CLAMP),
        uint32(shapes.length),
        ...shapeParts,
        uint32(parameters.length),
        ...parameters.map(int64),
    ]));
}

function convertFrozenActor(source, metadata = {}) {
    const spec = validateSourceActor(source, metadata.actionMapping ?? "dependent_fifth");
    const parameters = source.flatActor.map(quantize);
    return {
        schemaVersion: 1,
        modelFormat: MODEL_FORMAT,
        modelDomain: MODEL_DOMAIN,
        modelFormatVersion: 1,
        sourceProtocolVersion: source.protocolVersion,
        sourceAlgorithmSeed: source.algorithmSeed,
        sourceActorSha256: source.actorSha256,
        sourceArtifactSha256: metadata.sourceArtifactSha256 ?? null,
        architecture: spec.architecture,
        tensorShapes: spec.shapes,
        parameterCount: parameters.length,
        fixedPoint: {
            scale: SCALE.toString(),
            signedEncoding: "int64-big-endian-two-complement",
            rounding: "nearest-ties-away-from-zero",
            hiddenActivation: "relu",
            outputActivation: "canonical-exp-tanh-v1",
            expRangeReductionLn2: LN2.toString(),
            expTaylorTerms: EXP_TAYLOR_TERMS,
            tanhClamp: TANH_CLAMP.toString(),
        },
        actionSemantics: {
            mappingId: spec.actionMapping,
            outputCoordinates: spec.actionMapping === "centered_five"
                ? "first-five-mu-coordinates" : "first-four-mu-coordinates",
            deterministic: true,
            stochasticLogStdCoordinatesExcluded: true,
            zeroSumLift: spec.actionMapping === "centered_five"
                ? "a[i]-mean(a[0..4])" : "[a0,a1,a2,a3,-sum(a0..a3)]",
        },
        flatParameters: parameters.map(String),
        modelCommitmentSha256: modelCommitment(parameters, spec.shapes),
    };
}

function validateCanonicalActor(model) {
    const spec = actorSpecForMapping(model?.actionSemantics?.mappingId ?? "dependent_fifth");
    if (!model || model.modelFormat !== MODEL_FORMAT || model.modelFormatVersion !== 1
        || model.fixedPoint?.scale !== SCALE.toString()
        || !Array.isArray(model.flatParameters) || model.flatParameters.length !== spec.parameterCount
        || !Array.isArray(model.tensorShapes) || !model.tensorShapes.every((shape, index) =>
            shapeEquals(shape, spec.shapes[index]))
        || !model.flatParameters.every(value => /^-?\d+$/.test(String(value)))) {
        throw new TypeError("Invalid CHARON canonical fixed-point actor artifact");
    }
    const parameters = model.flatParameters.map(BigInt);
    const commitment = modelCommitment(parameters, spec.shapes);
    if (commitment !== model.modelCommitmentSha256) {
        throw new Error("Canonical actor model commitment mismatch");
    }
    return parameters;
}

function dense(input, kernel, bias, inputSize, outputSize) {
    if (input.length !== inputSize || kernel.length !== inputSize * outputSize || bias.length !== outputSize) {
        throw new RangeError("Canonical dense-layer shape mismatch");
    }
    const output = new Array(outputSize);
    for (let column = 0; column < outputSize; column++) {
        let accumulator = bias[column] * SCALE;
        for (let row = 0; row < inputSize; row++) {
            accumulator += input[row] * kernel[row * outputSize + column];
        }
        output[column] = roundDiv(accumulator, SCALE);
    }
    return output;
}

function splitParameters(parameters, spec) {
    let cursor = 0;
    const take = count => {
        const values = parameters.slice(cursor, cursor + count);
        cursor += count;
        return values;
    };
    const layers = [
        { input: 26, output: 128, kernel: take(26 * 128), bias: take(128), activation: "relu" },
        { input: 128, output: 128, kernel: take(128 * 128), bias: take(128), activation: "relu" },
        { input: 128, output: spec.architecture[3], kernel: take(128 * spec.architecture[3]),
            bias: take(spec.architecture[3]), activation: "linear" },
    ];
    if (cursor !== parameters.length) throw new RangeError("Canonical actor parameter layout mismatch");
    return layers;
}

function compileCanonicalActor(model) {
    if (compiledModels.has(model)) return compiledModels.get(model);
    const compiled = { parameters: validateCanonicalActor(model),
        spec: actorSpecForMapping(model.actionSemantics?.mappingId ?? "dependent_fifth") };
    compiled.layers = splitParameters(compiled.parameters, compiled.spec);
    compiledModels.set(model, compiled);
    return compiled;
}

function inferFixed(model, observation) {
    if (!Array.isArray(observation) || observation.length !== 26 || !observation.every(Number.isFinite)) {
        throw new RangeError("Canonical observation must contain exactly 26 finite values");
    }
    const compiled = compileCanonicalActor(model);
    const quantizedObservation = observation.map(quantize);
    let values = quantizedObservation;
    const quantizedLayerOutputs = [];
    for (const layer of compiled.layers) {
        values = dense(values, layer.kernel, layer.bias, layer.input, layer.output);
        if (layer.activation === "relu") values = values.map(value => value < 0n ? 0n : value);
        quantizedLayerOutputs.push([...values]);
    }
    const mu = values.slice(0, compiled.spec.actionCoordinates);
    const residualAction = mu.map(tanhFixed);
    return {
        quantizedObservation,
        quantizedOutput: values,
        quantizedLayerOutputs,
        quantizedMu: mu,
        quantizedResidualAction: residualAction,
        residualAction: residualAction.map(dequantize),
        observationHash: sha256(encodeIntegerVector(OBSERVATION_DOMAIN, quantizedObservation)),
    };
}

function projectWeightsFixed(currentWeights, quantizedResidualAction, options = {}) {
    if (!Array.isArray(currentWeights) || currentWeights.length !== 5 || !currentWeights.every(Number.isFinite)) {
        throw new RangeError("Current MAUT weights must contain five finite values");
    }
    const actionMapping = options.actionMapping ?? (quantizedResidualAction?.length === 5
        ? "centered_five" : "dependent_fifth");
    const actionCoordinates = actorSpecForMapping(actionMapping).actionCoordinates;
    if (!Array.isArray(quantizedResidualAction) || quantizedResidualAction.length !== actionCoordinates) {
        throw new RangeError(`Canonical ${actionMapping} residual action must contain ${actionCoordinates} fixed-point values`);
    }
    const current = currentWeights.map(quantize);
    const minimum = quantize(options.minimumWeight ?? 12);
    const maximum = quantize(options.maximumWeight ?? 38);
    const total = quantize(options.totalWeight ?? 100);
    const maximumDelta = quantize(options.maximumCoordinateDelta ?? 4);
    if (current.reduce((sum, value) => sum + value, 0n) !== total) {
        throw new RangeError("Current MAUT weights must sum exactly to the canonical total");
    }
    const rawScaled = actionMapping === "centered_five"
        ? quantizedResidualAction.map(value => 5n * value
            - quantizedResidualAction.reduce((sum, item) => sum + item, 0n))
        : [...quantizedResidualAction,
            -quantizedResidualAction.reduce((sum, value) => sum + value, 0n)];
    const rawScale = actionMapping === "centered_five" ? 5n : 1n;
    const raw = rawScaled.map(value => roundDiv(value, rawScale));
    const denominator = rawScaled.reduce((largest, value) => {
        const absolute = value < 0n ? -value : value;
        return absolute > largest ? absolute : largest;
    }, rawScale * SCALE);
    const direction = rawScaled.map(value => roundDiv(value * SCALE, denominator));
    const lower = current.map(value => value - maximumDelta < minimum ? minimum : value - maximumDelta);
    const upper = current.map(value => value + maximumDelta > maximum ? maximum : value + maximumDelta);
    const desired = current.map((value, index) => value + roundDiv(maximumDelta * direction[index], SCALE));
    let low = desired.reduce((result, value, index) => {
        const candidate = value - upper[index]; return candidate < result ? candidate : result;
    }, desired[0] - upper[0]);
    let high = desired.reduce((result, value, index) => {
        const candidate = value - lower[index]; return candidate > result ? candidate : result;
    }, desired[0] - lower[0]);
    const at = lambda => desired.map((value, index) => clamp(value - lambda, lower[index], upper[index]));
    while (low <= high) {
        const middle = (low + high) >> 1n;
        const sum = at(middle).reduce((accumulator, value) => accumulator + value, 0n);
        if (sum > total) low = middle + 1n;
        else high = middle - 1n;
    }
    const projected = at(low);
    let residual = total - projected.reduce((sum, value) => sum + value, 0n);
    if (residual < 0n) throw new Error("Canonical projection overshot the MAUT simplex");
    for (let index = 0; residual > 0n && index < projected.length; index++) {
        if (projected[index] < upper[index]) { projected[index] += 1n; residual -= 1n; }
    }
    if (residual !== 0n) throw new Error("Canonical projection could not correct its rounding residual");
    const weights = projected.map(dequantize);
    return {
        rawFiveDimensionalResidual: raw,
        quantizedDirection: direction,
        quantizedWeights: projected,
        weights,
        weightHash: sha256(encodeIntegerVector(WEIGHT_DOMAIN, projected)),
    };
}

function inferenceStatementHash(fields) {
    const requiredHashes = ["modelHash", "observationHash", "currentWeightHash", "actionHash", "projectedWeightHash"];
    for (const field of requiredHashes) {
        if (!/^[0-9a-f]{64}$/.test(String(fields[field] ?? ""))) {
            throw new TypeError(`Invalid inference statement field ${field}`);
        }
    }
    return sha256(Buffer.concat([
        domainBuffer(INFERENCE_DOMAIN),
        ...requiredHashes.map(field => Buffer.from(fields[field], "hex")),
        uint64(fields.telemetryEpoch),
        uint64(fields.policyEpoch),
    ]));
}

function hashAction(quantizedResidualAction) {
    return sha256(encodeIntegerVector(`${INFERENCE_DOMAIN}_ACTION`, quantizedResidualAction));
}

function hashWeights(weights) {
    return sha256(encodeIntegerVector(WEIGHT_DOMAIN, weights.map(quantize)));
}

module.exports = {
    MODEL_FORMAT, MODEL_DOMAIN, OBSERVATION_DOMAIN, WEIGHT_DOMAIN, INFERENCE_DOMAIN,
    SCALE, EXP_TAYLOR_TERMS, EXPECTED_SHAPES, CENTERED_FIVE_SHAPES,
    roundDiv, quantize, dequantize, expFixed, tanhFixed,
    actorSpecForMapping, convertFrozenActor, validateCanonicalActor, inferFixed, projectWeightsFixed,
    hashAction, hashWeights, inferenceStatementHash,
};
