"use strict";

const WEIGHT_NAMES = ["Security", "Latency", "Cost", "Load", "Reliability"];
const PROVIDERS = [
  { id: "A", name: "Relay A", detail: "security-first", utility: [0.95, 0.55, 0.80, 0.75, 0.96] },
  { id: "B", name: "Relay B", detail: "latency-first", utility: [0.90, 0.78, 0.68, 0.72, 0.91] },
  { id: "C", name: "Relay C", detail: "cost + capacity", utility: [0.92, 0.72, 0.91, 0.84, 0.89] },
];

const BASE_WEIGHTS = [12, 36, 24, 12, 16];
const STATIC_WEIGHTS = [20, 20, 20, 20, 20];

const scenarioConfig = {
  adaptive: {
    title: "Adaptive route switch",
    summary: "A competitive provider window becomes visible after a latency shock.",
    shockAt: 5,
    shockLabel: "Latency shock detected",
    shockDetail: "Relay C latency utility falls while Relay B remains stable",
    routeReason: {
      before: "Cost and load headroom dominate this window.",
      after: "Higher latency weight makes Relay B the admissible top choice.",
    },
  },
  projection: {
    title: "Projection guard",
    summary: "An infeasible actor proposal is repaired before it reaches routing.",
    shockAt: 4,
    shockLabel: "Out-of-set proposal",
    shockDetail: "Raw MAUT weights violate box and per-epoch movement limits",
    routeReason: {
      before: "Controller remains inside the feasible set.",
      after: "Projection preserves the best feasible route without bypassing bounds.",
    },
  },
  byzantine: {
    title: "Byzantine aggregation round",
    summary: "A poisoned worker update is contained before the frozen actor is replayed.",
    shockAt: 3,
    shockLabel: "9 / 30 Byzantine workers",
    shockDetail: "Model-replacement submissions enter the aggregation round",
    routeReason: {
      before: "Clean aggregate reproduces the frozen controller.",
      after: "Weiszfeld-10 retains the clean route under the replayed attack.",
    },
  },
};

const state = {
  scenario: "adaptive", epoch: 0, playing: false, challenge: false, timer: null,
  transactionMode: "local", backendStatus: null, transactionBusy: false,
  currentProvider: "Relay C", currentWeights: [...BASE_WEIGHTS],
};

function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
function mix(from, to, t) { return from.map((v, i) => v + (to[i] - v) * t); }
function format(value, digits = 2) { return Number(value).toFixed(digits); }
function pseudoHash(scenario, epoch, salt = 0) {
  let value = 2166136261;
  const text = `${scenario}:${epoch}:${salt}:CHARON`;
  for (let i = 0; i < text.length; i += 1) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  const body = Array.from({ length: 8 }, (_, index) => ((value >>> ((index % 4) * 8)) ^ (index * 73 + salt)).toString(16).padStart(2, "0")).join("");
  return `0x${body.slice(0, 4)}…${body.slice(-4)}`;
}
function shortHash(value, head = 8, tail = 6) {
  if (!value || value.length <= head + tail + 3) return value || "—";
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
}

