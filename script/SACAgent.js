"use strict";

const tf = require("@tensorflow/tfjs");
const seedrandom = require("seedrandom");
const {
    STATE_DIMENSION,
    MAUT_DIMENSION,
    LATENT_ACTION_DIMENSION,
    FEDERATED_MODEL_PARAMETER_COUNT,
    DEFAULT_BOUNDS,
    assertWeights,
} = require("./lib/controller-v23");

const LOG_TWO_PI = Math.log(2 * Math.PI);

function createDenseModel(inputSize, outputSize) {
    const model = tf.sequential();
    model.add(tf.layers.dense({ inputShape: [inputSize], units: 64, activation: "relu" }));
    model.add(tf.layers.dense({ units: 64, activation: "relu" }));
    model.add(tf.layers.dense({ units: outputSize, activation: "linear" }));
    return model;
}

function shapesFor(models) {
    return models.flatMap(model => model.getWeights().map(tensor => [...tensor.shape]));
}

function countShape(shape) { return shape.reduce((product, value) => product * value, 1); }

class SACAgent {
    constructor(config = {}) {
        this.stateSize = config.stateSize ?? STATE_DIMENSION;
        this.bounds = { ...DEFAULT_BOUNDS, ...(config.bounds ?? {}) };
        this.actorLearningRate = config.actorLearningRate ?? 0.0003;
        this.criticLearningRate = config.criticLearningRate ?? 0.0003;
        this.discountFactor = config.discountFactor ?? 0.95 ** 10;
        this.alpha = config.temperatureAlpha ?? 0.05;
        this.logStdMin = config.logStdMin ?? -5;
        this.logStdMax = config.logStdMax ?? 1;
        this.batchSize = config.batchSize ?? 64;
        this.replayCapacity = config.replayCapacity ?? 10000;
        this.warmupTransitions = config.warmupTransitions ?? this.batchSize;
        this.gradientStepsPerTransition = config.gradientStepsPerTransition ?? 1;
        this.targetPolyakTau = config.targetPolyakTau ?? 0.005;
        this.rng = config.rng ?? seedrandom(String(config.seed ?? "CHARON_SAC_DEFAULT"));
        if (this.stateSize !== STATE_DIMENSION) throw new RangeError(`SAC V2.3 stateSize must be ${STATE_DIMENSION}`);
        if (!(this.discountFactor > 0 && this.discountFactor <= 1) || !(this.alpha >= 0)) throw new RangeError("Invalid SAC discount or temperature");
        if (![this.batchSize, this.replayCapacity, this.warmupTransitions, this.gradientStepsPerTransition]
            .every(value => Number.isInteger(value) && value > 0)) throw new RangeError("Invalid SAC replay/update configuration");

        this.actor = createDenseModel(this.stateSize, 2 * LATENT_ACTION_DIMENSION);
        this.q1 = createDenseModel(this.stateSize + MAUT_DIMENSION, 1);
        this.q2 = createDenseModel(this.stateSize + MAUT_DIMENSION, 1);
        this.targetQ1 = createDenseModel(this.stateSize + MAUT_DIMENSION, 1);
        this.targetQ2 = createDenseModel(this.stateSize + MAUT_DIMENSION, 1);
        this.actorOptimizer = tf.train.adam(this.actorLearningRate);
        this.q1Optimizer = tf.train.adam(this.criticLearningRate);
        this.q2Optimizer = tf.train.adam(this.criticLearningRate);
        this.replay = [];
        this.trainSteps = 0;
        this.hardSyncTargets();
        if (this.countFederatedParameters() !== FEDERATED_MODEL_PARAMETER_COUNT) {
            throw new Error(`SAC federated model has ${this.countFederatedParameters()} parameters, expected ${FEDERATED_MODEL_PARAMETER_COUNT}`);
        }
    }

    _assertState(state, label = "state") {
        if (!Array.isArray(state) || state.length !== this.stateSize || !state.every(Number.isFinite)) {
            throw new RangeError(`${label} must contain exactly ${this.stateSize} finite values`);
        }
    }

    _normalArray(length) {
        const values = new Array(length);
        for (let index = 0; index < length; index += 2) {
            const u = Math.max(Number.EPSILON, this.rng());
            const v = Math.max(Number.EPSILON, this.rng());
            const radius = Math.sqrt(-2 * Math.log(u)); const angle = 2 * Math.PI * v;
            values[index] = radius * Math.cos(angle);
            if (index + 1 < length) values[index + 1] = radius * Math.sin(angle);
        }
        return values;
    }

