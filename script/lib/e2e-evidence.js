const { ethers } = require("ethers");

function sanitizeRpcUrl(rawUrl) {
    if (!rawUrl) return null;
    try {
        const parsed = new URL(rawUrl);
        const local = ["127.0.0.1", "localhost", "::1"].includes(parsed.hostname);
        return local ? parsed.origin : `${parsed.protocol}//${parsed.host}/<redacted>`;
    } catch {
        return "<invalid-or-redacted>";
    }
}

function correlationKey(data, nonce) {
    return `${BigInt(nonce).toString()}:${ethers.keccak256(data).toLowerCase()}`;
}

function csvCell(value) {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows, columns) {
    const lines = [columns.join(",")];
    for (const row of rows) {
        lines.push(columns.map(column => csvCell(row[column])).join(","));
    }
    return `${lines.join("\n")}\n`;
}

function jsonReplacer(_key, value) {
    return typeof value === "bigint" ? value.toString() : value;
}

function parseJsonText(text) {
    return JSON.parse(String(text).replace(/^\uFEFF/, ""));
}

function parsePositiveInteger(value, name, minimum = 1, maximum = Number.MAX_SAFE_INTEGER) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
        throw new Error(`${name} must be an integer in [${minimum}, ${maximum}]`);
    }
    return parsed;
}

module.exports = {
    sanitizeRpcUrl,
    correlationKey,
    csvCell,
    toCsv,
    jsonReplacer,
    parseJsonText,
    parsePositiveInteger
};