function getEpochData(scenario, epoch) {
  const config = scenarioConfig[scenario];
  const post = epoch >= config.shockAt;
  const progress = post ? (epoch - config.shockAt + 1) / (12 - config.shockAt) : 0;
  const drift = Math.sin(epoch * 0.78) * 0.35;
  let telemetry = {
    latency: 42 + epoch * 0.9,
    fee: 0.62 + Math.sin(epoch * 0.6) * 0.08,
    load: 58 + Math.sin(epoch * 0.85) * 5,
    failures: 0.8 + Math.max(0, Math.sin(epoch * 0.47)) * 0.6,
    reliability: 96.8 - Math.max(0, Math.sin(epoch * 0.38)) * 0.7,
  };
  let intrinsic = [0.08 + drift * 0.03, 0.13 - drift * 0.02, -0.10, 0.07];
  let previous = epoch === 0 ? [...BASE_WEIGHTS] : mix(BASE_WEIGHTS, [12, 38, 16, 14, 20], clamp((epoch - config.shockAt) / 5, 0, 1));
  let proposed = [...previous];
  let accepted = [...previous];
  let gate = "accept";
  let projectionActive = false;
  let providerUtilities = PROVIDERS.map(provider => ({ ...provider, utility: [...provider.utility] }));

  if (scenario === "adaptive") {
    if (post) {
      telemetry.latency += 69 + progress * 22;
      telemetry.failures += 1.7 * progress;
      telemetry.reliability -= 1.1 * progress;
      intrinsic = [-0.26 - progress * 0.14, 0.58 + progress * 0.15, -0.36, 0.31];
      proposed = mix(previous, [11.4, 39.6, 15.1, 13.2, 20.7], .72);
      accepted = mix(BASE_WEIGHTS, [12, 38, 16, 14, 20], clamp(progress * 1.45, 0, 1));
      providerUtilities[2].utility[1] = 0.58 - progress * 0.04;
      projectionActive = proposed.some((value, i) => value < 12 || value > 38 || Math.abs(value - previous[i]) > 4);
    } else {
      const t = epoch / Math.max(1, config.shockAt - 1);
      accepted = mix(BASE_WEIGHTS, [12.2, 35.5, 24.3, 12.2, 15.8], t);
      proposed = [...accepted];
    }
  }

  if (scenario === "projection") {
    telemetry.load += post ? 24 + progress * 8 : 0;
    telemetry.fee += post ? .22 : 0;
    if (post) {
      intrinsic = [-0.72, 0.84, -0.48, 0.61];
      previous = [12, 34, 22, 12, 20];
      proposed = [7, 45, 18, 9, 21];
      accepted = [12, 38, 18, 12, 20];
      projectionActive = true;
    } else {
      intrinsic = [0.11, 0.16, -0.08, 0.09];
      accepted = [12, 34 + epoch * .2, 22 - epoch * .15, 12, 20 - epoch * .05];
      proposed = [...accepted];
    }
  }

  if (scenario === "byzantine") {
    telemetry.failures += post ? 2.4 + progress * 1.1 : 0;
    telemetry.reliability -= post ? 1.8 : 0;
    if (post) {
      intrinsic = [-0.31, 0.41, -0.22, 0.19];
      previous = [12, 36, 24, 12, 16];
      proposed = [11.6, 36.9, 22.8, 12.9, 15.8];
      accepted = [12, 36.9, 22.3, 12.9, 15.9];
      projectionActive = true;
      providerUtilities[2].utility[4] = 0.84;
    }
  }

  const total = accepted.reduce((sum, value) => sum + value, 0);
  accepted[accepted.length - 1] += 100 - total;
  const movement = Math.max(...accepted.map((value, i) => Math.abs(value - previous[i])));
  return { post, progress, telemetry, intrinsic, previous, proposed, accepted, gate, projectionActive, movement, providerUtilities };
}

