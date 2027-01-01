import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import {parse} from 'node:url';
import {runner} from 'ryuis-brain/runtime';
import {handleSessionRoutes} from '../src/routes/session-routes.js';
import {HttpBrainJobExecutor, buildScopedRuntimeSessionId, RemoteRejectedBeforeExecution, RemoteOutcomeUnknown} from '../src/saas/queue/job-executor.js';
import {SAAS_BINDING_HEADER, createSaasBindingHeader} from '../src/middleware/saas-session-binding.js';

process.env.BRAIN_SERVER_TOKEN='fixture-only-server-token';
const observed:any[]=[];
const original=runner.run;
const originalResume=runner.resume;
let entered:(()=>void)|undefined;
let waitForAbort=false;
runner.run=(async(session:any,_message:any,_history:any,_progress:any,signal?:AbortSignal)=>{
  observed.push({sessionId:session.sessionId, tenantId:session.context?.tenantId, signal});
  entered?.();
  if(waitForAbort){
    await new Promise<void>(resolve=>{if(signal?.aborted)resolve();else signal?.addEventListener('abort',()=>resolve(),{once:true});});
    return {output:'fixture cancelled',error:new Error('cancelled'),isAborted:true,stats:{apiCalls:0,tokens:0}};
  }
  return {output:'fixture',stats:{apiCalls:0,tokens:0}};
}) as any;
async function route(target:string,init:any):Promise<any>{
  const location=parse(target,true);
  const req:any=new PassThrough();req.method='POST';req.url=location.path;
  req.headers=Object.fromEntries(Object.entries(init.headers||{}).map(([k,v])=>[k.toLowerCase(),v]));
  let raw='',status=200;
  const res:any=Object.assign(new EventEmitter(),{writableEnded:false,destroyed:false,setHeader(){},writeHead(code:number){status=code;},end(v:any){raw+=String(v??'');res.writableEnded=true;},write(v:any){raw+=String(v??'');}});
  const abort=()=>{req.aborted=true;req.emit('aborted');};
  init.signal?.addEventListener('abort',abort,{once:true});
  process.nextTick(()=>req.end(Buffer.from(init.body)));
  try {
    assert.equal(await handleSessionRoutes(req,res,location.pathname!,'POST',location),true);
    return {ok:status===200,status,raw,json:async()=>JSON.parse(raw)};
  } finally {init.signal?.removeEventListener('abort',abort);}
}
const executor=new HttpBrainJobExecutor({token:process.env.BRAIN_SERVER_TOKEN,fetchFn:route as any});
const now=new Date().toISOString();
const base:any={id:'fixture_1',sessionId:'shared',profileId:'',prompt:'synthetic fixture',status:'running',createdAt:now,progress:{iteration:0,phase:'starting',lastUpdate:now},result:null,interrupt:null,startedAt:now,finishedAt:null,metadata:{claimGeneration:1}};
try{
  await executor.execute({...base,tenantId:'tenant_alpha'});
  await executor.execute({...base,id:'fixture_2',tenantId:'tenant_beta'});
  assert.equal(observed.length,2);
  assert.notEqual(observed[0].sessionId,observed[1].sessionId);
  assert.deepEqual(observed.map(x=>x.tenantId),['tenant_alpha','tenant_beta']);
  // Lost acknowledgement: a duplicate gets the durable result without another turn.
  await executor.execute({...base,tenantId:'tenant_alpha'});
  assert.equal(observed.length,2);
  await assert.rejects(executor.execute({...base,tenantId:'tenant_alpha',prompt:'different'}),/conflict/);
  await assert.rejects(executor.execute({...base,tenantId:'tenant_alpha',metadata:{claimGeneration:3}}),/conflict/);
  const target='http://localhost/v1/sessions/'+buildScopedRuntimeSessionId('tenant_alpha','shared')+'/chat';
  const body=JSON.stringify({message:'fixture'});
  const wrongBinding=createSaasBindingHeader({tenantId:'tenant_beta',logicalSessionId:'shared',jobId:'fixture_3',claimGeneration:1});
  const validBinding=createSaasBindingHeader({tenantId:'tenant_alpha',logicalSessionId:'shared',jobId:'fixture_3',claimGeneration:1});
  const headers={'Content-Type':'application/json',Authorization:'Bearer '+process.env.BRAIN_SERVER_TOKEN};
  assert.equal((await route(target,{headers,body})).status,403,'reserved SaaS namespace requires binding');
  assert.equal((await route(target,{headers:{...headers,[SAAS_BINDING_HEADER]:wrongBinding},body})).status,403,'mismatched owner cannot address another session');
  assert.equal((await route(target,{headers:{...headers,Authorization:'Bearer incorrect',[SAAS_BINDING_HEADER]:validBinding},body})).status,403,'test/general auth bypass must not bypass internal binding');
  assert.equal(observed.length,2,'rejected bindings never invoke runner');
  waitForAbort=true;
  const started=new Promise<void>(resolve=>entered=resolve);
  const controller=new AbortController();
  const pending=executor.execute({...base,tenantId:'tenant_alpha',id:'fixture_cancel'}, {signal:controller.signal});
  await started;
  await assert.rejects(executor.execute({...base,tenantId:'tenant_alpha',id:'fixture_cancel'}),/conflict/);
  assert.equal(observed.length,3);
  controller.abort(new Error('fixture cancel'));
  const outcome=await pending;
  assert.equal(outcome.isAborted,true);
  assert.equal(observed[2].signal.aborted,true);
  assert.equal(observed[0].signal.aborted,false,'old request must stay untouched');
  console.log('PASS trusted HTTP tenant binding, auth rejection and exact request cancellation');
  const turn={...base,tenantId:'tenant_alpha',id:'approval-chain'};
  let starts=0, resumes=0;
  runner.run=async(session)=>{
    assert.equal(session.context.tenantId,'tenant_alpha');
    starts++;
    return {output:'approval',interrupted:true,interruptId:'i1',stats:{tokens:0,apiCalls:0}};
  };
  runner.resume=async(session,id)=>{
    assert.equal(session.context.tenantId,'tenant_alpha');
    assert.equal(id,'i1');
    resumes++;
    return {output:'done',stats:{tokens:0,apiCalls:0}};
  };
  await executor.execute(turn);
  const next={...turn,metadata:{claimGeneration:2}};
  const resume={interruptId:'i1',approved:true};
  await assert.rejects(executor.execute(next,{resume:{...resume,interruptId:'wrong'}}),/conflict/);
  assert.equal((await executor.execute(next,{resume})).output,'done');
  assert.equal((await executor.execute(next,{resume})).output,'done');
  await assert.rejects(executor.execute(next,{resume:{...resume,approved:false}}),/conflict/);
  await assert.rejects(executor.execute(turn),/conflict/);
  assert.equal(resumes,1);
  const stream={headers:{...headers,[SAAS_BINDING_HEADER]:validBinding},body};
  for(let i=0;i<2;i++) assert.match((await route(target+'/stream',stream)).raw,/event: done/);
  assert.equal(starts,2,'only one chat and one stream invocation');
  console.log('PASS durable duplicate, in-flight, incompatible body, stale and exact approval handling');
  const refused={...base,tenantId:'tenant_alpha',id:'preaccept-refused',prompt:'/forbidden'};
  await assert.rejects(executor.execute(refused),RemoteRejectedBeforeExecution);
  await assert.rejects(executor.execute(refused),RemoteRejectedBeforeExecution);
  // A different request sharing that key cannot obtain a false refusal or execute.
  await assert.rejects(executor.execute({...refused,prompt:'changed'}),RemoteOutcomeUnknown);
  const chain={...base,tenantId:'tenant_alpha',id:'preaccept-approval'};
  await executor.execute(chain);
  await assert.rejects(executor.execute({...chain,metadata:{claimGeneration:2}},{resume:{interruptId:'i1',approved:true,scope:'always'}}),
    err=>err instanceof RemoteRejectedBeforeExecution&&err.pendingInterruptId==='i1');
  assert.equal((await executor.execute({...chain,metadata:{claimGeneration:3}},{resume:{interruptId:'i1',approved:true,scope:'once'}})).output,'done');
  assert.equal(resumes,2,'only the accepted approval generation entered runner');
  console.log('PASS authenticated definitive rejection and exact pending approval continuation');

  const local = 'http://localhost/v1/sessions/voice-fixture';
  let result: any;
  runner.run = async () => result;
  runner.resume = async () => result;
  for (const flag of ['', 'interrupted','isAborted','isLoopBreaker','isSafetyRefusal','limitReached','error']) {
    result = {output:'synthetic answer',stats:{tokens:0,apiCalls:0}, ...(flag ? {[flag]:true} : {})};
    const chat = await route(local+'/chat',{headers,body});
    assert.equal((await chat.json()).speechEligible, !flag);
    const stream = await route(local+'/chat/stream',{headers,body});
    const done = stream.raw.match(/event: done\r?\ndata: ([^\n]+)/);
    assert(done);
    assert.equal(JSON.parse(done[1]).speechEligible, !flag);
    for (const approved of [false,true]) {
      const res = await route(local+'/approve',{headers,body:JSON.stringify({approved, interruptId:'fixture'})});
      assert.equal((await res.json()).speechEligible, approved && !flag);
    }
  }
  console.log('PASS speech eligibility on chat, SSE final and HITL outcomes');
}finally{runner.run=original;runner.resume=originalResume;}
