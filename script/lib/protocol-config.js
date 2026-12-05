"use strict";

const fs = require("fs");
const path = require("path");

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deepMerge(base, overlay) {
    if (!isPlainObject(base) || !isPlainObject(overlay)) return overlay;
    const merged = { ...base };
    for (const [key, value] of Object.entries(overlay)) {
        merged[key] = isPlainObject(value) && isPlainObject(base[key])
            ? deepMerge(base[key], value) : value;
    }
    return merged;
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function loadProtocolConfig(file, projectRoot, seen = new Set()) {
    const resolved = path.resolve(file);
    if (seen.has(resolved)) throw new Error(`Cyclic protocol config inheritance at ${resolved}`);
    const nextSeen = new Set(seen); nextSeen.add(resolved);
    const overlay = readJson(resolved);
    if (!overlay.extendsProtocolConfig) return overlay;
    const baseFile = path.resolve(projectRoot, overlay.extendsProtocolConfig);
    const base = loadProtocolConfig(baseFile, projectRoot, nextSeen);
    return deepMerge(base, overlay);
}

module.exports = { deepMerge, loadProtocolConfig };
