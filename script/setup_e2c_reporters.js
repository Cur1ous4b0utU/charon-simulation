"use strict";

/** Generate unfunded E2C reporter wallets without printing private keys. */
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
    const options = { run: false, count: 3,
        output: path.join(ROOT, ".run", "e2c-reporters.local.json") };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "--run") options.run = true;
        else if (argv[i] === "--count") options.count = Number(argv[++i]);
        else if (argv[i] === "--output") options.output = path.resolve(argv[++i]);
        else throw new Error(`Unknown argument: ${argv[i]}`);
    }
    if (!Number.isInteger(options.count) || options.count < 2 || options.count > 10) {
        throw new Error("--count must be an integer from 2 to 10");
    }
    return options;
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    console.log("E2C reporter wallet setup");
    console.log(`  Count:  ${options.count}`);
    console.log(`  Output: ${options.output}`);
    console.log("  Funding: not required; reporters sign attestations off-chain only");
    if (!options.run) {
        console.log("Preflight passed. Add --run to generate a fresh local reporter file.");
        return;
    }
    if (fs.existsSync(options.output)) {
        throw new Error(`Refusing to overwrite existing reporter file: ${options.output}`);
    }
    fs.mkdirSync(path.dirname(options.output), { recursive: true });
    const wallets = Array.from({ length: options.count }, () => ethers.Wallet.createRandom());
    const secret = {
        schemaVersion: 1,
        createdAtUtc: new Date().toISOString(),
        purpose: "CHARON E2C off-chain threshold reporters",
        warning: "SECRET: never commit, upload, or include this file in a research artifact.",
        wallets: wallets.map(wallet => ({ address: wallet.address, privateKey: wallet.privateKey }))
    };
    fs.writeFileSync(options.output, JSON.stringify(secret, null, 2) + "\n", { mode: 0o600 });
    try { fs.chmodSync(options.output, 0o600); } catch {}
    const publicFile = options.output.replace(/\.local\.json$/i, ".public.json");
    fs.writeFileSync(publicFile, JSON.stringify({ schemaVersion: 1,
        createdAtUtc: secret.createdAtUtc,
        addresses: wallets.map(wallet => wallet.address)
    }, null, 2) + "\n");
    console.log("Generated reporter addresses:");
    wallets.forEach((wallet, index) => console.log(`  ${index + 1}. ${wallet.address}`));
    console.log(`Private keys were written only to ${options.output}`);
    console.log("The default deployer and collector will read this file automatically.");
}

try { main(); } catch (error) {
    console.error(`E2C reporter setup failed: ${error.message}`);
    process.exitCode = 1;
}
