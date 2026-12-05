"use strict";

const tf = require("@tensorflow/tfjs");
const seedrandom = require("seedrandom");
const { assertWeights } = require("./lib/controller-v23");

const MAUT_DIMENSION = 5;
const LATENT_DIMENSION = 4;
const LOG_TWO_PI = Math.log(2 * Math.PI);

function countShape(shape) { return shape.reduce((product, value) => product * value, 1); }

function numericSeed(value) {
    const text = String(value); let hash = 2166136261;
    for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    return hash >>> 0;
}

function denseModel(inputSize, hiddenUnits, outputSize, seedPrefix) {
    const model = tf.sequential();
    hiddenUnits.forEach((units, index) => model.add(tf.layers.dense({
        inputShape: index === 0 ? [inputSize] : undefined,
        units,
        activation: "relu",
        kernelInitializer: tf.initializers.glorotUniform({ seed: numericSeed(`${seedPrefix}:hidden:${index}`) }),
        biasInitializer: "zeros",
    })));
    model.add(tf.layers.dense({
        units: outputSize,
        activation: "linear",
        kernelInitializer: tf.initializers.glorotUniform({ seed: numericSeed(`${seedPrefix}:output`) }),
        biasInitializer: "zeros",
    }));
    return model;
}

/**
 * Centralized SAC used by the locked V2.6 characterization protocol.
 *
 * The actor distribution is over bounded target weights. Conditional on the
 * current weights stored in the last five state coordinates, an invertible
 * affine smoothing transform produces the executable action. Replay and both
 * critics use only that effective action; raw latents and targets are retained
 * as audit metadata.
 */
class SACAgentV26 {
    constructor(config = {}) {
        this.stateSize = config.stateSize ?? 24;
        this.currentWeightOffset = config.currentWeightOffset ?? this.stateSize - MAUT_DIMENSION;
        this.bounds = { min: 12, max: 38, total: 100, ...(config.bounds ?? {}) };
        this.smoothingBeta = config.smoothingBeta ?? 0.30;
        this.maxCoordinateDelta = config.maxCoordinateDelta ?? 8;
        this.actorHiddenUnits = config.actorHiddenUnits ?? [128, 128];
        this.criticHiddenUnits = config.criticHiddenUnits ?? [128, 128];
        this.actorLearningRate = config.actorLearningRate ?? 3e-4;
        this.criticLearningRate = config.criticLearningRate ?? 3e-4;
        this.discountFactor = config.discountFactor ?? 0.99;
        this.batchSize = config.batchSize ?? 128;
        this.replayCapacity = config.replayCapacity ?? 50000;
        this.warmupTransitions = config.warmupTransitions ?? 500;
        this.gradientStepsPerTransition = config.gradientStepsPerTransition ?? 1;
        this.targetPolyakTau = config.targetPolyakTau ?? 0.005;
        this.logStdMin = config.logStdMin ?? -5;
        this.logStdMax = config.logStdMax ?? 1;
        this.targetEntropy = config.targetEntropy ?? -LATENT_DIMENSION;
        this.automaticEntropyTuning = config.automaticEntropyTuning ?? true;
        this.alphaLearningRate = config.alphaLearningRate ?? 3e-4;
        this.minLogAlpha = Math.log(config.minAlpha ?? 1e-4);
        this.maxLogAlpha = Math.log(config.maxAlpha ?? 10);
        this.rng = config.rng ?? seedrandom(String(config.seed ?? "CHARON_V26_SAC"));
        this.seed = String(config.seed ?? "CHARON_V26_SAC");

        if (!Number.isInteger(this.stateSize) || this.stateSize < MAUT_DIMENSION) throw new RangeError("Invalid state size");
        if (this.currentWeightOffset < 0 || this.currentWeightOffset + MAUT_DIMENSION > this.stateSize) {
            throw new RangeError("Current-weight state slice is invalid");
        }
        if (!(this.smoothingBeta > 0 && this.smoothingBeta <= 1)) throw new RangeError("smoothingBeta must be in (0,1]");
        const largestPossibleDifference = this.bounds.max - this.bounds.min;
        if (this.smoothingBeta * largestPossibleDifference > this.maxCoordinateDelta + 1e-12) {
            throw new RangeError("V2.6 requires affine smoothing to remain below the rate limit without clipping");
        }
        if (![this.batchSize, this.replayCapacity, this.warmupTransitions, this.gradientStepsPerTransition]
            .every(value => Number.isInteger(value) && value > 0)) throw new RangeError("Invalid replay/update configuration");

        this.actor = denseModel(this.stateSize, this.actorHiddenUnits, 2 * LATENT_DIMENSION, `${this.seed}:actor`);
        this.q1 = denseModel(this.stateSize + MAUT_DIMENSION, this.criticHiddenUnits, 1, `${this.seed}:q1`);
        this.q2 = denseModel(this.stateSize + MAUT_DIMENSION, this.criticHiddenUnits, 1, `${this.seed}:q2`);
        this.targetQ1 = denseModel(this.stateSize + MAUT_DIMENSION, this.criticHiddenUnits, 1, `${this.seed}:target-q1`);
        this.targetQ2 = denseModel(this.stateSize + MAUT_DIMENSION, this.criticHiddenUnits, 1, `${this.seed}:target-q2`);
        this.actorOptimizer = tf.train.adam(this.actorLearningRate);
        this.q1Optimizer = tf.train.adam(this.criticLearningRate);
        this.q2Optimizer = tf.train.adam(this.criticLearningRate);
        this.alphaOptimizer = tf.train.adam(this.alphaLearningRate);
        this.logAlpha = tf.variable(tf.scalar(Math.log(config.initialAlpha ?? 0.10)), true, `${this.seed.replace(/[^a-zA-Z0-9_]/g, "_")}_log_alpha`);
        this.replay = [];
        this.trainSteps = 0;
        this.hardSyncTargets();
    }

