#!/usr/bin/env node
"use strict";

const path = require("path");

if (!process.argv.includes("--config")) {
    process.argv.push("--config", path.join(__dirname, "..", "configs",
        "post-final-centered-five-sac-lagrangian-baseline-v1.json"));
}
require("./train_v28_cumulative_sac");
