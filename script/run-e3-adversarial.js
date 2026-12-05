"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const runtime = path.join(root, ".run", "hardhat-e3-adversarial", "AppData");
const env = { ...process.env, APPDATA: path.join(runtime, "Roaming"),
    LOCALAPPDATA: path.join(runtime, "Local") };
fs.mkdirSync(env.APPDATA, { recursive: true });
fs.mkdirSync(env.LOCALAPPDATA, { recursive: true });

const result = spawnSync(process.execPath,
    [path.join(__dirname, "run_e3_adversarial_campaign.js"), ...process.argv.slice(2)],
    { cwd: root, env, stdio: "inherit" });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