    _assertState(state, label = "state") {
        if (!Array.isArray(state) || state.length !== this.stateSize || !state.every(Number.isFinite)) {
            throw new RangeError(`${label} must contain exactly ${this.stateSize} finite values`);
        }
    }

    _normalArray(length) {
        const result = new Array(length);
        for (let i = 0; i < length; i += 2) {
            const u = Math.max(Number.EPSILON, this.rng()); const v = Math.max(Number.EPSILON, this.rng());
            const radius = Math.sqrt(-2 * Math.log(u)); const angle = 2 * Math.PI * v;
            result[i] = radius * Math.cos(angle);
            if (i + 1 < length) result[i + 1] = radius * Math.sin(angle);
        }
        return result;
    }

    _actorDistribution(states) {
        const output = this.actor.apply(states);
        return {
            mu: output.slice([0, 0], [-1, LATENT_DIMENSION]),
            logStd: output.slice([0, LATENT_DIMENSION], [-1, LATENT_DIMENSION])
                .clipByValue(this.logStdMin, this.logStdMax),
        };
    }

    _boundedTarget(latents) {
        const batch = latents.shape[0];
        const residualTotal = this.bounds.total - MAUT_DIMENSION * this.bounds.min;
        const residualCap = this.bounds.max - this.bounds.min;
        let remaining = tf.fill([batch, 1], residualTotal);
        let logDet = tf.zeros([batch, 1]); const residuals = [];
        for (let index = 0; index < LATENT_DIMENSION; index++) {
            const remainingDimensions = MAUT_DIMENSION - index - 1;
            const lower = tf.maximum(0, remaining.sub(residualCap * remainingDimensions));
            const upper = tf.minimum(residualCap, remaining); const width = upper.sub(lower);
            const equalShare = remaining.div(remainingDimensions + 1);
            const centreUnit = equalShare.sub(lower).div(width).clipByValue(1e-7, 1 - 1e-7);
            const centreLogit = tf.log(centreUnit.div(tf.scalar(1).sub(centreUnit)));
            const unit = tf.sigmoid(latents.slice([0, index], [-1, 1]).add(centreLogit));
            const residual = lower.add(width.mul(unit)); residuals.push(residual); remaining = remaining.sub(residual);
            logDet = logDet.add(tf.log(width.add(1e-7))).add(tf.log(unit.add(1e-7)))
                .add(tf.log(tf.scalar(1).sub(unit).add(1e-7)));
        }
        residuals.push(remaining);
        return { targetWeights: tf.concat(residuals, 1).add(this.bounds.min), targetLogDet: logDet };
    }

    _currentWeights(states) {
        // The environment stores the current weights divided by 100.
        return states.slice([0, this.currentWeightOffset], [-1, MAUT_DIMENSION]).mul(100);
    }

    _sampleTensor(states, noise, deterministic = false) {
        const { mu, logStd } = this._actorDistribution(states);
        const rawLatent = deterministic ? mu : mu.add(logStd.exp().mul(noise));
        const transformed = this._boundedTarget(rawLatent);
        const currentWeights = this._currentWeights(states);
        const effectiveWeights = currentWeights.add(transformed.targetWeights.sub(currentWeights).mul(this.smoothingBeta));
        const standardized = rawLatent.sub(mu).div(logStd.exp());
        const baseLogProbability = standardized.square().add(logStd.mul(2)).add(LOG_TWO_PI)
            .mul(-0.5).sum(1, true);
        // Four independent simplex coordinates are scaled by beta.
        const effectiveLogDet = transformed.targetLogDet.add(LATENT_DIMENSION * Math.log(this.smoothingBeta));
        return { rawLatent, targetWeights: transformed.targetWeights, effectiveWeights,
            logProbability: baseLogProbability.sub(effectiveLogDet), mu, logStd };
    }

