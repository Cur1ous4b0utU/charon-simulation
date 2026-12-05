/**
 * Deploy contracts to a local relay chain node.
 * 
 * On relayChain1 (primary hub): Deploys ALL contracts including NewRelayRegistry + OptimisticModelRegistry
 * On relayChain2-10: Deploys only Verifier + RelayRegistry + TargetApp
 *
 * Usage: npx hardhat run script/deploy.js --network relayChain1
 */
const hre = require("hardhat");
const fs = require("fs");

async function main() {
    const [deployer] = await hre.ethers.getSigners();
    const networkName = hre.network.name;
    const isPrimary = networkName === "relayChain1";

    console.log(`\n📦 Deploying to ${networkName} (${isPrimary ? 'PRIMARY HUB' : 'relay node'})`);
    console.log(`   Account: ${deployer.address}`);

    // 1. Deploy Verifier (all nodes)
    console.log("  1. Deploying Groth16Verifier...");
    const Verifier = await hre.ethers.getContractFactory("Groth16Verifier");
    const verifier = await Verifier.deploy();
    await verifier.waitForDeployment();
    console.log(`     ✅ Verifier: ${verifier.target}`);
    await save(networkName, "Groth16Verifier", verifier);

    // 2. Deploy RelayRegistry (all nodes - for batch ZKP relay)
    console.log("  2. Deploying RelayRegistry...");
    const Registry = await hre.ethers.getContractFactory("RelayRegistry");
    const registry = await Registry.deploy(verifier.target);
    await registry.waitForDeployment();
    console.log(`     ✅ RelayRegistry: ${registry.target}`);
    await save(networkName, "RelayRegistry", registry);

    // 3. Deploy TargetReceiver (all nodes - for Prover SC→RC targeting)
    console.log("  3. Deploying TargetReceiver...");
    const Target = await hre.ethers.getContractFactory("TargetReceiver");
    const target = await Target.deploy(verifier.target);
    await target.waitForDeployment();
    console.log(`     ✅ TargetApp: ${target.target}`);
    await save(networkName, "TargetApp", target);

    // === PRIMARY HUB ONLY (relayChain1) ===
    if (isPrimary) {
        // 4a. Deploy WesolowskiVDF (Proof of Data verifier)
        console.log("  4a. Deploying WesolowskiVDF...");
        const VDF = await hre.ethers.getContractFactory("WesolowskiVDF");
        const vdfContract = await VDF.deploy();
        await vdfContract.waitForDeployment();
        console.log(`     ✅ WesolowskiVDF: ${vdfContract.target}`);
        await save(networkName, "WesolowskiVDF", vdfContract);

        // 4a-v2. Deploy the full RSA-2048 Wesolowski verifier alongside the
        // legacy uint256 verifier so old experiment ABIs remain reproducible.
        console.log("  4a-v2. Deploying WesolowskiVDFV2...");
        const VDFV2 = await hre.ethers.getContractFactory("WesolowskiVDFV2");
        const vdfV2Contract = await VDFV2.deploy();
        await vdfV2Contract.waitForDeployment();
        console.log(`     âœ… WesolowskiVDFV2: ${vdfV2Contract.target}`);
        await save(networkName, "WesolowskiVDFV2", vdfV2Contract);

        // 4b. Deploy MetricsVerifier (ZK proof verifier for metrics)
        console.log("  4b. Deploying MetricsVerifier...");
        const MV = await hre.ethers.getContractFactory("MetricsVerifier");
        const mvContract = await MV.deploy();
        await mvContract.waitForDeployment();
        console.log(`     ✅ MetricsVerifier: ${mvContract.target}`);
        await save(networkName, "MetricsVerifier", mvContract);

        // 4c. Deploy NewRelayRegistry (MAUT + VDF + ZK-TLS)
        console.log("  4c. Deploying NewRelayRegistry (MAUT engine)...");
        const NewReg = await hre.ethers.getContractFactory("NewRelayRegistry");
        const newReg = await NewReg.deploy(
            verifier.target,       // _verifierAddress (Groth16 batch verifier)
            deployer.address,      // _initialDAOAddress (deployer = governor)
            vdfContract.target,    // _vdfVerifier (legacy uint256 compatibility path)
            mvContract.target,     // _zkVerifier (REAL MetricsVerifier)
            verifier.target        // _poseidonHasher (placeholder - Poseidon not deployed on-chain)
        );
        await newReg.waitForDeployment();
        await (await newReg.setVdfVerifierV2(vdfV2Contract.target)).wait();
        console.log(`     ✅ NewRelayRegistry: ${newReg.target}`);
        await save(networkName, "NewRelayRegistry", newReg);

        // 4d. Deploy commitment-bound robust aggregation verifier.
        console.log("  4d. Deploying RobustAggregationVerifier...");
        const Robust = await hre.ethers.getContractFactory("RobustAggregationVerifier");
        const robustContract = await Robust.deploy();
        await robustContract.waitForDeployment();
        console.log(`     RobustAggregationVerifier: ${robustContract.target}`);
        await save(networkName, "RobustAggregationVerifier", robustContract);

        // 4e. Deploy private-sample metrics aggregation verifier.
        console.log("  4e. Deploying MetricsAggregateVerifier...");
        const MetricsAggregate = await hre.ethers.getContractFactory("MetricsAggregateVerifier");
        const metricsAggregateContract = await MetricsAggregate.deploy();
        await metricsAggregateContract.waitForDeployment();
        console.log(`     MetricsAggregateVerifier: ${metricsAggregateContract.target}`);
        await save(networkName, "MetricsAggregateVerifier", metricsAggregateContract);

        const localReclaimVerifier = process.env.LOCAL_RECLAIM_VERIFIER_ADDRESS;
        if (localReclaimVerifier) {
            await (await newReg.setIntegratedVerifiers(
                localReclaimVerifier,
                metricsAggregateContract.target
            )).wait();
            console.log(`     Integrated Reclaim verifier: ${localReclaimVerifier}`);
        } else {
            console.log("     Integrated path not enabled locally: set LOCAL_RECLAIM_VERIFIER_ADDRESS.");
        }

        // 5. Deploy OptimisticModelRegistry (Proof of Training)
        console.log("  5. Deploying OptimisticModelRegistry...");
        const OMR = await hre.ethers.getContractFactory("OptimisticModelRegistry");
        const omr = await OMR.deploy(newReg.target, robustContract.target);
        await omr.waitForDeployment();
        await (await newReg.setOptimisticRegistry(omr.target)).wait();
        console.log(`     ✅ OptimisticModelRegistry: ${omr.target}`);
        await save(networkName, "OptimisticModelRegistry", omr);

        // Print .env values
        console.log("\n  ============================================");
        console.log("  📋 Copy these to .env:");
        console.log(`  LOCAL_REGISTRY_ADDRESS="${newReg.target}"`);
        console.log(`  OPTIMISTIC_REGISTRY_ADDRESS="${omr.target}"`);
        console.log("  ============================================");
    }

    console.log(`\n🎉 Deploy complete for ${networkName}!\n`);
}

async function save(network, name, contract) {
    const dir = `./deployments/${network}`;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const deploymentTx = contract.deploymentTransaction();
    const receipt = await deploymentTx.wait();
    const chain = await hre.ethers.provider.getNetwork();
    const block = await hre.ethers.provider.getBlock(receipt.blockNumber);
    const gasPrice = receipt.gasPrice || 0n;
    fs.writeFileSync(`${dir}/${name}.json`, JSON.stringify({
        schemaVersion: 2,
        address: await contract.getAddress(),
        network,
        chainId: Number(chain.chainId),
        deploymentTransactionHash: receipt.hash,
        deployer: receipt.from,
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        blockTimestampUtc: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
        gasUsed: receipt.gasUsed.toString(),
        effectiveGasPriceWei: gasPrice.toString(),
        transactionCostWei: (receipt.gasUsed * gasPrice).toString()
    }, null, 2));
}

main().catch(e => { console.error(e); process.exitCode = 1; });
