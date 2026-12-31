import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import {parse} from 'node:url';
import {runner} from 'ryuis-brain/runtime';
import {handleSessionRoutes} from '../src/routes/session-routes.js';
import {HttpBrainJobExecutor, buildScopedRuntimeSessionId} from '../src/saas/queue/job-executor.js';
import {SAAS_BINDING_HEADER, createSaasBindingHeader} from '../src/middleware/saas-session-binding.js';

process.env.BRAIN_SERVER_TOKEN='fixture-only-server-token';
const observed:any[]=[];
const original=runner.run;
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
    return {ok:status===200,status,json:async()=>JSON.parse(raw)};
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
  controller.abort(new Error('fixture cancel'));
  const outcome=await pending;
  assert.equal(outcome.isAborted,true);
  assert.equal(observed[2].signal.aborted,true);
  assert.equal(observed[0].signal.aborted,false,'old request must stay untouched');
  console.log('PASS trusted HTTP tenant binding, auth rejection and exact request cancellation');
}finally{runner.run=original;}
