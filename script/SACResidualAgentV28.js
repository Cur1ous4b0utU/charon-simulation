"use strict";

const tf = require("@tensorflow/tfjs");
const seedrandom = require("seedrandom");

const ACTION_DIMENSION = 4;
const LOG_TWO_PI = Math.log(2 * Math.PI);

function numericSeed(value) {
    const text = String(value); let hash = 2166136261;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index); hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}
function countShape(shape) { return shape.reduce((product, value) => product * value, 1); }
function denseModel(inputSize, hiddenUnits, outputSize, seedPrefix, smallOutput = false) {
    const model = tf.sequential();
    hiddenUnits.forEach((units, index) => model.add(tf.layers.dense({
        inputShape: index === 0 ? [inputSize] : undefined, units, activation: "relu",
        kernelInitializer: tf.initializers.glorotUniform({ seed: numericSeed(`${seedPrefix}:hidden:${index}`) }),
        biasInitializer: "zeros",
    })));
    model.add(tf.layers.dense({ units: outputSize, activation: "linear",
        kernelInitializer: smallOutput
            ? tf.initializers.randomNormal({ mean: 0, stddev: 0.01, seed: numericSeed(`${seedPrefix}:output`) })
            : tf.initializers.glorotUniform({ seed: numericSeed(`${seedPrefix}:output`) }),
        biasInitializer: "zeros" }));
    return model;
}

class SACResidualAgentV28 {
    constructor(config = {}) {
        this.stateSize = config.stateSize ?? 26;
        this.actionDimension = config.actionDimension ?? ACTION_DIMENSION;
        this.actorHiddenUnits = config.actorHiddenUnits ?? [128, 128];
        this.criticHiddenUnits = config.criticHiddenUnits ?? [128, 128];
        this.actorLearningRate = config.actorLearningRate ?? 3e-4;
        this.criticLearningRate = config.criticLearningRate ?? 3e-4;
        this.discountFactor = config.discountFactor ?? 1;
        this.batchSize = config.batchSize ?? 128;
        this.replayCapacity = config.replayCapacity ?? 75000;
        this.warmupTransitions = config.warmupTransitions ?? 500;
        this.gradientStepsPerTransition = config.gradientStepsPerTransition ?? 1;
        this.targetPolyakTau = config.targetPolyakTau ?? 0.005;
        this.logStdMin = config.logStdMin ?? -5;
        this.logStdMax = config.logStdMax ?? 1;
        this.targetEntropy = config.targetEntropy ?? -this.actionDimension;
        this.automaticEntropyTuning = config.automaticEntropyTuning ?? true;
        this.alphaLearningRate = config.alphaLearningRate ?? 3e-4;
        this.behaviorCloningCoefficientStart = config.behaviorCloningCoefficientStart ?? 0;
        this.behaviorCloningCoefficientEnd = config.behaviorCloningCoefficientEnd ?? 0;
        this.behaviorCloningDecaySteps = config.behaviorCloningDecaySteps ?? 1;
        this.minLogAlpha = Math.log(config.minAlpha ?? 1e-4);
        this.maxLogAlpha = Math.log(config.maxAlpha ?? 10);
        this.seed = String(config.seed ?? "CHARON_V28_CUMULATIVE_SAC");
        this.networkSeed = String(config.networkSeed ?? this.seed);
        this.rng = config.rng ?? seedrandom(this.seed);
        if (!Number.isInteger(this.stateSize) || this.stateSize <= 0) throw new RangeError("Invalid V2.8 state size");
        if (!Number.isInteger(this.actionDimension) || this.actionDimension <= 0) {
            throw new RangeError("Invalid V2.8 action dimension");
        }
        if (![this.batchSize, this.replayCapacity, this.warmupTransitions, this.gradientStepsPerTransition]
            .every(value => Number.isInteger(value) && value > 0)) throw new RangeError("Invalid V2.8 replay configuration");

        this.actor = denseModel(this.stateSize, this.actorHiddenUnits, this.actionDimension * 2, `${this.networkSeed}:actor`, true);
        // Start near the exact hold action while retaining stochastic exploration.
        const outputLayer = this.actor.layers[this.actor.layers.length - 1];
        const outputWeights = outputLayer.getWeights();
        const initialBias = tf.tensor1d([...Array(this.actionDimension).fill(0), ...Array(this.actionDimension).fill(-1)]);
        outputLayer.setWeights([outputWeights[0], initialBias]);
        this.q1 = denseModel(this.stateSize + this.actionDimension, this.criticHiddenUnits, 1, `${this.networkSeed}:q1`);
        this.q2 = denseModel(this.stateSize + this.actionDimension, this.criticHiddenUnits, 1, `${this.networkSeed}:q2`);
        this.targetQ1 = denseModel(this.stateSize + this.actionDimension, this.criticHiddenUnits, 1, `${this.networkSeed}:target-q1`);
        this.targetQ2 = denseModel(this.stateSize + this.actionDimension, this.criticHiddenUnits, 1, `${this.networkSeed}:target-q2`);
        this.actorOptimizer = tf.train.adam(this.actorLearningRate);
        this.q1Optimizer = tf.train.adam(this.criticLearningRate);
        this.q2Optimizer = tf.train.adam(this.criticLearningRate);
        this.alphaOptimizer = tf.train.adam(this.alphaLearningRate);
        this.logAlpha = tf.variable(tf.scalar(Math.log(config.initialAlpha ?? 0.10)), true,
            `${this.seed.replace(/[^a-zA-Z0-9_]/g, "_")}_log_alpha`);
        this.replay = []; this.trainSteps = 0; this.hardSyncTargets();
    }

