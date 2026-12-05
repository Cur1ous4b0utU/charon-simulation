"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const runtime = path.join(root, ".run", "hardhat-e3-regression", "AppData");
const env = { ...process.env, APPDATA: path.join(runtime, "Roaming"),
    LOCALAPPDATA: path.join(runtime, "Local") };
fs.mkdirSync(env.APPDATA, { recursive: true });
fs.mkdirSync(env.LOCALAPPDATA, { recursive: true });

const executable = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(executable, ["hardhat", "test",
    "test/optimisticInferenceV2.contract.test.js",
    "test/canonicalCandidateRouter.contract.test.js",
    "test/canonicalAttestedAdapter.contract.test.js",
], { cwd: root, env, stdio: "inherit" });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