function scoreProviders(weights, providers) {
  return providers.map(provider => ({
    ...provider,
    score: provider.utility.reduce((sum, value, index) => sum + value * weights[index] / 100, 0),
  })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

function marginSeries(scenario) {
  return Array.from({ length: 12 }, (_, epoch) => {
    const data = getEpochData(scenario, epoch);
    const ranks = scoreProviders(data.accepted, data.providerUtilities);
    return ranks[0].score - ranks[1].score;
  });
}

function renderTelemetry(data) {
  const metrics = [
    ["Latency", data.telemetry.latency, 150, `${Math.round(data.telemetry.latency)} ms`, data.telemetry.latency > 80],
    ["Fee pressure", data.telemetry.fee, 1.25, format(data.telemetry.fee, 2), data.telemetry.fee > .82],
    ["Relay load", data.telemetry.load, 100, `${Math.round(data.telemetry.load)}%`, data.telemetry.load > 76],
    ["Failure rate", data.telemetry.failures, 6, `${format(data.telemetry.failures, 1)}%`, data.telemetry.failures > 2.2],
    ["Reliability", data.telemetry.reliability, 100, `${format(data.telemetry.reliability, 1)}%`, data.telemetry.reliability < 95.7],
  ];
  document.querySelector("#telemetry-list").innerHTML = metrics.map(([label, value, max, output, warning]) => `
    <div class="metric-row ${warning ? "warning" : ""}">
      <label>${label}</label><div class="track"><i style="width:${clamp(value / max * 100, 2, 100)}%"></i></div><output>${output}</output>
    </div>`).join("");
}

function renderIntrinsic(data) {
  document.querySelector("#intrinsic-bars").innerHTML = data.intrinsic.map((value, index) => {
    const magnitude = Math.min(48, Math.abs(value) * 48);
    const top = value >= 0 ? 50 - magnitude : 50;
    return `<div class="intrinsic-column"><div class="intrinsic-track"><i style="top:${top}%;height:${magnitude}%;background:${value >= 0 ? "var(--orange)" : "var(--cyan)"}"></i></div><span>z${index + 1}<br>${value >= 0 ? "+" : ""}${format(value, 2)}</span></div>`;
  }).join("");
  document.querySelector("#action-hash").textContent = pseudoHash(state.scenario, state.epoch, 11);
}

function renderWeights(data) {
  state.currentWeights = [...data.accepted];
  document.querySelector("#weight-bars").innerHTML = WEIGHT_NAMES.map((name, index) => `
    <div class="weight-row">
      <label>${name}</label>
      <div class="weight-stack">
        <i class="previous" style="width:${data.previous[index] / 38 * 100}%"></i>
        <i class="proposed" style="width:${clamp(data.proposed[index], 0, 45) / 45 * 100}%"></i>
        <i class="accepted" style="width:${data.accepted[index] / 38 * 100}%"></i>
      </div>
      <output>${format(data.accepted[index], 1)}</output>
    </div>`).join("");
  document.querySelector("#weight-sum").textContent = `Σ ${format(data.accepted.reduce((a, b) => a + b, 0), 2)}`;
  document.querySelector("#constraint-sum").textContent = format(data.accepted.reduce((a, b) => a + b, 0), 2);
  document.querySelector("#constraint-move").textContent = format(data.movement, 2);
  document.querySelector("#box-status").textContent = data.projectionActive ? "repaired" : "satisfied";
}

function renderRanking(data) {
  const charonRanks = scoreProviders(data.accepted, data.providerUtilities);
  const staticRanks = scoreProviders(STATIC_WEIGHTS, data.providerUtilities);
  const winner = charonRanks[0];
  state.currentProvider = winner.name;
  const margin = winner.score - charonRanks[1].score;
  const config = scenarioConfig[state.scenario];
  document.querySelector("#selected-provider").textContent = winner.name;
  document.querySelector("#route-badge").textContent = winner.id;
  document.querySelector("#route-reason").textContent = data.post ? config.routeReason.after : config.routeReason.before;
  document.querySelector("#score-margin").textContent = format(margin, 3);
  document.querySelector("#chart-current").textContent = format(margin, 3);
  document.querySelector("#ranking-table").innerHTML = charonRanks.map((provider, index) => `
    <div class="rank-row ${index === 0 ? "selected" : ""}">
      <span class="rank-number">0${index + 1}</span>
      <div class="rank-provider"><strong>${provider.name}</strong><span>${provider.detail}</span></div>
      <span class="rank-score">${format(provider.score, 3)}</span>
    </div>`).join("");
  document.querySelector("#static-choice").textContent = staticRanks[0].name;
  document.querySelector("#charon-choice").textContent = winner.name;
  const diverged = staticRanks[0].id !== winner.id;
  const pill = document.querySelector("#choice-pill");
  pill.textContent = diverged ? "policy divergence" : "same route";
  pill.classList.toggle("diverged", diverged);
  return { margin, winner };
}

function renderTransactionSnapshot() {
  document.querySelector("#tx-provider").textContent = state.currentProvider;
  document.querySelector("#tx-weights").textContent = state.currentWeights.map(value => format(value, 1)).join(" · ");
  const status = state.backendStatus;
  const localReady = Boolean(status?.local?.ready);
  const testnetReady = Boolean(status?.testnet?.configured);
  const modeReady = state.transactionMode === "local" ? localReady : testnetReady;
  const submit = document.querySelector("#submit-transaction");
  submit.disabled = state.transactionBusy || !modeReady;
  document.querySelector("#submit-mode-copy").textContent = state.transactionBusy
    ? "Waiting for confirmations…"
    : state.transactionMode === "local" ? "Local contract lifecycle" : "Public testnet lifecycle";
  document.querySelector("#transaction-disclaimer").textContent = state.transactionMode === "local"
    ? "This deploys and calls a demo-only lifecycle contract on a local Hardhat chain."
    : testnetReady
      ? "Transactions spend testnet gas. The signing key remains on the local server."
      : "Configure the server-side testnet RPC, demo wallet and deployed contract to enable this mode.";
}

function setChainStatus(kind, message) {
  const element = document.querySelector("#chain-status");
  element.className = `chain-status ${kind}`;
  element.querySelector("span").textContent = message;
}

async function loadBackendStatus() {
  setChainStatus("loading", "Starting local chain…");
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok || !payload.local?.ready) throw new Error(payload.local?.error || "Local chain unavailable");
    state.backendStatus = payload;
    setChainStatus("ready", `Local chain ${payload.local.chainId} ready`);
    document.querySelector("#tx-chain-id").textContent = String(payload.local.chainId);
    document.querySelector("#tx-contract").textContent = shortHash(payload.local.contractAddress, 10, 8);
    const testnetButton = document.querySelector('[data-mode="testnet"]');
    document.querySelector("#testnet-mode-label").textContent = payload.testnet?.configured ? payload.testnet.chainLabel : "not configured";
    testnetButton.title = payload.testnet?.configured ? "Use the configured public testnet" : "Set server-side testnet environment variables first";
  } catch (error) {
    state.backendStatus = { local: { ready: false }, testnet: { configured: false } };
    setChainStatus("error", error.message);
  }
  renderTransactionSnapshot();
}

