"use strict";

const assert = require("assert");
const { execFileSync } = require("child_process");
const path = require("path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "..");
const SCRIPT = path.join(ROOT, "script", "audit_intrinsic_four_exact_witness.js");

test("Phase-11 seed 7031 retains an exact reconstructible terminal witness", () => {
    const stdout = execFileSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: "utf8" });
    assert.match(stdout, /Decision:\s+EXACT_WITNESS_AVAILABLE/);
    assert.match(stdout, /Match:\s+21000\/21000; max abs=0/);
});
