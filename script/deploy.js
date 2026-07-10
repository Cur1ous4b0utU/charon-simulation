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
    save(networkName, "Groth16Verifier", verifier.target);

    // 2. Deploy RelayRegistry (all nodes - for batch ZKP relay)
    console.log("  2. Deploying RelayRegistry...");
    const Registry = await hre.ethers.getContractFactory("RelayRegistry");
    const registry = await Registry.deploy(verifier.target);
    await registry.waitForDeployment();
    console.log(`     ✅ RelayRegistry: ${registry.target}`);
    save(networkName, "RelayRegistry", registry.target);

    // 3. Deploy TargetReceiver (all nodes - for Prover SC→RC targeting)
    console.log("  3. Deploying TargetReceiver...");
    const Target = await hre.ethers.getContractFactory("TargetReceiver");
    const target = await Target.deploy(verifier.target);
    await target.waitForDeployment();
    console.log(`     ✅ TargetApp: ${target.target}`);
    save(networkName, "TargetApp", target.target);

    // === PRIMARY HUB ONLY (relayChain1) ===
    if (isPrimary) {
        // 4a. Deploy WesolowskiVDF (Proof of Data verifier)
        console.log("  4a. Deploying WesolowskiVDF...");
        const VDF = await hre.ethers.getContractFactory("WesolowskiVDF");
        const vdfContract = await VDF.deploy();
        await vdfContract.waitForDeployment();
        console.log(`     ✅ WesolowskiVDF: ${vdfContract.target}`);
        save(networkName, "WesolowskiVDF", vdfContract.target);

        // 4b. Deploy MetricsVerifier (ZK proof verifier for metrics)
        console.log("  4b. Deploying MetricsVerifier...");
        const MV = await hre.ethers.getContractFactory("MetricsVerifier");
        const mvContract = await MV.deploy();
        await mvContract.waitForDeployment();
        console.log(`     ✅ MetricsVerifier: ${mvContract.target}`);
        save(networkName, "MetricsVerifier", mvContract.target);

        // 4c. Deploy NewRelayRegistry (MAUT + VDF + ZK-TLS)
        console.log("  4c. Deploying NewRelayRegistry (MAUT engine)...");
        const NewReg = await hre.ethers.getContractFactory("NewRelayRegistry");
        const newReg = await NewReg.deploy(
            verifier.target,       // _verifierAddress (Groth16 batch verifier)
            deployer.address,      // _initialDAOAddress (deployer = governor)
            vdfContract.target,    // _vdfVerifier (REAL WesolowskiVDF)
            mvContract.target,     // _zkVerifier (REAL MetricsVerifier)
            verifier.target        // _poseidonHasher (placeholder - Poseidon not deployed on-chain)
        );
        await newReg.waitForDeployment();
        console.log(`     ✅ NewRelayRegistry: ${newReg.target}`);
        save(networkName, "NewRelayRegistry", newReg.target);

        // 4d. Deploy ZKMLVerifier (Proof of Training)
        console.log("  4d. Deploying ZKMLVerifier...");
        const ZKML = await hre.ethers.getContractFactory("ZKMLVerifier");
        const zkmlContract = await ZKML.deploy();
        await zkmlContract.waitForDeployment();
        console.log(`     ✅ ZKMLVerifier: ${zkmlContract.target}`);
        save(networkName, "ZKMLVerifier", zkmlContract.target);

        // 5. Deploy OptimisticModelRegistry (Proof of Training)
        console.log("  5. Deploying OptimisticModelRegistry...");
        const OMR = await hre.ethers.getContractFactory("OptimisticModelRegistry");
        const omr = await OMR.deploy(newReg.target, zkmlContract.target);
        await omr.waitForDeployment();
        console.log(`     ✅ OptimisticModelRegistry: ${omr.target}`);
        save(networkName, "OptimisticModelRegistry", omr.target);

        // Print .env values
        console.log("\n  ============================================");
        console.log("  📋 Copy these to .env:");
        console.log(`  LOCAL_REGISTRY_ADDRESS="${newReg.target}"`);
        console.log(`  OPTIMISTIC_REGISTRY_ADDRESS="${omr.target}"`);
        console.log("  ============================================");
    }

    console.log(`\n🎉 Deploy complete for ${networkName}!\n`);
}

function save(network, name, address) {
    const dir = `./deployments/${network}`;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${dir}/${name}.json`, JSON.stringify({ address }, null, 2));
}

main().catch(e => { console.error(e); process.exitCode = 1; });