    _actorDistribution(states) {
        const output = this.actor.apply(states);
        const mu = output.slice([0, 0], [-1, LATENT_ACTION_DIMENSION]);
        const logStd = output.slice([0, LATENT_ACTION_DIMENSION], [-1, LATENT_ACTION_DIMENSION])
            .clipByValue(this.logStdMin, this.logStdMax);
        return { mu, logStd };
    }

    _boundedTransform(latents) {
        const batch = latents.shape[0];
        const residualTotal = this.bounds.total - MAUT_DIMENSION * this.bounds.min;
        const residualCap = this.bounds.max - this.bounds.min;
        let remaining = tf.fill([batch, 1], residualTotal);
        let logDet = tf.zeros([batch, 1]); const residuals = [];
        for (let index = 0; index < LATENT_ACTION_DIMENSION; index++) {
            const remainingDimensions = MAUT_DIMENSION - index - 1;
            const lower = tf.maximum(0, remaining.sub(residualCap * remainingDimensions));
            const upper = tf.minimum(residualCap, remaining);
            const width = upper.sub(lower);
            // Conditional centring makes the zero latent action neutral while
            // retaining a triangular, exactly scored change of variables.
            const equalShare = remaining.div(remainingDimensions + 1);
            const centreUnit = equalShare.sub(lower).div(width).clipByValue(1e-7, 1 - 1e-7);
            const centreLogit = tf.log(centreUnit.div(tf.scalar(1).sub(centreUnit)));
            const unit = tf.sigmoid(latents.slice([0, index], [-1, 1]).add(centreLogit));
            const residual = lower.add(width.mul(unit));
            residuals.push(residual); remaining = remaining.sub(residual);
            logDet = logDet.add(tf.log(width.add(1e-7)))
                .add(tf.log(unit.add(1e-7))).add(tf.log(tf.scalar(1).sub(unit).add(1e-7)));
        }
        residuals.push(remaining);
        return { weights: tf.concat(residuals, 1).add(this.bounds.min), logDet };
    }

    _sampleTensor(states, noise, deterministic = false) {
        const { mu, logStd } = this._actorDistribution(states);
        const latent = deterministic ? mu : mu.add(logStd.exp().mul(noise));
        const transformed = this._boundedTransform(latent);
        const standardized = latent.sub(mu).div(logStd.exp());
        const baseLogProbability = standardized.square().add(logStd.mul(2)).add(LOG_TWO_PI)
            .mul(-0.5).sum(1, true);
        return { weights: transformed.weights, logProbability: baseLogProbability.sub(transformed.logDet), mu, logStd };
    }

    _normalizedActions(weights) { return weights.sub(20).div(18); }

    _q(model, states, weights) { return model.apply(tf.concat([states, this._normalizedActions(weights)], 1)); }

    act(state, options = {}) {
        this._assertState(state);
        const deterministic = options.deterministic ?? false;
        return tf.tidy(() => {
            const states = tf.tensor2d([state], [1, this.stateSize]);
            const noise = deterministic ? tf.zeros([1, LATENT_ACTION_DIMENSION])
                : tf.tensor2d(this._normalArray(LATENT_ACTION_DIMENSION), [1, LATENT_ACTION_DIMENSION]);
            const sample = this._sampleTensor(states, noise, deterministic);
            const weights = Array.from(sample.weights.dataSync());
            assertWeights(weights, this.bounds, "SAC action");
            return { weights, logProbability: sample.logProbability.dataSync()[0], deterministic };
        });
    }

    remember(state, actionWeights, reward, nextState, done = false) {
        this._assertState(state); this._assertState(nextState, "nextState");
        assertWeights(actionWeights, this.bounds, "actionWeights");
        if (!Number.isFinite(reward)) throw new TypeError("reward must be finite");
        if (this.replay.length >= this.replayCapacity) this.replay.shift();
        this.replay.push({ state: [...state], actionWeights: [...actionWeights], reward, nextState: [...nextState], done: Boolean(done) });
    }

    _sampleBatch() {
        return Array.from({ length: this.batchSize }, () => this.replay[Math.floor(this.rng() * this.replay.length)]);
    }

