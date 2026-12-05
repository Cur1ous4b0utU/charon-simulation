"use strict";

const fs=require("fs"),path=require("path"),crypto=require("crypto");
const {argValue,numericArg,writeRunManifest}=require("./lib/experiment");
const {parseSeedList,sha256Value,mean}=require("./lib/scenario1-frozen");
const {loadProtocolV2,assertRunAllowed}=require("./lib/protocol-v2");
const {buildAuditWorkload,enumerateBoundedSimplex}=require("./lib/scenario1-v2-audit");
const {simulateTopKPolicy}=require("./lib/v23-feasibility");
const {runSacPolicy,runContinuousOracle,summarizeTrace}=require("./lib/scenario1-sac-v23");
const {FEDERATED_MODEL_PARAMETER_COUNT}=require("./lib/controller-v23");

const ROOT=path.join(__dirname,"..");
const evaluationSeeds=parseSeedList(argValue("evaluation-seeds","21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40")).map(Number);
const transactions=numericArg("transactions",1000),oracleGridStep=numericArg("oracle-grid-step",4);
const cells=String(argValue("cells","nominal,latency,capacity,reliability,cost,eligibility,security")).split(",").map(x=>x.trim()).filter(Boolean);
const runId=String(argValue("run-id","scenario1-sac-v231-development-01"));
const bundleFile=path.resolve(argValue("model-bundle",path.join(ROOT,"evidence","scenario1-training","scenario1-sac-frozen-ensemble-v231-01","frozen-sac-models.json")));
const outputDir=path.resolve(argValue("output-dir",path.join(ROOT,"evidence","scenario1-v23-sac",runId)));
const shouldRun=process.argv.includes("--run"),shouldResume=process.argv.includes("--resume");
const sacConfig=JSON.parse(fs.readFileSync(path.join(ROOT,"configs","protocol-v2.3-sac-development-candidate.json"),"utf8").replace(/^\uFEFF/,""));
const envConfig=JSON.parse(fs.readFileSync(path.join(ROOT,"configs","protocol-v2.2-development-candidate.json"),"utf8").replace(/^\uFEFF/,""));
const {protocol}=loadProtocolV2(path.join(ROOT,"configs","experiment-protocol-v2.3.json"));
const config={...envConfig,controller:sacConfig.controller,sac:sacConfig.sac,baselines:{...envConfig.baselines,...sacConfig.baselines}};
const EXPECTED_PROTOCOL="2.3.1-sac-neutral-centred-development-candidate";

