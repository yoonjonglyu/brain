import assert from 'node:assert/strict';
import engine from '../../src/core/engine/engine.js';
import harness from '../../src/harness/index.js';
import { serializeTurnInputToXml } from '../../src/protocol/builder.js';
import modelManager from '../../src/models/index.js';
import { AdaptiveExecutionPolicy, isComplexTaskEntry, withExplicitModelOverride } from '../../src/core/engine/adaptive-execution.js';
import type { Session } from '../../src/types/index.js';

const WORKER = 'adaptive-fixture-worker';
const PLANNER = 'adaptive-fixture-planner';
const VERIFIER = 'adaptive-fixture-verifier';
const FINAL = '<agent_response><final_response>Done</final_response></agent_response>';
const tool = (skill: string, fn: string, args: object = {}) => `<agent_response><tool_call><skill>${skill}</skill><skillName>${fn}</skillName><args>${JSON.stringify(args)}</args></tool_call></agent_response>`;
const INSPECT = tool('system','inspectDesktopAsync');
const CLICK = tool('system','clickElementAsync',{markId:1,expectedName:'Save'});
const READ = tool('file','readFileAsync',{filePath:'README.md'});
const observationImage = {base64:'aGVsbG8=',mimeType:'image/png',label:'synthetic fixture'};
let seq = 0;
function session(): Session {
  return {sessionId:`adaptive-test-${++seq}`,profile:{profileId:'developer',name:'Developer'},context:{role:'developer',model:WORKER,runtime:{maxIterations:12},layer:{}},history:[]};
}
const originalExecute = harness.execute;
const originalTool = engine._executeTool;
const manager = modelManager as any;
const originalStage = manager.getStageModel;
const originalActive = manager.getActiveModelId;
const originalDetect = manager.detectSpecializedTask;
const originalCapabilities = manager.getModelCapabilities;
const originals = new Map([WORKER,PLANNER,VERIFIER].map(id=>[id,manager.models.get(id)]));

