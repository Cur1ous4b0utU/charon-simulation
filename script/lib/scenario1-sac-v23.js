"use strict";

const { SACAgent } = require("../SACAgent");
const { encodeControllerStateV2 } = require("./controller-v2");
const { smoothTargetWeights, activationStep } = require("./controller-v23");
const { observationAt } = require("./scenario1-v2-workload");
const { chooseRelayV2, predictOutcomeV2, expectedOneStepRewardV2, executeObservedChoiceV2, realizedRewardV2 } = require("./scenario1-v2");
const { mean, percentile } = require("./scenario1-frozen");

function options(config) { return { routing:config.routing, telemetryStalenessMs:config.telemetryStalenessMs }; }
function capacity(request) { return request.relays.reduce((sum, relay) => sum + (relay.telemetryAvailable === false || relay.capacity <= 0 ? 0 : relay.capacity * 1000 / Math.max(1, relay.latencyMs)), 0); }
function applyPending(weights, pending, step) { let current=weights; while(pending.length && pending[0].activateAt<=step) current=pending.shift().weights; return current; }
function schedule(weights, target, pending, step, config) {
    const result=smoothTargetWeights(weights,target,{bounds:config.controller.actionBounds,beta:config.controller.smoothing.beta,maxDelta:config.controller.smoothing.maxDeltaPerDecision});
    pending.push({activateAt:activationStep(step,config.controller.activationDelayRequests),weights:result.weights});
    pending.sort((a,b)=>a.activateAt-b.activateAt); return result;
}
function execute(workload,index,weights,availability,config) {
    const actual=workload.requests[index], observed=observationAt(workload,index,config.telemetryLagSteps);
    const choice=chooseRelayV2(observed,weights,availability,options(config));
    const draw=choice.relay?actual.successDrawByRelay[choice.relay.name]:0;
    const executed=executeObservedChoiceV2(actual,choice,availability,draw,options(config));
    return {actual,observed,choice:executed.choice,outcome:executed.outcome,attemptedRelay:executed.attemptedRelay,
        reward:realizedRewardV2(executed.choice,executed.outcome,config.reward)};
}
function traceRow(index,result,weights,action=null) { return {index,step:result.actual.step,reward:result.reward,
    attemptedRelay:result.attemptedRelay??null,success:Number(result.outcome.success??0),unserved:Number(result.outcome.unserved??0),
    e2eLatencyMs:Number(result.outcome.e2eLatencyMs),queueWaitMs:Number(result.outcome.queueWaitMs),costGwei:Number(result.outcome.costGwei),
    completionTimeMs:Number(result.outcome.completionTimeMs),weights:[...weights],action:action?[...action]:null}; }

function runSacPolicy({workload,config,flatModel,agentSeed="evaluation",initialWeights=[20,20,20,20,20]}) {
    const agent=new SACAgent({stateSize:15,bounds:config.controller.actionBounds,seed:agentSeed}); agent.restoreFederatedParameters(flatModel);
    let weights=[...initialWeights],laggedCapacity=config.normalization.nominalCapacity; const availability={},pending=[],trace=[],decisions=[];
    try {
        for(let index=0;index<workload.requests.length;index++) {
            const request=workload.requests[index]; weights=applyPending(weights,pending,request.step);
            const result=execute(workload,index,weights,availability,config); let action=null;
            if((request.step-1)%config.controller.updateCadenceRequests===0) {
                const state=encodeControllerStateV2({request:result.observed,weights,nextAvailableAt:availability,laggedServiceCapacity:laggedCapacity,
                    normalization:config.normalization,telemetryStalenessMs:config.telemetryStalenessMs}).state;
                action=agent.act(state,{deterministic:true}).weights;
                const smoothed=schedule(weights,action,pending,request.step,config);
                decisions.push({step:request.step,targetWeights:[...action],appliedWeights:[...smoothed.weights],maxAbsoluteWeightChange:smoothed.maxAbsoluteChange});
            }
            trace.push(traceRow(index,result,weights,action)); laggedCapacity=capacity(result.observed);
        }
    } finally { agent.dispose(); }
    return {trace,decisions};
}