function setTransactionRail(status) {
  const stages = [...document.querySelectorAll("#tx-rail .tx-stage")];
  stages.forEach(stage => stage.classList.remove("active", "complete", "failed"));
  if (status === "idle") return;
  if (status === "submitting") {
    stages[0].classList.add("complete");
    stages[1].classList.add("active");
  } else if (status === "complete") {
    stages.forEach(stage => stage.classList.add("complete"));
  } else if (status === "failed") {
    stages[0].classList.add("complete");
    stages[1].classList.add("failed");
  }
}

function renderTransactionResult(result) {
  document.querySelector("#tx-final-status").classList.remove("error");
  document.querySelector("#tx-final-status").textContent = result.finalStatus;
  document.querySelector("#tx-route-id").textContent = `route ${shortHash(result.routeId, 9, 7)}`;
  document.querySelector("#tx-chain-id").textContent = String(result.chainId);
  document.querySelector("#tx-contract").textContent = shortHash(result.contractAddress, 10, 8);
  const totalGas = result.transactions.reduce((sum, row) => sum + BigInt(row.gasUsed), 0n);
  document.querySelector("#tx-total-gas").textContent = totalGas.toLocaleString("en-US");
  document.querySelector("#receipt-list").innerHTML = result.transactions.map(row => {
    const hash = escapeHtml(row.hash);
    const hashElement = row.url
      ? `<a href="${escapeHtml(row.url)}" target="_blank" rel="noreferrer" title="${hash}">${shortHash(hash, 12, 8)}</a>`
      : `<code title="${hash}">${shortHash(hash, 12, 8)}</code>`;
    return `<div class="receipt-row"><span>${escapeHtml(row.label)}</span>${hashElement}<small>block ${row.blockNumber}</small><small>${Number(row.gasUsed).toLocaleString("en-US")} gas</small></div>`;
  }).join("");
  setTransactionRail("complete");
}

