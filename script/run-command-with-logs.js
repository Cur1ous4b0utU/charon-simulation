#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

function parseArgs(argv) {
    const separator = argv.indexOf("--");
    if (separator < 0 || separator === argv.length - 1) {
        throw new Error("Usage: run-command-with-logs --stdout-log FILE --stderr-log FILE -- COMMAND [ARGS...]");
    }
    const options = {};
    for (let index = 0; index < separator; index += 2) {
        const name = argv[index];
        const value = argv[index + 1];
        if (!value || !new Set(["--stdout-log", "--stderr-log"]).has(name)) {
            throw new Error(`Invalid logging argument ${name || "<missing>"}`);
        }
        options[name.slice(2)] = path.resolve(value);
    }
    if (!options["stdout-log"] || !options["stderr-log"]) throw new Error("Both log paths are required");
    return { stdoutLog: options["stdout-log"], stderrLog: options["stderr-log"], command: argv[separator + 1], args: argv.slice(separator + 2) };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    for (const file of [options.stdoutLog, options.stderrLog]) {
        if (fs.existsSync(file)) throw new Error(`Refusing to overwrite log: ${file}`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
    }
    const stdoutLog = fs.createWriteStream(options.stdoutLog, { flags: "wx" });
    const stderrLog = fs.createWriteStream(options.stderrLog, { flags: "wx" });
    const executable = /^(node|node\.exe)$/i.test(options.command) ? process.execPath : options.command;
    const child = spawn(executable, options.args, { cwd: process.cwd(), env: process.env, windowsHide: true });
    child.stdout.on("data", chunk => { process.stdout.write(chunk); stdoutLog.write(chunk); });
    child.stderr.on("data", chunk => { process.stderr.write(chunk); stderrLog.write(chunk); });
    const exitCode = await new Promise((resolve, reject) => {
        child.on("error", reject);
        child.on("close", code => resolve(code ?? 1));
    });
    await Promise.all([
        new Promise(resolve => stdoutLog.end(resolve)),
        new Promise(resolve => stderrLog.end(resolve)),
    ]);
    process.exitCode = exitCode;
}

main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
});