// The SAC controller decides after routing the current request. This oracle
// therefore starts its cloned rollout at the next request and never executes
// the just-completed request twice.
function postRouteExpectedTarget({workload,decisionIndex,currentWeights,availability,candidateTargets,config,includeCurrentHold=false}) {
    const delay=config.controller.activationDelayRequests,horizon=config.controller.updateCadenceRequests;
    const targetEntries=candidateTargets.map((targetWeights,candidateId)=>({targetWeights,candidateId,isExactHold:false}));
    if(includeCurrentHold&&!targetEntries.some(entry=>entry.targetWeights.every((value,index)=>Math.abs(value-currentWeights[index])<1e-10)))
        targetEntries.unshift({targetWeights:[...currentWeights],candidateId:-1,isExactHold:true});
    else if(includeCurrentHold) for(const entry of targetEntries) if(entry.targetWeights.every((value,index)=>Math.abs(value-currentWeights[index])<1e-10)) entry.isExactHold=true;
    const candidates=targetEntries.map(({targetWeights,candidateId,isExactHold})=>{
        const smoothed=smoothTargetWeights(currentWeights,targetWeights,{bounds:config.controller.actionBounds,beta:config.controller.smoothing.beta,maxDelta:config.controller.smoothing.maxDeltaPerDecision});
        const queue={...availability}; let reward=0,affected=0;
        const startAffected=decisionIndex+delay,endExclusive=Math.min(workload.requests.length,startAffected+horizon);
        for(let index=decisionIndex+1;index<endExclusive;index++) {
            const weights=index>=startAffected?smoothed.weights:currentWeights;
            const request=workload.requests[index],observed=observationAt(workload,index,config.telemetryLagSteps);
            const choice=chooseRelayV2(observed,weights,queue,options(config)); const prediction=predictOutcomeV2(request,choice,queue);
            if(index>=startAffected){reward+=expectedOneStepRewardV2(choice,prediction,config.reward);affected++;}
            if(choice.relay) queue[choice.relay.name]=prediction.completionTimeMs;
        }
        return {candidateId,targetWeights,appliedWeights:smoothed.weights,expectedMeanReward:affected?reward/affected:-Infinity,affected,isExactHold};
    }).sort((a,b)=>b.expectedMeanReward-a.expectedMeanReward||a.candidateId-b.candidateId);
    return candidates[0];
}

function runContinuousOracle({workload,config,candidateTargets,initialWeights=[20,20,20,20,20],includeCurrentHold=false}) {
    let weights=[...initialWeights]; const availability={},pending=[],trace=[],decisions=[];
    for(let index=0;index<workload.requests.length;index++) {
        const request=workload.requests[index]; weights=applyPending(weights,pending,request.step);
        const result=execute(workload,index,weights,availability,config); let action=null;
        if((request.step-1)%config.controller.updateCadenceRequests===0) {
            const best=postRouteExpectedTarget({workload,decisionIndex:index,currentWeights:weights,availability,candidateTargets,config,includeCurrentHold});
            action=best.targetWeights; pending.push({activateAt:activationStep(request.step,config.controller.activationDelayRequests),weights:best.appliedWeights});
            decisions.push({step:request.step,targetWeights:[...action],appliedWeights:[...best.appliedWeights],expectedMeanReward:best.expectedMeanReward,candidateId:best.candidateId,isExactHold:best.isExactHold});
        }
        trace.push(traceRow(index,result,weights,action));
    }
    return {trace,decisions};
}

function summarizeTrace(trace,shiftStep=null) {
    const valid=trace.filter(row=>!row.unserved),post=shiftStep===null?trace:trace.filter(row=>row.step>=shiftStep);
    let churn=0,pairs=0;for(let i=1;i<trace.length;i++){if(trace[i-1].attemptedRelay&&trace[i].attemptedRelay){pairs++;churn+=Number(trace[i-1].attemptedRelay!==trace[i].attemptedRelay)}}
    return {n:trace.length,total_return:trace.reduce((s,r)=>s+r.reward,0),mean_reward:mean(trace.map(r=>r.reward)),post_shift_return:post.reduce((s,r)=>s+r.reward,0),
        success_rate:mean(trace.map(r=>r.success)),unserved_rate:mean(trace.map(r=>r.unserved)),failed_request_rate:mean(trace.map(r=>Number(r.unserved||!r.success))),
        median_e2e_ms:percentile(valid.map(r=>r.e2eLatencyMs),.5),p95_e2e_ms:percentile(valid.map(r=>r.e2eLatencyMs),.95),
        mean_cost_gwei:mean(trace.map(r=>r.costGwei)),mean_queue_wait_ms:mean(trace.map(r=>r.queueWaitMs)),relay_churn_rate:pairs?churn/pairs:0};
}

module.exports={runSacPolicy,runContinuousOracle,postRouteExpectedTarget,summarizeTrace};