function renderTransactionError(message) {
  const status = document.querySelector("#tx-final-status");
  status.textContent = "FAILED";
  status.classList.add("error");
  document.querySelector("#receipt-list").innerHTML = `<div class="receipt-empty"><span>!</span><strong>Transaction was not completed</strong><p>${escapeHtml(message)}</p></div>`;
  setTransactionRail("failed");
}

async function submitTransaction(event) {
  event.preventDefault();
  if (state.transactionBusy) return;
  state.transactionBusy = true;
  renderTransactionSnapshot();
  setTransactionRail("submitting");
  const finalStatus = document.querySelector("#tx-final-status");
  finalStatus.classList.remove("error");
  finalStatus.textContent = "CONFIRMING";
  document.querySelector("#receipt-list").innerHTML = '<div class="receipt-empty"><span>◇</span><strong>Writing lifecycle transactions</strong><p>The server is waiting for propose, finalize and acknowledge receipts.</p></div>';
  try {
    const response = await fetch("/api/transaction", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: state.transactionMode,
        source: document.querySelector("#tx-source").value,
        destination: document.querySelector("#tx-destination").value,
        payload: document.querySelector("#tx-payload").value,
        provider: state.currentProvider,
        weights: state.currentWeights,
      }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Transaction failed");
    renderTransactionResult(payload);
  } catch (error) { renderTransactionError(error.message); }
  finally { state.transactionBusy = false; renderTransactionSnapshot(); }
}

function renderChart(series) {
  const svg = document.querySelector("#margin-chart");
  const width = 560, height = 170, left = 30, right = 8, top = 15, bottom = 25;
  const max = Math.max(.04, ...series) * 1.12;
  const x = index => left + index / (series.length - 1) * (width - left - right);
  const y = value => top + (1 - value / max) * (height - top - bottom);
  const points = series.map((value, index) => `${x(index)},${y(value)}`).join(" ");
  const area = `${left},${height - bottom} ${points} ${x(series.length - 1)},${height - bottom}`;
  const config = scenarioConfig[state.scenario];
  svg.innerHTML = `
    <defs><linearGradient id="marginGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#64e6c1" stop-opacity=".23"/><stop offset="1" stop-color="#64e6c1" stop-opacity="0"/></linearGradient></defs>
    ${[0, .5, 1].map(t => `<line class="chart-grid" x1="${left}" y1="${top + t * (height - top - bottom)}" x2="${width - right}" y2="${top + t * (height - top - bottom)}"/>`).join("")}
    <line class="chart-shock" x1="${x(config.shockAt)}" y1="${top}" x2="${x(config.shockAt)}" y2="${height - bottom}"/>
    <text class="chart-axis-label" x="${x(config.shockAt) + 5}" y="${top + 10}">event</text>
    <polygon class="chart-area" points="${area}"/>
    <polyline class="chart-line" points="${points}"/>
    ${series.map((value, index) => `<circle class="chart-dot ${index === state.epoch ? "current" : ""}" cx="${x(index)}" cy="${y(value)}" r="${index === state.epoch ? 4 : 2.5}"/>`).join("")}
    <text class="chart-axis-label" x="${left}" y="${height - 6}">01</text><text class="chart-axis-label" x="${x(5)}" y="${height - 6}">06</text><text class="chart-axis-label" x="${x(11) - 9}" y="${height - 6}">12</text>
  `;
}

function renderLifecycle() {
  const steps = state.challenge
    ? ["Proposed", "Challenged", "Verified", "Finalized", "Dispatched"]
    : ["Proposed", "Window", "Finalized", "Dispatched", "Acknowledged"];
  const current = Math.min(4, Math.floor(state.epoch / 2.4));
  document.querySelector("#lifecycle-steps").innerHTML = steps.map((label, index) => `<li class="${index <= current ? "complete" : ""} ${state.challenge && index === 1 ? "challenge" : ""}"><i></i>${label}</li>`).join("");
  const mode = document.querySelector("#lifecycle-mode");
  mode.textContent = state.challenge ? "challenged path" : "normal path";
  mode.classList.toggle("challenged", state.challenge);
  document.querySelector("#challenge-button").textContent = state.challenge ? "Return to normal path" : "Simulate challenge";
}

