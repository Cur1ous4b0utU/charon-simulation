"use strict";

const tf = require("@tensorflow/tfjs");
const { SACResidualAgentV28 } = require("./SACResidualAgentV28");

function numericSeed(value) {
    const text = String(value); let hash = 2166136261;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index); hash = Math.imul(hash, 16777619);
    }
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
 * Independently trained empirical constrained-SAC comparator.
 *
 * This is SAC-Lagrangian: twin reward critics, twin non-negative constraint-cost
 * critics whose estimates are clamped at zero in Bellman/actor objectives, and
 * a projected learned multiplier.  It deliberately inherits only
 * the actor/action machinery from CHARON's SAC implementation.  It consumes no
 * teacher, DAgger labels, federated/global checkpoint, MPC action, or DAO action.
 * The class supplies an empirical comparator; it does not establish a formal
 * safe-RL guarantee.
 */
class SACLagrangianAgent extends SACResidualAgentV28 {
    constructor(config = {}) {
        super(config);
        this.costCriticLearningRate = config.costCriticLearningRate ?? this.criticLearningRate;
        this.lambdaLearningRate = config.lambdaLearningRate ?? 5e-3;
        this.constraintCostLimit = config.constraintCostLimit ?? 0;
        this.maximumLambda = config.maximumLambda ?? 100;
        this.lambdaValueCurrent = Math.max(0, Math.min(this.maximumLambda, config.initialLambda ?? 0.1));
        this.costQ1 = denseModel(this.stateSize + this.actionDimension, this.criticHiddenUnits, 1,
            `${this.networkSeed}:cost-q1`);
        this.costQ2 = denseModel(this.stateSize + this.actionDimension, this.criticHiddenUnits, 1,
            `${this.networkSeed}:cost-q2`);
        this.targetCostQ1 = denseModel(this.stateSize + this.actionDimension, this.criticHiddenUnits, 1,
            `${this.networkSeed}:target-cost-q1`);
        this.targetCostQ2 = denseModel(this.stateSize + this.actionDimension, this.criticHiddenUnits, 1,
            `${this.networkSeed}:target-cost-q2`);
        this.costQ1Optimizer = tf.train.adam(this.costCriticLearningRate);
        this.costQ2Optimizer = tf.train.adam(this.costCriticLearningRate);
        this._hardSyncCostTargets();
    }

    lambdaValue() { return this.lambdaValueCurrent; }

    remember(transition) {
        if (!Number.isFinite(transition.constraintCost) || transition.constraintCost < 0) {
            throw new RangeError("SAC-Lagrangian constraintCost must be finite and non-negative");
        }
        super.remember(transition);
        this.replay[this.replay.length - 1].constraintCost = transition.constraintCost;
    }

    _trainBatch(batch) {
        const size = batch.length;
        const states = tf.tensor2d(batch.map(item => item.state), [size, this.stateSize]);
        const actions = tf.tensor2d(batch.map(item => item.residualAction), [size, this.actionDimension]);
        const rewards = tf.tensor2d(batch.map(item => [item.reward]), [size, 1]);
        const costs = tf.tensor2d(batch.map(item => [item.constraintCost]), [size, 1]);
        const nextStates = tf.tensor2d(batch.map(item => item.nextState), [size, this.stateSize]);
        const notDone = tf.tensor2d(batch.map(item => [item.done ? 0 : 1]), [size, 1]);
        const alpha = this.alphaValue();

        const nextNoiseValues = this._normalArray(size * this.actionDimension);
        const targets = tf.tidy(() => {
            const nextNoise = tf.tensor2d(nextNoiseValues, [size, this.actionDimension]);
            const next = this._sampleTensor(nextStates, nextNoise, false);
            const nextRewardQ = tf.minimum(this._q(this.targetQ1, nextStates, next.residualAction),
                this._q(this.targetQ2, nextStates, next.residualAction));
            const nextCostQ = tf.maximum(this._q(this.targetCostQ1, nextStates, next.residualAction),
                this._q(this.targetCostQ2, nextStates, next.residualAction)).relu();
            return {
                reward: rewards.add(notDone.mul(this.discountFactor)
                    .mul(nextRewardQ.sub(next.logProbability.mul(alpha)))),
                cost: costs.add(notDone.mul(this.discountFactor).mul(nextCostQ)),
            };
        });

        const q1Loss = this.q1Optimizer.minimize(() =>
            tf.losses.meanSquaredError(targets.reward, this._q(this.q1, states, actions)).mean(), true,
        this.q1.trainableWeights.map(weight => weight.val));
        const q2Loss = this.q2Optimizer.minimize(() =>
            tf.losses.meanSquaredError(targets.reward, this._q(this.q2, states, actions)).mean(), true,
        this.q2.trainableWeights.map(weight => weight.val));
        const costQ1Loss = this.costQ1Optimizer.minimize(() =>
            tf.losses.meanSquaredError(targets.cost, this._q(this.costQ1, states, actions)).mean(), true,
        this.costQ1.trainableWeights.map(weight => weight.val));
        const costQ2Loss = this.costQ2Optimizer.minimize(() =>
            tf.losses.meanSquaredError(targets.cost, this._q(this.costQ2, states, actions)).mean(), true,
        this.costQ2.trainableWeights.map(weight => weight.val));

        const actorNoiseValues = this._normalArray(size * this.actionDimension);
        const actorLoss = this.actorOptimizer.minimize(() => {
            const noise = tf.tensor2d(actorNoiseValues, [size, this.actionDimension]);
            const sample = this._sampleTensor(states, noise, false);
            const rewardQ = tf.minimum(this._q(this.q1, states, sample.residualAction),
                this._q(this.q2, states, sample.residualAction));
            const costQ = tf.maximum(this._q(this.costQ1, states, sample.residualAction),
                this._q(this.costQ2, states, sample.residualAction)).relu();
            return sample.logProbability.mul(alpha).sub(rewardQ)
                .add(costQ.mul(this.lambdaValueCurrent)).mean();
        }, true, this.actor.trainableWeights.map(weight => weight.val));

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
            const clipped = tf.scalar(Math.max(this.minLogAlpha,
                Math.min(this.maxLogAlpha, this.logAlpha.dataSync()[0])));
            this.logAlpha.assign(clipped); clipped.dispose();
        }

