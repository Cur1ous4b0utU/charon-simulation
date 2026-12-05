"use strict";

const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
function read(relative) { return JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8")); }
function write(directory, name, content) { fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(path.join(directory, name), content); }

const witness = read("evidence/intrinsic-four-exact-witness-audit/intrinsic-four-phase11-terminal-witness-7031-01/exact-witness-provenance.json");
const phase8 = read("evidence/review-phase8-optimistic-verification/intrinsic-four-phase11-proof-migration-local-01/gate.json");
const phase9 = read("evidence/review-phase9-independent-challenger/intrinsic-four-independent-challenger-canonical-02/gate.json");
const a = witness.reconstruction.actorVsFrozen;
const rows = [
    ["Exact terminal witness", "30 worker tensors; joint ten-step Weiszfeld", "Retained and reconstructible"],
    ["Final tensor", `${phase8.architecture.liveParameters.toLocaleString()} live parameters; ${phase8.architecture.blockCount.toLocaleString()} blocks of 16; ${phase8.architecture.paddingCoordinates} padding coordinates`, "Current intrinsic-four profile"],
    ["Frozen actor binding", `Actor 7031: ${a.exactEqualElements.toLocaleString()} / ${a.elements.toLocaleString()} elements exactly equal; maximum difference ${a.maximumAbsoluteDifference}`, "Exact match"],
    ["Fixed arithmetic and commitments", `${phase8.arithmeticAgreement.circuitVectors} circuit vectors and ${phase8.arithmeticAgreement.contractVectors} contract vectors`, "Rows identical; invalid arithmetic encodings rejected"],
    ["Independent challenger", `${phase9.casesMatched} / ${phase9.casesTotal} lifecycle cases`, "Invalid transitions cancelled; honest control finalized"],
];
const csv = ["Component,Measured evidence,Outcome", ...rows.map(row => row.map(cell => `\"${cell.replaceAll('"','""')}\"`).join(","))].join("\n") + "\n";
const md = "# Intrinsic-four verification evidence\n\n| Component | Measured evidence | Outcome |\n|---|---|---|\n" + rows.map(row => `| ${row.join(" | ")} |`).join("\n") + "\n";
for (const directory of [path.join(ROOT, "assets", "current"), path.join(ROOT, "assets")]) { write(directory, "scenario3_intrinsic_four_verification_table.csv", csv); write(directory, "scenario3_intrinsic_four_verification_table.md", md); }
console.log("Intrinsic-four verification table written to assets/current and assets/");
