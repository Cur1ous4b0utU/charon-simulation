"use strict";

const crypto = require("crypto");
const {
    assertSignedInt64, encodeSignedInt64, quantizeQ1e9, roundDivHalfUp, validatePadding,
} = require("./review-phase8-signed-arithmetic");

const WEIGHT_SCALE = 1n << 64n;

function integerSqrt(value) {
    const n = BigInt(value);
    if (n < 0n) throw new RangeError("integerSqrt requires non-negative input");
    if (n < 2n) return n;
    let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
    for (;;) { const next = (x + n / x) >> 1n; if (next >= x) return x; x = next; }
}

function uintBuffer(value, bytes = 32) {
    let hex = BigInt(value).toString(16);
    if (hex.length > bytes * 2) throw new RangeError(`Unsigned integer exceeds ${bytes} bytes`);
    hex = hex.padStart(bytes * 2, "0");
    return Buffer.from(hex, "hex");
}

function signed64Buffer(value) {
    const buffer = Buffer.alloc(8); buffer.writeBigInt64BE(assertSignedInt64(value)); return buffer;
}

function hashParts(domain, ...parts) {
    const hash = crypto.createHash("sha256");
    const values = [Buffer.from(String(domain), "utf8"), ...parts.map(part => {
        if (Buffer.isBuffer(part)) return part;
        if (typeof part === "bigint" || typeof part === "number") return uintBuffer(part);
        if (typeof part === "string" && /^0x[0-9a-fA-F]*$/.test(part)) return Buffer.from(part.slice(2), "hex");
        return Buffer.from(String(part), "utf8");
    })];
    for (const value of values) { const size = Buffer.alloc(4); size.writeUInt32BE(value.length); hash.update(size); hash.update(value); }
    return hash.digest();
}

function merkleRoot(leaves, targetLeaves, domain) {
    if (!Number.isInteger(targetLeaves) || targetLeaves <= 0 || (targetLeaves & (targetLeaves - 1)) !== 0) {
        throw new RangeError("Merkle targetLeaves must be a positive power of two");
    }
    if (leaves.length > targetLeaves) throw new RangeError("Too many Merkle leaves");
    let level = leaves.map(Buffer.from);
    while (level.length < targetLeaves) level.push(hashParts(`${domain}:empty`, BigInt(level.length)));
    let depth = 0;
    while (level.length > 1) {
        const next = [];
        for (let index = 0; index < level.length; index += 2) {
            next.push(hashParts(`${domain}:node:${depth}`, level[index], level[index + 1]));
        }
        level = next; depth += 1;
    }
    return level[0];
}

function quantizeVector(vector, scale) {
    const result = new BigInt64Array(vector.length);
    for (let index = 0; index < vector.length; index += 1) result[index] = quantizeQ1e9(Number(vector[index]), scale);
    return result;
}

function paddedVector(vector, allocatedSlots) {
    if (vector.length > allocatedSlots) throw new RangeError("Vector exceeds allocated slots");
    const padded = new BigInt64Array(allocatedSlots); padded.set(vector); return padded;
}

function vectorBlockRoot(vector, options) {
    const { liveParameters = vector.length, blockSize = 16, blockCount = Math.ceil(liveParameters / blockSize),
        allocatedSlots = blockCount * blockSize, domain = "vector" } = options;
    const padded = vector.length === allocatedSlots ? vector : paddedVector(vector, allocatedSlots);
    validatePadding(padded, liveParameters, allocatedSlots);
    const leaves = [];
    for (let block = 0; block < blockCount; block += 1) {
        const active = Math.min(blockSize, Math.max(0, liveParameters - block * blockSize));
        const bytes = Buffer.alloc(blockSize * 8);
        for (let slot = 0; slot < blockSize; slot += 1) signed64Buffer(padded[block * blockSize + slot]).copy(bytes, slot * 8);
        leaves.push(hashParts(`${domain}:block`, BigInt(block), BigInt(active), bytes));
    }
    const target = 2 ** Math.ceil(Math.log2(Math.max(1, blockCount)));
    return { root: merkleRoot(leaves, target, `${domain}:blocks`), blockLeaves: leaves,
        blockCount, allocatedSlots, paddingCoordinates: allocatedSlots - liveParameters };
}

