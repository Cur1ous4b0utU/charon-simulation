"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { DQNAgent } = require("../script/DQNAgent");

test("Protocol V2 DQN has a 15D input and 5,509 trainable parameters", () => {
    const agent = new DQNAgent({ stateSize: 15, epsilon: 0 });
    try {
        assert.equal(agent.stateSize, 15);
        assert.equal(agent.actionSize, 5);
        assert.equal(agent.model.countParams(), 5509);
        assert.equal(agent.act(Array(15).fill(0)), 0);
    } finally {
        agent.dispose();
    }
});

test("DQN rejects observations whose width does not match its declared input", () => {
    const agent = new DQNAgent({ stateSize: 15, epsilon: 0 });
    try {
        assert.throws(() => agent.act(Array(14).fill(0)), /exactly 15/);
        assert.throws(
            () => agent.remember(Array(15).fill(0), 0, 1, Array(16).fill(0)),
            /nextState must contain exactly 15/
        );
    } finally {
        agent.dispose();
    }
});

test("V2 exploration decay can clamp exactly at the declared epsilon floor", async () => {
    const agent = new DQNAgent({
        stateSize: 15,
        epsilon: 0.011,
        epsilonMin: 0.01,
        epsilonDecay: 0.5,
        clampEpsilon: true,
        batchSize: 1,
    });
    try {
        const state = Array(15).fill(0);
        await agent.train(state, 0, 0, state);
        assert.equal(agent.epsilon, 0.01);
    } finally {
        agent.dispose();
    }
});

test("Protocol V2.2 DQN exposes 11 signed/hold actions and masks infeasible choices", async () => {
    const agent = new DQNAgent({
        stateSize: 15,
        actionSize: 11,
        actionMode: "signed-with-hold",
        epsilon: 0,
        batchSize: 1,
    });
    try {
        const state = Array(15).fill(0);
        assert.equal(agent.model.countParams(), 5899);
        assert.equal(agent.act(state, [10]), 10);
        assert.deepEqual(agent.getWeightsFromAction(10), [20, 20, 20, 20, 20]);
        agent.weights = [38, 15.5, 15.5, 15.5, 15.5];
        assert.notDeepEqual(agent.getWeightsFromAction(5), agent.weights);
        await agent.train(state, 10, 0, state, { nextValidActions: [5, 10] });
        assert.equal(agent.memory[0].nextValidActions.length, 2);
    } finally {
        agent.dispose();
    }
});
