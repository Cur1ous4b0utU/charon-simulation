"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PROFILE_PATH = path.join(ROOT, "configs", "scenario3-centered-five-geometric-median-fraud-proof-v1.json");

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function validateProfile(profile) {
    const vector = profile.jointVector || {};
    const sum = Number(vector.actorParameters) + Number(vector.q1OnlineParameters) + Number(vector.q2OnlineParameters);
    if (sum !== vector.modelSize || vector.modelSize !== 62732) {
        throw new Error(`Centered-five joint-vector size mismatch: ${sum} != ${vector.modelSize}`);
    }
    if (profile.numBlocks !== Math.ceil(vector.modelSize / profile.blockSize)) {
        throw new Error("Centered-five distance-block count is inconsistent with modelSize/blockSize");
    }
    if (profile.modelTreeDepth !== 16 || 2 ** profile.modelTreeDepth < vector.modelSize) {
        throw new Error("Centered-five model-tree depth does not cover the joint vector");
    }
    if (profile.traceTreeDepth !== 12 || 2 ** profile.traceTreeDepth < profile.numBlocks + 1) {
        throw new Error("Centered-five trace-tree depth does not cover all prefix states");
    }
    if (profile.iterations !== 10 || profile.numWorkers !== 30 || profile.blockSize !== 16) {
        throw new Error("Unexpected centered-five fraud-proof protocol shape");
    }
    const names = Object.values(profile.circuits || {}).map((entry) => entry.circuit);
    if (names.length !== 4 || names.some((name) => !name.startsWith("centered_five_geometric_median_"))) {
        throw new Error("Centered-five artifacts must use the isolated circuit namespace");
    }
    return profile;
}

function loadProfile() {
    return validateProfile(readJson(PROFILE_PATH));
}

function validateSourceGate(profile = loadProfile()) {
    const gatePath = path.join(ROOT, profile.sourcePassedDevelopmentGate);
    if (!fs.existsSync(gatePath)) throw new Error(`Missing passed centered-five development gate: ${gatePath}`);
    const gate = readJson(gatePath);
    if (gate.canonical !== true || gate.pilot !== false
        || gate.runtimeArchitecture?.aggregation !== "geometric_median_actor_q1_q2_online_parameters"
        || gate.decision !== "ADVANCE_TO_CENTERED_FIVE_GEOMETRIC_MEDIAN_ENSEMBLE_REVIEW") {
        throw new Error("Scenario 3 centered-five profile is not bound to the passed canonical geometric-median gate");
    }
    const actorPath = path.join(ROOT, profile.sourceFrozenActor);
    if (!fs.existsSync(actorPath)) throw new Error(`Missing centered-five frozen actor: ${actorPath}`);
    const actor = readJson(actorPath);
    if (actor.algorithmSeed !== gate.seedGovernance?.algorithmAndTrainingSeeds?.[0]
        || actor.actorParameterCount !== profile.jointVector.actorParameters
        || actor.criticParameterCountEach !== profile.jointVector.q1OnlineParameters
        || actor.criticParameterCountEach !== profile.jointVector.q2OnlineParameters
        || actor.federation?.aggregation !== "geometric_median_actor_q1_q2_online_parameters") {
        throw new Error("Scenario 3 joint-vector dimensions do not match the frozen centered-five actor metadata");
    }
    return { gatePath, gate, actorPath, actor };
}

function replaceRequired(source, from, to, label) {
    if (!source.includes(from)) throw new Error(`Missing ${label || from} in geometric-median source template`);
    return source.split(from).join(to);
}

function renderOne(kind, profile) {
    const sourceFile = path.join(__dirname, `geometric_median_${kind}.circom`);
    let source = fs.readFileSync(sourceFile, "utf8").replace(/^\uFEFF/, "");
    const templateNames = {
        initial: ["GeometricMedianInitialCoordinate", "CenteredFiveGeometricMedianInitialCoordinate"],
        distance: ["GeometricMedianDistanceTransition", "CenteredFiveGeometricMedianDistanceTransition"],
        inverse: ["GeometricMedianInverseWeight", "CenteredFiveGeometricMedianInverseWeight"],
        coordinate: ["GeometricMedianCoordinateTransition", "CenteredFiveGeometricMedianCoordinateTransition"],
    };
    source = replaceRequired(source, templateNames[kind][0], templateNames[kind][1], `${kind} template name`);
    if (kind !== "inverse") source = replaceRequired(source, "var MODEL_SIZE = 62218;", `var MODEL_SIZE = ${profile.jointVector.modelSize};`, `${kind} model size`);
    if (kind === "distance" || kind === "inverse") {
        source = replaceRequired(source, "var NUM_BLOCKS = 3889;", `var NUM_BLOCKS = ${profile.numBlocks};`, `${kind} block count`);
    }
    return `/* GENERATED deterministically from ${path.basename(sourceFile)} and ${path.basename(PROFILE_PATH)}.\n` +
        ` * Profile: ${profile.profileId}. Do not substitute historical 62,218-parameter artifacts. */\n${source}`;
}

function renderSources(profile = loadProfile()) {
    return Object.fromEntries(Object.keys(profile.circuits).map((kind) => [
        profile.circuits[kind].circuit,
        renderOne(kind, profile),
    ]));
}

function materializeSources(outputDirectory, profile = loadProfile()) {
    fs.mkdirSync(outputDirectory, { recursive: true });
    const rendered = renderSources(profile);
    for (const [circuit, source] of Object.entries(rendered)) {
        fs.writeFileSync(path.join(outputDirectory, `${circuit}.circom`), source);
    }
    return rendered;
}

module.exports = {
    PROFILE_PATH, loadProfile, materializeSources, renderSources, validateProfile, validateSourceGate,
};
