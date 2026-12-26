"use strict";

function domainSeparatedSeed({ scenario, mode, seed, version = "v1" }) {
    const fields = { scenario, mode, seed: String(seed), version };
    for (const [name, value] of Object.entries(fields)) {
        if (!value || /[\r\n]/.test(value)) throw new TypeError(`Invalid ${name} for experiment seed`);
    }
    return `${fields.scenario}:${fields.mode}:seed:${fields.seed}:${fields.version}`;
}

function canonicalScenario6Seed(seed) {
    const label = String(seed);
    return label === "11" ? "scenario6:canonical-seed:11:collision-fix-v2" : label;
}

module.exports = { domainSeparatedSeed, canonicalScenario6Seed };
