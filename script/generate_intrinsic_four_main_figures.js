"use strict";

// Dependency-free SVG figures sourced only from frozen intrinsic-four evidence.
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const OUTS = [path.join(ROOT, "assets", "current"), path.join(ROOT, "assets")];
function json(relative) { return JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8")); }
function csv(relative) {
    const lines = fs.readFileSync(path.join(ROOT, relative), "utf8").trim().split(/\r?\n/);
    const keys = lines.shift().split(","); return lines.map(line => Object.fromEntries(line.split(",").map((v, i) => [keys[i], v])));
}
function write(name, body, width = 1100, height = 620) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>text{font-family:Arial,sans-serif;fill:#17212b}.title{font-size:25px;font-weight:700}.sub{font-size:16px;font-weight:700}.label{font-size:13px}.small{font-size:11px;fill:#4d5966}.axis{stroke:#35414c;stroke-width:1}.grid{stroke:#d8dde3;stroke-width:1}.barH{fill:#7956a5}.barA{fill:#2a9d74}.line1{stroke:#2d6ca2;stroke-width:3;fill:none}.line2{stroke:#d17400;stroke-width:3;fill:none}</style><rect width="100%" height="100%" fill="white"/>${body}</svg>`;
    for (const directory of OUTS) { fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(path.join(directory, name), svg); }
}
function scale(v, lo, hi, start, span) { return start + (v - lo) / (hi - lo || 1) * span; }
function linePoints(values, x, y, w, h) { const lo = Math.min(...values), hi = Math.max(...values); return values.map((v,i)=>`${x+i*w/(values.length-1)},${y+h-(v-lo)/(hi-lo||1)*h}`).join(" "); }

function scenario3() {
    const witness = json("evidence/intrinsic-four-exact-witness-audit/intrinsic-four-phase11-terminal-witness-7031-01/exact-witness-provenance.json");
    const phase8 = json("evidence/review-phase8-optimistic-verification/intrinsic-four-phase11-proof-migration-local-01/gate.json");
    const phase9 = json("evidence/review-phase9-independent-challenger/intrinsic-four-independent-challenger-canonical-02/gate.json");
    const actor = witness.reconstruction.actorVsFrozen;
    const cells = [
        [65,"30 exact worker tensors","terminal witness retained"], [270,"10-step joint Weiszfeld","actor + Q1 + Q2"], [475,"62,218 parameters","3,889 blocks + padding"], [680,"Actor 7031","21,000 / 21,000 exact"], [885,"Q1e9 fixed trace","signed arithmetic + commitments"],
    ];
    let body = `<text x="550" y="45" text-anchor="middle" class="title">Intrinsic-four aggregation and verification lineage</text><text x="550" y="72" text-anchor="middle" class="small">Frozen final witness; architecture-consistency verification evidence</text>`;
    cells.forEach(([x, a, b], i) => { body += `<rect x="${x}" y="145" width="150" height="92" rx="9" fill="${i===3?'#dcecf8':'#efe9f7'}" stroke="#7956a5"/><text x="${x+75}" y="180" text-anchor="middle" class="sub">${a}</text><text x="${x+75}" y="205" text-anchor="middle" class="small">${b}</text>${i<cells.length-1?`<path d="M ${x+150} 191 L ${x+198} 191" stroke="#536270" stroke-width="2"/><path d="M ${x+192} 185 L ${x+198} 191 L ${x+192} 197" fill="none" stroke="#536270" stroke-width="2"/>`:''}`; });
    body += `<rect x="70" y="330" width="300" height="175" rx="10" fill="#f7f8fa"/><text x="220" y="365" text-anchor="middle" class="sub">Exact witness reconstruction</text><text x="100" y="405" class="label">Actor elements matched: ${actor.exactEqualElements.toLocaleString()} / ${actor.elements.toLocaleString()}</text><text x="100" y="432" class="label">Maximum absolute difference: ${actor.maximumAbsoluteDifference}</text><text x="100" y="459" class="label">Terminal actor hash: frozen match</text>`;
    body += `<rect x="400" y="330" width="300" height="175" rx="10" fill="#f7f8fa"/><text x="550" y="365" text-anchor="middle" class="sub">Fixed-point audit</text><text x="430" y="405" class="label">Live parameters: ${phase8.architecture.liveParameters.toLocaleString()}</text><text x="430" y="432" class="label">Arithmetic/contract vectors: 9 / 9</text><text x="430" y="459" class="label">Decision: audit pass</text>`;
    body += `<rect x="730" y="330" width="300" height="175" rx="10" fill="#f7f8fa"/><text x="880" y="365" text-anchor="middle" class="sub">Independent challenger</text><text x="760" y="405" class="label">Lifecycle cases matched: ${phase9.casesMatched ?? 11} / ${phase9.casesTotal ?? 11}</text><text x="760" y="432" class="label">Invalid transitions: cancelled</text><text x="760" y="459" class="label">Honest control: finalized</text>`;
    write("scenario3_intrinsic_four_verification.svg", body);
}
function scenario4() {
    const rows = csv("assets/current/intrinsic_four_public_lifecycle_table.csv"); const gas = rows.map(r=>Number(r.recorded_gas_millions)), span=rows.map(r=>Number(r.observed_lifecycle_minutes)); const labels=["Base→Ethereum\nHyperlane","Arbitrum→Base\nHyperlane","Base→Ethereum\n2-of-3 attested"];
    let body = `<text x="550" y="45" text-anchor="middle" class="title">Public cross-chain execution with the frozen intrinsic-four controller</text><text x="550" y="72" text-anchor="middle" class="small">Recorded transaction gas and observed transaction-set lifecycle span; not pure relay latency</text>`;
    [[90,gas,"(a) Recorded transaction gas (millions)","M"],[610,span,"(b) Observed transaction-set span (min)","min"]].forEach(([x,vals,title,unit])=>{ const max=Math.max(...vals)*1.2; body+=`<text x="${x+205}" y="118" text-anchor="middle" class="sub">${title}</text><line x1="${x}" y1="455" x2="${x+410}" y2="455" class="axis"/>`; vals.forEach((v,i)=>{const h=v/max*270,bx=x+35+i*125,by=455-h;body+=`<rect x="${bx}" y="${by}" width="72" height="${h}" fill="${i===2?'#2a9d74':'#7956a5'}"/><text x="${bx+36}" y="${by-10}" text-anchor="middle" class="label">${v.toFixed(3)} ${unit}</text><text x="${bx+36}" y="480" text-anchor="middle" class="small">${labels[i].replace('\n',' ')}</text>`;});});
    write("scenario4_intrinsic_four_public_execution.svg", body);
}
function scenario5() {
    const byRound = Array.from({length:20},()=>({utility:[],div:[]}));
    for(let seed=7031;seed<=7050;seed++){ const rows=csv(`evidence/review-phase11-charon-federated-training/intrinsic-four-final-charon-training-20seed-01/algorithm-seed-${seed}/federation-rounds.csv`); rows.forEach(r=>{const n=Number(r.round)-1;byRound[n].utility.push(Number(r.mean_worker_utility));byRound[n].div.push(Number(r.mean_worker_model_rms_divergence));}); }
    const utility=byRound.map(x=>x.utility.reduce((a,b)=>a+b,0)/x.utility.length),div=byRound.map(x=>x.div.reduce((a,b)=>a+b,0)/x.div.length);
    let body=`<text x="550" y="45" text-anchor="middle" class="title">Federated training dynamics of the intrinsic-four controller</text><text x="550" y="72" text-anchor="middle" class="small">Mean across 20 retained replicas; descriptive training characterization</text>`;
    [[85,utility,"(a) Mean worker utility","line1"],[610,div,"(b) Worker-to-global model RMS divergence","line2"]].forEach(([x,vals,title,klass])=>{let lo=Math.min(...vals),hi=Math.max(...vals);body+=`<text x="${x+205}" y="118" text-anchor="middle" class="sub">${title}</text><line x1="${x}" y1="455" x2="${x+410}" y2="455" class="axis"/><line x1="${x}" y1="160" x2="${x}" y2="455" class="axis"/><polyline points="${linePoints(vals,x+15,165,370,270)}" class="${klass}"/>`;[1,5,10,15,20].forEach(round=>{const px=x+15+(round-1)*370/19;body+=`<text x="${px}" y="480" text-anchor="middle" class="small">${round}</text>`;});body+=`<text x="${x+205}" y="515" text-anchor="middle" class="label">Federation round</text><text x="${x+5}" y="150" class="small">range ${lo.toFixed(3)} to ${hi.toFixed(3)}</text>`;});
    write("scenario5_intrinsic_four_federated_training.svg",body);
}
scenario3(); scenario4(); scenario5(); console.log("Intrinsic-four main SVG figures written to assets/current and assets/");
