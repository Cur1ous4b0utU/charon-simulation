/**
 * @module DQNAgent
 * @description Deep Q-Network Agent for Federated Reinforcement Learning in Charon.
 *
 * The agent learns MAUT weight-update actions from a fixed-width observation.
 * V1 uses the historical 5D observation; Protocol V2 passes stateSize=15.
 *
 * Architecture:
 *   - Input:  Configurable fixed-width state vector (5D in V1, 15D in V2)
 *   - Output: 5 actions (each boosts one MAUT weight dimension)
 *   - Hidden: 2 × 64 neurons, ReLU activation
 *   - Target Network: Updated every 200 training steps (reduces oscillation)
 *   - Experience Replay: 10000 buffer, batch 32
 *   - ε-greedy: 1.0 → 0.01, decay 0.998
 *
 * FRL Integration:
 *   - extractBrain(): Exports neural network weights for FedAvg aggregation
 *   - restoreBrain(): Imports global model from aggregator
 */
const tf = require('@tensorflow/tfjs');
const { applyIncreaseAction, applySignedAction } = require('./lib/maut');

class DQNAgent {
    constructor(config = {}) {
        // Hyperparameters
        // Nullish defaults preserve valid zero values. In particular,
        // epsilon=0 is required for frozen-policy evaluation.
        this.learningRate = config.learningRate ?? 0.0005;
        this.discountFactor = config.discountFactor ?? 0.95;
        this.epsilon = config.epsilon ?? 1.0;
        this.epsilonMin = config.epsilonMin ?? 0.01;
        this.epsilonDecay = config.epsilonDecay ?? 0.998;
        this.clampEpsilon = config.clampEpsilon ?? false;
        this.batchSize = config.batchSize ?? 32;
        this.memorySize = config.memorySize ?? 10000;

        // Target network update frequency (stabilizes training)
        this.targetUpdateFreq = config.targetUpdateFreq ?? 50;
        this.trainCount = 0;

        // Network architecture. Keep the historical default while V1 evidence
        // remains reproducible; every V2 caller must explicitly pass 15.
        this.stateSize = config.stateSize ?? 5;
        if (!Number.isInteger(this.stateSize) || this.stateSize <= 0) {
            throw new RangeError("stateSize must be a positive integer");
        }
        this.actionSize = config.actionSize ?? 5;
        if (!Number.isInteger(this.actionSize) || this.actionSize <= 0) {
            throw new RangeError("actionSize must be a positive integer");
        }
        this.actionMode = config.actionMode ?? "increase-only";
        if (!new Set(["increase-only", "signed-with-hold"]).has(this.actionMode)) {
            throw new RangeError("actionMode must be increase-only or signed-with-hold");
        }
        if (this.actionMode === "increase-only" && this.actionSize !== 5) {
            throw new RangeError("increase-only action mode requires actionSize=5");
        }
        if (this.actionMode === "signed-with-hold" && this.actionSize !== 11) {
            throw new RangeError("signed-with-hold action mode requires actionSize=11");
        }

        // Build networks
        this.model = this._createModel();
        this.targetModel = this._createModel();
        this.updateTargetModel();

        // Experience replay buffer
        this.memory = [];

        // Current MAUT weights (managed externally by watchtower)
        this.weights = [20, 20, 20, 20, 20];
    }

    /**
     * Create the Q-network
     */
    _createModel() {
        const model = tf.sequential();
        model.add(tf.layers.dense({
            units: 64,
            inputShape: [this.stateSize],
            activation: 'relu'
        }));
        model.add(tf.layers.dense({
            units: 64,
            activation: 'relu'
        }));
        model.add(tf.layers.dense({
            units: this.actionSize,
            activation: 'linear'
        }));
        model.compile({
            optimizer: tf.train.adam(this.learningRate),
            loss: 'meanSquaredError'
        });
        return model;
    }

    /**
     * Sync target network weights with main network
     */
    updateTargetModel() {
        this.targetModel.setWeights(this.model.getWeights());
    }

