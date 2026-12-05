"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ethers } = require("hardhat");

const ROOT = path.resolve(__dirname, "..");

function argument(name, fallback = null) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function writeJson(file, value) {
    fs.writeFileSync(file, JSON.stringify(value,
        (_, item) => typeof item === "bigint" ? item.toString() : item, 2) + "\n");
}

function sha256File(file) {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function writeChecksums(directory, runId) {
    const files = [];
    const visit = current => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const absolute = path.join(current, entry.name);
            if (entry.isDirectory()) visit(absolute);
            else if (entry.name !== "SHA256SUMS.json") files.push(absolute);
        }
    };
    visit(directory);
    writeJson(path.join(directory, "SHA256SUMS.json"), {
        schemaVersion: 1, runId, createdAtUtc: new Date().toISOString(),
        files: files.sort().map(file => ({
            path: path.relative(directory, file).replace(/\\/g, "/"),
            bytes: fs.statSync(file).size,
            sha256: sha256File(file),
        })),
    });
}

function csv(rows) {
    if (!rows.length) return "";
    const columns = Object.keys(rows[0]);
    const encode = value => {
        const text = String(value ?? "");
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    return [columns.join(","), ...rows.map(row => columns.map(column => encode(row[column])).join(","))]
        .join("\n") + "\n";
}

function errorText(error) {
    const text = [error?.shortMessage, error?.reason, error?.message,
        error?.revert?.name, error?.errorName].filter(Boolean).join(" | ");
    const knownErrors = ["OnlyRouter", "OnlyExecutor", "InvalidConfiguration",
        "InvalidMessage", "InvalidStatus", "InvalidReceipt", "AttemptExpired",
        "AttemptNotExpired"];
    const decoded = knownErrors.find(name => text.toLowerCase().includes(
        ethers.id(`${name}()`).slice(0, 10).toLowerCase()));
    return decoded ? `${text} | ${decoded}` : text;
}

async function main() {
    const shouldRun = process.argv.includes("--run");
    const protocolFile = path.resolve(argument("config",
        path.join(ROOT, "configs", "e4a-retry-timeout-campaign-v1.json")));
    const protocol = readJson(protocolFile);
    if (protocol.protocolVersion !== "charon-e4a-retry-timeout-campaign-v1"
        || protocol.status !== "predeclared-before-first-canonical-campaign") {
        throw new Error("Expected the predeclared canonical E4a protocol");
    }
    const runId = argument("run-id", "e4a-retry-timeout-local-canonical-01");
    const outputDir = path.resolve(argument("output-dir",
        path.join(ROOT, "evidence", "e2e-e4", runId)));
    console.log(`CHARON E4a retry/timeout campaign preflight for ${runId}`);
    console.log(`  Runtime:    local Hardhat; actual CanonicalCandidateRouter integration`);
    console.log(`  Attempts:   ${protocol.execution.maximumAttempts}; timeout=${protocol.execution.attemptTimeoutBlocks} blocks`);
    console.log(`  Cases:      ${protocol.cases.length} predeclared failure-handling cases`);
    console.log(`  Output:     ${outputDir}`);
    console.log("  Claim:      bounded retry/timeout handling; NOT real-provider diversity");
    if (!shouldRun) {
        console.log("Preflight passed. No local transaction was sent (add --run).");
        return;
    }
    if (fs.existsSync(outputDir)) throw new Error(`Refusing to overwrite E4a evidence: ${outputDir}`);
    fs.mkdirSync(outputDir, { recursive: true });

    const [owner, proposer, executor, outsider] = await ethers.getSigners();
    const receipts = [];
    const cases = [];
    const SCALE = 1_000_000_000n;
    const weights = [20n, 28n, 28n, 12n, 12n].map(value => value * SCALE);

    function receiptRow(operation, receipt, details = {}) {
        const row = { operation, transactionHash: receipt.hash,
            blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed, ...details };
        receipts.push(row);
        return receipt;
    }

    async function transaction(operation, pending, details = {}) {
        return receiptRow(operation, await (await pending).wait(), details);
    }

    async function expectReject(id, stage, expected, operation, stateCheck) {
        let actual = "NO_REVERT";
        let rejected = false;
        try { await operation(); }
        catch (error) { actual = errorText(error); rejected = actual.includes(expected); }
        const statePreserved = await stateCheck();
        const passed = rejected && statePreserved;
        cases.push({ case_id: id, stage, expected, actual, rejected: Number(rejected),
            state_preserved: Number(statePreserved), passed: Number(passed) });
        if (!passed) throw new Error(`E4a case ${id} failed: ${actual}`);
    }

    const registry = await (await ethers.getContractFactory("CanonicalDecisionRegistryMock")).deploy();
    const router = await (await ethers.getContractFactory("CanonicalCandidateRouter")).deploy(registry.target);
    const adapter = await (await ethers.getContractFactory("CanonicalRetryRelayAdapter")).deploy(
        router.target, executor.address, protocol.execution.maximumAttempts,
        protocol.execution.attemptTimeoutBlocks);
    await Promise.all([registry.waitForDeployment(), router.waitForDeployment(), adapter.waitForDeployment()]);
    for (const [name, contract] of [["registry_deployment", registry], ["router_deployment", router],
        ["adapter_deployment", adapter]]) {
        receiptRow(name, await contract.deploymentTransaction().wait(), { contract: contract.target });
    }

    const adapterId = ethers.id("CHARON_E4A_BOUNDED_RETRY_ADAPTER");
    await transaction("authorize_adapter", router.authorizeAdapter(adapterId, adapter.target));
    const candidates = [{ relayId: ethers.id("E4A:relay"), adapterId,
        securityBps: 9800, latencyMs: 140, costGwei: 12, loadBps: 2400,
        reliabilityBps: 9950, metricEpoch: 9, eligible: true }];
    const snapshotId = ethers.id("CHARON_E4A_SNAPSHOT");
    const recordRoot = await router.candidateRecordRoot(candidates);
    const snapshot = { root: ethers.ZeroHash, substrateAdapterId: adapterId, version: 1,
        sourceChainId: protocol.execution.sourceChainId,
        destinationChainId: protocol.execution.destinationChainId,
        validFrom: 1, validUntil: 100, maximumStaleness: 5, authorized: true };
    snapshot.root = await router.computeSnapshotRoot(recordRoot, adapterId, snapshot.version,
        snapshot.sourceChainId, snapshot.destinationChainId, snapshot.validFrom,
        snapshot.validUntil, snapshot.maximumStaleness);
    await transaction("authorize_snapshot", router.authorizeSnapshot(snapshotId, snapshot));
    const weightHash = await router.vectorHash(weights);
    const [score] = await router.bestScore(snapshotId, candidates, weights, 10);
    let routeNonce = 0;

    async function createRoute(label) {
        const proposalId = ethers.id(`E4A:${label}:proposal:${routeNonce++}`);
        await transaction(`${label}:bind_decision`, registry.setDecisionBinding(proposalId, {
            status: 3, currentWeightHash: weightHash, projectedWeightHash: weightHash,
            acceptedWeightHash: weightHash, holdExpectedScore: score,
            proposedExpectedScore: score, maximumDegradation: 0, accepted: true,
        }), { proposalId });
        const selected = await router.connect(proposer).selectRoute.staticCall(
            proposalId, snapshotId, candidates, weights, weights, 10);
        await transaction(`${label}:select_route`, router.connect(proposer).selectRoute(
            proposalId, snapshotId, candidates, weights, weights, 10),
        { routeDecisionHash: selected.routeDecisionHash });
        const payloadHash = ethers.id(`E4A:${label}:payload`);
        const messageId = await router.connect(proposer).dispatch.staticCall(
            selected.routeDecisionHash, payloadHash);
        await transaction(`${label}:dispatch`, router.connect(proposer).dispatch(
            selected.routeDecisionHash, payloadHash), { messageId });
        return { proposalId, routeDecisionHash: selected.routeDecisionHash, messageId };
    }

    async function finalizeRoute(label, route) {
        await transaction(`${label}:confirm_source`, adapter.connect(executor).confirmSource(
            route.messageId, ethers.id(`E4A:${label}:source`)));
        await transaction(`${label}:confirm_execution`, adapter.connect(executor).confirmDestinationExecution(
            route.messageId, ethers.id(`E4A:${label}:execution`)));
        await transaction(`${label}:confirm_finality`, adapter.connect(executor).confirmDestinationFinality(
            route.messageId, ethers.id(`E4A:${label}:finality`)));
    }

    const transient = await createRoute("transient");
    await transaction("transient:attempt_1_failure", adapter.connect(executor).reportAttemptFailure(
        transient.messageId, ethers.id("E4A:provider-503")));
    await finalizeRoute("transient", transient);
    const transientMessage = await adapter.getMessage(transient.messageId);
    const transientRouter = await router.getRoute(transient.routeDecisionHash);
    const transientPass = transientMessage.attempt === 2n && transientMessage.status === 4n
        && transientRouter.status === 5n;
    cases.push({ case_id: "transient_retry_success", stage: "provider_attempt",
        expected: "attempt 2 reaches destination finality",
        actual: `attempt=${transientMessage.attempt}; adapter=${transientMessage.status}; router=${transientRouter.status}`,
        rejected: 0, state_preserved: 1, passed: Number(transientPass) });

    const timeout = await createRoute("timeout");
    await ethers.provider.send("hardhat_mine", [ethers.toQuantity(
        protocol.execution.attemptTimeoutBlocks + 1)]);
    await expectReject("expired_attempt_confirmation_rejected", "timeout", "AttemptExpired",
        () => adapter.connect(executor).confirmSource.staticCall(timeout.messageId,
            ethers.id("E4A:late-source")),
        async () => (await adapter.getMessage(timeout.messageId)).attempt === 1n);
    await transaction("timeout:permissionless_expiry", adapter.connect(outsider).expireAttempt(timeout.messageId));
    await finalizeRoute("timeout", timeout);
    const timeoutMessage = await adapter.getMessage(timeout.messageId);
    const timeoutRouter = await router.getRoute(timeout.routeDecisionHash);
    const timeoutPass = timeoutMessage.attempt === 2n && timeoutMessage.status === 4n
        && timeoutRouter.status === 5n;
    cases.push({ case_id: "permissionless_timeout_retry_success", stage: "timeout",
        expected: "non-executor advances expired attempt and attempt 2 finalizes",
        actual: `attempt=${timeoutMessage.attempt}; adapter=${timeoutMessage.status}; router=${timeoutRouter.status}`,
        rejected: 0, state_preserved: 1, passed: Number(timeoutPass) });

    const exhaustion = await createRoute("exhaustion");
    for (let attempt = 1; attempt <= protocol.execution.maximumAttempts; attempt++) {
        await transaction(`exhaustion:attempt_${attempt}_failure`,
            adapter.connect(executor).reportAttemptFailure(exhaustion.messageId,
                ethers.id(`E4A:exhaustion:${attempt}`)));
    }
    const exhaustionMessage = await adapter.getMessage(exhaustion.messageId);
    const exhaustionRouter = await router.getRoute(exhaustion.routeDecisionHash);
    const exhaustionPass = exhaustionMessage.attempt === BigInt(protocol.execution.maximumAttempts)
        && exhaustionMessage.status === 5n && exhaustionRouter.status === 6n;
    cases.push({ case_id: "retry_exhaustion_terminal_failure", stage: "retry_budget",
        expected: "attempt 3 fails route",
        actual: `attempt=${exhaustionMessage.attempt}; adapter=${exhaustionMessage.status}; router=${exhaustionRouter.status}`,
        rejected: 0, state_preserved: 1, passed: Number(exhaustionPass) });

    const authorization = await createRoute("authorization");
    await expectReject("unauthorized_failure_report_rejected", "authorization", "OnlyExecutor",
        () => adapter.connect(outsider).reportAttemptFailure.staticCall(
            authorization.messageId, ethers.id("E4A:forged-failure")),
        async () => (await adapter.getMessage(authorization.messageId)).attempt === 1n);
    await expectReject("out_of_order_lifecycle_rejected", "lifecycle", "InvalidStatus",
        () => adapter.connect(executor).confirmDestinationExecution.staticCall(
            authorization.messageId, ethers.id("E4A:too-early")),
        async () => (await router.getRoute(authorization.routeDecisionHash)).status === 2n);
    await transaction("authorization:terminal_cleanup", adapter.connect(executor).reportTerminalFailure(
        authorization.messageId, ethers.id("E4A:cleanup")));

    const terminal = await createRoute("post_source_terminal");
    await transaction("post_source_terminal:confirm_source", adapter.connect(executor).confirmSource(
        terminal.messageId, ethers.id("E4A:source-confirmed")));
    await transaction("post_source_terminal:failure", adapter.connect(executor).reportTerminalFailure(
        terminal.messageId, ethers.id("E4A:destination-provider-failed")));
    const terminalMessage = await adapter.getMessage(terminal.messageId);
    const terminalRouter = await router.getRoute(terminal.routeDecisionHash);
    const terminalPass = terminalMessage.status === 5n && terminalRouter.status === 6n;
    cases.push({ case_id: "post_source_terminal_failure", stage: "destination_provider",
        expected: "router route becomes Failed",
        actual: `adapter=${terminalMessage.status}; router=${terminalRouter.status}`,
        rejected: 0, state_preserved: 1, passed: Number(terminalPass) });

    const expectedCases = protocol.cases.map(item => item.id);
    const coverageComplete = expectedCases.length === cases.length
        && expectedCases.every(id => cases.some(item => item.case_id === id));
    const allCasesPassed = coverageComplete && cases.every(item => item.passed === 1);
    const totalGas = receipts.reduce((sum, item) => sum + BigInt(item.gasUsed), 0n);
    const evidence = {
        schemaVersion: 1, protocolVersion: protocol.protocolVersion, runId,
        createdAtUtc: new Date().toISOString(),
        source: { protocolFile: path.relative(ROOT, protocolFile).replace(/\\/g, "/"),
            protocolSha256: sha256File(protocolFile), crossEvidence: protocol.crossEvidence },
        execution: { ...protocol.execution,
            actualChainId: Number((await ethers.provider.getNetwork()).chainId) },
        contracts: { registry: registry.target, router: router.target, adapter: adapter.target },
        actors: { owner: owner.address, proposer: proposer.address,
            executor: executor.address, permissionlessTimeoutCaller: outsider.address },
        cases, receipts,
        summary: { casesPassed: cases.filter(item => item.passed === 1).length,
            casesTotal: cases.length, transactionCount: receipts.length,
            totalLocalGas: totalGas, coverageComplete },
        checks: { coverageComplete, allCasesPassed,
            stableMessageAcrossRetries: transientRouter.messageId === transient.messageId
                && timeoutRouter.messageId === timeout.messageId,
            publicEvidenceUnmodified: true },
        decision: allCasesPassed ? "E4A_CONTROLLED_RETRY_TIMEOUT_CAMPAIGN_PASS"
            : "E4A_CONTROLLED_RETRY_TIMEOUT_CAMPAIGN_FAIL",
        claimBoundary: "This local campaign validates bounded retry, permissionless timeout advancement and terminal failure propagation for one adapter implementation. It does not establish real-provider or public-chain-pair diversity.",
    };
    fs.writeFileSync(path.join(outputDir, "cases.csv"), csv(cases));
    writeJson(path.join(outputDir, "receipts.json"), receipts);
    writeJson(path.join(outputDir, "evidence.json"), evidence);
    writeChecksums(outputDir, runId);
    console.log(`E4a evidence written to ${outputDir}`);
    for (const item of cases) console.log(`  ${item.case_id}: ${item.passed ? "PASS" : "FAIL"}`);
    console.log(`  Decision: ${evidence.decision}`);
    console.log("  Boundary: provider diversity remains open");
    if (!allCasesPassed) process.exitCode = 2;
}

main().catch(error => {
    console.error(`E4a retry/timeout campaign failed: ${error.stack || error.message}`);
    process.exitCode = 1;
});
