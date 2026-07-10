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
    save("Verifier", verifierAddr);

    // 2. Deploy WesolowskiVDF (Proof of Data)
    console.log("\n2️⃣  Deploying WesolowskiVDF...");
    const VDF = await hre.ethers.getContractFactory("WesolowskiVDF");
    const vdfContract = await VDF.deploy();
    await vdfContract.waitForDeployment();
    const vdfAddr = vdfContract.target;
    console.log(`   ✅ WesolowskiVDF: ${vdfAddr}`);
    save("WesolowskiVDF", vdfAddr);

    // 3. Deploy MetricsVerifier (ZK-TLS proof verifier)
    console.log("\n3️⃣  Deploying MetricsVerifier...");
    const MV = await hre.ethers.getContractFactory("MetricsVerifier");
    const mvContract = await MV.deploy();
    await mvContract.waitForDeployment();
    const mvAddr = mvContract.target;
    console.log(`   ✅ MetricsVerifier: ${mvAddr}`);
    save("MetricsVerifier", mvAddr);

    // 3.5. Deploy ZKMLVerifier (Proof of Training)
    console.log("\n3.5️⃣ Deploying ZKMLVerifier...");
    const ZKML = await hre.ethers.getContractFactory("ZKMLVerifier");
    const zkmlContract = await ZKML.deploy();
    await zkmlContract.waitForDeployment();
    const zkmlAddr = zkmlContract.target;
    console.log(`   ✅ ZKMLVerifier: ${zkmlAddr}`);
    save("ZKMLVerifier", zkmlAddr);

    // 4. Deploy NewRelayRegistry
    console.log("\n4️⃣  Deploying NewRelayRegistry...");
    const Registry = await hre.ethers.getContractFactory("NewRelayRegistry");
    const registry = await Registry.deploy(
        verifierAddr,       // _verifierAddress (Groth16 batch verifier)
        deployer.address,   // _initialDAOAddress
        vdfAddr,            // _vdfVerifier (REAL WesolowskiVDF)
        mvAddr,             // _zkVerifier (REAL MetricsVerifier)
        verifierAddr        // _poseidonHasher (placeholder)
    );
    await registry.waitForDeployment();
    const registryAddr = registry.target;
    console.log(`   ✅ NewRelayRegistry: ${registryAddr}`);
    save("NewRelayRegistry", registryAddr);

    // 4.5. Deploy OptimisticModelRegistry (Proof of Training)
    console.log("\n4.5️⃣ Deploying OptimisticModelRegistry...");
    const OMR = await hre.ethers.getContractFactory("OptimisticModelRegistry");
    const omr = await OMR.deploy(registryAddr, zkmlAddr);
    await omr.waitForDeployment();
    const omrAddr = omr.target;
    console.log(`   ✅ OptimisticModelRegistry: ${omrAddr}`);
    save("OptimisticModelRegistry", omrAddr);

    // 5. Deploy SourceApp
    console.log("\n5️⃣  Deploying SourceApp...");
    const Source = await hre.ethers.getContractFactory("SourceApp");
    const source = await Source.deploy();
    await source.waitForDeployment();
    const sourceAddr = source.target;
    console.log(`   ✅ SourceApp: ${sourceAddr}`);
    save("SourceApp", sourceAddr);

    // 6. Deploy TargetReceiver
    console.log("\n6️⃣  Deploying TargetReceiver...");
    const Target = await hre.ethers.getContractFactory("TargetReceiver");
    const target = await Target.deploy(registryAddr);
    await target.waitForDeployment();
    const targetAddr = target.target;
    console.log(`   ✅ TargetReceiver: ${targetAddr}`);
    save("TargetReceiver", targetAddr);

    // Summary
    console.log("\n" + "=".repeat(60));
    console.log("🎉 All contracts deployed to Base Sepolia!");
    console.log("=".repeat(60));
    console.log(`NEW_REGISTRY_ADDRESS="${registryAddr}"`);
    console.log(`SOURCE_APP_ADDRESS="${sourceAddr}"`);
    console.log(`TARGET_RECEIVER_ADDRESS="${targetAddr}"`);
    console.log(`VERIFIER_ADDRESS="${verifierAddr}"`);
    console.log("=".repeat(60));
    console.log("⚠️  Copy these addresses into your .env file!\n");
}

function save(name, address) {
    const dir = `./deployments/${hre.network.name}`;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${dir}/${name}.json`, JSON.stringify({ address }, null, 2));
}

main().catch(e => { console.error(e); process.exitCode = 1; });
