"use strict";

function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    for (let index = 0; index < text.length; index++) {
        const character = text[index];
        if (quoted) {
            if (character === '"' && text[index + 1] === '"') {
                field += '"';
                index++;
            } else if (character === '"') quoted = false;
            else field += character;
        } else if (character === '"') quoted = true;
        else if (character === ",") {
            row.push(field);
            field = "";
        } else if (character === "\n") {
            row.push(field.replace(/\r$/, ""));
            rows.push(row);
            row = [];
            field = "";
        } else field += character;
    }
    if (quoted) throw new Error("Unterminated quoted CSV field");
    if (field.length || row.length) {
        row.push(field.replace(/\r$/, ""));
        rows.push(row);
    }
    if (!rows.length) return [];
    const headers = rows.shift();
    return rows.filter(values => values.some(value => value !== "")).map(values => {
        if (values.length !== headers.length) throw new Error(`CSV column mismatch: expected ${headers.length}, received ${values.length}`);
        return Object.fromEntries(headers.map((header, index) => [header, values[index]]));
    });
}

function quantile(sortedValues, probability) {
    if (!sortedValues.length) return null;
    const position = (sortedValues.length - 1) * probability;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    if (lower === upper) return sortedValues[lower];
    return sortedValues[lower] + (sortedValues[upper] - sortedValues[lower]) * (position - lower);
}

function summarizeMargins(rows, thresholds) {
    const margins = rows.map(row => Number(row.score_margin)).filter(Number.isFinite).sort((a, b) => a - b);
    if (!margins.length) throw new Error("Cannot summarize an empty margin set");
    const summary = {
        observations: margins.length,
        mean: margins.reduce((sum, value) => sum + value, 0) / margins.length,
        min: margins[0],
        p25: quantile(margins, 0.25),
        median: quantile(margins, 0.5),
        p75: quantile(margins, 0.75),
        p95: quantile(margins, 0.95),
        max: margins[margins.length - 1]
    };
    for (const threshold of thresholds) {
        const suffix = String(threshold).replace(/^0\./, "").padEnd(2, "0");
        summary[`count_lt_${suffix}`] = margins.filter(value => value < threshold).length;
        summary[`rate_lt_${suffix}`] = summary[`count_lt_${suffix}`] / margins.length;
    }
    return summary;
}

function unique(values) {
    return [...new Set(values)];
}

function buildCompetitiveWindows(rows, primaryPolicy, threshold) {
    const byEpoch = new Map();
    for (const row of rows) {
        if (!byEpoch.has(row.epoch_id)) byEpoch.set(row.epoch_id, []);
        byEpoch.get(row.epoch_id).push(row);
    }
    return [...byEpoch.entries()].map(([epochId, epochRows]) => {
        const references = epochRows.filter(row => row.policy === primaryPolicy);
        if (references.length !== 1) throw new Error(`Expected exactly one ${primaryPolicy} row for ${epochId}; found ${references.length}`);
        const reference = references[0];
        const charonRows = epochRows.filter(row => row.policy === "charon");
        const charonMargins = charonRows.map(row => row.score_margin).sort((a, b) => a - b);
        const choices = Object.fromEntries(unique(epochRows.map(row => row.policy)).map(policy => [policy,
            unique(epochRows.filter(row => row.policy === policy).map(row => row.top1_provider)).sort()]));
        const allChoices = unique(epochRows.map(row => row.top1_provider)).sort();
        const margins = epochRows.map(row => row.score_margin);
        return {
            epoch_id: epochId,
            calendar_day: reference.calendar_day,
            path_id: reference.path_id,
            bucket_start_utc: reference.bucket_start_utc,
            reference_policy: primaryPolicy,
            reference_top1_provider: reference.top1_provider,
            reference_top2_provider: reference.top2_provider,
            reference_margin: reference.score_margin,
            primary_competitive: reference.score_margin < threshold,
            min_policy_margin: Math.min(...margins),
            max_policy_margin: Math.max(...margins),
            charon_median_margin: quantile(charonMargins, 0.5),
            provider_choices: choices,
            provider_choice_divergence: allChoices.length > 1,
            distinct_selected_providers: allChoices
        };
    }).sort((a, b) => a.reference_margin - b.reference_margin || a.epoch_id.localeCompare(b.epoch_id));
}

module.exports = { parseCsv, quantile, summarizeMargins, buildCompetitiveWindows };