    /**
     * Select action using ε-greedy policy
     * @param {number[]} state - Fixed-width state vector
     * @returns {number} Action index (0-4)
     */
    act(state, validActions = null) {
        this._assertState(state, "state");
        const allowed = this._validateActions(validActions);
        if (Math.random() < this.epsilon) {
            return allowed[Math.floor(Math.random() * allowed.length)];
        }
        return tf.tidy(() => {
            const stateTensor = tf.tensor2d([state], [1, this.stateSize]);
            const predictions = this.model.predict(stateTensor);
            const q = predictions.dataSync();
            return allowed.reduce((best, action) => q[action] > q[best] ? action : best, allowed[0]);
        });
    }

    _validateActions(actions) {
        const allowed = actions === null || actions === undefined
            ? Array.from({ length: this.actionSize }, (_, action) => action)
            : [...actions];
        if (!allowed.length || !allowed.every(action => Number.isInteger(action) && action >= 0 && action < this.actionSize)) {
            throw new RangeError(`validActions must contain unique integers in [0, ${this.actionSize - 1}]`);
        }
        if (new Set(allowed).size !== allowed.length) throw new RangeError("validActions must not contain duplicates");
        return allowed;
    }

    /**
     * Store experience in replay buffer
     */
    remember(state, action, reward, nextState, nextValidActions = null) {
        this._assertState(state, "state");
        this._assertState(nextState, "nextState");
        if (!Number.isInteger(action) || action < 0 || action >= this.actionSize) {
            throw new RangeError(`action must be an integer in [0, ${this.actionSize - 1}]`);
        }
        if (!Number.isFinite(reward)) throw new TypeError("reward must be finite");
        if (this.memory.length >= this.memorySize) this.memory.shift();
        this.memory.push({ state, action, reward, nextState, nextValidActions: this._validateActions(nextValidActions) });
    }

    _assertState(state, label) {
        if (!Array.isArray(state) || state.length !== this.stateSize) {
            throw new RangeError(`${label} must contain exactly ${this.stateSize} values`);
        }
        if (!state.every(Number.isFinite)) {
            throw new TypeError(`${label} must contain only finite values`);
        }
    }

    /**
     * Train on a batch of experiences
     */
    async train(currentState, action, reward, nextState, options = {}) {
        this.remember(currentState, action, reward, nextState, options.nextValidActions ?? null);
        if (this.memory.length < this.batchSize) return;

        this.trainCount++;

        // Sample random minibatch
        const batch = [];
        for (let i = 0; i < this.batchSize; i++) {
            batch.push(this.memory[Math.floor(Math.random() * this.memory.length)]);
        }

        // Compute target Q-values
        const states = tf.tensor2d(batch.map(x => x.state), [this.batchSize, this.stateSize]);
        const nextStates = tf.tensor2d(batch.map(x => x.nextState), [this.batchSize, this.stateSize]);

        const currentQsTensor = this.model.predict(states);
        const currentQs = currentQsTensor.arraySync();
        currentQsTensor.dispose();

        const futureQsTensor = this.targetModel.predict(nextStates);
        const futureQs = futureQsTensor.arraySync();
        futureQsTensor.dispose();

        for (let i = 0; i < this.batchSize; i++) {
            const { action, reward, nextValidActions } = batch[i];
            const maxFutureQ = Math.max(...nextValidActions.map(candidate => futureQs[i][candidate]));
            currentQs[i][action] = reward + this.discountFactor * maxFutureQ;
        }

        // Train step
        const targetTensor = tf.tensor2d(currentQs, [this.batchSize, this.actionSize]);
        await this.model.fit(states, targetTensor, { epochs: 1, verbose: 0 });

        // Cleanup tensors
        states.dispose();
        nextStates.dispose();
        targetTensor.dispose();

        // Decay exploration rate
        if (this.epsilon > this.epsilonMin) {
            const decayed = this.epsilon * this.epsilonDecay;
            this.epsilon = this.clampEpsilon ? Math.max(this.epsilonMin, decayed) : decayed;
        }

        // Periodic target network update (key for stable convergence)
        if (this.trainCount % this.targetUpdateFreq === 0) {
            this.updateTargetModel();
        }
    }

