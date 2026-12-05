#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
function argValue(name, fallback) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}
const summaryFile = path.resolve(argValue("summary", path.join(ROOT, "evidence",
    "centered-five-mechanism-ablation", "centered-five-central-learning-ablation-canonical-01", "summary.json")));
const outputDir = path.resolve(argValue("output-dir", path.join(ROOT, "assets", "current")));
const summary = JSON.parse(fs.readFileSync(summaryFile, "utf8"));
if (summary.decision !== "CENTERED_FIVE_MECHANISM_ABLATION_RESULTS_REPORTABLE") {
    throw new Error("Mechanism-ablation summary is not reportable");
}

const W = 1800, H = 1100;
const colors = { blue: "#0072B2", orange: "#D55E00", green: "#009E73",
    pink: "#CC79A7", gold: "#E69F00", cyan: "#56B4E9", yellow: "#F0E442" };
const esc = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const text = (x, y, value, options = {}) => `<text x="${x}" y="${y}" text-anchor="${options.anchor ?? "middle"}" font-size="${options.size ?? 24}" font-weight="${options.weight ?? 400}" fill="${options.fill ?? "#111"}">${esc(value)}</text>`;
const line = (x1, y1, x2, y2, options = {}) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${options.stroke ?? "#111"}" stroke-width="${options.width ?? 2}" opacity="${options.opacity ?? 1}"/>`;
const rect = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
function ticks(min, max, count = 5) { return Array.from({ length: count }, (_, i) => min + (max - min) * i / (count - 1)); }
function fmt(value) { return `${value >= 0 ? "+" : ""}${value.toFixed(4)}`; }
function chart({ x, y, w, h, title, ylabel, labels, values, lows, highs, fills, footer }) {
    const all = [0, ...values, ...(lows ?? values), ...(highs ?? values)];
    let min = Math.min(...all), max = Math.max(...all); let span = max - min || 0.001;
    min -= span * 0.23; max += span * 0.30; span = max - min;
    const tickDigits = span < 0.01 ? 4 : 3;
    const left = x + 115, right = x + w - 25, top = y + 70, bottom = y + h - 105;
    const py = value => bottom - (value - min) / span * (bottom - top);
    const slot = (right - left) / labels.length; const barW = Math.min(115, slot * 0.58);
    let svg = text(x + w / 2, y + 30, title, { size: 25, weight: 600 });
    for (const tick of ticks(min, max)) {
        const ty = py(tick); svg += line(left, ty, right, ty, { stroke: "#9aa0a6", width: 1, opacity: 0.28 });
        svg += text(left - 12, ty + 8, Math.abs(tick) < 0.5 * 10 ** (-tickDigits) ? (0).toFixed(tickDigits) : tick.toFixed(tickDigits), { anchor: "end", size: 18 });
    }
    svg += line(left, top, left, bottom, { width: 2 });
    svg += line(left, py(0), right, py(0), { width: 2.2 });
    labels.forEach((label, index) => {
        const cx = left + slot * (index + 0.5); const vy = py(values[index]); const zy = py(0);
        svg += rect(cx - barW / 2, Math.min(vy, zy), barW, Math.max(2, Math.abs(zy - vy)), fills[index]);
        if (lows && highs) {
            const ly = py(lows[index]), hy = py(highs[index]);
            svg += line(cx, ly, cx, hy, { width: 3 });
            svg += line(cx - 12, ly, cx + 12, ly, { width: 3 });
            svg += line(cx - 12, hy, cx + 12, hy, { width: 3 });
        }
        const labelY = values[index] < 0 ? Math.min(bottom - 8, vy + 28) : Math.max(top + 18, vy - 12);
        svg += text(cx, labelY, fmt(values[index]), { size: 18, weight: 600 });
        const pieces = label.split("\n");
        pieces.forEach((piece, j) => { svg += text(cx, bottom + 30 + 23 * j, piece, { size: 19 }); });
    });
    svg += `<text x="${x + 24}" y="${y + h / 2}" text-anchor="middle" font-size="20" transform="rotate(-90 ${x + 24} ${y + h / 2})">${esc(ylabel)}</text>`;
    if (footer) svg += text(right, y + h - 10, footer, { anchor: "end", size: 16, fill: "#444" });
    return svg;
}