async function run(goal: string, responses: string[], options: {uncertain?:boolean, factsFail?:boolean, images?:boolean, explicit?:boolean, manualPin?:boolean} = {}) {
  const calls: any[] = [];
  const executed: string[] = [];
  const sess = session();
  if(options.images) sess.context._pendingVisionImages = [observationImage];
  if(options.manualPin) sess.context.modelPinExplicit = true;
  harness.execute = (async (_role: string,_template: string,input:string,opts:any) => {
    const idx = calls.length;
    assert.ok(idx < responses.length, 'No extra inference call');
    const model = opts.modelOverride || WORKER;
    calls.push({model,input,instruction:opts.adaptiveInstruction,goal:opts.contextLayer?.user_answer,images:opts.images?.length || 0});
    opts._callMeta.modelId = model;
    opts._callMeta.usage = {prompt:1,completion:1,total:2};
    return responses[idx];
  }) as any;
  engine._executeTool = (async (tc:any) => {
    executed.push(tc.skillName);
    let payload:any={success:true,result:'fixture'};
    if(tc.skillName==='inspectDesktopAsync') payload={success:true,uiElements:[{id:1,name:'Save'}],_visionImage:observationImage};
    if(tc.skillName==='clickElementAsync') payload={success:true,dispatched:true,verification:{outcome:options.uncertain?'no_change_observed':'change_observed',verified:!options.uncertain}};
    if(tc.skillName==='readFileAsync'&& options.factsFail) payload={success:false,error:'fixture failure'};
    return {toolResult:{skill:tc.skill,skillName:tc.skillName,success:payload.success,output:JSON.stringify(payload),summary:JSON.stringify({success:payload.success}),error:payload.error}};
  }) as any;
  const result = await withExplicitModelOverride(Boolean(options.explicit),()=>engine.run(sess,goal,[]));
  return {calls,executed,result,sess};
}
async function main(){
  manager.getStageModel=(stage:string)=>stage==='planner'?PLANNER:stage==='verifier'?VERIFIER:WORKER;
  manager.getActiveModelId=()=>WORKER;
  manager.detectSpecializedTask=()=>null;
  manager.getModelCapabilities=()=>({supportsVision:true});
  for(const id of [WORKER,PLANNER,VERIFIER]) manager.models.set(id,{generate:async()=>{throw Error('Fixture must not call a model provider');}});
  try{
    assert.equal(isComplexTaskEntry('fix the code then test and verify'),true);
    assert.equal(isComplexTaskEntry('how are you today?'),false);
    const common=await run('Hello', [FINAL]);
    assert.deepEqual(common.calls.map(x=>x.model),[WORKER]);
    assert.equal(common.result.stats?.apiCalls,1);
    assert.equal(common.calls[0].instruction,undefined);
    const ordinary=await run('Read the README', [READ,FINAL]);
    assert.deepEqual(ordinary.calls.map(x=>x.model),[WORKER,WORKER]);
    const goalDrift = READ.replace('<agent_response>', '<agent_response><context_layer><user_answer>Unrelated model restatement</user_answer></context_layer>');
    const fixedGoal=await run('Read the intended reference',[goalDrift,FINAL]);
    assert.ok(fixedGoal.calls.every(c=>c.goal==='Read the intended reference'),'Model context restatement must not replace user goal');
    assert.ok(serializeTurnInputToXml(fixedGoal.calls[1].input).xml.includes('Read the intended reference'));
    const highRisk=await run('Write a fixture', [tool('file','writeFileAsync',{filePath:'fixture.txt',data:'test'}),FINAL]);
    assert.deepEqual(highRisk.calls.map(x=>x.model),[WORKER,VERIFIER]);
    const complex=await run('Fix the code then test and verify', [READ,FINAL]);
    assert.deepEqual(complex.calls.map(x=>x.model),[PLANNER,WORKER]);
    assert.ok(complex.calls[0].instruction.includes('BASIC'));
    const visual=await run('Inspect the window and then read a reference', [INSPECT,READ,FINAL]);
    assert.deepEqual(visual.calls.map(x=>x.model),[WORKER,VERIFIER,WORKER]);
    assert.ok(visual.calls[1].images>0);
    assert.ok(visual.calls[1].instruction.includes('newest visible state'));
    assert.ok(visual.calls.every(x=>x.goal==='Inspect the window and then read a reference'));
    const stalled=await run('Click the Save button', [INSPECT,CLICK,CLICK,INSPECT,FINAL],{uncertain:true});
    assert.deepEqual(stalled.executed,['inspectDesktopAsync','clickElementAsync','inspectDesktopAsync']);
    assert.equal(stalled.calls[2].model,VERIFIER);
    assert.equal(stalled.calls[2].images,0,'Pre-input screenshot must not be treated as current after mutation');
    assert.ok(serializeTurnInputToXml(stalled.calls[3].input).xml.includes('Fresh desktop observation required')||serializeTurnInputToXml(stalled.calls[3].input).xml.includes('inspect the current state'));
    assert.equal(stalled.result.stats?.apiCalls,5);
    assert.ok(!String(stalled.result.output).includes('Unverified desktop outcome'));
    const duplicate=await run('Click the Save button', [CLICK,CLICK,FINAL]);
    assert.deepEqual(duplicate.executed,['clickElementAsync'],'Identical completed input must not dispatch again without fresh observation');
    const unconfirmed=await run('Click the Save button', [CLICK,FINAL],{uncertain:true});
    assert.ok(String(unconfirmed.result.output).includes('Unverified desktop outcome'));
    const explicit=await run('What is in this image?', [FINAL], {images:true,explicit:true});
    assert.deepEqual(explicit.calls.map(x=>x.model),[WORKER]);
    manager.getModelCapabilities=()=>({supportsVision:false});
    const textOnly=await run('What is in the attached image?', [FINAL], {images:true,explicit:true});
    assert.deepEqual(textOnly.calls.map(x=>x.model),[WORKER]);
    assert.equal(textOnly.calls[0].images,0);
    assert.ok(textOnly.calls[0].instruction.includes('cannot accept'));
    assert.ok(String(textOnly.result.output).includes('Visual input not analyzed'));
    manager.getModelCapabilities=()=>({supportsVision:true});
    const manualPin=await run('Fix the code then test and verify', [FINAL], {manualPin:true});
    assert.deepEqual(manualPin.calls.map(x=>x.model),[WORKER]);
    const explicitFlag=await run(`[model:${WORKER}] Fix the code then test and verify`, [FINAL]);
    assert.deepEqual(explicitFlag.calls.map(x=>x.model),[WORKER]);
    const repeat=await run('Read a local reference', [READ,READ,FINAL],{factsFail:true});
    assert.deepEqual(repeat.calls.map(x=>x.model),[WORKER,WORKER,VERIFIER]);
    const policy=new AdaptiveExecutionPolicy({enabled:true,originalGoal:'hello',explicitModel:false});
    const decisionArgs={iteration:1,hasImages:true,repeatedFailure:false,repeatedSuccess:false,baseline:WORKER,manager,excluded:new Set<string>()};
    for(let i=0;i<4;i++){policy.observe({visual:true});assert.equal(policy.select(decisionArgs)?.modelId,VERIFIER);}
    policy.observe({visual:true});assert.equal(policy.select(decisionArgs),null,'bounded quality steps');
    const disabled=new AdaptiveExecutionPolicy({enabled:false,originalGoal:'fix then test',explicitModel:false});
    assert.equal(disabled.select({...decisionArgs,iteration:0}),null);
    const unavailable=new AdaptiveExecutionPolicy({enabled:true,originalGoal:'hello',explicitModel:false});
    unavailable.observe({visual:true});
    const unavailableDecision=unavailable.select({...decisionArgs,excluded:new Set([VERIFIER])});
    assert.ok(unavailableDecision && unavailableDecision.modelId!==VERIFIER);
    console.log('Adaptive BASIC policy integration passed: normal, planner, visual, no-progress, uncertainty, explicit pin, no repeat, bounded routing');
  }finally{
    harness.execute=originalExecute;engine._executeTool=originalTool;
    manager.getStageModel=originalStage;manager.getActiveModelId=originalActive;manager.detectSpecializedTask=originalDetect;manager.getModelCapabilities=originalCapabilities;
    for(const [id,value] of originals){if(value)manager.models.set(id,value);else manager.models.delete(id);}
  }
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)});
