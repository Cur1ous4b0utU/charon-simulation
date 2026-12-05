"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { projectWeights } = require("./lib/maut");

const ROOT = path.join(__dirname, "..");

function argument(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function seededRandom(seed) {
    const digest = crypto.createHash("sha256").update(String(seed)).digest();
    let state = digest.readUInt32LE(0) || 0x6d2b79f5;
    return () => {
        state |= 0;
        state = state + 0x6d2b79f5 | 0;
        let value = Math.imul(state ^ state >>> 15, 1 | state);
        value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
        return ((value ^ value >>> 14) >>> 0) / 4294967296;
    };
}

function gaussian(rng) {
    const u = Math.max(Number.MIN_VALUE, rng());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
}

function dependentFifthMatrix() {
    return [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
        [-1, -1, -1, -1],
    ];
}

function helmertMatrix() {
    const rows = Array.from({ length: 5 }, () => Array(4).fill(0));
    for (let column = 0; column < 4; column++) {
        const denominator = Math.sqrt((column + 1) * (column + 2));
        for (let row = 0; row <= column; row++) rows[row][column] = 1 / denominator;
        rows[column + 1][column] = -(column + 1) / denominator;
    }
    return rows;
}

function centeredFiveMatrix() {
    return Array.from({ length: 5 }, (_, row) => Array.from({ length: 5 }, (_, column) =>
        (row === column ? 1 : 0) - 1 / 5));
}

function lift(matrix, latent) {
    return matrix.map(row => row.reduce((sum, value, index) => sum + value * latent[index], 0));
}

function gram(matrix) {
    const columns = matrix[0].length;
    return Array.from({ length: columns }, (_, left) => Array.from({ length: columns }, (_, right) =>
        matrix.reduce((sum, row) => sum + row[left] * row[right], 0)));
}

function symmetricEigenvalues(source) {
    const matrix = source.map(row => [...row]);
    const dimension = matrix.length;
    for (let iteration = 0; iteration < 100 * dimension * dimension; iteration++) {
        let p = 0; let q = 1; let largest = 0;
        for (let row = 0; row < dimension; row++) for (let column = row + 1; column < dimension; column++) {
            if (Math.abs(matrix[row][column]) > largest) {
                largest = Math.abs(matrix[row][column]); p = row; q = column;
            }
        }
        if (largest < 1e-14) break;
        const angle = 0.5 * Math.atan2(2 * matrix[p][q], matrix[q][q] - matrix[p][p]);
        const cosine = Math.cos(angle); const sine = Math.sin(angle);
        const app = matrix[p][p]; const aqq = matrix[q][q]; const apq = matrix[p][q];
        matrix[p][p] = cosine * cosine * app - 2 * sine * cosine * apq + sine * sine * aqq;
        matrix[q][q] = sine * sine * app + 2 * sine * cosine * apq + cosine * cosine * aqq;
        matrix[p][q] = 0; matrix[q][p] = 0;
        for (let index = 0; index < dimension; index++) if (index !== p && index !== q) {
            const aip = matrix[index][p]; const aiq = matrix[index][q];
            matrix[index][p] = cosine * aip - sine * aiq;
            matrix[p][index] = matrix[index][p];
            matrix[index][q] = sine * aip + cosine * aiq;
            matrix[q][index] = matrix[index][q];
        }
    }
    return matrix.map((row, index) => row[index]).sort((left, right) => left - right);
}

function matrixDiagnostics(matrix) {
    const eigenvalues = symmetricEigenvalues(gram(matrix));
    const singularValues = eigenvalues.map(value => Math.sqrt(Math.max(0, value)));
    const largestSingularValue = Math.max(...singularValues);
    const numericalRankTolerance = Math.max(1e-10, largestSingularValue * 1e-7);
    const nonzeroSingularValues = singularValues.filter(value => value > numericalRankTolerance);
    const rowNorms = matrix.map(row => Math.sqrt(row.reduce((sum, value) => sum + value * value, 0)));
    return {
        matrix,
        singularValues,
        effectiveRank: nonzeroSingularValues.length,
        nullity: singularValues.length - nonzeroSingularValues.length,
        numericalRankTolerance,
        conditionNumber: Math.max(...nonzeroSingularValues) / Math.min(...nonzeroSingularValues),
        rowNorms,
        rowNormRatio: Math.max(...rowNorms) / Math.min(...rowNorms),
        maximumColumnSumAbsolute: Math.max(...Array.from({ length: matrix[0].length }, (_, column) =>
            Math.abs(matrix.reduce((sum, row) => sum + row[column], 0)))),
    };
}

function projectRawResidual(currentWeights, rawResidual, actionSpace) {
    const bounds = actionSpace.bounds;
    const maximumDelta = actionSpace.maximumCoordinateDeltaPerEpoch;
    const denominator = Math.max(1, ...rawResidual.map(Math.abs));
    const direction = rawResidual.map(value => value / denominator);
    const lower = currentWeights.map(value => Math.max(bounds.min, value - maximumDelta));
    const upper = currentWeights.map(value => Math.min(bounds.max, value + maximumDelta));
    const desired = currentWeights.map((value, index) => value + maximumDelta * direction[index]);
    let lambdaLow = Math.min(...desired.map((value, index) => value - upper[index]));
    let lambdaHigh = Math.max(...desired.map((value, index) => value - lower[index]));
    for (let iteration = 0; iteration < 100; iteration++) {
        const lambda = (lambdaLow + lambdaHigh) / 2;
        const total = desired.reduce((sum, value, index) =>
            sum + clamp(value - lambda, lower[index], upper[index]), 0);
        if (total > bounds.total) lambdaLow = lambda; else lambdaHigh = lambda;
    }
    const lambda = (lambdaLow + lambdaHigh) / 2;
    const proposedWeights = desired.map((value, index) => clamp(value - lambda, lower[index], upper[index]));
    proposedWeights[proposedWeights.length - 1] += bounds.total
        - proposedWeights.reduce((sum, value) => sum + value, 0);
    const deltaWeights = proposedWeights.map((value, index) => value - currentWeights[index]);
    return { direction, proposedWeights, deltaWeights };
}

function randomPermutation(values, rng) {
    const copy = [...values];
    for (let index = copy.length - 1; index > 0; index--) {
        const target = Math.floor(rng() * (index + 1));
        [copy[index], copy[target]] = [copy[target], copy[index]];
    }
    return copy;
}

function currentWeights(stateClass, rng, bounds) {
    if (stateClass === "center") return [20, 20, 20, 20, 20];
    if (stateClass === "permuted_boundary") return randomPermutation([20, 28, 28, 12, 12], rng);
    if (stateClass === "bounded_random") {
        const raw = Array.from({ length: 5 }, () => bounds.min + rng() * (bounds.max - bounds.min));
        return projectWeights(raw, bounds);
    }
    throw new Error(`Unsupported state class ${stateClass}`);
}

function latentAction(distribution, rng, dimension) {
    if (distribution === "uniform_ball" || distribution === "uniform_sphere") {
        const direction = Array.from({ length: dimension }, () => gaussian(rng));
        const norm = Math.sqrt(direction.reduce((sum, value) => sum + value * value, 0));
        const radius = distribution === "uniform_sphere" ? 1 : rng() ** (1 / direction.length);
        return direction.map(value => radius * value / norm);
    }
    throw new Error(`Unsupported latent distribution ${distribution}`);
}

function jsDivergence(left, right) {
    const leftTotal = left.reduce((sum, value) => sum + value, 0);
    const rightTotal = right.reduce((sum, value) => sum + value, 0);
    let divergence = 0;
    for (let index = 0; index < left.length; index++) {
        const p = left[index] / leftTotal; const q = right[index] / rightTotal; const midpoint = (p + q) / 2;
        if (p > 0) divergence += 0.5 * p * Math.log2(p / midpoint);
        if (q > 0) divergence += 0.5 * q * Math.log2(q / midpoint);
    }
    return divergence;
}

function summarizeCell({ basis, distribution, stateClass, samples, coordinate, matrixStats, thresholds }) {
    const rms = coordinate.map(row => Math.sqrt(row.sumSquared / samples));
    const means = coordinate.map(row => row.sum / samples);
    const meanAbsolute = coordinate.map(row => row.sumAbsolute / samples);
    const boundaryRates = coordinate.map(row => row.boundary / samples);
    const rateRates = coordinate.map(row => row.rate / samples);
    let maximumJs = 0;
    for (let left = 0; left < coordinate.length; left++) for (let right = left + 1; right < coordinate.length; right++) {
        maximumJs = Math.max(maximumJs, jsDivergence(coordinate[left].histogram, coordinate[right].histogram));
    }
    const ratio = values => Math.max(...values) / Math.max(1e-15, Math.min(...values));
    const spread = values => Math.max(...values) - Math.min(...values);
    const metrics = {
        basis, distribution, state_class: stateClass, samples,
        lift_condition_number: matrixStats.conditionNumber,
        lift_row_norm_ratio: matrixStats.rowNormRatio,
        coordinate_rms_ratio: ratio(rms),
        maximum_pairwise_js_divergence: maximumJs,
        boundary_saturation_spread: spread(boundaryRates),
        rate_saturation_spread: spread(rateRates),
        maximum_absolute_coordinate_mean: Math.max(...means.map(Math.abs)),
        coordinate_rms: rms,
        coordinate_mean: means,
        coordinate_mean_absolute: meanAbsolute,
        boundary_saturation_rate: boundaryRates,
        rate_saturation_rate: rateRates,
    };
    metrics.passed = matrixStats.conditionNumber <= thresholds.maximumLiftConditionNumber
        && matrixStats.rowNormRatio <= thresholds.maximumLiftRowNormRatio
        && metrics.coordinate_rms_ratio <= thresholds.maximumCoordinateRmsRatio
        && metrics.maximum_pairwise_js_divergence <= thresholds.maximumPairwiseJensenShannonDivergence
        && metrics.boundary_saturation_spread <= thresholds.maximumBoundarySaturationSpread
        && metrics.rate_saturation_spread <= thresholds.maximumRateSaturationSpread;
    return metrics;
}

function csv(rows) {
    if (!rows.length) return "";
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const rendered = Array.isArray(value) || (value && typeof value === "object")
            ? JSON.stringify(value) : String(value ?? "");
        return /[",\r\n]/.test(rendered) ? `"${rendered.replace(/"/g, '""')}"` : rendered;
    };
    return [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))]
        .join("\n") + "\n";
}

function writeChecksums(directory, runId) {
    const files = fs.readdirSync(directory).filter(name => name !== "SHA256SUMS.json").sort();
    const manifest = { schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(),
        files: files.map(name => ({ path: name, bytes: fs.statSync(path.join(directory, name)).size,
            sha256: sha256File(path.join(directory, name)) })) };
    fs.writeFileSync(path.join(directory, "SHA256SUMS.json"), JSON.stringify(manifest, null, 2) + "\n");
}

function runAudit(config, samples, seed) {
    const availableBases = {
        dependent_fifth: dependentFifthMatrix(),
        helmert_orthonormal: helmertMatrix(),
        centered_five: centeredFiveMatrix(),
    };
    const requestedCandidates = config.actionSpace.candidates
        || ["dependent_fifth", "helmert_orthonormal"];
    const bases = Object.fromEntries(requestedCandidates.map(name => {
        if (!availableBases[name]) throw new Error(`Unsupported action-coordinate candidate ${name}`);
        return [name, availableBases[name]];
    }));
    const matrix = Object.fromEntries(Object.entries(bases).map(([name, value]) => [name, matrixDiagnostics(value)]));
    const rows = [];
    const bins = config.audit.histogramBins;
    const maximumDelta = config.actionSpace.maximumCoordinateDeltaPerEpoch;
    for (const [basis, basisMatrix] of Object.entries(bases)) {
        for (const distribution of config.audit.latentDistributions) {
            for (const stateClass of config.audit.stateClasses) {
                const rng = seededRandom(`${seed}:${basis}:${distribution}:${stateClass}`);
                const coordinate = Array.from({ length: 5 }, () => ({ sum: 0, sumAbsolute: 0, sumSquared: 0,
                    boundary: 0, rate: 0, histogram: Array(bins).fill(0) }));
                for (let sample = 0; sample < samples; sample++) {
                    const weights = currentWeights(stateClass, rng, config.actionSpace.bounds);
                    const latent = latentAction(distribution, rng, basisMatrix[0].length);
                    const projected = projectRawResidual(weights, lift(basisMatrix, latent), config.actionSpace);
                    projected.deltaWeights.forEach((delta, index) => {
                        const row = coordinate[index]; row.sum += delta; row.sumAbsolute += Math.abs(delta);
                        row.sumSquared += delta * delta;
                        if (Math.abs(projected.proposedWeights[index] - config.actionSpace.bounds.min) < 1e-8
                            || Math.abs(projected.proposedWeights[index] - config.actionSpace.bounds.max) < 1e-8) row.boundary++;
                        if (Math.abs(delta) >= maximumDelta - 1e-8) row.rate++;
                        const histogramDelta = Math.abs(delta) < 1e-10 ? 0 : delta;
                        const bin = Math.min(bins - 1, Math.max(0,
                            Math.floor(((histogramDelta + maximumDelta) / (2 * maximumDelta)) * bins)));
                        row.histogram[bin]++;
                    });
                }
                rows.push(summarizeCell({ basis, distribution, stateClass, samples, coordinate,
                    matrixStats: matrix[basis], thresholds: config.audit.thresholds }));
            }
        }
    }
    const basisSummary = Object.keys(bases).map(basis => {
        const cells = rows.filter(row => row.basis === basis);
        return { basis, cells: cells.length, passed_cells: cells.filter(row => row.passed).length,
            all_cells_passed: cells.every(row => row.passed),
            lift_condition_number: matrix[basis].conditionNumber,
            lift_row_norm_ratio: matrix[basis].rowNormRatio,
            worst_coordinate_rms_ratio: Math.max(...cells.map(row => row.coordinate_rms_ratio)),
            worst_pairwise_js_divergence: Math.max(...cells.map(row => row.maximum_pairwise_js_divergence)),
            worst_boundary_saturation_spread: Math.max(...cells.map(row => row.boundary_saturation_spread)),
            worst_rate_saturation_spread: Math.max(...cells.map(row => row.rate_saturation_spread)) };
    });
    const current = basisSummary.find(row => row.basis === "dependent_fifth");
    const reference = basisSummary.find(row => row.basis === "helmert_orthonormal");
    const permutationEquivariant = basisSummary.find(row => row.basis === "centered_five");
    const decision = current.all_cells_passed ? "CURRENT_ACTION_LIFT_SYMMETRY_SUPPORTED"
        : permutationEquivariant?.all_cells_passed
            ? "CURRENT_ACTION_LIFT_ASYMMETRIC_CENTERED_FIVE_PILOT_INDICATED"
        : reference.all_cells_passed ? "CURRENT_ACTION_LIFT_ASYMMETRIC_ORTHONORMAL_REDESIGN_INDICATED"
            : "ACTION_LIFT_AUDIT_INCONCLUSIVE_REVIEW_MAPPING_AND_THRESHOLDS";
    return { matrix, rows, basisSummary, decision };
}

function main() {
    const shouldRun = process.argv.includes("--run");
    const smoke = process.argv.includes("--smoke");
    const configPath = path.resolve(argument("config",
        path.join(ROOT, "configs", "post-final-action-coordinate-symmetry-v1.json")));
    const config = readJson(configPath);
    if (!["charon-post-final-action-coordinate-symmetry-v1",
        "charon-post-final-action-coordinate-symmetry-v2"].includes(config.protocolVersion)
        || config.status !== "predeclared-post-final-representational-diagnostic") {
        throw new Error("Expected the predeclared action-coordinate symmetry protocol");
    }
    const samples = Number(argument("samples", smoke
        ? config.audit.smokeSamplesPerCell : config.audit.samplesPerCell));
    if (!Number.isInteger(samples) || samples < 1000) throw new RangeError("Samples per cell must be an integer >= 1000");
    const seed = argument("seed", config.audit.seed);
    const runId = argument("run-id", smoke ? "action-coordinate-symmetry-smoke-01" : config.outputDefaults.runId);
    const outputDir = path.resolve(argument("output-dir",
        path.join(ROOT, "evidence", config.outputDefaults.folder, runId)));
    const canonical = !smoke && samples === config.audit.samplesPerCell && seed === config.audit.seed;

    console.log(`CHARON post-final action-coordinate symmetry preflight for ${runId}`);
    console.log(`  Candidates:  ${config.actionSpace.candidates.join(", ")}`);
    console.log(`  Cells:       ${config.audit.latentDistributions.length} latent distributions x ${config.audit.stateClasses.length} state classes`);
    console.log(`  Workload:    ${samples.toLocaleString("en-US")} structural samples/cell/basis`);
    console.log(`  Output:      ${outputDir}`);
    console.log(`  Canonical:   ${canonical}`);
    console.log("  Governance:  synthetic diagnostic only; no training, validation, final, or proof evidence touched");
    if (!shouldRun) {
        console.log("Preflight passed. No artifact was generated (add --run). ");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite action-symmetry evidence: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    const result = runAudit(config, samples, seed);
    const summary = { schemaVersion: 1, runId, scenario: config.outputDefaults.scenario, canonical,
        configPath: path.relative(ROOT, configPath).replace(/\\/g, "/"), configSha256: sha256File(configPath),
        seed, samplesPerCell: samples, thresholds: config.audit.thresholds,
        basisSummary: result.basisSummary, decision: result.decision,
        interpretationGuardrail: config.interpretationGuardrail, completedAtUtc: new Date().toISOString() };
    fs.writeFileSync(path.join(outputDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
    fs.writeFileSync(path.join(outputDir, "cell-metrics.csv"), csv(result.rows));
    fs.writeFileSync(path.join(outputDir, "basis-diagnostics.json"), JSON.stringify(result.matrix, null, 2) + "\n");
    fs.writeFileSync(path.join(outputDir, `${runId}_manifest.json`), JSON.stringify({ schemaVersion: 1,
        runId, scenario: config.outputDefaults.scenario, canonical, files: ["summary.json", "cell-metrics.csv",
            "basis-diagnostics.json", "SHA256SUMS.json"] }, null, 2) + "\n");
    writeChecksums(outputDir, runId);
    console.log(`Action-coordinate symmetry evidence written to ${outputDir}`);
    for (const row of result.basisSummary) {
        console.log(`  ${row.basis}: condition=${row.lift_condition_number.toFixed(3)}, row-norm=${row.lift_row_norm_ratio.toFixed(3)}, RMS=${row.worst_coordinate_rms_ratio.toFixed(3)}, JS=${row.worst_pairwise_js_divergence.toFixed(4)}, pass=${row.all_cells_passed}`);
    }
    console.log(`  Decision: ${result.decision}`);
}

if (require.main === module) main();

module.exports = { centeredFiveMatrix, dependentFifthMatrix, helmertMatrix, lift, matrixDiagnostics,
    projectRawResidual, runAudit };