function hashFile(file){return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}
function csvEscape(value){const t=String(value??"");return /[",\r\n]/.test(t)?`"${t.replace(/"/g,'""')}"`:t}
function writeCsv(file,rows){if(!rows.length)throw new Error(`Cannot write empty ${file}`);const c=Object.keys(rows[0]);fs.writeFileSync(file,[c.join(","),...rows.map(r=>c.map(k=>csvEscape(r[k])).join(","))].join("\n")+"\n")}
function uniqueVectors(vectors){const seen=new Set();return vectors.filter(v=>{const k=v.map(x=>Number(x).toFixed(9)).join(",");if(seen.has(k))return false;seen.add(k);return true})}
function shiftStep(cell){return cell==="nominal"?null:Math.max(1,Math.floor(transactions*envConfig.disturbances[cell].startFraction))}
function topKSummary(result,cell){const shift=shiftStep(cell),post=shift===null?result.trace:result.trace.filter((_,i)=>i+1>=shift);return {n:result.requests,total_return:result.trace.reduce((s,r)=>s+r.reward,0),mean_reward:result.meanReward,
    post_shift_return:post.reduce((s,r)=>s+r.reward,0),success_rate:result.successRate,unserved_rate:result.unservedRate,failed_request_rate:result.failedRequestRate,
    median_e2e_ms:"",p95_e2e_ms:result.p95E2eLatencyMs,mean_cost_gwei:result.meanCostGwei,mean_queue_wait_ms:"",relay_churn_rate:result.relayChurnRate}}
function actionDiagnostics(decisions){const fields=[0,1,2,3,4],empty={decision_count:0,mean_target_sec:"",mean_target_lat:"",mean_target_cost:"",mean_target_load:"",mean_target_rel:"",mean_applied_action_l1:""};if(!decisions.length)return empty;return {decision_count:decisions.length,
    mean_target_sec:mean(decisions.map(d=>d.targetWeights[0])),mean_target_lat:mean(decisions.map(d=>d.targetWeights[1])),mean_target_cost:mean(decisions.map(d=>d.targetWeights[2])),mean_target_load:mean(decisions.map(d=>d.targetWeights[3])),mean_target_rel:mean(decisions.map(d=>d.targetWeights[4])),
    mean_applied_action_l1:mean(decisions.map(d=>fields.reduce((s,j)=>s+Math.abs(d.appliedWeights[j]-20),0)))}}
function recovery(policyTrace,oracleTrace,cell){const shift=shiftStep(cell);if(shift===null)return {paired_cumulative_return_gap:oracleTrace.reduce((s,r,i)=>s+r.reward-policyTrace[i].reward,0),recovery_status:"NOT_APPLICABLE",recovered:"",recovery_time_requests:"",recovery_time_censored:""};
    const gaps=policyTrace.map((r,i)=>oracleTrace[i].reward-r.reward),pre=gaps.slice(0,shift-1),threshold=(pre.length?mean(pre):0)+envConfig.recovery.gapTolerance,window=envConfig.recovery.windowRequests,required=envConfig.recovery.consecutiveWindows;
    let degraded=false,consecutive=0,recoveredAt=null;for(let end=shift-1+window-1;end<gaps.length;end++){const rolling=mean(gaps.slice(end-window+1,end+1));if(!degraded){degraded=rolling>threshold;continue}consecutive=rolling<=threshold?consecutive+1:0;if(consecutive>=required){recoveredAt=end+1;break}}
    const censor=policyTrace.length-shift+1;return {paired_cumulative_return_gap:oracleTrace.slice(shift-1).reduce((s,r,i)=>s+r.reward-policyTrace[i+shift-1].reward,0),
        recovery_status:!degraded?"NOT_REQUIRED":recoveredAt===null?"CENSORED":"RECOVERED",recovered:!degraded?"":Number(recoveredAt!==null),
        recovery_time_requests:recoveredAt===null?"":recoveredAt-shift+1,recovery_time_censored:!degraded?"":recoveredAt===null?censor:recoveredAt-shift+1}}
function row(policy,modelSeed,evaluationSeed,cell,summary,diagnostics={},recoveryFields={}){return {policy,training_model_seed:modelSeed??"",evaluation_seed:evaluationSeed,disturbance_cell:cell,...summary,...diagnostics,...recoveryFields}}

function validate(bundle){
    if(!Number.isInteger(transactions)||transactions<=0||!Number.isInteger(oracleGridStep)||oracleGridStep<=0)throw new RangeError("Invalid workload/grid cardinality");
    assertRunAllowed(protocol,evaluationSeeds,"development");
    if(evaluationSeeds.some(seed=>seed<21||seed>40))throw new Error("V2.3.1 development evaluator permits only seeds 21--40");
    if(sacConfig.protocolVersion!==EXPECTED_PROTOCOL||bundle.protocolVersion!==EXPECTED_PROTOCOL||bundle.models?.length!==20||bundle.trainingContract?.federatedParameters!==FEDERATED_MODEL_PARAMETER_COUNT)throw new Error("Frozen SAC bundle protocol/model mismatch");
    if(sha256Value(bundle.models.map(m=>({trainingSeed:m.trainingSeed,modelSha256:m.modelSha256})))!==bundle.bundleSha256)throw new Error("Frozen SAC bundle hash mismatch");
    const train=new Set(bundle.trainingSeeds.map(String));if(evaluationSeeds.some(seed=>train.has(String(seed))))throw new Error("Training/development seed leakage");
    for(const model of bundle.models)if(model.flatModel?.length!==FEDERATED_MODEL_PARAMETER_COUNT)throw new Error(`Invalid model ${model.trainingSeed}`);
    for(const cell of cells)if(cell!=="nominal"&&!envConfig.disturbances[cell])throw new Error(`Unknown disturbance cell ${cell}`);
    for(const key of ["normalization","reward","routing","telemetryLagSteps","telemetryStalenessMs"])if(JSON.stringify(sacConfig[key])!==JSON.stringify(envConfig[key]))throw new Error(`V2.3/V2.2 environment mismatch at ${key}`);
}

async function main(){
    const bundle=JSON.parse(fs.readFileSync(bundleFile,"utf8").replace(/^\uFEFF/,""));validate(bundle);
    const oracleTargets=uniqueVectors([...enumerateBoundedSimplex({min:12,max:38,total:100,step:oracleGridStep}),[20,20,20,20,20],config.baselines.acheronWeights]);
    console.log(`Scenario 1 SAC V2.3.1 development preflight for ${runId}`);
    console.log(`  Frozen models: ${bundle.models.length}; bundle ${bundle.bundleSha256}`);console.log(`  Seeds:         ${evaluationSeeds.join(",")}`);
    console.log(`  Cells:         ${cells.join(",")}`);console.log(`  Workload:      ${transactions} requests/cell`);
    console.log(`  Comparators:   tuned ACHERON, causal top-3, delay-matched oracle (${oracleTargets.length} targets)`);
    console.log(`  Output:        ${outputDir}`);console.log("  Governance:    development only; validation/final/load sweep/proof stack locked");
    if(!shouldRun){console.log("Preflight passed. No evaluation was run (add --run).");return}
    if(fs.existsSync(outputDir)&&!shouldResume)throw new Error(`Refusing to overwrite ${outputDir}`);fs.mkdirSync(outputDir,{recursive:true});
    const partial=path.join(outputDir,"scenario1_sac_v231_cell_summary.partial.json");let summaries=fs.existsSync(partial)?JSON.parse(fs.readFileSync(partial,"utf8")):[];
    const completed=new Set(summaries.map(r=>String(r.evaluation_seed)));const checkpointFiles=[];
    for(const evaluationSeed of evaluationSeeds){
        const checkpoint=`scenario1_sac_v231_eval_seed${evaluationSeed}.complete.json`;
        if(completed.has(String(evaluationSeed))){if(!fs.existsSync(path.join(outputDir,checkpoint)))throw new Error(`Seed ${evaluationSeed} partial checkpoint mismatch`);checkpointFiles.push(checkpoint);console.log(`  Seed ${evaluationSeed}: already checkpointed`);continue}
        const seedRows=[],workloads=[];
        for(const cell of cells){
            const workload=buildAuditWorkload(envConfig,evaluationSeed,transactions,cell);workloads.push({cell,sha256:sha256Value(workload)});
            const acheron=simulateTopKPolicy({workload,config,k:1,baseWeights:config.baselines.acheronWeights});
            const top3=simulateTopKPolicy({workload,config,k:3,baseWeights:config.baselines.acheronWeights});
            const oracle=runContinuousOracle({workload,config,candidateTargets:oracleTargets});const oracleSummary=summarizeTrace(oracle.trace,shiftStep(cell));
            seedRows.push(row("acheron","",evaluationSeed,cell,topKSummary(acheron,cell),actionDiagnostics([]),{}));
            seedRows.push(row("causal_top3","",evaluationSeed,cell,topKSummary(top3,cell),actionDiagnostics([]),{}));
            seedRows.push(row("delay_matched_continuous_oracle","",evaluationSeed,cell,oracleSummary,actionDiagnostics(oracle.decisions),{}));
            for(const model of bundle.models){const result=runSacPolicy({workload,config,flatModel:model.flatModel,agentSeed:`${bundle.bundleSha256}:${evaluationSeed}:${cell}:${model.trainingSeed}`});
                seedRows.push(row("charon_sac",model.trainingSeed,evaluationSeed,cell,summarizeTrace(result.trace,shiftStep(cell)),actionDiagnostics(result.decisions),recovery(result.trace,oracle.trace,cell)))}
            console.log(`    seed ${evaluationSeed}/${cell}: complete`);
        }
        summaries.push(...seedRows);fs.writeFileSync(partial,JSON.stringify(summaries,null,2));
        fs.writeFileSync(path.join(outputDir,checkpoint),JSON.stringify({schemaVersion:1,evaluationSeed,rows:seedRows.length,workloads},null,2));checkpointFiles.push(checkpoint);completed.add(String(evaluationSeed));
        console.log(`  Evaluation seed ${evaluationSeed} complete (${seedRows.length} trajectory summaries)`);
    }
    writeCsv(path.join(outputDir,"scenario1_sac_v231_cell_summary.csv"),summaries);fs.writeFileSync(path.join(outputDir,"scenario1_sac_v231_cell_summary.json"),JSON.stringify(summaries,null,2));
    writeRunManifest({projectRoot:ROOT,outputDir,scenario:"scenario1_sac_v231_crossed_development",seed:evaluationSeeds.join("-"),config:{runId,role:"development",protocolVersion:EXPECTED_PROTOCOL,
        bundleFile,bundleFileSha256:hashFile(bundleFile),bundleSha256:bundle.bundleSha256,evaluationSeeds,transactions,cells,oracleGridStep,oracleTargets:oracleTargets.length,
        policies:["charon_sac","acheron","causal_top3","delay_matched_continuous_oracle"],actorDeterministic:true,controller:sacConfig.controller,
        validationSeedsTouched:false,finalSeedsTouched:false,loadSweepTouched:false,proofStackTouched:false},files:[...checkpointFiles,"scenario1_sac_v231_cell_summary.partial.json","scenario1_sac_v231_cell_summary.csv","scenario1_sac_v231_cell_summary.json"]});
    console.log(`Scenario 1 SAC V2.3.1 evidence written to ${outputDir}`);
}
main().catch(error=>{console.error(error.stack||error.message);process.exitCode=1});