const central = summary.centralLearningContrasts;
const federation = summary.reusedEvidence.federationMinusCentralized;
const gate = summary.reusedEvidence.empiricalGateMinusNoGate;
const candidates = summary.reusedEvidence.aggregationOperatorDiagnostic.candidates;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Arial, Helvetica, sans-serif"><rect width="100%" height="100%" fill="white"/>`;
svg += text(W / 2, 44, "Centered-five component mechanism analysis", { size: 32, weight: 600 });
svg += chart({ x: 25, y: 70, w: 855, h: 485, title: "(a) Central learning components",
    ylabel: "Utility difference from BC+DAgger+SAC", labels: ["No DAgger", "No SAC\n(BC+DAgger only)"],
    values: central.map(item => item.mean), lows: central.map(item => item.low), highs: central.map(item => item.high),
    fills: [colors.orange, colors.blue], footer: "95% two-way bootstrap CI" });
svg += chart({ x: 920, y: 70, w: 855, h: 485, title: "(b) Federation effect (reused, paired)",
    ylabel: "Paired utility difference", labels: ["Geometric federation\nminus centralized"],
    values: [federation.mean], lows: [federation.low], highs: [federation.high], fills: [colors.green],
    footer: "10 models × 60 workload cells" });
svg += chart({ x: 25, y: 585, w: 855, h: 485, title: "(c) Empirical gate trade-off (reused)",
    ylabel: "Gate minus no-gate difference", labels: ["Utility", "Operational violation"],
    values: [gate.meanUtilityDelta, gate.meanViolationDelta], fills: [colors.pink, colors.gold],
    footer: `harmful acceptance: ${(100 * gate.harmfulAcceptanceRate).toFixed(1)}%` });
svg += chart({ x: 920, y: 585, w: 855, h: 485, title: "(d) Aggregation operator diagnostic",
    ylabel: "Utility difference from centralized", labels: ["Coordinate\nmedian", "Clipped\nFedAvg", "Trimmed\nmean", "Geometric\nmedian"],
    values: candidates.map(item => item.paired_mean_vs_centralized),
    lows: candidates.map(item => item.paired_mean_vs_centralized - 1.96 * item.paired_se_vs_centralized),
    highs: candidates.map(item => item.paired_mean_vs_centralized + 1.96 * item.paired_se_vs_centralized),
    fills: [colors.cyan, colors.orange, colors.yellow, colors.green], footer: "single development seed; same local tensors" });
svg += "</svg>";

fs.mkdirSync(outputDir, { recursive: true });
const svgFile = path.join(outputDir, "centered_five_mechanism_ablation.svg");
const pngFile = path.join(outputDir, "centered_five_mechanism_ablation.png");
const pdfFile = path.join(outputDir, "centered_five_mechanism_ablation.pdf");
fs.writeFileSync(svgFile, svg);
const htmlDir = path.join(ROOT, ".run", "mechanism-ablation-figure"); fs.mkdirSync(htmlDir, { recursive: true });
const htmlFile = path.join(htmlDir, "figure.html");
fs.writeFileSync(htmlFile, `<!doctype html><meta charset="utf-8"><style>@page{size:${W / 96}in ${H / 96}in;margin:0}html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden}img{display:block;width:${W}px;height:${H}px}</style><img src="${pathToFileUrl(svgFile)}">`);
const edgeCandidates = ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"];
const edge = edgeCandidates.find(fs.existsSync);
if (!edge) throw new Error("Microsoft Edge was not found for PNG/PDF rendering");
const edgeProfile = path.join(ROOT, ".run", "mechanism-ablation-edge-profile");
fs.mkdirSync(edgeProfile, { recursive: true });
function pathToFileUrl(file) { return `file:///${file.replace(/\\/g, "/").replace(/ /g, "%20")}`; }
function runEdge(args) {
    const common = ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-software-rasterizer",
        "--disable-features=Vulkan,Dawn,Graphite,UseSkiaRenderer", `--user-data-dir=${edgeProfile}`];
    const result = spawnSync(edge, [...common, ...args], { cwd: ROOT, encoding: "utf8" });
    if (result.error || result.status !== 0) throw result.error ?? new Error(result.stderr || `Edge exited ${result.status}`);
}
runEdge(["--hide-scrollbars", `--window-size=${W},${H}`,
    `--screenshot=${pngFile}`, pathToFileUrl(htmlFile)]);
runEdge(["--no-pdf-header-footer", `--print-to-pdf=${pdfFile}`,
    pathToFileUrl(htmlFile)]);
console.log(`Mechanism-ablation figure written to ${pngFile}`);
console.log(`Mechanism-ablation figure written to ${pdfFile}`);
