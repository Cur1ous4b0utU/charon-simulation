/**
 * Deploy all Charon contracts to Base Sepolia testnet.
 * Usage: npx hardhat run script/deployAllBaseSepolia.js --network baseSepolia
 */
const hre = require("hardhat");
const fs = require("fs");

async function main() {
    const [deployer] = await hre.ethers.getSigners();
    console.log("Deploying Charon contracts to Base Sepolia");
    console.log("Account:", deployer.address);
    console.log("Balance:", (await hre.ethers.provider.getBalance(deployer.address)).toString());

    // 1. Deploy Verifier
    console.log("\n1️⃣  Deploying Groth16Verifier...");
    const Verifier = await hre.ethers.getContractFactory("Groth16Verifier");
    const verifier = await Verifier.deploy();
    await verifier.waitForDeployment();
    const verifierAddr = verifier.target;
    console.log(`   ✅ Verifier: ${verifierAddr}`);
    await save("Verifier", verifier);

    // 2. Deploy WesolowskiVDF (Proof of Data)
    console.log("\n2️⃣  Deploying WesolowskiVDF...");
    const VDF = await hre.ethers.getContractFactory("WesolowskiVDF");
    const vdfContract = await VDF.deploy();
    await vdfContract.waitForDeployment();
    const vdfAddr = vdfContract.target;
    console.log(`   ✅ WesolowskiVDF: ${vdfAddr}`);
    await save("WesolowskiVDF", vdfContract);

    // 2.5. Full bytes-based RSA-2048 Wesolowski verifier. The legacy verifier
    // remains deployed because the historical registry path uses its ABI.
    console.log("\n2.5 Deploying canonical RSA-2048 Wesolowski verifier...");
    const VDFV2 = await hre.ethers.getContractFactory("WesolowskiVDFV2");
    const vdfV2Contract = await VDFV2.deploy();
    await vdfV2Contract.waitForDeployment();
    const vdfV2Addr = vdfV2Contract.target;
    console.log(`   WesolowskiVDFV2: ${vdfV2Addr}`);
    await save("WesolowskiVDFV2", vdfV2Contract);

    // 3. Deploy MetricsVerifier (ZK-TLS proof verifier)
    console.log("\n3️⃣  Deploying MetricsVerifier...");
    const MV = await hre.ethers.getContractFactory("MetricsVerifier");
    const mvContract = await MV.deploy();
    await mvContract.waitForDeployment();
    const mvAddr = mvContract.target;
    console.log(`   ✅ MetricsVerifier: ${mvAddr}`);
    await save("MetricsVerifier", mvContract);

    // 3.5. Deploy commitment-bound robust aggregation verifier.
    console.log("\n3.5 Deploying RobustAggregationVerifier...");
    const Robust = await hre.ethers.getContractFactory("RobustAggregationVerifier");
    const robustContract = await Robust.deploy();
    await robustContract.waitForDeployment();
    const robustAddr = robustContract.target;
    console.log(`   RobustAggregationVerifier: ${robustAddr}`);
    await save("RobustAggregationVerifier", robustContract);

    // 3.6. Deploy private-sample metrics aggregation verifier.
    console.log("\n3.6 Deploying MetricsAggregateVerifier...");
    const MetricsAggregate = await hre.ethers.getContractFactory("MetricsAggregateVerifier");
    const metricsAggregateContract = await MetricsAggregate.deploy();
    await metricsAggregateContract.waitForDeployment();
    const metricsAggregateAddr = metricsAggregateContract.target;
    console.log(`   MetricsAggregateVerifier: ${metricsAggregateAddr}`);
    await save("MetricsAggregateVerifier", metricsAggregateContract);

    // 4. Deploy NewRelayRegistry
    console.log("\n4️⃣  Deploying NewRelayRegistry...");
    const Registry = await hre.ethers.getContractFactory("NewRelayRegistry");
    const registry = await Registry.deploy(
        verifierAddr,       // _verifierAddress (Groth16 batch verifier)
        deployer.address,   // _initialDAOAddress
        vdfAddr,            // _vdfVerifier (legacy uint256 compatibility path)
        mvAddr,             // _zkVerifier (REAL MetricsVerifier)
        verifierAddr        // _poseidonHasher (placeholder)
    );
    await registry.waitForDeployment();
    await (await registry.setVdfVerifierV2(vdfV2Addr)).wait();
    const reclaimVerifierAddress =
        process.env.RECLAIM_VERIFIER_ADDRESS ||
        "0xF90085f5Fd1a3bEb8678623409b3811eCeC5f6A5";
    await (await registry.setIntegratedVerifiers(
        reclaimVerifierAddress,
        metricsAggregateAddr
    )).wait();
    const registryAddr = registry.target;
    console.log(`   ✅ NewRelayRegistry: ${registryAddr}`);
    await save("NewRelayRegistry", registry);

    // 4.5. Deploy OptimisticModelRegistry (Proof of Training)
    console.log("\n4.5️⃣ Deploying OptimisticModelRegistry...");
    const OMR = await hre.ethers.getContractFactory("OptimisticModelRegistry");
    const omr = await OMR.deploy(registryAddr, robustAddr);
    await omr.waitForDeployment();
    await (await registry.setOptimisticRegistry(omr.target)).wait();
    const omrAddr = omr.target;
    console.log(`   ✅ OptimisticModelRegistry: ${omrAddr}`);
    await save("OptimisticModelRegistry", omr);

    // 5. Deploy SourceApp
    console.log("\n5️⃣  Deploying SourceApp...");
    const Source = await hre.ethers.getContractFactory("SourceApp");
    const source = await Source.deploy();
    await source.waitForDeployment();
    const sourceAddr = source.target;
    console.log(`   ✅ SourceApp: ${sourceAddr}`);
    await save("SourceApp", source);

    // 6. Deploy TargetReceiver
    console.log("\n6️⃣  Deploying TargetReceiver...");
    const Target = await hre.ethers.getContractFactory("TargetReceiver");
    const target = await Target.deploy(registryAddr);
    await target.waitForDeployment();
    const targetAddr = target.target;
    console.log(`   ✅ TargetReceiver: ${targetAddr}`);
    await save("TargetReceiver", target);

    // Summary
    console.log("\n" + "=".repeat(60));
    console.log("🎉 All contracts deployed to Base Sepolia!");
    console.log("=".repeat(60));
    console.log(`NEW_REGISTRY_ADDRESS="${registryAddr}"`);
    console.log(`SOURCE_APP_ADDRESS="${sourceAddr}"`);
    console.log(`TARGET_RECEIVER_ADDRESS="${targetAddr}"`);
    console.log(`VERIFIER_ADDRESS="${verifierAddr}"`);
    console.log(`ROBUST_AGGREGATION_VERIFIER_ADDRESS="${robustAddr}"`);
    console.log(`METRICS_AGGREGATE_VERIFIER_ADDRESS="${metricsAggregateAddr}"`);
    console.log(`RECLAIM_VERIFIER_ADDRESS="${reclaimVerifierAddress}"`);
    console.log("=".repeat(60));
    console.log("⚠️  Copy these addresses into your .env file!\n");
}

async function save(name, contract) {
    const dir = `./deployments/${hre.network.name}`;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const deploymentTx = contract.deploymentTransaction();
    const receipt = await deploymentTx.wait();
    const chain = await hre.ethers.provider.getNetwork();
    const block = await hre.ethers.provider.getBlock(receipt.blockNumber);
    const gasPrice = receipt.gasPrice || 0n;
    fs.writeFileSync(`${dir}/${name}.json`, JSON.stringify({
        schemaVersion: 2,
        address: await contract.getAddress(),
        network: hre.network.name,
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