    _assertState(state, label = "state") {
        if (!Array.isArray(state) || state.length !== this.stateSize || !state.every(Number.isFinite)) {
            throw new RangeError(`${label} must contain exactly ${this.stateSize} finite values`);
        }
    }
    _assertAction(action, label = "residualAction") {
        if (!Array.isArray(action) || action.length !== this.actionDimension || !action.every(Number.isFinite)
            || action.some(value => value < -1 - 1e-6 || value > 1 + 1e-6)) {
            throw new RangeError(`${label} must contain ${this.actionDimension} finite values in [-1,1]`);
        }
    }
    _normalArray(length) {
        const values = new Array(length);
        for (let index = 0; index < length; index += 2) {
            const u = Math.max(Number.EPSILON, this.rng()); const v = Math.max(Number.EPSILON, this.rng());
            const radius = Math.sqrt(-2 * Math.log(u)); const angle = 2 * Math.PI * v;
            values[index] = radius * Math.cos(angle);
            if (index + 1 < length) values[index + 1] = radius * Math.sin(angle);
        }
        return values;
    }
    _distribution(states) {
        const output = this.actor.apply(states);
        return { mu: output.slice([0, 0], [-1, this.actionDimension]),
            logStd: output.slice([0, this.actionDimension], [-1, this.actionDimension])
                .clipByValue(this.logStdMin, this.logStdMax) };
    }
    _sampleTensor(states, noise, deterministic = false) {
        const { mu, logStd } = this._distribution(states);
        const rawLatent = deterministic ? mu : mu.add(logStd.exp().mul(noise));
        const residualAction = tf.tanh(rawLatent);
        const standardized = rawLatent.sub(mu).div(logStd.exp());
        const normalLogProbability = standardized.square().add(logStd.mul(2)).add(LOG_TWO_PI)
            .mul(-0.5).sum(1, true);
        const squashCorrection = tf.log(tf.scalar(1).sub(residualAction.square()).add(1e-6)).sum(1, true);
        return { rawLatent, residualAction, logProbability: normalLogProbability.sub(squashCorrection), mu, logStd };
    }
    _q(model, states, residualActions) { return model.apply(tf.concat([states, residualActions], 1)); }
    alphaValue() { return Math.exp(this.logAlpha.dataSync()[0]); }
    behaviorCloningCoefficient() {
        const progress = Math.max(0, Math.min(1, this.trainSteps / Math.max(1, this.behaviorCloningDecaySteps)));
        return this.behaviorCloningCoefficientStart
            + progress * (this.behaviorCloningCoefficientEnd - this.behaviorCloningCoefficientStart);
    }

