/**
 * @module cost-logger
 * @description Gas cost tracking utility for detailed cost analysis.
 */
const fs = require("fs");
const path = require("path");

const outputDir = process.env.EXPERIMENT_OUTPUT_DIR
    ? path.resolve(process.env.EXPERIMENT_OUTPUT_DIR)
    : path.join(__dirname, "../metrics");
const costLogPath = path.join(outputDir, "detailed_cost_log.csv");

function logCost(entry) {
    if (!fs.existsSync(path.dirname(costLogPath))) {
        fs.mkdirSync(path.dirname(costLogPath), { recursive: true });
    }
    if (!fs.existsSync(costLogPath)) {
        fs.writeFileSync(costLogPath, "timestamp,tx_id,component,cost_wei,gas_used,gas_price_wei\n");
    }

    const line = [
        Date.now(),
        entry.txId || '',
        entry.component || '',
        entry.costWei || '0',
        entry.gasUsed || '0',
        entry.gasPriceWei || '0'
    ].join(",") + "\n";

    fs.appendFileSync(costLogPath, line);
}

module.exports = { logCost };
