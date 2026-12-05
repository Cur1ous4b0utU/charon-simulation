"use strict";

const tf = require("@tensorflow/tfjs");
const seedrandom = require("seedrandom");

const LOG_TWO_PI = Math.log(2 * Math.PI);
function numericSeed(value) { let hash = 2166136261; for (const char of String(value)) {
    hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); } return hash >>> 0; }
function count(shape) { return shape.reduce((product, value) => product * value, 1); }
function atanh(value) { const x = Math.max(-0.999999, Math.min(0.999999, value)); return 0.5 * Math.log((1+x)/(1-x)); }

function rfaAggregate(vectors, iterations = 8, nu = 0.1) {
    if (!Array.isArray(vectors) || !vectors.length) throw new TypeError("RFA vectors are required");
    const length = vectors[0].length; let estimate = new Float64Array(length);
    for (let iteration = 0; iteration < iterations; iteration++) {
        const betas = vectors.map(vector => {
            let squared = 0; for (let i=0;i<length;i++) squared += (estimate[i]-vector[i])**2;
            return (1 / vectors.length) / Math.max(Math.sqrt(squared), nu);
        });
        const denominator = betas.reduce((sum, value) => sum + value, 0); const next = new Float64Array(length);
        for (let worker=0;worker<vectors.length;worker++) for (let i=0;i<length;i++) {
            next[i] += vectors[worker][i] * betas[worker] / denominator;
        }
        estimate = next;
    }
    return estimate;
}