    _normalizedEffectiveAction(weights) {
        return weights.sub(this.bounds.min).div(this.bounds.max - this.bounds.min).mul(2).sub(1);
    }

    _q(model, states, effectiveWeights) {
        return model.apply(tf.concat([states, this._normalizedEffectiveAction(effectiveWeights)], 1));
    }

    alphaValue() { return Math.exp(this.logAlpha.dataSync()[0]); }

    act(state, options = {}) {
        this._assertState(state); const deterministic = options.deterministic ?? false;
        return tf.tidy(() => {
            const states = tf.tensor2d([state], [1, this.stateSize]);
            const noise = deterministic ? tf.zeros([1, LATENT_DIMENSION])
                : tf.tensor2d(this._normalArray(LATENT_DIMENSION), [1, LATENT_DIMENSION]);
            const sample = this._sampleTensor(states, noise, deterministic);
            const rawLatent = Array.from(sample.rawLatent.dataSync());
            const targetWeights = Array.from(sample.targetWeights.dataSync());
            const effectiveWeights = Array.from(sample.effectiveWeights.dataSync());
            assertWeights(targetWeights, this.bounds, "V2.6 target weights");
            assertWeights(effectiveWeights, this.bounds, "V2.6 effective weights");
            const current = state.slice(this.currentWeightOffset, this.currentWeightOffset + MAUT_DIMENSION).map(v => v * 100);
            const maxChange = Math.max(...effectiveWeights.map((value, index) => Math.abs(value - current[index])));
            if (maxChange > this.maxCoordinateDelta + 1e-5) throw new Error("Effective action exceeds V2.6 rate limit");
            return { rawLatent, targetWeights, effectiveWeights,
                logProbability: sample.logProbability.dataSync()[0], deterministic, maxCoordinateChange: maxChange };
        });
    }

    remember(transition) {
        this._assertState(transition.state); this._assertState(transition.nextState, "nextState");
        assertWeights(transition.targetWeights, this.bounds, "targetWeights");
        assertWeights(transition.effectiveWeights, this.bounds, "effectiveWeights");
        if (!Array.isArray(transition.rawLatent) || transition.rawLatent.length !== LATENT_DIMENSION
            || !transition.rawLatent.every(Number.isFinite)) throw new RangeError("rawLatent must contain four finite values");
        if (!Number.isFinite(transition.reward)) throw new TypeError("reward must be finite");
        if (this.replay.length >= this.replayCapacity) this.replay.shift();
        this.replay.push({ state: [...transition.state], rawLatent: [...transition.rawLatent],
            targetWeights: [...transition.targetWeights], effectiveWeights: [...transition.effectiveWeights],
            reward: transition.reward, nextState: [...transition.nextState], done: Boolean(transition.done) });
    }

    _sampleBatch() {
        return Array.from({ length: this.batchSize }, () => this.replay[Math.floor(this.rng() * this.replay.length)]);
    }

