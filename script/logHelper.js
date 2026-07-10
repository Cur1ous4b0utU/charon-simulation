/**
 * @module logHelper
 * @description CSV metrics logging utility for the Charon pipeline.
 */
const fs = require("fs").promises;
const path = require("path");

const logFilePath = path.join(__dirname, "../metrics/pipeline_log.csv");
const csvHeader = "timestamp_ms,event_type,nonce,source_chain,relay_chain,dest_chain,latency_ms,gas_used,gas_price_gwei,cost_eth,details\n";

async function ensureLogFile() {
    const dir = path.dirname(logFilePath);
    try { await fs.access(dir); } catch { await fs.mkdir(dir, { recursive: true }); }
    try { await fs.access(logFilePath); } catch {
        await fs.writeFile(logFilePath, csvHeader);
        console.log(`📊 Created log file: ${logFilePath}`);
    }
}

function formatCsvValue(value) {
    const str = String(value);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

async function logMetric(logData) {
    await ensureLogFile();
    const {
        eventType, nonce = '', sourceChain = '', relayChain = '',
        destChain = '', latencyMs = '', gasUsed = '', gasPriceGwei = '',
        costEth = '', details = ''
    } = logData;

    const row = [
        Date.now(), eventType, nonce, sourceChain, relayChain,
        destChain, latencyMs, gasUsed, gasPriceGwei, costEth, details
    ].map(formatCsvValue).join(",") + "\n";

    try { await fs.appendFile(logFilePath, row); }
    catch (e) { console.error(`🚨 Log error: ${e.message}`); }
}

module.exports = { logMetric };
