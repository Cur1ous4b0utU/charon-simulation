"use strict";

const v2 = require("./controller-v2");

const ACTION_DIMENSION = 11;
// Dense(15,64) + Dense(64,64) + Dense(64,11), including biases.
const MODEL_PARAMETER_COUNT = 5899;
const MODEL_TREE_DEPTH = 13;
const ACTIONS = Object.freeze([
    "increase_security", "increase_latency", "increase_cost", "increase_load", "increase_reliability",
    "decrease_security", "decrease_latency", "decrease_cost", "decrease_load", "decrease_reliability",
    "hold",
]);

module.exports = {
    ...v2,
    ACTION_DIMENSION,
    MODEL_PARAMETER_COUNT,
    MODEL_TREE_DEPTH,
    ACTIONS,
};
