// apps/agent-backend/tests/agent-backend.test.ts
// Standalone Integration & Security Test Suite for @ryuis-brain/agent-backend

import assert from 'assert';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import {
  AgentBackend,
  JobQueue,
  JobStore,
  JobWorkerPool,
  TenantStore,
  AgentTracer,
  closeAllBackendDatabases,
  type JobExecutor,
} from '../src/index.js';
import { BrainApiServer } from '../src/index.js';
import {
  buildScopedRuntimeSessionId,
  HttpBrainJobExecutor,
} from '../src/saas/queue/job-executor.js';

const SANDBOX_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-agent-backend-test-'));
process.env.BRAIN_AGENT_BACKEND_DATA_DIR = SANDBOX_DIR;
process.env.NODE_ENV = 'test';

function makeRequest(
  options: http.RequestOptions,
  body?: any
): Promise<{ status: number; data: any; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let raw = '';
      res.on('data', (chunk) => (raw += chunk));
      res.on('end', () => {
        try {
          const parsed = raw ? JSON.parse(raw) : null;
          resolve({ status: res.statusCode || 500, data: parsed, headers: res.headers });
        } catch {
          resolve({ status: res.statusCode || 500, data: raw, headers: res.headers });
        }
      });
    });
    req.on('error', reject);
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function run() {
  console.log('========================================================');
  console.log('🧪 [Test Suite] @ryuis-brain/agent-backend Standalone');
  console.log('========================================================\n');

  // 1. TenantStore & API Key Security
  console.log('🔹 1. Testing TenantStore & API Key Security...');
  const tenantStore = new TenantStore(SANDBOX_DIR);

  const defaultTenant = tenantStore.getTenant('tenant_default');
  assert(defaultTenant !== null, 'Default system tenant should be automatically created');
  assert.strictEqual(defaultTenant.tier, 'enterprise');

  const customTenant = tenantStore.createTenant({
    name: 'Acme AI Lab',
    tier: 'pro',
    rateLimits: { requestsPerMinute: 2, maxConcurrentJobs: 2 },
    quotas: { monthlyTokens: 50000 },
  });
  assert(customTenant.tenantId.startsWith('tenant_'));

  const { rawKey, record } = tenantStore.createApiKey({
    tenantId: customTenant.tenantId,
    label: 'Production Key 1',
    scopes: ['chat', 'jobs'],
  });
  assert(rawKey.startsWith('bk_live_'), 'API Key should follow bk_live_ format');
  assert.strictEqual(record.tenantId, customTenant.tenantId);

  const verified = tenantStore.verifyApiKey(rawKey);
  assert(verified !== null);
  assert.strictEqual(verified.tenant.tenantId, customTenant.tenantId);
  assert.strictEqual(tenantStore.verifyApiKey('bk_live_invalid_secret_key'), null);

  assert.strictEqual(tenantStore.checkRateLimit(customTenant.tenantId).allowed, true);
  assert.strictEqual(tenantStore.checkRateLimit(customTenant.tenantId).allowed, true);
  const rate3 = tenantStore.checkRateLimit(customTenant.tenantId);
  assert.strictEqual(rate3.allowed, false);
  assert(typeof rate3.retryAfterSec === 'number');
  console.log('   ✅ TenantStore & API Key Security passed');

  // 2. JobStore & JobQueue
  console.log('🔹 2. Testing JobStore & Asynchronous JobQueue...');
  const jobStore = new JobStore(SANDBOX_DIR);
  const jobQueue = new JobQueue(jobStore);

  const job = jobQueue.enqueueJob({
    tenantId: customTenant.tenantId,
    prompt: 'Implement a distributed actor model in TypeScript',
    profileId: 'architect',
  });
  assert(job.id.startsWith('job_'));
  assert.strictEqual(job.status, 'queued');
  assert.strictEqual(jobQueue.getJob(job.id)?.prompt, 'Implement a distributed actor model in TypeScript');

  let eventReceived = false;
  const unsub = jobQueue.subscribe(job.id, (evt) => {
    if (evt.type === 'job:thought') eventReceived = true;
  });
  jobQueue.emitEvent(job.id, 'job:thought', { thought: 'Analyzing requirements...' });
  assert.strictEqual(eventReceived, true);
  unsub();

  assert.strictEqual(jobQueue.cancelJob(job.id, 'Test cleanup')?.status, 'cancelled');
  console.log('   ✅ JobStore & Asynchronous JobQueue passed');

  // 3. AgentTracer & Langfuse export
  console.log('🔹 3. Testing AgentTracer & Langfuse Export...');
  const tracer = new AgentTracer(SANDBOX_DIR);
  const trace = tracer.startTrace({
    tenantId: customTenant.tenantId,
    sessionId: 'sess_test_1',
    jobId: job.id,
    rootSpanName: 'test_agent_turn',
  });
  const span1 = tracer.startSpan(trace.traceId, 'model_inference', 'llm', undefined, { model: 'gemma-4-31b' });
  tracer.endSpan(trace.traceId, span1.spanId, { completionTokens: 45 });
  const span2 = tracer.startSpan(trace.traceId, 'file.write', 'tool', span1.spanId, { path: 'actor.ts' });
  tracer.endSpan(trace.traceId, span2.spanId, { bytes: 1024 });
  const finalTrace = tracer.endTrace(trace.traceId, { totalTokens: 165 });
  assert.strictEqual(finalTrace?.status, 'completed');
  assert.strictEqual(finalTrace?.spans.length, 2);

  const lf = tracer.exportLangfuse(trace.traceId);
  assert.strictEqual(lf?.id, trace.traceId);
  assert.strictEqual(lf?.observations[0].type, 'GENERATION');
  assert.strictEqual(lf?.observations[1].type, 'SPAN');
  console.log('   ✅ AgentTracer & Langfuse Export passed');

  // 4. Standalone AgentBackendServer REST Endpoints + Tenant Isolation + 413 Guard
  console.log('🔹 4. Testing AgentBackendServer /v1/agent/* REST Endpoints...');
  const mockExecutor: JobExecutor = {
    execute: async (j) => ({ output: `mock:${j.prompt}`, stats: { tokens: 100, apiCalls: 1 } }),
  };
  const backend = new AgentBackend({ dataDir: SANDBOX_DIR, executor: mockExecutor, maxConcurrent: 2 });
  const server = new BrainApiServer({ port: 0, host: '127.0.0.1', endpoints: 'saas', enableCockpit: false, skipRuntimeInit: true, saas: { backend, startWorker: false } });
  await server.start();
  const testPort = server.port;

  try {
    const healthRes = await makeRequest({ hostname: '127.0.0.1', port: testPort, path: '/v1/health', method: 'GET' });
    assert.strictEqual(healthRes.status, 200);
    assert.strictEqual(healthRes.data.status, 'healthy');
    assert.strictEqual(healthRes.data.saasEnabled, true);
    assert.ok(Array.isArray(healthRes.data.enabledEndpoints) && healthRes.data.enabledEndpoints.includes('saas'));

    const statusRes = await makeRequest({ hostname: '127.0.0.1', port: testPort, path: '/v1/agent/status', method: 'GET' });
    assert.strictEqual(statusRes.status, 200);
    assert.strictEqual(statusRes.data.backend, 'production-agent-harness');

    const enqueueRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: '/v1/agent/jobs',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      { prompt: 'Hello from standalone agent backend test', profileId: 'developer' }
    );
    assert.strictEqual(enqueueRes.status, 202);
    assert(enqueueRes.data.jobId.startsWith('job_'));
    const createdJobId = enqueueRes.data.jobId;

    const jobGetRes = await makeRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: `/v1/agent/jobs/${createdJobId}`,
      method: 'GET',
    });
    assert.strictEqual(jobGetRes.status, 200);
    assert.strictEqual(jobGetRes.data.job.id, createdJobId);

    const cancelRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: `/v1/agent/jobs/${createdJobId}/cancel`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      { reason: 'Test verification' }
    );
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(cancelRes.data.job.status, 'cancelled');

    const tenantsRes = await makeRequest({ hostname: '127.0.0.1', port: testPort, path: '/v1/agent/tenants', method: 'GET' });
    assert.strictEqual(tenantsRes.status, 200);
    assert(Array.isArray(tenantsRes.data.tenants));

    const newTenantRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: '/v1/agent/tenants',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      { name: 'Beta Testers LLC', tier: 'pro' }
    );
    assert.strictEqual(newTenantRes.status, 201);
    const betaTenantId = newTenantRes.data.tenant.tenantId;

    const keyGenRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: `/v1/agent/tenants/${betaTenantId}/keys`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      { label: 'API Key for Beta' }
    );
    assert.strictEqual(keyGenRes.status, 201);
    assert(keyGenRes.data.apiKey.startsWith('bk_live_'));

    // Tenant isolation check: Beta key must NOT access tenant_default job
    const crossTenantRes = await makeRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: `/v1/agent/jobs/${createdJobId}`,
      method: 'GET',
      headers: { Authorization: `Bearer ${keyGenRes.data.apiKey}` },
    });
    assert.strictEqual(crossTenantRes.status, 403);

    // Oversized (>2MB) JSON payload guard -> HTTP 413
    const oversizeRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: '/v1/agent/jobs',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      { prompt: 'X'.repeat(2 * 1024 * 1024 + 2048), profileId: 'developer' }
    );
    assert.strictEqual(oversizeRes.status, 413);
    console.log('   ✅ REST CRUD, tenant isolation & 413 payload limit passed');

    // 5. JobWorkerPool Regression Guards (cancel race, HITL mismatch, .unref?.())
    console.log('🔹 5. Testing JobWorkerPool Cancel Race, HITL & Timer Hygiene...');
    const jobWorkerSrc = fs.readFileSync(path.resolve(import.meta.dirname, '../src/saas/queue/job-worker.ts'), 'utf8');
    assert.ok(jobWorkerSrc.includes('this.pollInterval.unref?.();'), 'JobWorker pollInterval must call .unref?.()');

    const quotaBefore = tenantStore.getTenant(customTenant.tenantId)!.quotas.usedTokens;
    const raceJob = jobQueue.enqueueJob({
      tenantId: customTenant.tenantId,
      sessionId: 'sess_race',
      prompt: 'Run long job then cancel mid-flight',
      profileId: 'developer',
    });
    const workerPool = new JobWorkerPool(jobQueue, tenantStore, 2, {
      execute: async () => {
        jobQueue.cancelJob(raceJob.id, 'Cancelled mid-flight by user');
        return { output: 'late result', stats: { tokens: 777, apiCalls: 1 } };
      },
    });
    workerPool.stop();
    const raceClaim = jobQueue.claimNextQueuedJob('fixture-worker');
    assert.strictEqual(raceClaim?.id, raceJob.id);
    await (workerPool as any).executeJob(raceClaim);
    assert.strictEqual(jobQueue.getJob(raceJob.id)?.status, 'uncertain');
    assert.strictEqual(tenantStore.getTenant(customTenant.tenantId)!.quotas.usedTokens, quotaBefore);

    const hitlJob = jobQueue.enqueueJob({
      tenantId: customTenant.tenantId,
      sessionId: 'sess_hitl',
      prompt: 'Requires confirmation',
      profileId: 'developer',
    });
    hitlJob.status = 'awaiting_approval';
    hitlJob.interrupt = {
      interruptId: 'int_expected_abc',
      payload: {},
      output: 'Approve action?',
      requiresConfirmation: true,
      timestamp: new Date().toISOString(),
    };
    jobQueue.updateJob(hitlJob);
    assert.strictEqual(await workerPool.approveJob(hitlJob.id, 'int_wrong_xyz'), false);
    assert.strictEqual(await workerPool.rejectJob(hitlJob.id, 'int_wrong_xyz', 'bad id'), false);
    assert.strictEqual(await workerPool.approveJob(hitlJob.id, 'int_expected_abc'), true);
    assert.strictEqual(jobQueue.getJob(hitlJob.id)?.status, 'queued');
    assert.strictEqual(jobQueue.getJob(hitlJob.id)?.metadata?.approvalIntent?.interruptId, 'int_expected_abc');
    assert.strictEqual(await workerPool.rejectJob(hitlJob.id, 'int_expected_abc', 'late reject'), false);
    console.log('   ✅ JobWorkerPool Cancel Race, HITL & Timer Hygiene passed');
  } finally {
    await server.stopAsync();
    backend.close();
  }

  // 6. WebSocket /v1/agent/ws Security Tests (401 unauth, 101 auth, 1009 oversized frame)
  console.log('🔹 6. Testing WebSocket /v1/agent/ws Auth & Oversized Frame Guard...');
  const testToken = 'secure-ws-token-abcdef1234567890';
  process.env.BRAIN_SERVER_TOKEN = testToken;
  process.env.BRAIN_FORCE_AUTH = 'true';
  const wsBackend = new AgentBackend({ dataDir: SANDBOX_DIR, maxConcurrent: 2 });
  const wsServer = new BrainApiServer({ port: 0, host: '127.0.0.1', endpoints: 'saas', enableCockpit: false, skipRuntimeInit: true, saas: { backend: wsBackend, startWorker: false } });
  await wsServer.start();
  const wsPort = wsServer.port;

  try {
    const wsNoAuthStatus = await new Promise<number>((resolve) => {
      const client = http.request({
        hostname: '127.0.0.1',
        port: wsPort,
        path: '/v1/agent/ws',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version': '13',
        },
      });
      client.on('response', (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode || 0));
      });
      client.on('error', () => resolve(0));
      client.end();
    });
    assert.strictEqual(wsNoAuthStatus, 401);

    const wsAuthedStatus = await new Promise<number>((resolve) => {
      const client = http.request({
        hostname: '127.0.0.1',
        port: wsPort,
        path: `/v1/agent/ws?token=${testToken}`,
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version': '13',
        },
      });
      client.on('upgrade', (res, socket) => {
        socket.destroy();
        resolve(res.statusCode || 101);
      });
      client.on('response', (res) => resolve(res.statusCode || 0));
      client.on('error', () => resolve(0));
      client.end();
    });
    assert.strictEqual(wsAuthedStatus, 101);

    const wsOversizedClosed = await new Promise<boolean>((resolve) => {
      const client = http.request({
        hostname: '127.0.0.1',
        port: wsPort,
        path: `/v1/agent/ws?token=${testToken}`,
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version': '13',
        },
      });
      client.on('upgrade', (_res, socket) => {
        let receivedClose1009 = false;
        socket.on('data', (chunk: Buffer) => {
          if (chunk.length >= 4 && (chunk[0] & 0x0f) === 0x08 && chunk.readUInt16BE(2) === 1009) {
            receivedClose1009 = true;
          }
        });
        socket.on('end', () => { socket.destroy(); resolve(receivedClose1009); });
        socket.on('close', () => resolve(receivedClose1009));
        socket.on('error', () => resolve(true));
        socket.resume();

        const header = Buffer.alloc(14);
        header[0] = 0x81;
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(10 * 1024 * 1024), 2);
        socket.write(header);
        setTimeout(() => { socket.destroy(); resolve(false); }, 1500);
      });
      client.on('error', () => resolve(false));
      client.end();
    });
    assert.strictEqual(wsOversizedClosed, true);
    console.log('   ✅ WebSocket 401/101/1009 security guards passed');
  } finally {
    await wsServer.stopAsync();
    wsBackend.close();
    delete process.env.BRAIN_FORCE_AUTH;
    delete process.env.BRAIN_SERVER_TOKEN;
    tenantStore.close();
    jobStore.close();
    tracer.close();
    closeAllBackendDatabases();
    try {
      fs.rmSync(SANDBOX_DIR, { recursive: true, force: true });
    } catch {}
  }

  // 7. A01 Runtime Session Key Isolation Tests (same logical sessionId across tenants)
  console.log('🔹 7. Testing A01 SaaS Runtime Session Key Isolation...');
  const scopedA1 = buildScopedRuntimeSessionId('tenant_alpha', 'shared-session');
  const scopedA2 = buildScopedRuntimeSessionId('tenant_alpha', 'shared-session');
  const scopedB1 = buildScopedRuntimeSessionId('tenant_beta', 'shared-session');
  const scopedAdv1 = buildScopedRuntimeSessionId('tenant_a', 'b_c');
  const scopedAdv2 = buildScopedRuntimeSessionId('tenant_a_b', 'c');
  assert.strictEqual(scopedA1, scopedA2, 'Same tenant + logical session must remain deterministic');
  assert.notStrictEqual(scopedA1, scopedB1, 'Different tenants with same logical session must map to distinct runtime session keys');
  assert.notStrictEqual(scopedAdv1, scopedAdv2, 'Composite delimiter must prevent tenant/session boundary collisions');
  assert.notStrictEqual(scopedA1, 'shared-session', 'Runtime session key must never equal raw logical sessionId');
  assert.throws(() => buildScopedRuntimeSessionId('', 'shared-session'), /tenantId/);
  assert.throws(() => buildScopedRuntimeSessionId('tenant_alpha', ''), /sessionId/);

  const capturedUrls: string[] = [];
  const httpExec = new HttpBrainJobExecutor({
    token: 'tok',
    fetchFn: (async (targetUrl: any) => {
      capturedUrls.push(String(targetUrl));
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, output: 'ok', interrupted: false }),
      } as any;
    }) as any,
  });
  const baseJob = {
    id: 'job_iso_1',
    metadata: { claimGeneration: 1 },
    profileId: 'developer',
    prompt: 'hello',
    status: 'queued' as const,
    progress: { iteration: 0, phase: 'queued', lastUpdate: new Date().toISOString() },
    result: null,
    interrupt: null,
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
  };
  await assert.rejects(httpExec.execute({ ...baseJob, metadata: {}, tenantId: 'tenant_alpha', sessionId: 'shared-session' }), /generation/);
  assert.equal(capturedUrls.length, 0);
  await httpExec.execute({ ...baseJob, tenantId: 'tenant_alpha', sessionId: 'shared-session' });
  await httpExec.execute({ ...baseJob, id: 'job_iso_2', tenantId: 'tenant_beta', sessionId: 'shared-session' });
  assert.strictEqual(capturedUrls.length, 2);
  assert.notStrictEqual(capturedUrls[0], capturedUrls[1], 'HTTP executor must target distinct runtime sessions per tenant');
  assert.ok(capturedUrls[0].includes(encodeURIComponent(scopedA1)));
  assert.ok(capturedUrls[1].includes(encodeURIComponent(scopedB1)));
  console.log('   ✅ A01 SaaS Runtime Session Key Isolation passed');

  console.log('\n🎉 ALL @ryuis-brain/agent-backend tests PASSED!\n');
}

run().catch((err) => {
  console.error('❌ @ryuis-brain/agent-backend test failed:', err);
  process.exit(1);
});