class ByzPGIntrinsicFourAgent {
    constructor(options = {}) {
        this.stateSize = options.stateSize ?? 26; this.actionDimension = options.actionDimension ?? 4;
        this.hiddenUnits = options.hiddenUnits ?? [128,128]; this.learningRate = options.learningRate ?? 5e-4;
        this.fixedStd = options.fixedStd ?? 0.30; this.gamma = options.gamma ?? 1;
        this.seed = String(options.seed ?? "BYZPG-INTRINSIC4"); this.rng = seedrandom(this.seed);
        const model = tf.sequential();
        this.hiddenUnits.forEach((units,index)=>model.add(tf.layers.dense({
            inputShape:index===0?[this.stateSize]:undefined, units, activation:"tanh",
            kernelInitializer:tf.initializers.glorotUniform({seed:numericSeed(`${this.seed}:H${index}`)}),
            biasInitializer:"zeros" })));
        // The public ByzPG code is discrete-action.  The domain adapter uses the standard
        // continuous Gaussian mean followed by one tanh squash; there is no second mean squash.
        model.add(tf.layers.dense({units:this.actionDimension,activation:"linear",
            kernelInitializer:tf.initializers.glorotUniform({seed:numericSeed(`${this.seed}:OUT`)}),biasInitializer:"zeros"}));
        this.policy = model; this.optimizer = tf.train.adam(this.learningRate);
        this.variables = this.policy.trainableWeights.map(weight=>weight.val);
        this.shapes = this.variables.map(variable=>[...variable.shape]);
        this.thetaSnapshot = null; this.vOld = null; this.steps = 0;
    }
    normalArray(length) { const values=[]; while(values.length<length){ const u=Math.max(Number.EPSILON,this.rng());
        const v=Math.max(Number.EPSILON,this.rng()); const radius=Math.sqrt(-2*Math.log(u)); const angle=2*Math.PI*v;
        values.push(radius*Math.cos(angle)); if(values.length<length) values.push(radius*Math.sin(angle)); } return values; }
    act(state, options = {}) {
        const deterministic = options.deterministic ?? false;
        return tf.tidy(()=>{ const states=tf.tensor2d([state],[1,this.stateSize]); const mu=this.policy.apply(states);
            const mean=Array.from(mu.dataSync()); const noise=deterministic?Array(this.actionDimension).fill(0):this.normalArray(this.actionDimension);
            const rawLatent=mean.map((value,index)=>value+this.fixedStd*noise[index]);
            const residualAction=rawLatent.map(Math.tanh); return {rawLatent,residualAction,deterministic}; });
    }
    extractParameters() { return Float64Array.from(this.variables.flatMap(variable=>Array.from(variable.dataSync()))); }
    restoreParameters(flat) { let offset=0; const tensors=this.shapes.map(shape=>{ const n=count(shape);
        const tensor=tf.tensor(Array.from(flat.slice(offset,offset+n)),shape); offset+=n; return tensor; });
        if(offset!==flat.length) throw new RangeError("ByzPG parameter length mismatch");
        this.policy.setWeights(tensors); tensors.forEach(tensor=>tensor.dispose()); }
    trajectoryLogProbability(trajectory, parameters = null) {
        const current = parameters ? this.extractParameters() : null; if(parameters) this.restoreParameters(parameters);
        try { return tf.tidy(()=>{ const states=tf.tensor2d(trajectory.states,[trajectory.states.length,this.stateSize]);
            const raw=tf.tensor2d(trajectory.actions.map(action=>action.map(atanh)),[trajectory.states.length,this.actionDimension]);
            const mu=this.policy.apply(states); const logStd=Math.log(this.fixedStd);
            const standardized=raw.sub(mu).div(this.fixedStd); const normal=standardized.square().add(2*logStd)
                .add(LOG_TWO_PI).mul(-0.5).sum(1); const residual=tf.tanh(raw);
            const correction=tf.log(tf.scalar(1).sub(residual.square()).add(1e-6)).sum(1);
            return normal.sub(correction).sum().dataSync()[0]; }); }
        finally { if(current) this.restoreParameters(current); }
    }
    returnsToGo(rewards) { const returns=new Array(rewards.length); let running=0;
        for(let i=rewards.length-1;i>=0;i--){ running=rewards[i]+this.gamma*running; returns[i]=running; } return returns; }
    policyGradient(trajectories, parameters = null, trajectoryWeights = null) {
        const current = parameters ? this.extractParameters() : null; if(parameters) this.restoreParameters(parameters);
        try {
            const result=tf.variableGrads(()=>{ const objectives=[];
                trajectories.forEach((trajectory,index)=>{ const states=tf.tensor2d(trajectory.states,[trajectory.states.length,this.stateSize]);
                    const raw=tf.tensor2d(trajectory.actions.map(action=>action.map(atanh)),[trajectory.states.length,this.actionDimension]);
                    const returns=tf.tensor1d(this.returnsToGo(trajectory.rewards)); const mu=this.policy.apply(states);
                    const standardized=raw.sub(mu).div(this.fixedStd); const normal=standardized.square().add(2*Math.log(this.fixedStd))
                        .add(LOG_TWO_PI).mul(-0.5).sum(1); const residual=tf.tanh(raw);
                    const correction=tf.log(tf.scalar(1).sub(residual.square()).add(1e-6)).sum(1);
                    const weight=trajectoryWeights?trajectoryWeights[index]:1;
                    objectives.push(normal.sub(correction).mul(returns).sum().mul(weight)); });
                return tf.stack(objectives).mean().neg(); }, this.variables);
            const gradient=[]; for(const variable of this.variables) gradient.push(...result.grads[variable.name].dataSync());
            result.value.dispose(); Object.values(result.grads).forEach(tensor=>tensor.dispose()); return Float64Array.from(gradient);
        } finally { if(current) this.restoreParameters(current); }
    }
    largeEstimate(trajectories) { const gradient=this.policyGradient(trajectories);
        this.thetaSnapshot=this.extractParameters(); this.vOld=gradient; return gradient; }
    smallEstimate(trajectories) {
        if(!this.thetaSnapshot||!this.vOld) throw new Error("ByzPG small estimate requires a prior large estimate");
        const current=this.extractParameters(); const weights=trajectories.map(trajectory=>Math.exp(
            this.trajectoryLogProbability(trajectory,this.thetaSnapshot)-this.trajectoryLogProbability(trajectory,current)));
        if(weights.some(value=>!Number.isFinite(value))) throw new Error("Non-finite ByzPG importance weight");
        const gradientNew=this.policyGradient(trajectories,current); const gradientOld=this.policyGradient(trajectories,this.thetaSnapshot,weights);
        const estimate=Float64Array.from(this.vOld,(value,index)=>value+gradientNew[index]-gradientOld[index]);
        this.vOld=estimate; return estimate;
    }
    applyGradient(flatGradient) { let offset=0; const named={};
        this.variables.forEach(variable=>{ const n=count(variable.shape); named[variable.name]=tf.tensor(
            Array.from(flatGradient.slice(offset,offset+n)),variable.shape); offset+=n; });
        if(offset!==flatGradient.length) throw new RangeError("ByzPG gradient length mismatch");
        this.optimizer.applyGradients(named); Object.values(named).forEach(tensor=>tensor.dispose()); this.steps++; }
    dispose(){ this.policy.dispose(); this.optimizer.dispose?.(); }
}

module.exports={ByzPGIntrinsicFourAgent,rfaAggregate};
