#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { argValue, writeRunManifest } = require("./lib/experiment");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_CONFIG = path.join(ROOT, "configs", "review-e9-dispute-economics-v1.json");
const DECISION = "E9_DISPUTE_ECONOMICS_POSTPROCESSING_COMPLETE";

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function mean(values) { return values.reduce((sum, value) => sum + Number(value), 0) / values.length; }
function atomicJson(file, value) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, file);
}
function writeCsv(file, rows) {
    if (!rows.length) { fs.writeFileSync(file, ""); return; }
    const columns = Object.keys(rows[0]);
    fs.writeFileSync(file, `${columns.join(",")}\n${rows.map(row => columns.map(column => row[column]).join(",")).join("\n")}\n`);
}
function assertSource(config) {
    for (const [name, hashName] of [
        ["transactionReceipts", "transactionReceiptsSha256"],
        ["verificationScalability", "verificationScalabilitySha256"],
        ["manifest", "manifestSha256"],
        ["registryContract", "registryContractSha256"]
    ]) {
        const file = path.resolve(ROOT, config.source[name]);
        if (!fs.existsSync(file) || sha256(file) !== config.source[hashName]) {
            throw new Error(`E9 frozen source mismatch: ${name}`);
        }
    }
}
function transactionType(record) {
    if (record.phase === "proposal") return "proposal";
    if (record.phase === "finalization") return "finalization";
    const match = String(record.component).match(/^(initial|distance|inverse|coordinate)_(challenge|resolution)$/);
    return match ? `${match[1]}_${match[2]}` : null;
}

