const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

function safeToken(value, fallback = "run") {
    const safe = String(value || fallback).replace(/[^a-zA-Z0-9_-]/g, "_");
    return safe || fallback;
}

function createStageLogger(component, outputDirectory, runId) {
    const outputDir = path.resolve(outputDirectory);
    fs.mkdirSync(outputDir, { recursive: true });
    const file = path.join(outputDir, `${safeToken(component)}_stage_events.jsonl`);
    return {
        file,
        write(stage, fields = {}) {
            const event = {
                schemaVersion: 1,
                runId: safeToken(runId),
                component,
                stage,
                observedAtUtc: new Date().toISOString(),
                observedAtUnixMs: Date.now(),
                ...fields
            };
            fs.appendFileSync(file, `${JSON.stringify(event)}\n`, "utf8");
            return event;
        }
    };
}

function messageCorrelationKey(data, nonce) {
    return `${BigInt(nonce).toString()}:${ethers.keccak256(data).toLowerCase()}`;
}

function readJsonLines(file) {
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line, index) => {
            try {
                return JSON.parse(line.replace(/^\uFEFF/, ""));
            } catch (error) {
                throw new Error(`Invalid JSONL in ${file} at line ${index + 1}: ${error.message}`);
            }
        });
}

module.exports = { createStageLogger, messageCorrelationKey, readJsonLines, safeToken };