    /**
     * Flush a portion of the replay buffer to remove stale experiences.
     * Called at phase transitions (e.g., Normal→Burst) so the agent
     * quickly adapts to the new regime instead of replaying outdated data.
     * @param {number} keepRatio - Fraction of newest experiences to keep (0.0–1.0)
     */
    flushMemory(keepRatio = 0.5) {
        const keep = Math.floor(this.memory.length * keepRatio);
        this.memory = this.memory.slice(-keep);
    }

    /**
     * Convert action index to MAUT weight distribution via Delta-step adaptation.
     * Smoothly increments the selected QoS weight dimension by Delta (+2.0%) around W_t
     * and proportionally adjusts others to maintain exactly 100% total weight.
     * @param {number} action - Action index (0-4)
     * @returns {number[]} Updated MAUT weights [sec, lat, cost, load, rel]
     */
    getWeightsFromAction(action) {
        return this.actionMode === "signed-with-hold"
            ? applySignedAction(this.weights, action, 2.0)
            : applyIncreaseAction(this.weights, action, 2.0);
    }

    /**
     * Export neural network weights for Federated Averaging
     * @returns {Array} Nested arrays of weight matrices
     */
    extractBrain() {
        return this.model.getWeights().map(w => w.arraySync());
    }

    /**
     * Import aggregated global model from FedAvg server (FULL OVERWRITE)
     * @param {Array} weightArrays - Nested arrays from extractBrain()
     */
    restoreBrain(weightArrays) {
        try {
            const currentWeights = this.model.getWeights();
            const tfWeights = weightArrays.map((wArray, i) => {
                return tf.tensor(wArray, currentWeights[i].shape);
            });
            this.model.setWeights(tfWeights);
            this.updateTargetModel();
            tfWeights.forEach(t => t.dispose());
            console.log("   🧠 [DQNAgent] Neural network restored successfully");
        } catch (e) {
            console.error("   ❌ [DQNAgent] Failed to restore brain:", e.message);
        }
    }

    /**
     * Soft-blend aggregated global model into local model using Polyak Averaging.
     * Formula: θ_local = (1 - τ) × θ_local + τ × θ_global
     *
     * This preserves locally learned Non-IID knowledge while incorporating
     * collective intelligence from FedAvg. Analogous to Target Network soft
     * updates in standard DQN, but applied to federated model merging.
     *
     * @param {Array} globalWeightArrays - Nested arrays from FedAvg aggregator
     * @param {number} tau - Blending factor (0.0 = keep local, 1.0 = full overwrite). Default: 0.3
     */
    restoreBrainStrict(weightArrays) {
        if (!Array.isArray(weightArrays)) throw new TypeError("weightArrays must be an array");
        const currentWeights = this.model.getWeights();
        if (weightArrays.length !== currentWeights.length) {
            throw new RangeError(`Expected ${currentWeights.length} tensors, received ${weightArrays.length}`);
        }
        const tfWeights = [];
        try {
            for (let i = 0; i < weightArrays.length; i++) {
                tfWeights.push(tf.tensor(weightArrays[i], currentWeights[i].shape));
            }
            this.model.setWeights(tfWeights);
            this.updateTargetModel();
        } finally {
            tfWeights.forEach(tensor => tensor.dispose());
        }
    }

    dispose() {
        this.model.dispose();
        this.targetModel.dispose();
    }

    softRestoreBrain(globalWeightArrays, tau = 0.3) {
        try {
            const localWeights = this.model.getWeights();
            const blendedWeights = localWeights.map((localTensor, i) => {
                return tf.tidy(() => {
                    const globalTensor = tf.tensor(globalWeightArrays[i], localTensor.shape);
                    return localTensor.mul(1 - tau).add(globalTensor.mul(tau));
                });
            });
            this.model.setWeights(blendedWeights);
            // Also soft-update the target network for consistency
            this.updateTargetModel();
            // Clean up old local tensors (model.setWeights creates new ones internally)
            blendedWeights.forEach(t => t.dispose());
            console.log(`   🧠 [DQNAgent] Soft-blend applied (τ=${tau}: ${((1-tau)*100).toFixed(0)}% local + ${(tau*100).toFixed(0)}% global)`);
        } catch (e) {
            console.error("   ❌ [DQNAgent] Failed to soft-restore brain:", e.message);
        }
    }
}

module.exports = { DQNAgent };