        const batchMeanCost = costs.mean().dataSync()[0];
        this.lambdaValueCurrent = Math.max(0, Math.min(this.maximumLambda,
            this.lambdaValueCurrent + this.lambdaLearningRate
                * (batchMeanCost - this.constraintCostLimit)));
        const metrics = {
            q1Loss: q1Loss.dataSync()[0], q2Loss: q2Loss.dataSync()[0],
            costQ1Loss: costQ1Loss.dataSync()[0], costQ2Loss: costQ2Loss.dataSync()[0],
            actorLoss: actorLoss.dataSync()[0], alphaLoss: alphaLossValue,
            alpha: this.alphaValue(), lambda: this.lambdaValueCurrent,
            batchMeanConstraintCost: batchMeanCost,
            constraintCostLimit: this.constraintCostLimit,
            behaviorCloningLoss: 0, behaviorCloningCoefficient: 0,
        };
        [states, actions, rewards, costs, nextStates, notDone, targets.reward, targets.cost,
            q1Loss, q2Loss, costQ1Loss, costQ2Loss, actorLoss].forEach(tensor => tensor.dispose());
        this.softUpdateTargets();
        this._softUpdateCostTargets();
        this.trainSteps++;
        if (!Object.values(metrics).every(Number.isFinite)) {
            throw new Error("Non-finite SAC-Lagrangian metric");
        }
        return metrics;
    }

    _hardSyncCostTargets() {
        this.targetCostQ1.setWeights(this.costQ1.getWeights());
        this.targetCostQ2.setWeights(this.costQ2.getWeights());
    }

    _softUpdateCostTargets() {
        const update = (targetModel, sourceModel) => {
            const targets = targetModel.getWeights(); const sources = sourceModel.getWeights();
            const blended = targets.map((tensor, index) => tf.tidy(() => tensor
                .mul(1 - this.targetPolyakTau).add(sources[index].mul(this.targetPolyakTau))));
            targetModel.setWeights(blended);
            // Match tfjs-layers ownership semantics used by the reward critics:
            // getWeights() views remain model-owned, while only the new blended
            // tensors are caller-owned and must be disposed here.
            blended.forEach(tensor => tensor.dispose());
        };
        update(this.targetCostQ1, this.costQ1);
        update(this.targetCostQ2, this.costQ2);
    }

    costCriticParameterCount() { return this.costQ1.countParams(); }

    resetOptimizers() {
        super.resetOptimizers();
        this.costQ1Optimizer?.dispose?.(); this.costQ2Optimizer?.dispose?.();
        if (this.costQ1) this.costQ1Optimizer = tf.train.adam(this.costCriticLearningRate);
        if (this.costQ2) this.costQ2Optimizer = tf.train.adam(this.costCriticLearningRate);
    }

    dispose() {
        [this.costQ1, this.costQ2, this.targetCostQ1, this.targetCostQ2]
            .filter(Boolean).forEach(model => model.dispose());
        this.costQ1Optimizer?.dispose?.(); this.costQ2Optimizer?.dispose?.();
        super.dispose();
    }
}

module.exports = { SACLagrangianAgent };