    _trainBatch(batch) {
        const size = batch.length;
        const states = tf.tensor2d(batch.map(item => item.state), [size, this.stateSize]);
        const actions = tf.tensor2d(batch.map(item => item.actionWeights), [size, MAUT_DIMENSION]);
        const rewards = tf.tensor2d(batch.map(item => [item.reward]), [size, 1]);
        const nextStates = tf.tensor2d(batch.map(item => item.nextState), [size, this.stateSize]);
        const notDone = tf.tensor2d(batch.map(item => [item.done ? 0 : 1]), [size, 1]);
        const nextNoise = tf.tensor2d(this._normalArray(size * LATENT_ACTION_DIMENSION), [size, LATENT_ACTION_DIMENSION]);
        const target = tf.tidy(() => {
            const next = this._sampleTensor(nextStates, nextNoise, false);
            const nextQ = tf.minimum(this._q(this.targetQ1, nextStates, next.weights), this._q(this.targetQ2, nextStates, next.weights));
            return rewards.add(notDone.mul(this.discountFactor).mul(nextQ.sub(next.logProbability.mul(this.alpha))));
        });
        const q1Loss = this.q1Optimizer.minimize(() => tf.losses.meanSquaredError(target, this._q(this.q1, states, actions)).mean(), true,
            this.q1.trainableWeights.map(weight => weight.val));
        const q2Loss = this.q2Optimizer.minimize(() => tf.losses.meanSquaredError(target, this._q(this.q2, states, actions)).mean(), true,
            this.q2.trainableWeights.map(weight => weight.val));
        const actorNoise = tf.tensor2d(this._normalArray(size * LATENT_ACTION_DIMENSION), [size, LATENT_ACTION_DIMENSION]);
        const actorLoss = this.actorOptimizer.minimize(() => {
            const sample = this._sampleTensor(states, actorNoise, false);
            const value = tf.minimum(this._q(this.q1, states, sample.weights), this._q(this.q2, states, sample.weights));
            return sample.logProbability.mul(this.alpha).sub(value).mean();
        }, true, this.actor.trainableWeights.map(weight => weight.val));
        const metrics = { q1Loss: q1Loss.dataSync()[0], q2Loss: q2Loss.dataSync()[0], actorLoss: actorLoss.dataSync()[0] };
        [states, actions, rewards, nextStates, notDone, nextNoise, target, q1Loss, q2Loss, actorNoise, actorLoss].forEach(tensor => tensor.dispose());
        this.softUpdateTargets(); this.trainSteps++;
        if (!Object.values(metrics).every(Number.isFinite)) throw new Error("Non-finite SAC loss");
        return metrics;
    }

    trainTransition(state, actionWeights, reward, nextState, done = false) {
        this.remember(state, actionWeights, reward, nextState, done);
        if (this.replay.length < this.warmupTransitions || this.replay.length < this.batchSize) return null;
        let metrics = null;
        for (let step = 0; step < this.gradientStepsPerTransition; step++) metrics = this._trainBatch(this._sampleBatch());
        return metrics;
    }

    hardSyncTargets() {
        this.targetQ1.setWeights(this.q1.getWeights());
        this.targetQ2.setWeights(this.q2.getWeights());
    }

    softUpdateTargets() {
        const update = (targetModel, sourceModel) => {
            const target = targetModel.getWeights(); const source = sourceModel.getWeights();
            const blended = target.map((tensor, index) => tf.tidy(() => tensor.mul(1 - this.targetPolyakTau).add(source[index].mul(this.targetPolyakTau))));
            targetModel.setWeights(blended);
            blended.forEach(tensor => tensor.dispose());
        };
        update(this.targetQ1, this.q1); update(this.targetQ2, this.q2);
    }

    onlineModels() { return [this.actor, this.q1, this.q2]; }

    countFederatedParameters() { return this.onlineModels().reduce((sum, model) => sum + model.countParams(), 0); }

    federatedShapes() { return shapesFor(this.onlineModels()); }

    extractFederatedParameters() {
        const values = [];
        for (const model of this.onlineModels()) for (const tensor of model.getWeights()) {
            values.push(...tensor.dataSync());
        }
        return Float64Array.from(values);
    }

    restoreFederatedParameters(flat) {
        if (!flat || flat.length !== FEDERATED_MODEL_PARAMETER_COUNT) throw new RangeError("Invalid federated SAC tensor length");
        const shapes = this.federatedShapes(); let offset = 0; let shapeIndex = 0;
        for (const model of this.onlineModels()) {
            const count = model.getWeights().length; const tensors = [];
            for (let index = 0; index < count; index++) {
                const shape = shapes[shapeIndex++]; const length = countShape(shape);
                tensors.push(tf.tensor(Array.from(flat.slice(offset, offset + length)), shape)); offset += length;
            }
            model.setWeights(tensors); tensors.forEach(tensor => tensor.dispose());
        }
        this.hardSyncTargets();
    }

    dispose() {
        [this.actor, this.q1, this.q2, this.targetQ1, this.targetQ2].forEach(model => model.dispose());
    }
}

module.exports = { SACAgent };