async function main() {
    const configPath = path.resolve(ROOT, argValue("config", DEFAULT_CONFIG));
    const config = readJson(configPath); const run = process.argv.includes("--run");
    const runId = String(argValue("run-id", config.output.runId));
    assertSource(config);
    const receipts = readJson(path.resolve(ROOT, config.source.transactionReceipts));
    const scalability = readJson(path.resolve(ROOT, config.source.verificationScalability));
    const manifest = readJson(path.resolve(ROOT, config.source.manifest));
    if (manifest.runId !== config.source.runId || manifest.network !== config.expected.network
        || manifest.chainId !== config.expected.chainId || manifest.proposalBondWei !== config.expected.proposalBondWei) {
        throw new Error("E9 manifest identity or bond mismatch");
    }
    if (receipts.some(record => Number(record.status) !== config.expected.successfulReceiptStatus
        || record.executionConfirmedByReceipt !== true || !transactionType(record))) {
        throw new Error("E9 receipt validity check failed");
    }
    const proposals = receipts.filter(record => record.phase === "proposal");
    const finalizations = receipts.filter(record => record.phase === "finalization");
    if (proposals.length !== 1 || finalizations.length !== 1) {
        throw new Error("E9 requires exactly one proposal and one finalization receipt");
    }
    const proposal = proposals[0]; const finalization = finalizations[0];
    const normalGas = Number(proposal.gasUsed) + Number(finalization.gasUsed);
    const normalRecordedFeeWei = BigInt(proposal.totalFeeWei) + BigInt(finalization.totalFeeWei);
    const byType = [];
    for (const type of config.expected.challengeTypes) {
        const challenges = receipts.filter(record => record.component === `${type}_challenge`);
        const resolutions = receipts.filter(record => record.component === `${type}_resolution`);
        if (challenges.length !== config.expected.measurementsPerChallengeType
            || resolutions.length !== config.expected.measurementsPerChallengeType) {
            throw new Error(`E9 ${type} receipt count mismatch`);
        }
        const challengeGas = mean(challenges.map(row => row.gasUsed));
        const resolutionGas = mean(resolutions.map(row => row.gasUsed));
        const marginalGas = challengeGas + resolutionGas;
        const marginalRecordedFeeWei = mean(challenges.map(row => Number(row.totalFeeWei)))
            + mean(resolutions.map(row => Number(row.totalFeeWei)));
        const proof = scalability.byType[type];
        byType.push({
            challenge_type: type,
            samples: challenges.length,
            proving_time_mean_s: proof.provingTimeMs.mean / 1000,
            challenge_gas_mean: challengeGas,
            resolution_gas_mean: resolutionGas,
            marginal_challenge_gas: marginalGas,
            challenged_lifecycle_gas: normalGas + marginalGas,
            challenged_vs_normal_ratio: (normalGas + marginalGas) / normalGas,
            marginal_overhead_fraction: marginalGas / normalGas,
            marginal_recorded_fee_wei: marginalRecordedFeeWei,
            challenged_lifecycle_recorded_fee_wei: Number(normalRecordedFeeWei) + marginalRecordedFeeWei
        });
    }
    const averageMarginalGas = mean(byType.map(row => row.marginal_challenge_gas));
    const averageValidChallengeLifecycleGas = normalGas + averageMarginalGas;
    const oneOfEachMarginalGas = byType.reduce((sum, row) => sum + row.marginal_challenge_gas, 0);
    const oneOfEachLifecycleGas = normalGas + oneOfEachMarginalGas;
    const actualCampaignGas = receipts.reduce((sum, row) => sum + Number(row.gasUsed), 0);
    const actualCampaignRecordedFeeWei = receipts.reduce((sum, row) => sum + BigInt(row.totalFeeWei), 0n);

    const lifecycleRows = [
        { lifecycle: "normal_proposal_plus_finalization", challenge_type: "none", gas: normalGas,
            marginal_gas_vs_normal: 0, ratio_vs_normal: 1,
            recorded_fee_wei: normalRecordedFeeWei.toString(), interpretation: "observed_normal_path" },
        ...byType.map(row => ({ lifecycle: "one_valid_challenge_plus_normal_finalization",
            challenge_type: row.challenge_type, gas: row.challenged_lifecycle_gas,
            marginal_gas_vs_normal: row.marginal_challenge_gas, ratio_vs_normal: row.challenged_vs_normal_ratio,
            recorded_fee_wei: Math.round(row.challenged_lifecycle_recorded_fee_wei),
            interpretation: "normal_path_plus_mean_observed_challenge_and_resolution" })),
        { lifecycle: "one_valid_challenge_of_each_class_plus_normal_finalization", challenge_type: "all_four",
            gas: oneOfEachLifecycleGas, marginal_gas_vs_normal: oneOfEachMarginalGas,
            ratio_vs_normal: oneOfEachLifecycleGas / normalGas, recorded_fee_wei: "",
            interpretation: "diagnostic_bundle_not_exhaustive_dispute" },
        { lifecycle: "observed_12_challenge_testnet_campaign", challenge_type: "three_each",
            gas: actualCampaignGas, marginal_gas_vs_normal: actualCampaignGas - normalGas,
            ratio_vs_normal: actualCampaignGas / normalGas, recorded_fee_wei: actualCampaignRecordedFeeWei.toString(),
            interpretation: "measurement_campaign_not_expected_production_frequency" }
    ];
    const gasPriceRows = [];
    for (const gasPriceGwei of config.sensitivity.gasPriceGwei) {
        for (const [lifecycle, gas] of [["normal", normalGas], ["average_one_valid_challenge", averageValidChallengeLifecycleGas],
            ["one_of_each_valid_challenge", oneOfEachLifecycleGas]]) {
            gasPriceRows.push({ gas_price_gwei: gasPriceGwei, lifecycle, gas,
                execution_cost_eth: gas * gasPriceGwei / 1e9,
                note: "execution-gas sensitivity only; excludes L1 data fee and token-price conversion" });
        }
    }
    const frequencyRows = config.sensitivity.disputeFrequencies.map(frequency => {
        const expectedGas = normalGas + frequency * averageMarginalGas;
        return { dispute_frequency: frequency, expected_gas_per_proposal: expectedGas,
            expected_extra_gas: expectedGas - normalGas, ratio_vs_normal: expectedGas / normalGas,
            expected_cost_eth_at_1_gwei: expectedGas / 1e9,
            challenge_mix: config.sensitivity.challengeMix };
    });
    const thresholdRows = config.sensitivity.allowedExpectedOverheadFractions.map(fraction => ({
        allowed_expected_overhead_fraction: fraction,
        maximum_dispute_frequency: Math.min(1, fraction * normalGas / averageMarginalGas),
        normal_gas: normalGas, average_marginal_valid_challenge_gas: averageMarginalGas
    }));
    const challengerBreakEvenRows = config.sensitivity.gasPriceGwei.map(gasPriceGwei => {
        const meanChallengeOnlyGas = mean(byType.map(row => row.challenge_gas_mean));
        const challengeTxCostEth = meanChallengeOnlyGas * gasPriceGwei / 1e9;
        const bondEth = config.expected.proposalBondEth;
        return { gas_price_gwei: gasPriceGwei, mean_challenge_transaction_gas: meanChallengeOnlyGas,
            challenge_transaction_cost_eth: challengeTxCostEth, bond_eth: bondEth,
            minimum_invalid_proposal_probability_for_challenger_break_even: (1 + challengeTxCostEth / bondEth) / 2,
            assumptions: "challenger pays challenge tx only; successful invalid challenge nets one bond; honest valid response loses one bond; timeout/censorship/value-of-capital excluded" };
    });

    const summary = {
        schemaVersion: 1, protocolVersion: config.protocolVersion, runId,
        sourceRunId: config.source.runId, network: manifest.network, chainId: manifest.chainId,
        noNewTransactions: true, normalPath: {
            proposalGas: Number(proposal.gasUsed), finalizationGas: Number(finalization.gasUsed),
            gas: normalGas, recordedFeeWei: normalRecordedFeeWei.toString(), proposalBondWei: manifest.proposalBondWei,
            proposalBondState: manifest.proposalBondState
        },
        validChallengeTypes: byType, averageMarginalValidChallengeGas: averageMarginalGas,
        averageValidChallengeLifecycleGas, oneOfEachMarginalGas, oneOfEachLifecycleGas,
        actualMeasuredCampaign: { challenges: config.expected.challengeTypes.length * config.expected.measurementsPerChallengeType,
            gas: actualCampaignGas, recordedFeeWei: actualCampaignRecordedFeeWei.toString() },
        formulas: {
            expectedGas: "E[G] = G_normal + p * sum_t(q_t * DeltaG_t)",
            equalMixExpectedGas: `E[G] = ${normalGas} + p * ${averageMarginalGas}`,
            maximumDisputeFrequencyForGasBudget: "p_max = min(1, (G_budget - G_normal) / average_DeltaG)",
            maximumDisputeFrequencyForOverheadFraction: "p_max = min(1, overhead_fraction * G_normal / average_DeltaG)",
            challengerBreakEven: "q_invalid >= (1 + C_challenge/BOND) / 2 under the stated binary-payoff assumptions"
        },
        claimBoundary: config.claimBoundary,
        decision: DECISION
    };

    const outputDir = path.join(ROOT, "evidence", config.output.folder, runId);
    console.log("CHARON review E9 dispute-economics post-processing preflight");
    console.log(`  Source:      ${config.source.runId}; receipts=${receipts.length}`);
    console.log(`  Normal gas:  ${normalGas}`);
    console.log(`  Average valid-challenge marginal gas: ${averageMarginalGas}`);
    console.log(`  Output:      ${outputDir}`);
    if (!run) { console.log("Preflight passed. No output was written (add --run)."); return; }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });
    writeCsv(path.join(outputDir, "lifecycle-gas.csv"), lifecycleRows);
    writeCsv(path.join(outputDir, "challenge-class-economics.csv"), byType);
    writeCsv(path.join(outputDir, "gas-price-sensitivity.csv"), gasPriceRows);
    writeCsv(path.join(outputDir, "dispute-frequency-sensitivity.csv"), frequencyRows);
    writeCsv(path.join(outputDir, "overhead-budget-thresholds.csv"), thresholdRows);
    writeCsv(path.join(outputDir, "challenger-break-even.csv"), challengerBreakEvenRows);
    atomicJson(path.join(outputDir, "summary.json"), summary);
    atomicJson(path.join(outputDir, "gate.json"), { schemaVersion: 1, protocolVersion: config.protocolVersion,
        runId, noNewTransactions: true, frozenSourcesVerified: true, decision: DECISION,
        claimBoundary: config.claimBoundary });
    atomicJson(path.join(outputDir, "complete.json"), { schemaVersion: 1, runId, decision: DECISION, complete: true });
    writeRunManifest({ projectRoot: ROOT, outputDir, scenario: "review-e9-dispute-economics",
        seed: "DETERMINISTIC_POSTPROCESSING", config, files: ["lifecycle-gas.csv", "challenge-class-economics.csv",
            "gas-price-sensitivity.csv", "dispute-frequency-sensitivity.csv", "overhead-budget-thresholds.csv",
            "challenger-break-even.csv", "summary.json", "gate.json", "complete.json"] });
    console.log(`Review E9 evidence written to ${outputDir}`);
    for (const row of byType) console.log(`  ${row.challenge_type}: marginal=${row.marginal_challenge_gas.toFixed(0)} challenged=${row.challenged_lifecycle_gas.toFixed(0)} ratio=${row.challenged_vs_normal_ratio.toFixed(3)}x`);
    console.log(`  one-of-each diagnostic lifecycle: ${oneOfEachLifecycleGas.toFixed(0)} gas`);
    console.log(`  Decision: ${DECISION}`);
}

if (require.main === module) main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });

module.exports = { transactionType };
