/**
 * @module roundRobin
 * @description Weighted Round Robin relay selection (baseline algorithm).
 */

let wrrIndex = 0;
let expandedList = [];

function initializeRoundRobin(relays) {
    expandedList = relays.flatMap(r =>
        r.healthy ? Array(r.weight || 1).fill(r) : []
    );
    wrrIndex = 0;
    console.log(`🔁 RoundRobin initialized with ${expandedList.length} entries`);
}

function nextRelay() {
    if (!expandedList.length) throw new Error("❌ RoundRobin list not initialized");
    const relay = expandedList[wrrIndex % expandedList.length];
    wrrIndex = (wrrIndex + 1) % expandedList.length;
    return relay;
}

function isRoundRobinInitialized() {
    return expandedList.length > 0;
}

module.exports = { initializeRoundRobin, nextRelay, isRoundRobinInitialized };
