"use strict";

const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_INPUT = path.join(ROOT, "evidence", "e2c-deployment",
    "e2c-full-stack-deployment-01", "recovery-input.json");
const E1B = path.join(ROOT, "evidence", "e2e-e1b",
    "e1b-revision2-local-canonical-01", "evidence.json");
const InferenceArtifact = require("../artifacts/contracts/FixedPointInferenceVerifier.sol/FixedPointInferenceVerifier.json");
const PolicyArtifact = require("../artifacts/contracts/FixedPointPolicyVerifier.sol/FixedPointPolicyVerifier.json");
const RegistryArtifact = require("../artifacts/contracts/OptimisticInferenceRegistryV2.sol/OptimisticInferenceRegistryV2.json");
const RouterArtifact = require("../artifacts/contracts/CanonicalCandidateRouter.sol/CanonicalCandidateRouter.json");

function argument(name, fallback) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : fallback;
}
function provider(url) {
    const request = new ethers.FetchRequest(url); request.timeout = 15_000;
    return new ethers.JsonRpcProvider(request, 84532, { staticNetwork: true });
}
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }

async function main() {
    if (!process.env.BASE_SEPOLIA_RPC_URL || !process.env.MY_PRIVATE_KEY) {
        throw new Error("Missing BASE_SEPOLIA_RPC_URL or MY_PRIVATE_KEY");
    }
    const inputFile = path.resolve(argument("input", DEFAULT_INPUT));
    const input = readJson(inputFile); const e1b = readJson(E1B);
    const rpc = provider(process.env.BASE_SEPOLIA_RPC_URL);
    const signer = new ethers.Wallet(process.env.MY_PRIVATE_KEY, rpc);
    const names = ["inferenceDeployment", "policyDeployment", "registryDeployment", "routerDeployment"];
    const recovered = {};
    console.log(`E2C partial source deployment diagnosis for ${input.runId}`);
    for (const name of names) {
        const hash = input.transactions[name];
        const [tx, receipt] = await Promise.all([rpc.getTransaction(hash), rpc.getTransactionReceipt(hash)]);
        if (!tx || !receipt) throw new Error(`${name}: missing transaction or receipt ${hash}`);
        recovered[name] = { transactionHash: hash, nonce: tx.nonce, status: Number(receipt.status),
            blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed.toString(),
            contractAddress: receipt.contractAddress };
        console.log(`  ${name}: status=${receipt.status} nonce=${tx.nonce} address=${receipt.contractAddress}`);
        if (Number(receipt.status) !== 1 || !receipt.contractAddress
            || await rpc.getCode(receipt.contractAddress) === "0x") {
            throw new Error(`${name}: deployment is not recoverable`);
        }
    }
    const inference = new ethers.Contract(recovered.inferenceDeployment.contractAddress,
        InferenceArtifact.abi, rpc);
    const policy = new ethers.Contract(recovered.policyDeployment.contractAddress,
        PolicyArtifact.abi, rpc);
    const registry = new ethers.Contract(recovered.registryDeployment.contractAddress,
        RegistryArtifact.abi, signer);
    const router = new ethers.Contract(recovered.routerDeployment.contractAddress,
        RouterArtifact.abi, rpc);
    const modelCommitment = e1b.source.modelCommitmentSha256.startsWith("0x")
        ? e1b.source.modelCommitmentSha256 : `0x${e1b.source.modelCommitmentSha256}`;
    const modelRoot = e1b.commitments.modelNeuronRoot;
    const bindings = {
        signer: signer.address,
        registryOwner: await registry.owner(),
        registryInference: await registry.inferenceVerifier(),
        registryPolicy: await registry.policyVerifier(),
        routerOwner: await router.owner(),
        routerRegistry: await router.inferenceRegistry(),
        modelCommitment,
        modelRoot,
        currentAuthorizedRoot: await registry.authorizedModelRoots(modelCommitment),
        inferenceCodePresent: (await rpc.getCode(inference.target)) !== "0x",
        policyCodePresent: (await rpc.getCode(policy.target)) !== "0x"
    };
    console.log(`  Signer/registry owner: ${bindings.signer} / ${bindings.registryOwner}`);
    console.log(`  Router/registry binding: ${bindings.routerRegistry}`);
    console.log(`  Model commitment/root: ${modelCommitment} / ${modelRoot}`);
    let staticCall = { succeeds: false, gasEstimate: null, error: null };
    try {
        await registry.authorizeModel.staticCall(modelCommitment, modelRoot);
        staticCall.succeeds = true;
        staticCall.gasEstimate = (await registry.authorizeModel.estimateGas(modelCommitment, modelRoot)).toString();
        console.log(`  authorizeModel static call: PASS; estimated gas=${staticCall.gasEstimate}`);
    } catch (error) {
        staticCall.error = error.shortMessage || error.message || error.code || String(error);
        console.log(`  authorizeModel static call: FAIL; ${staticCall.error}`);
    }
    const result = { schemaVersion: 1, runId: input.runId, checkedAtUtc: new Date().toISOString(),
        recovered, bindings, staticCall,
        decision: staticCall.succeeds ? "SOURCE_DEPLOYMENTS_RECOVERABLE_AUTHORIZE_MODEL_CAN_RESUME"
            : "SOURCE_DEPLOYMENT_BINDING_ERROR_STOP" };
    const output = path.join(path.dirname(inputFile), "source-diagnosis.json");
    fs.writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
    console.log(`Diagnosis written to ${output}`);
    console.log(`Decision: ${result.decision}`);
}

main().catch(error => {
    console.error(`E2C source diagnosis failed: ${error.shortMessage || error.message || error.code || String(error)}`);
    process.exitCode = 1;
});
