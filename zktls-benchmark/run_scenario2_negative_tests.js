#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const seedrandom = require("seedrandom");
const { recoverSignersOfSignedClaim } = require("@reclaimprotocol/js-sdk");
const { buildExpectedClaimParams, validateProofShapeAndBinding, ensureFreshOutputDir,
    atomicWriteJson, writeCsv, hardwareProfile } = require("./lib/benchmark");

const ROOT = path.resolve(__dirname, "..");
function arg(name, fallback) { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; }
const runId = String(arg("run-id", "scenario2-negative-canonical-01"));
const seed = String(arg("seed", "20260720-scenario2"));
const fuzzCount = Number(arg("fuzz-count", 100));
const fixturePath = path.resolve(arg("fixture", path.join(ROOT, "evidence", "zktls", "reclaim-zktls-canonical-01", "proofs", "measured_001.json")));
const outputDir = path.resolve(arg("output-dir", path.join(ROOT, "evidence", "scenario2", runId)));
if (!Number.isInteger(fuzzCount) || fuzzCount < 0) throw new Error("--fuzz-count must be a non-negative integer");
if (!fs.existsSync(fixturePath)) throw new Error(`Missing positive proof fixture: ${fixturePath}`);
ensureFreshOutputDir(outputDir);

const base = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
const actualParams = JSON.parse(base.claimData.parameters);
const actualContext = JSON.parse(base.claimData.context);
const expectedParams = buildExpectedClaimParams({ url: actualParams.url,
    matchType: actualParams.responseMatches[0].type, matchValue: actualParams.responseMatches[0].value });
const expectedContext = { contextAddress: actualContext.contextAddress, contextMessage: actualContext.contextMessage };
const clone = value => JSON.parse(JSON.stringify(value));

function cryptographicVerify(proof) {
    try {
        const recovered = recoverSignersOfSignedClaim({ claim: proof.claimData, signatures: proof.signatures });
        const expected = (proof.witnesses || []).map(item => String(item.id).toLowerCase()).sort();
        const actual = recovered.map(item => String(item).toLowerCase()).sort();
        const accepted = expected.length > 0 && JSON.stringify(actual) === JSON.stringify(expected);
        return { accepted, reason: accepted ? null : `recovered signers ${actual.join(";")} do not match packaged witnesses ${expected.join(";")}` };
    } catch (error) { return { accepted: false, reason: error.message }; }
}

async function evaluate(name, proof, params = expectedParams, context = expectedContext, application = {}) {
    const started = process.hrtime.bigint();
    let stage = "accepted"; let reason = null; let accepted = false;
    try { validateProofShapeAndBinding(proof, params, context); }
    catch (error) { stage = "binding"; reason = error.message; return finish(); }
    const signature = cryptographicVerify(proof);
    if (!signature.accepted) { stage = "signature"; reason = signature.reason; return finish(); }
    const referenceTimestampS = application.referenceTimestampS ?? proof.claimData.timestampS + 30;
    const maxAgeS = application.maxAgeS ?? 300;
    if (proof.claimData.timestampS > referenceTimestampS + 30) {
        stage = "freshness"; reason = "claim timestamp is too far in the future"; return finish();
    }
    if (referenceTimestampS - proof.claimData.timestampS > maxAgeS) {
        stage = "freshness"; reason = "claim is outside the configured freshness window"; return finish();
    }
    const replaySet = application.replaySet || new Set();
    if (replaySet.has(proof.claimData.identifier)) {
        stage = "replay"; reason = "claim identifier was already consumed"; return finish();
    }
    replaySet.add(proof.claimData.identifier); accepted = true;
    function finish() { return { case: name, accepted, rejectionStage: stage, reason,
        elapsedMs: Number(process.hrtime.bigint() - started) / 1e6 }; }
    return finish();
}

function flipHex(value, index) {
    const chars = value.split(""); const alphabet = "0123456789abcdef";
    const old = chars[index].toLowerCase(); chars[index] = alphabet[(alphabet.indexOf(old) + 1) % 16]; return chars.join("");
}

