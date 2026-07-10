const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CIRCUIT_DIR = __dirname;
const BUILD_DIR = path.join(CIRCUIT_DIR, '..', 'build', 'zkp');
const CIRCUITS = ["proof", "zkml_fedavg"];

console.log("==========================================");
console.log("  CHARON ZKP CIRCUIT COMPILATION (NODEJS)");
console.log("==========================================");

if (!fs.existsSync(BUILD_DIR)) {
    fs.mkdirSync(BUILD_DIR, { recursive: true });
}

function runCmd(cmd) {
    console.log(`> ${cmd}`);
    execSync(cmd, { stdio: 'inherit', cwd: CIRCUIT_DIR });
}

const https = require('https');

// We use Power 19 (supports up to 524,288 constraints) to handle large VECTOR_SIZE = 4869
const PTAU_URL = "https://storage.googleapis.com/zkevm/ptau/powersOfTau28_hez_final_19.ptau";
const POT_FILE = path.join(BUILD_DIR, 'pot19_final.ptau');

async function downloadPtau() {
    if (fs.existsSync(POT_FILE)) return;
    console.log("\n⬇️  Downloading Powers of Tau (Power 19 - Supports up to 524k constraints)...");
    console.log("   This may take a minute depending on your internet speed (approx 530MB)...");
    
    return new Promise((resolve, reject) => {
        const file = fs.createWriteStream(POT_FILE);
        https.get(PTAU_URL, function(response) {
            response.pipe(file);
            file.on('finish', function() {
                file.close(resolve);
                console.log("   ✅ Download complete!");
            });
        }).on('error', function(err) {
            fs.unlink(POT_FILE, () => {});
            reject(err);
        });
    });
}

async function main() {
    await downloadPtau();

    for (const cname of CIRCUITS) {
        console.log(`\n------------------------------------------`);
        console.log(`🔨 Compiling circuit: ${cname}`);
        console.log(`------------------------------------------`);

        try {
            // 1. Compile Circom
            runCmd(`circom ${cname}.circom --r1cs --wasm --sym -o "${BUILD_DIR}" -l "../node_modules"`);

            // 2. Setup Groth16
            runCmd(`snarkjs groth16 setup "${path.join(BUILD_DIR, cname + '.r1cs')}" "${POT_FILE}" "${path.join(BUILD_DIR, cname + '_0000.zkey')}"`);

            // 3. Contribute
            const entropy = crypto.randomBytes(32).toString('hex');
            runCmd(`snarkjs zkey contribute "${path.join(BUILD_DIR, cname + '_0000.zkey')}" "${path.join(BUILD_DIR, cname + '_final.zkey')}" --name="Charon V2 Contribution" -e="${entropy}"`);

            // 4. Export vkey
            runCmd(`snarkjs zkey export verificationkey "${path.join(BUILD_DIR, cname + '_final.zkey')}" "${path.join(BUILD_DIR, cname + '_vkey.json')}"`);

            // 5. Export Solidity Verifier
            let verifierName = cname === 'zkml_fedavg' ? 'ZKMLVerifier' : 'Verifier';
            runCmd(`snarkjs zkey export solidityverifier "${path.join(BUILD_DIR, cname + '_final.zkey')}" "../contracts/${verifierName}.sol"`);

            // 6. Rename contract if ZKMLVerifier
            if (cname === 'zkml_fedavg') {
                const solPath = path.join(CIRCUIT_DIR, '..', 'contracts', `${verifierName}.sol`);
                let content = fs.readFileSync(solPath, 'utf8');
                content = content.replace(/contract Groth16Verifier/g, 'contract ZKMLVerifier');
                fs.writeFileSync(solPath, content);
                console.log(`   📝 Renamed contract to ZKMLVerifier in ${verifierName}.sol`);
            }

            // Cleanup
            const tempZkey = path.join(BUILD_DIR, cname + '_0000.zkey');
            if (fs.existsSync(tempZkey)) fs.unlinkSync(tempZkey);

            console.log(`✅ Finished ${cname}`);
        } catch (e) {
            console.error(`❌ Failed to compile ${cname}:`, e.message);
            process.exit(1);
        }
    }

    console.log("\n==========================================");
    console.log("  ✅ ALL COMPILATIONS COMPLETE");
    console.log("==========================================");
}

main().catch(console.error);