function render() {
  const config = scenarioConfig[state.scenario];
  const data = getEpochData(state.scenario, state.epoch);
  document.querySelector("#scenario-title").textContent = config.title;
  document.querySelector("#scenario-summary").textContent = config.summary;
  document.querySelector("#epoch-number").textContent = String(state.epoch + 1).padStart(2, "0");
  document.querySelector("#epoch-time").textContent = `t + ${String(state.epoch * 15).padStart(2, "0")}s`;
  document.querySelector("#epoch-slider").value = state.epoch;
  const shockCard = document.querySelector("#shock-card");
  shockCard.className = `shock-card ${data.post ? (state.scenario === "byzantine" ? "danger" : "alert") : ""}`;
  document.querySelector("#shock-label").textContent = data.post ? config.shockLabel : "Steady state";
  document.querySelector("#shock-detail").textContent = data.post ? config.shockDetail : "No injected perturbation";
  document.querySelector("#gate-stage-label").textContent = data.gate;
  document.querySelector("#gate-result-text").textContent = data.gate.toUpperCase();
  document.querySelector("#gate-reason").textContent = data.projectionActive ? "projected + admissible" : "admissible update";
  document.querySelector("#binding-hash").textContent = pseudoHash(state.scenario, state.epoch, 29);
  document.querySelectorAll(".stage").forEach((stage, index) => stage.classList.toggle("active", index <= Math.min(4, Math.floor(state.epoch / 2))));
  renderTelemetry(data);
  renderIntrinsic(data);
  renderWeights(data);
  renderRanking(data);
  renderChart(marginSeries(state.scenario));
  renderLifecycle();
  renderTransactionSnapshot();
}

function setPlaying(playing) {
  state.playing = playing;
  const button = document.querySelector("#play-button");
  button.classList.toggle("playing", playing);
  document.querySelector("#play-label").textContent = playing ? "Pause" : "Play";
  clearInterval(state.timer);
  state.timer = null;
  if (playing) {
    state.timer = setInterval(() => {
      if (state.epoch >= 11) { setPlaying(false); return; }
      state.epoch += 1;
      render();
    }, 1100);
  }
}

document.querySelectorAll(".scenario-tab").forEach(button => button.addEventListener("click", () => {
  setPlaying(false);
  state.scenario = button.dataset.scenario;
  state.epoch = 0;
  state.challenge = false;
  document.querySelectorAll(".scenario-tab").forEach(tab => {
    const active = tab === button;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  render();
}));

document.querySelector("#play-button").addEventListener("click", () => {
  if (!state.playing && state.epoch >= 11) state.epoch = 0;
  setPlaying(!state.playing);
  render();
});
document.querySelector("#reset-button").addEventListener("click", () => { setPlaying(false); state.epoch = 0; state.challenge = false; render(); });
document.querySelector("#epoch-slider").addEventListener("input", event => { setPlaying(false); state.epoch = Number(event.target.value); render(); });
document.querySelector("#challenge-button").addEventListener("click", () => { state.challenge = !state.challenge; renderLifecycle(); });
document.querySelectorAll(".mode-button").forEach(button => button.addEventListener("click", () => {
  if (state.transactionBusy) return;
  state.transactionMode = button.dataset.mode;
  document.querySelectorAll(".mode-button").forEach(item => {
    const active = item === button;
    item.classList.toggle("active", active);
    item.setAttribute("aria-pressed", String(active));
  });
  if (state.transactionMode === "testnet") {
    document.querySelector("#tx-source").value = "Base Sepolia";
    document.querySelector("#tx-destination").value = "Ethereum Sepolia";
  } else {
    document.querySelector("#tx-source").value = "Local Source";
    document.querySelector("#tx-destination").value = "Local Destination";
  }
  renderTransactionSnapshot();
}));
document.querySelector("#transaction-form").addEventListener("submit", submitTransaction);

render();
loadBackendStatus();