async function main() {
    const cases = [];
    cases.push(await evaluate("valid_fixture", clone(base)));
    const wrongUrl = clone(expectedParams); wrongUrl.url = "https://api.github.com/repos/reclaimprotocol/does-not-match";
    cases.push(await evaluate("wrong_url", clone(base), wrongUrl));
    const wrongMethod = clone(expectedParams); wrongMethod.method = "POST";
    cases.push(await evaluate("wrong_method", clone(base), wrongMethod));
    const wrongPredicate = clone(expectedParams); wrongPredicate.responseMatches[0].value = "never-match";
    cases.push(await evaluate("wrong_response_predicate", clone(base), wrongPredicate));
    cases.push(await evaluate("wrong_context_address", clone(base), expectedParams,
        { ...expectedContext, contextAddress: "0x0000000000000000000000000000000000000001" }));
    cases.push(await evaluate("wrong_context_message_nonce", clone(base), expectedParams,
        { ...expectedContext, contextMessage: `${expectedContext.contextMessage}:wrong-nonce` }));
    const malformed = clone(base); malformed.claimData.parameters = "{";
    cases.push(await evaluate("malformed_parameters_json", malformed));
    const missingSignature = clone(base); missingSignature.signatures = [];
    cases.push(await evaluate("missing_witness_signature", missingSignature));
    const provider = clone(base); provider.claimData.provider = "http-untrusted";
    cases.push(await evaluate("wrong_provider", provider));
    const identifier = clone(base); identifier.claimData.identifier = "0x1234";
    cases.push(await evaluate("malformed_identifier", identifier));
    const signature = clone(base); signature.signatures[0] = flipHex(signature.signatures[0], 10);
    cases.push(await evaluate("tampered_signature", signature));
    cases.push(await evaluate("stale_claim", clone(base), expectedParams, expectedContext,
        { referenceTimestampS: base.claimData.timestampS + 601, maxAgeS: 300 }));
    const replaySet = new Set();
    const first = await evaluate("replay_setup_first_accept", clone(base), expectedParams, expectedContext, { replaySet });
    const replay = await evaluate("replayed_identifier", clone(base), expectedParams, expectedContext, { replaySet });
    cases.push(first, replay);

    const rng = seedrandom(seed);
    for (let i = 0; i < fuzzCount; i++) {
        const mutated = clone(base); const signatureValue = mutated.signatures[0];
        // Mutate r/s only. The last byte is the recovery id and alternate encodings
        // can recover the same signer without changing the signed message.
        const position = 2 + Math.floor(rng() * (signatureValue.length - 4));
        mutated.signatures[0] = flipHex(signatureValue, position);
        cases.push(await evaluate(`fuzz_signature_${String(i + 1).padStart(3, "0")}`, mutated));
    }

    const expectations = new Map([["valid_fixture", true], ["replay_setup_first_accept", true]]);
    for (const row of cases) { row.expectedAccepted = expectations.get(row.case) || false; row.pass = row.accepted === row.expectedAccepted; }
    const passed = cases.filter(row => row.pass).length;
    const summary = { schemaVersion: 1, runId, provenance: "CONTROLLED_LOCAL_REPLAY_OF_PREVIOUSLY_VALIDATED_SIGNED_ZKTLS_FIXTURE",
        fixturePath: path.relative(ROOT, fixturePath), fixtureSha256: crypto.createHash("sha256").update(fs.readFileSync(fixturePath)).digest("hex"),
        deterministicCases: 14, fuzzCases: fuzzCount, total: cases.length, passed, failed: cases.length - passed,
        statementBoundary: { bound: ["HTTPS URL", "method", "response predicate", "context address", "context message", "packaged witness signature", "freshness window", "replay identifier"],
            notBound: ["block hash", "chain reorg policy", "provider quorum", "common-mode provider failure"] },
        hardware: hardwareProfile() };
    writeCsv(path.join(outputDir, "scenario2_negative_tests.csv"), cases,
        ["case", "expectedAccepted", "accepted", "pass", "rejectionStage", "reason", "elapsedMs"]);
    atomicWriteJson(path.join(outputDir, "scenario2_negative_tests.json"), cases);
    atomicWriteJson(path.join(outputDir, "scenario2_summary.json"), summary);
    console.log(`Scenario 2 negative tests: ${passed}/${cases.length} passed`);
    if (passed !== cases.length) process.exitCode = 1;
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