    act(state, options = {}) {
        this._assertState(state); const deterministic = options.deterministic ?? false;
        return tf.tidy(() => {
            const states = tf.tensor2d([state], [1, this.stateSize]);
            const noise = deterministic ? tf.zeros([1, this.actionDimension])
                : tf.tensor2d(this._normalArray(this.actionDimension), [1, this.actionDimension]);
            const sample = this._sampleTensor(states, noise, deterministic);
            const result = { rawLatent: Array.from(sample.rawLatent.dataSync()),
                residualAction: Array.from(sample.residualAction.dataSync()),
                logProbability: sample.logProbability.dataSync()[0], deterministic };
            this._assertAction(result.residualAction); return result;
        });
    }
    remember(transition) {
        this._assertState(transition.state); this._assertState(transition.nextState, "nextState");
        this._assertAction(transition.residualAction);
        if (transition.teacherAction !== undefined && transition.teacherAction !== null) {
            this._assertAction(transition.teacherAction, "teacherAction");
        }
        if (!Number.isFinite(transition.reward)) throw new TypeError("V2.8 reward must be finite");
        if (this.replay.length >= this.replayCapacity) this.replay.shift();
        this.replay.push({ state: [...transition.state], residualAction: [...transition.residualAction],
            teacherAction: transition.teacherAction ? [...transition.teacherAction] : null,
            reward: transition.reward, nextState: [...transition.nextState], done: Boolean(transition.done),
            sourceRound: Number.isInteger(transition.sourceRound) ? transition.sourceRound : null,
            sourceModelVersion: Number.isInteger(transition.sourceModelVersion) ? transition.sourceModelVersion : null });
    }
    _sampleBatch() {
        return Array.from({ length: this.batchSize }, () => this.replay[Math.floor(this.rng() * this.replay.length)]);
    }
    _trainBatch(batch) {
        const size = batch.length;
        const states = tf.tensor2d(batch.map(item => item.state), [size, this.stateSize]);
        const actions = tf.tensor2d(batch.map(item => item.residualAction), [size, this.actionDimension]);
        const rewards = tf.tensor2d(batch.map(item => [item.reward]), [size, 1]);
        const nextStates = tf.tensor2d(batch.map(item => item.nextState), [size, this.stateSize]);
        const notDone = tf.tensor2d(batch.map(item => [item.done ? 0 : 1]), [size, 1]);
        const teacherActions = tf.tensor2d(batch.map(item => item.teacherAction ?? Array(this.actionDimension).fill(0)),
            [size, this.actionDimension]);
        const teacherMask = tf.tensor2d(batch.map(item => [item.teacherAction ? 1 : 0]), [size, 1]);
        const alpha = this.alphaValue(); const nextNoiseValues = this._normalArray(size * this.actionDimension);
        const target = tf.tidy(() => {
            const nextNoise = tf.tensor2d(nextNoiseValues, [size, this.actionDimension]);
            const next = this._sampleTensor(nextStates, nextNoise, false);
            const nextQ = tf.minimum(this._q(this.targetQ1, nextStates, next.residualAction),
                this._q(this.targetQ2, nextStates, next.residualAction));
            return rewards.add(notDone.mul(this.discountFactor).mul(nextQ.sub(next.logProbability.mul(alpha))));
        });
        const q1Loss = this.q1Optimizer.minimize(() =>
            tf.losses.meanSquaredError(target, this._q(this.q1, states, actions)).mean(), true,
        this.q1.trainableWeights.map(weight => weight.val));
        const q2Loss = this.q2Optimizer.minimize(() =>
            tf.losses.meanSquaredError(target, this._q(this.q2, states, actions)).mean(), true,
        this.q2.trainableWeights.map(weight => weight.val));
        const tdDiagnostics = tf.tidy(() => {
            const q1Error = this._q(this.q1, states, actions).sub(target).abs();
            const q2Error = this._q(this.q2, states, actions).sub(target).abs();
            const combined = tf.concat([q1Error, q2Error], 0);
            return { tdErrorMean: combined.mean().dataSync()[0],
                tdErrorMaximum: combined.max().dataSync()[0] };
        });
        const actorNoiseValues = this._normalArray(size * this.actionDimension);
        const behaviorCloningCoefficient = this.behaviorCloningCoefficient();
        const actorLoss = this.actorOptimizer.minimize(() => {
            const noise = tf.tensor2d(actorNoiseValues, [size, this.actionDimension]);
            const sample = this._sampleTensor(states, noise, false);
            const q = tf.minimum(this._q(this.q1, states, sample.residualAction),
                this._q(this.q2, states, sample.residualAction));
            let objective = sample.logProbability.mul(alpha).sub(q).mean();
            if (behaviorCloningCoefficient > 0) {
                const deterministicAction = tf.tanh(this._distribution(states).mu);
                const denominator = teacherMask.sum().mul(this.actionDimension).add(1e-8);
                const cloningLoss = deterministicAction.sub(teacherActions).square()
                    .mul(teacherMask).sum().div(denominator);
                objective = objective.add(cloningLoss.mul(behaviorCloningCoefficient));
            }
            return objective;
        }, true, this.actor.trainableWeights.map(weight => weight.val));
        const behaviorCloningLossTensor = tf.tidy(() => {
            if (behaviorCloningCoefficient <= 0) return tf.scalar(0);
            const deterministicAction = tf.tanh(this._distribution(states).mu);
            const denominator = teacherMask.sum().mul(this.actionDimension).add(1e-8);
            return deterministicAction.sub(teacherActions).square().mul(teacherMask).sum().div(denominator);
        });
        const behaviorCloningLoss = behaviorCloningLossTensor.dataSync()[0];
        behaviorCloningLossTensor.dispose();
        let alphaLossValue = 0;
        if (this.automaticEntropyTuning) {
            const entropyNoiseValues = this._normalArray(size * this.actionDimension);
            const alphaLoss = this.alphaOptimizer.minimize(() => {
                const noise = tf.tensor2d(entropyNoiseValues, [size, this.actionDimension]);
                const sample = this._sampleTensor(states, noise, false);
                const detached = tf.scalar(sample.logProbability.add(this.targetEntropy).mean().dataSync()[0]);
                return this.logAlpha.mul(detached).mul(-1);
            }, true, [this.logAlpha]);
            alphaLossValue = alphaLoss.dataSync()[0]; alphaLoss.dispose();
            const clipped = tf.scalar(Math.max(this.minLogAlpha, Math.min(this.maxLogAlpha, this.logAlpha.dataSync()[0])));
            this.logAlpha.assign(clipped); clipped.dispose();
        }
        const metrics = { q1Loss: q1Loss.dataSync()[0], q2Loss: q2Loss.dataSync()[0],
            ...tdDiagnostics,
            actorLoss: actorLoss.dataSync()[0], behaviorCloningLoss, behaviorCloningCoefficient,
            alphaLoss: alphaLossValue, alpha: this.alphaValue() };
        [states, actions, rewards, nextStates, notDone, teacherActions, teacherMask,
            target, q1Loss, q2Loss, actorLoss].forEach(tensor => tensor.dispose());
        this.softUpdateTargets(); this.trainSteps++;
        if (!Object.values(metrics).every(Number.isFinite)) throw new Error("Non-finite V2.8 SAC metric");
        return metrics;
    }
    behaviorClone(demonstrations, gradientSteps, batchSize = this.batchSize) {
        if (!Array.isArray(demonstrations) || !demonstrations.length
            || !Number.isInteger(gradientSteps) || gradientSteps <= 0
            || !Number.isInteger(batchSize) || batchSize <= 0) {
            throw new RangeError("Invalid V2.8.1 behavior-cloning workload");
        }
        for (const item of demonstrations) {
            this._assertState(item.state, "demonstration.state");
            this._assertAction(item.teacherAction, "demonstration.teacherAction");
        }
        const losses = [];
        for (let step = 0; step < gradientSteps; step++) {
            const batch = Array.from({ length: batchSize }, () =>
                demonstrations[Math.floor(this.rng() * demonstrations.length)]);
            const states = tf.tensor2d(batch.map(item => item.state), [batchSize, this.stateSize]);
            const actions = tf.tensor2d(batch.map(item => item.teacherAction), [batchSize, this.actionDimension]);
            const loss = this.actorOptimizer.minimize(() => {
                const deterministicAction = tf.tanh(this._distribution(states).mu);
                return deterministicAction.sub(actions).square().mean();
            }, true, this.actor.trainableWeights.map(weight => weight.val));
            const value = loss.dataSync()[0];
            [states, actions, loss].forEach(tensor => tensor.dispose());
            if (!Number.isFinite(value)) throw new Error("Non-finite V2.8.1 behavior-cloning loss");
            losses.push(value);
        }
        return { steps: gradientSteps, firstLoss: losses[0], finalLoss: losses[losses.length - 1],
            meanLoss: losses.reduce((sum, value) => sum + value, 0) / losses.length };
    }
    trainTransition(transition) {
        this.remember(transition);
        if (this.replay.length < this.warmupTransitions || this.replay.length < this.batchSize) return null;
        let metrics = null;
        for (let index = 0; index < this.gradientStepsPerTransition; index++) metrics = this._trainBatch(this._sampleBatch());
        return metrics;
    }
    trainReplayBatches(steps = 1) {
        if (!Number.isInteger(steps) || steps <= 0) throw new RangeError("steps must be a positive integer");
        if (this.replay.length < this.batchSize) throw new Error("Insufficient replay for diagnostic training");
        let metrics = null;
        for (let step = 0; step < steps; step++) metrics = this._trainBatch(this._sampleBatch());
        return metrics;
    }
    replayAgeDiagnostics(currentRound, currentModelVersion = currentRound) {
        if (!Number.isInteger(currentRound) || !Number.isInteger(currentModelVersion)) {
            throw new RangeError("Replay diagnostic round/version must be integers");
        }
        const tagged = this.replay.filter(item => Number.isInteger(item.sourceRound)
            && Number.isInteger(item.sourceModelVersion));
        const ages = tagged.map(item => currentRound - item.sourceRound);
        return { replaySize: this.replay.length, taggedTransitions: tagged.length,
            staleRoundFraction: tagged.length ? ages.filter(age => age > 0).length / tagged.length : 0,
            staleModelFraction: tagged.length
                ? tagged.filter(item => item.sourceModelVersion !== currentModelVersion).length / tagged.length : 0,
            meanAgeRounds: ages.length ? ages.reduce((sum, age) => sum + age, 0) / ages.length : 0,
            maximumAgeRounds: ages.length ? Math.max(...ages) : 0 };
    }
    criticProbe(transitions) {
        if (!Array.isArray(transitions) || !transitions.length) throw new RangeError("criticProbe requires transitions");
        transitions.forEach(transition => { this._assertState(transition.state);
            this._assertState(transition.nextState, "nextState"); this._assertAction(transition.residualAction); });
        return tf.tidy(() => {
            const size = transitions.length;
            const states = tf.tensor2d(transitions.map(item => item.state), [size, this.stateSize]);
            const actions = tf.tensor2d(transitions.map(item => item.residualAction), [size, this.actionDimension]);
            const rewards = tf.tensor2d(transitions.map(item => [item.reward]), [size, 1]);
            const nextStates = tf.tensor2d(transitions.map(item => item.nextState), [size, this.stateSize]);
            const notDone = tf.tensor2d(transitions.map(item => [item.done ? 0 : 1]), [size, 1]);
            const next = this._sampleTensor(nextStates, tf.zeros([size, this.actionDimension]), true);
            const nextQ = tf.minimum(this._q(this.targetQ1, nextStates, next.residualAction),
                this._q(this.targetQ2, nextStates, next.residualAction));
            const target = rewards.add(notDone.mul(this.discountFactor)
                .mul(nextQ.sub(next.logProbability.mul(this.alphaValue()))));
            const q1 = this._q(this.q1, states, actions); const q2 = this._q(this.q2, states, actions);
            const q1Mse = q1.sub(target).square().mean().dataSync()[0];
            const q2Mse = q2.sub(target).square().mean().dataSync()[0];
            const twinQGap = q1.sub(q2).abs().mean().dataSync()[0];
            const targetMean = target.mean().dataSync()[0];
            const result = { q1Mse, q2Mse, meanMse: (q1Mse + q2Mse) / 2, twinQGap, targetMean };
            if (!Object.values(result).every(Number.isFinite)) throw new Error("Non-finite critic probe metric");
            return result;
        });
    }
    hardSyncTargets() {
        const q1 = this.q1.getWeights(); const q2 = this.q2.getWeights();
        this.targetQ1.setWeights(q1); this.targetQ2.setWeights(q2);
    }
    softUpdateTargets() {
        const update = (targetModel, sourceModel) => {
            const targets = targetModel.getWeights(); const sources = sourceModel.getWeights();
            const blended = targets.map((tensor, index) => tf.tidy(() => tensor.mul(1 - this.targetPolyakTau)
                .add(sources[index].mul(this.targetPolyakTau))));
            targetModel.setWeights(blended);
            blended.forEach(tensor => tensor.dispose());
        };
        update(this.targetQ1, this.q1); update(this.targetQ2, this.q2);
    }
    actorShapes() { return this.actor.getWeights().map(tensor => [...tensor.shape]); }
    criticShapes() { return this.q1.getWeights().map(tensor => [...tensor.shape]); }
    actorParameterCount() { return this.actor.countParams(); }
    criticParameterCount() { return this.q1.countParams(); }
    federatedParameterCount() { return this.actorParameterCount() + 2 * this.criticParameterCount(); }
    _flattenModels(models) {
        const values = [];
        for (const model of models) for (const tensor of model.getWeights()) values.push(...tensor.dataSync());
        return Float64Array.from(values);
    }
    _restoreModel(model, flat, shapes, offset) {
        const tensors = []; let cursor = offset;
        for (const shape of shapes) {
            const length = countShape(shape);
            tensors.push(tf.tensor(Array.from(flat.slice(cursor, cursor + length)), shape));
            cursor += length;
        }
        model.setWeights(tensors); tensors.forEach(tensor => tensor.dispose());
        return cursor;
    }
    extractActorParameters() {
        return this._flattenModels([this.actor]);
    }
    restoreActorParameters(flat, shapes = this.actorShapes()) {
        if (!flat || flat.length !== this.actorParameterCount()) throw new RangeError("Invalid V2.8 actor tensor length");
        let offset = 0;
        const tensors = shapes.map(shape => { const length = countShape(shape);
            const tensor = tf.tensor(Array.from(flat.slice(offset, offset + length)), shape); offset += length; return tensor; });
        this.actor.setWeights(tensors); tensors.forEach(tensor => tensor.dispose());
    }
    extractFederatedParameters() { return this._flattenModels([this.actor, this.q1, this.q2]); }
    restoreFederatedParameters(flat, options = {}) {
        if (!flat || flat.length !== this.federatedParameterCount()) {
            throw new RangeError("Invalid V2.8 federated tensor length");
        }
        let offset = this._restoreModel(this.actor, flat, this.actorShapes(), 0);
        offset = this._restoreModel(this.q1, flat, this.criticShapes(), offset);
        offset = this._restoreModel(this.q2, flat, this.criticShapes(), offset);
        if (offset !== flat.length) throw new RangeError("V2.8 federated tensor shape mismatch");
        this.hardSyncTargets();
        if (options.resetOptimizers === true) this.resetOptimizers();
    }
    resetOptimizers() {
        [this.actorOptimizer, this.q1Optimizer, this.q2Optimizer, this.alphaOptimizer]
            .forEach(optimizer => optimizer.dispose?.());
        this.actorOptimizer = tf.train.adam(this.actorLearningRate);
        this.q1Optimizer = tf.train.adam(this.criticLearningRate);
        this.q2Optimizer = tf.train.adam(this.criticLearningRate);
        this.alphaOptimizer = tf.train.adam(this.alphaLearningRate);
    }
    dispose() {
        [this.actor, this.q1, this.q2, this.targetQ1, this.targetQ2].forEach(model => model.dispose());
        this.logAlpha.dispose();
    }
}

module.exports = { SACResidualAgentV28, ACTION_DIMENSION };
