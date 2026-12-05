#!/usr/bin/env node
"use strict";

const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const profile = path.join(ROOT, "configs", "scenario3-centered-five-geometric-median-fraud-proof-v1.json");
require("../circuits/centered-five-geometric-median-sources").validateSourceGate();
process.env.CHARON_GEOMETRIC_MEDIAN_FRAUD_PROFILE = profile;
require("./collect_geometric_median_testnet_evidence");
