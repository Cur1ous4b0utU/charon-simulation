#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
const KINDS = ["initial", "distance", "inverse", "coordinate"];
const DEFAULT_RUN = path.join(ROOT, "evidence", "scenario3",
    "intrinsic-four-geometric-median-anchor-v2-testnet-canonical-01");
const DEFAULT_ARTIFACTS = path.join(ROOT, "build", "zkp", "geometric_median_distance_anchor_v2");
const DEFAULT_MEMORY_PROFILE = path.join(ROOT, "evidence", "scenario3",
    "intrinsic-four-geometric-median-anchor-v2-local-memory-profile-01", "memory_profile.json");

function argument(flag, fallback) {
    const index = process.argv.indexOf(flag);
    return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function median(values) {
    const sorted = [...values].sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function summary(values) {
    return { count: values.length, mean: mean(values), median: median(values),
        min: Math.min(...values), max: Math.max(...values) };
}
function bytes(hex) { return (hex.length - 2) / 2; }
function isoMs(value) { return Date.parse(value); }
function csvCell(value) {
    const text = String(value ?? ""); return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function main() {
    const runDir = path.resolve(argument("--run-dir", DEFAULT_RUN));
    const artifactDir = path.resolve(argument("--artifact-dir", DEFAULT_ARTIFACTS));
    const manifest = readJson(path.join(runDir, "manifest.json"));
    const proofs = readJson(path.join(runDir, "proof_records.json"));
    const receipts = readJson(path.join(runDir, "transaction_receipts.json"));
    const commitments = readJson(path.join(runDir, "commitments.json"));
    if (manifest.status !== "COMPLETE" || manifest.verifiedProofs !== manifest.expectedProofs) {
        throw new Error("Canonical public run is incomplete");
    }

    const byType = {};
    for (const kind of KINDS) {
        const rows = proofs.filter(row => row.kind === kind);
        const challenges = receipts.filter(row => row.component === `${kind}_challenge`);
        const resolutions = receipts.filter(row => row.component === `${kind}_resolution`);
        const latencies = challenges.map(challenge => {
            const resolution = resolutions.find(row => row.index === challenge.index);
            if (!resolution) throw new Error(`Missing ${kind} resolution ${challenge.index}`);
            return {
                index: challenge.index,
                blockSpan: resolution.blockNumber - challenge.blockNumber,
                chainTimestampSeconds: (isoMs(resolution.blockTimestampUtc) - isoMs(challenge.blockTimestampUtc)) / 1000,
                observedSubmissionToConfirmationSeconds:
                    (isoMs(resolution.confirmedAtUtc) - isoMs(challenge.submittedAtUtc)) / 1000,
            };
        });
        const circuit = `geometric_median_${kind}`;
        const artifactManifest = readJson(path.join(artifactDir, `${circuit}_artifact_manifest.json`));
        const proofBytes = rows.map(row => 8 * 32); // Groth16 A(2), B(4), C(2) field elements.
        const resolveBytes = rows.map(row => bytes(row.resolveCalldata));
        byType[kind] = {
            constraints: artifactManifest.r1cs.constraints,
            publicInputs: artifactManifest.r1cs.publicInputs,
            privateInputs: artifactManifest.r1cs.privateInputs,
            provingTimeMs: summary(rows.map(row => row.proofGenerationMs)),
            peakProvingRssBytes: null,
            peakProvingRssStatus: "NOT_CAPTURED_BY_COMPLETED_PUBLIC_RUN_REQUIRES_LOCAL_PROFILE",
            groth16ProofBytes: summary(proofBytes),
            provingKeyBytes: fs.statSync(path.join(artifactDir, `${circuit}_final.zkey`)).size,
            verifyingKeyJsonBytes: fs.statSync(path.join(artifactDir, `${circuit}_vkey.json`)).size,
            resolveCalldataBytes: summary(resolveBytes),
            merkleOpeningOnchainCalldataBytes: 0,
            merkleOpeningInterpretation: "Merkle openings are private Groth16 witness inputs; only proof plus proposalId is submitted on chain.",
            challengeGas: summary(challenges.map(row => row.gasUsed)),
            resolutionGas: summary(resolutions.map(row => row.gasUsed)),
            challengeCalldataBytes: summary(challenges.map(row => row.calldataBytes)),
            challengeResponseLatency: {
                blockSpan: summary(latencies.map(row => row.blockSpan)),
                chainTimestampSeconds: summary(latencies.map(row => row.chainTimestampSeconds)),
                submissionToResolutionConfirmationSeconds:
                    summary(latencies.map(row => row.observedSubmissionToConfirmationSeconds)),
            },
        };
    }

    if (process.argv.includes("--query-public")) {
        dotenv.config({ path: path.join(ROOT, ".env"), quiet: true });
        const rpc = process.env.BASE_SEPOLIA_RPC_URL;
        if (!rpc) throw new Error("BASE_SEPOLIA_RPC_URL is required with --query-public");
        const provider = new ethers.JsonRpcProvider(rpc);
        for (const kind of KINDS) {
            const artifact = readJson(path.join(artifactDir, "contract-artifacts", `GeometricMedian${kind[0].toUpperCase()}${kind.slice(1)}Verifier.json`));
            const iface = new ethers.Interface(artifact.abi);
            const estimates = [];
            for (const row of proofs.filter(entry => entry.kind === kind)) {
                const data = iface.encodeFunctionData("verifyProof", [
                    row.solidityProof.pA, row.solidityProof.pB, row.solidityProof.pC, row.publicSignals,
                ]);
                estimates.push(Number(await provider.estimateGas({
                    to: manifest.contractAddresses[kind], data,
                })));
            }
            byType[kind].directVerifierGasEstimate = summary(estimates);
            byType[kind].directVerifierGasSemantics = "Read-only eth_estimateGas against the deployed verifier with each accepted public proof.";
        }
    }
    const memoryProfilePath = path.resolve(argument("--memory-profile", DEFAULT_MEMORY_PROFILE));
    const memoryProfile = fs.existsSync(memoryProfilePath) ? readJson(memoryProfilePath) : null;
    if (memoryProfile) {
        if (memoryProfile.sourceTensorSha256 !== manifest.transcriptSource.tensorSha256) {
            throw new Error("Local memory profile does not use the canonical source tensor");
        }
        for (const row of memoryProfile.profiles) {
            byType[row.kind].peakProvingRssBytes = row.peakRssBytes;
            byType[row.kind].peakProvingRssStatus = "MEASURED_LOCAL_NO_TRANSACTION_EXACT_PUBLIC_COMMITMENT";
        }
    }

    const proposal = receipts.find(row => row.phase === "proposal");
    const finalization = receipts.find(row => row.phase === "finalization") || null;
    const modelSize = manifest.modelSize;
    const workers = 30; const iterations = 10; const blocks = manifest.numBlocks;
    const logicalTrace = {
        workerTensorBytesOffsetUint32: workers * modelSize * 4,
        iterateBytesOffsetUint32: (iterations + 1) * modelSize * 4,
        distancePrefixBytesUint96: iterations * workers * (blocks + 1) * 12,
        inverseWeightBytesUint64: iterations * workers * 8,
    };
    logicalTrace.totalBytes = Object.values(logicalTrace).reduce((sum, value) => sum + value, 0);
    const commitmentWords = 1 + commitments.iterateRoots.length
        + commitments.distanceTraceRootsRoots.length + commitments.inverseWeightRoots.length + 1;
    const fourClassGas = KINDS.reduce((sum, kind) => sum
        + byType[kind].challengeGas.mean + byType[kind].resolutionGas.mean, 0);
    const report = {
        schemaVersion: 1,
        report: "intrinsic_four_anchor_v2_verification_scalability",
        sourceRunId: manifest.runId,
        sourceProfileId: manifest.profileId,
        sourceTensorSha256: manifest.transcriptSource.tensorSha256,
        publicNetwork: manifest.network,
        publicChainId: manifest.chainId,
        verifiedChallengeResolutionChains: manifest.verifiedProofs,
        localMemoryProfile: memoryProfile ? {
            file: path.relative(ROOT, memoryProfilePath).replace(/\\/g, "/"),
            preparationPeakRssBytes: memoryProfile.preparationPeakRssBytes,
            semantics: memoryProfile.semantics,
        } : null,
        byType,
        traceAndCommitmentOverhead: {
            logicalTrace,
            sourceTensorFileBytesFloat64: fs.statSync(path.join(ROOT, manifest.transcriptSource.tensor)).size,
            committedRootWords: commitmentWords,
            committedRootPayloadBytes: commitmentWords * 32,
            proposalCalldataBytes: proposal.calldataBytes,
            proposalGas: proposal.gasUsed,
            proposalConfirmationSeconds: (isoMs(proposal.confirmedAtUtc) - isoMs(proposal.submittedAtUtc)) / 1000,
            modelCommitmentInterpretation: "One worker-root aggregate, 11 iterate roots, 10 distance-root aggregates, 10 inverse-weight roots, and one DA commitment.",
        },
        disputeCost: {
            oneChallengeOfEachClassGas: fourClassGas,
            interpretation: "Diagnostic sum of one challenge and one valid resolution for each of the four classes; not an exhaustive challenge of every block or coordinate.",
            exhaustiveWorstCase: "UNBOUNDED_BY_THIS_MEASUREMENT_AND_NOT_CLAIMED",
        },
        normalPath: {
            commitmentProposalGas: proposal.gasUsed,
            finalizationGas: finalization?.gasUsed ?? manifest.finalizationGas ?? null,
            finalizationCalldataBytes: finalization?.calldataBytes ?? manifest.finalizationCalldataBytes ?? null,
            status: manifest.proposalBondState,
            interpretation: finalization
                ? "Both proposal/commitment and finalization gas are observed public receipts."
                : "Proposal/commitment gas is observed. Public finalization gas is pending the challenge window and must not be invented from the disputed path.",
        },
        limitations: [
            ...(memoryProfile ? ["Peak proving RSS is measured by a separate local no-transaction run that reconstructs the exact public commitments."]
                : ["Peak proving RSS was not sampled by the already completed public process and requires a local no-transaction profiling run."]),
            ...(process.argv.includes("--query-public") ? [] : ["Direct verifier-only gas was not queried; rerun this analyzer with --query-public for read-only estimates."]),
            "Resolution gas includes registry bookkeeping plus the verifier call and is the observed end-to-end on-chain dispute cost.",
            "Logical trace size uses the declared integer widths and excludes JavaScript/object serialization overhead.",
        ],
    };

    const rows = KINDS.map(kind => ({
        challenge: kind,
        constraints: byType[kind].constraints,
        proving_ms_mean: byType[kind].provingTimeMs.mean.toFixed(3),
        peak_rss_bytes: byType[kind].peakProvingRssBytes ?? "NOT_CAPTURED",
        proof_bytes: byType[kind].groth16ProofBytes.mean,
        proving_key_bytes: byType[kind].provingKeyBytes,
        verifying_key_json_bytes: byType[kind].verifyingKeyJsonBytes,
        challenge_calldata_bytes: byType[kind].challengeCalldataBytes.mean,
        resolution_calldata_bytes: byType[kind].resolveCalldataBytes.mean,
        challenge_gas_mean: byType[kind].challengeGas.mean.toFixed(0),
        resolution_gas_mean: byType[kind].resolutionGas.mean.toFixed(0),
        direct_verifier_gas_estimate_mean: byType[kind].directVerifierGasEstimate?.mean.toFixed(0) || "NOT_QUERIED",
        response_chain_seconds_mean: byType[kind].challengeResponseLatency.chainTimestampSeconds.mean.toFixed(3),
    }));
    const headers = Object.keys(rows[0]);
    const csv = [headers.join(","), ...rows.map(row => headers.map(key => csvCell(row[key])).join(","))].join("\n") + "\n";
    const markdown = [
        "# Intrinsic-four optimistic-verification scalability",
        "",
        `Source: \`${manifest.runId}\` on ${manifest.network}; ${manifest.verifiedProofs}/${manifest.expectedProofs} public challenge-resolution chains verified.`,
        "",
        "| Challenge | Constraints | Prove mean (s) | Peak RSS (GiB) | Proof (B) | PK (MiB) | VK JSON (KiB) | Direct verifier gas* | Challenge gas | Resolution gas | Chain response (s) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
        ...KINDS.map(kind => {
            const row = byType[kind];
            return `| ${kind} | ${row.constraints.toLocaleString("en-US")} | ${(row.provingTimeMs.mean / 1000).toFixed(3)} | ${row.peakProvingRssBytes ? (row.peakProvingRssBytes / 1024 / 1024 / 1024).toFixed(3) : "not captured"} | 256 | ${(row.provingKeyBytes / 1024 / 1024).toFixed(2)} | ${(row.verifyingKeyJsonBytes / 1024).toFixed(2)} | ${row.directVerifierGasEstimate?.mean.toFixed(0) || "not queried"} | ${row.challengeGas.mean.toFixed(0)} | ${row.resolutionGas.mean.toFixed(0)} | ${row.challengeResponseLatency.chainTimestampSeconds.mean.toFixed(2)} |`;
        }),
        "",
        `Normal-path commitment proposal: **${proposal.gasUsed.toLocaleString("en-US")} gas**, **${proposal.calldataBytes.toLocaleString("en-US")} calldata bytes**.${finalization ? ` Finalization: **${finalization.gasUsed.toLocaleString("en-US")} gas**, **${finalization.calldataBytes} calldata bytes**.` : " Public finalization is pending the challenge window."}`,
        "",
        `Logical trace payload: **${(logicalTrace.totalBytes / 1024 / 1024).toFixed(2)} MiB**. Committed public payload: **${commitmentWords} field/hash words (${commitmentWords * 32} bytes)**.`,
        "",
        `Diagnostic one-of-each four-class dispute: **${fourClassGas.toFixed(0)} gas**. This is not an exhaustive challenge of every block or coordinate.`,
        "",
        memoryProfile
            ? "Peak proving RSS was measured locally while retaining the exact reconstructed public transcript and commitments."
            : "Peak proving RSS was not captured by the completed public process. It remains the sole metric requiring a local, no-transaction profiling run.",
        "",
        "* Direct verifier gas is a read-only `eth_estimateGas` measurement against the deployed verifier; resolution gas is the observed registry transaction receipt.",
        "",
    ].join("\n");
    fs.writeFileSync(path.join(runDir, "verification_scalability.json"), JSON.stringify(report, null, 2) + "\n");
    fs.writeFileSync(path.join(runDir, "verification_scalability.csv"), csv);
    fs.writeFileSync(path.join(runDir, "verification_scalability.md"), markdown);
    console.log("Intrinsic-four anchor-v2 verification scalability report");
    for (const kind of KINDS) console.log(`  ${kind}: constraints=${byType[kind].constraints}; prove=${byType[kind].provingTimeMs.mean.toFixed(1)}ms; resolution=${byType[kind].resolutionGas.mean.toFixed(0)} gas`);
    console.log(`  Logical trace: ${(logicalTrace.totalBytes / 1024 / 1024).toFixed(2)} MiB`);
    console.log(`  Proposal: ${proposal.gasUsed} gas; ${proposal.calldataBytes} calldata bytes`);
    console.log(`  Four-class diagnostic dispute: ${fourClassGas.toFixed(0)} gas`);
    console.log(memoryProfile ? "  Peak RSS: local exact-commitment profile merged" : "  Peak RSS: not captured; local profiling remains");
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