function traceRoot(states, domain) {
    const leaves = states.map((state, index) => hashParts(`${domain}:state`, BigInt(index), BigInt(state)));
    const target = 2 ** Math.ceil(Math.log2(Math.max(1, leaves.length)));
    return merkleRoot(leaves, target, `${domain}:trace`);
}

const DISTANCE_FLOOR = 100_000_000n;

function fixedPointGeometricMedianSigned(workerModels, options = {}) {
    const iterations = options.iterations ?? 10;
    const blockSize = options.blockSize ?? 16;
    if (!workerModels.length) throw new TypeError("No worker tensors");
    const length = workerModels[0].length;
    if (workerModels.some(vector => vector.length !== length)) throw new TypeError("Worker tensor length mismatch");
    const workers = workerModels.length;
    const workerLeaves = Math.max(32, 2 ** Math.ceil(Math.log2(workers)));
    const current = new BigInt64Array(length);
    for (let coordinate = 0; coordinate < length; coordinate += 1) {
        let sum = 0n; for (let worker = 0; worker < workers; worker += 1) sum += workerModels[worker][coordinate];
        current[coordinate] = assertSignedInt64(roundDivHalfUp(sum, workers), "initial coordinate");
    }
    const iterates = [current]; const iterationDiagnostics = [];
    for (let iteration = 0; iteration < iterations; iteration += 1) {
        const previous = iterates[iteration]; const inverseWeights = []; const distancesSquared = [];
        const distanceTraceRoots = [];
        for (let worker = 0; worker < workers; worker += 1) {
            let accumulator = 0n; const states = [0n];
            for (let coordinate = 0; coordinate < length; coordinate += 1) {
                const delta = workerModels[worker][coordinate] - previous[coordinate]; accumulator += delta * delta;
                if ((coordinate + 1) % blockSize === 0 || coordinate + 1 === length) states.push(accumulator);
            }
            const distance = integerSqrt(accumulator); const denominator = distance < DISTANCE_FLOOR ? DISTANCE_FLOOR : distance;
            distancesSquared.push(accumulator); inverseWeights.push(WEIGHT_SCALE / denominator);
            distanceTraceRoots.push(traceRoot(states, `distance:${iteration}:${worker}`));
        }
        const denominator = inverseWeights.reduce((sum, value) => sum + value, 0n);
        const next = new BigInt64Array(length);
        for (let coordinate = 0; coordinate < length; coordinate += 1) {
            let numerator = 0n;
            for (let worker = 0; worker < workers; worker += 1) numerator += workerModels[worker][coordinate] * inverseWeights[worker];
            next[coordinate] = assertSignedInt64(roundDivHalfUp(numerator, denominator), "Weiszfeld coordinate");
        }
        const distanceRoot = merkleRoot(distanceTraceRoots, workerLeaves, `distance-roots:${iteration}`);
        const inverseLeaves = inverseWeights.map((weight, worker) => hashParts("inverse-weight", BigInt(iteration), BigInt(worker), weight));
        const inverseRoot = merkleRoot(inverseLeaves, workerLeaves, `inverse-root:${iteration}`);
        iterationDiagnostics.push({ iteration, distancesSquared, inverseWeights, distanceRoot, inverseRoot });
        iterates.push(next);
        if (options.onIteration) options.onIteration(iteration + 1, iterations);
    }
    return { workerModels, iterates, iterationDiagnostics };
}

module.exports = { WEIGHT_SCALE, fixedPointGeometricMedianSigned, hashParts, integerSqrt,
    merkleRoot, paddedVector, quantizeVector, signed64Buffer, traceRoot, uintBuffer, vectorBlockRoot };