    _trainBatch(batch) {
        const size = batch.length;
        const states = tf.tensor2d(batch.map(item => item.state), [size, this.stateSize]);
        const effectiveActions = tf.tensor2d(batch.map(item => item.effectiveWeights), [size, MAUT_DIMENSION]);
        const rewards = tf.tensor2d(batch.map(item => [item.reward]), [size, 1]);
        const nextStates = tf.tensor2d(batch.map(item => item.nextState), [size, this.stateSize]);
        const notDone = tf.tensor2d(batch.map(item => [item.done ? 0 : 1]), [size, 1]);
        const alpha = this.alphaValue();
        const nextNoiseValues = this._normalArray(size * LATENT_DIMENSION);
        const target = tf.tidy(() => {
            const noise = tf.tensor2d(nextNoiseValues, [size, LATENT_DIMENSION]);
            const next = this._sampleTensor(nextStates, noise, false);
            const nextQ = tf.minimum(this._q(this.targetQ1, nextStates, next.effectiveWeights),
                this._q(this.targetQ2, nextStates, next.effectiveWeights));
            return rewards.add(notDone.mul(this.discountFactor).mul(nextQ.sub(next.logProbability.mul(alpha))));
        });
        const q1Loss = this.q1Optimizer.minimize(() =>
            tf.losses.meanSquaredError(target, this._q(this.q1, states, effectiveActions)).mean(), true,
        this.q1.trainableWeights.map(weight => weight.val));
        const q2Loss = this.q2Optimizer.minimize(() =>
            tf.losses.meanSquaredError(target, this._q(this.q2, states, effectiveActions)).mean(), true,
        this.q2.trainableWeights.map(weight => weight.val));

        const actorNoiseValues = this._normalArray(size * LATENT_DIMENSION);
        const actorLoss = this.actorOptimizer.minimize(() => {
            const noise = tf.tensor2d(actorNoiseValues, [size, LATENT_DIMENSION]);
            const sample = this._sampleTensor(states, noise, false);
            const value = tf.minimum(this._q(this.q1, states, sample.effectiveWeights),
                this._q(this.q2, states, sample.effectiveWeights));
            return sample.logProbability.mul(alpha).sub(value).mean();
        }, true, this.actor.trainableWeights.map(weight => weight.val));

        let alphaLossValue = 0;
        if (this.automaticEntropyTuning) {
            const entropyNoiseValues = this._normalArray(size * LATENT_DIMENSION);
            const alphaLoss = this.alphaOptimizer.minimize(() => {
                const noise = tf.tensor2d(entropyNoiseValues, [size, LATENT_DIMENSION]);
                const sample = this._sampleTensor(states, noise, false);
                const detachedMean = tf.scalar(sample.logProbability.add(this.targetEntropy).mean().dataSync()[0]);
                return this.logAlpha.mul(detachedMean).mul(-1);
            }, true, [this.logAlpha]);
            alphaLossValue = alphaLoss.dataSync()[0]; alphaLoss.dispose();
            const clipped = tf.scalar(Math.max(this.minLogAlpha, Math.min(this.maxLogAlpha, this.logAlpha.dataSync()[0])));
            this.logAlpha.assign(clipped); clipped.dispose();
        }

        const metrics = { q1Loss: q1Loss.dataSync()[0], q2Loss: q2Loss.dataSync()[0],
            actorLoss: actorLoss.dataSync()[0], alphaLoss: alphaLossValue, alpha: this.alphaValue() };
        [states, effectiveActions, rewards, nextStates, notDone, target, q1Loss, q2Loss, actorLoss].forEach(tensor => tensor.dispose());
        this.softUpdateTargets(); this.trainSteps++;
        if (!Object.values(metrics).every(Number.isFinite)) throw new Error("Non-finite V2.6 SAC training metric");
        return metrics;
    }

    trainTransition(transition) {
        this.remember(transition);
        if (this.replay.length < this.warmupTransitions || this.replay.length < this.batchSize) return null;
        let metrics = null;
        for (let i = 0; i < this.gradientStepsPerTransition; i++) metrics = this._trainBatch(this._sampleBatch());
        return metrics;
    }

    hardSyncTargets() {
        const q1 = this.q1.getWeights(); const q2 = this.q2.getWeights();
        this.targetQ1.setWeights(q1); this.targetQ2.setWeights(q2);
    }

    softUpdateTargets() {
        const blend = (targetModel, sourceModel) => {
            const target = targetModel.getWeights(); const source = sourceModel.getWeights();
            const values = target.map((tensor, index) => tf.tidy(() => tensor.mul(1 - this.targetPolyakTau)
                .add(source[index].mul(this.targetPolyakTau))));
            targetModel.setWeights(values);
            values.forEach(tensor => tensor.dispose());
        };
        blend(this.targetQ1, this.q1); blend(this.targetQ2, this.q2);
    }

    actorShapes() {
        return this.actor.getWeights().map(tensor => [...tensor.shape]);
    }
    actorParameterCount() { return this.actor.countParams(); }
    criticParameterCount() { return this.q1.countParams(); }

    extractActorParameters() {
        const values = []; const tensors = this.actor.getWeights();
        for (const tensor of tensors) values.push(...tensor.dataSync());
        return Float64Array.from(values);
    }

    restoreActorParameters(flat, shapes = this.actorShapes()) {
        if (!flat || flat.length !== this.actorParameterCount()) throw new RangeError("Invalid V2.6 actor tensor length");
        let offset = 0; const tensors = shapes.map(shape => {
            const length = countShape(shape); const tensor = tf.tensor(Array.from(flat.slice(offset, offset + length)), shape);
            offset += length; return tensor;
        });
        this.actor.setWeights(tensors); tensors.forEach(tensor => tensor.dispose());
    }

    dispose() {
        [this.actor, this.q1, this.q2, this.targetQ1, this.targetQ2].forEach(model => model.dispose());
        this.logAlpha.dispose();
    }
}

module.exports = { SACAgentV26, MAUT_DIMENSION, LATENT_DIMENSION };
