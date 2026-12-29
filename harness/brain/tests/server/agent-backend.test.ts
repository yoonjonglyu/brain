// tests/server/agent-backend.test.ts
// Hermetic Integration Test Suite for Production AI Agent Backend Subsystem

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { TenantStore } from '../../src/server/agent-backend/tenant/tenant-store.js';
import { AuthMiddleware } from '../../src/server/agent-backend/tenant/auth-middleware.js';
import { JobStore } from '../../src/server/agent-backend/queue/job-store.js';
import { JobQueue } from '../../src/server/agent-backend/queue/job-queue.js';
import { AgentTracer } from '../../src/server/agent-backend/telemetry/tracer.js';
import { BrainServer } from '../../src/server/server.js';
import agentBackend from '../../src/server/agent-backend/index.js';
import { isExplicitModelOverride } from '../../src/core/engine/adaptive-execution.js';
import modelManager from '../../src/models/index.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');
const SANDBOX_DIR = path.resolve(PROJECT_ROOT, '.brain', 'scratch', `test_backend_${Date.now()}`);
fs.mkdirSync(SANDBOX_DIR, { recursive: true });
process.env.BRAIN_DATA_DIR = SANDBOX_DIR;
process.env.NODE_ENV = 'test';

async function makeRequest(options: http.RequestOptions, body?: any): Promise<{ status: number; data: any; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let raw = '';
      res.on('data', (chunk) => (raw += chunk));
      res.on('end', () => {
        try {
          const parsed = raw ? JSON.parse(raw) : null;
          resolve({ status: res.statusCode || 500, data: parsed, headers: res.headers });
        } catch (_) {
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
  console.log('🧪 [Test Suite] Production AI Agent Backend Subsystem');
  console.log('========================================================\n');

  // ── 1. TenantStore & API Key Security ──────────────────────────────────────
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
  assert.strictEqual(customTenant.name, 'Acme AI Lab');

  // API Key creation & verification
  const { rawKey, record } = tenantStore.createApiKey({
    tenantId: customTenant.tenantId,
    label: 'Production Key 1',
    scopes: ['chat', 'jobs'],
  });
  assert(rawKey.startsWith('bk_live_'), 'API Key should follow bk_live_ format');
  assert.strictEqual(record.tenantId, customTenant.tenantId);

  const verified = tenantStore.verifyApiKey(rawKey);
  assert(verified !== null, 'API key verification should succeed');
  assert.strictEqual(verified.tenant.tenantId, customTenant.tenantId);

  const fakeVerify = tenantStore.verifyApiKey('bk_live_invalid_secret_key');
  assert.strictEqual(fakeVerify, null, 'Invalid API key should return null');

  // Rate Limiter
  const rate1 = tenantStore.checkRateLimit(customTenant.tenantId);
  const rate2 = tenantStore.checkRateLimit(customTenant.tenantId);
  const rate3 = tenantStore.checkRateLimit(customTenant.tenantId);
  assert.strictEqual(rate1.allowed, true);
  assert.strictEqual(rate2.allowed, true);
  assert.strictEqual(rate3.allowed, false, 'Rate limit should reject 3rd request in 2 req/min window');
  assert(typeof rate3.retryAfterSec === 'number');

  console.log('   ✅ TenantStore & API Key Security passed');

  // ── 2. JobStore & JobQueue ─────────────────────────────────────────────────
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

  const fetchedJob = jobQueue.getJob(job.id);
  assert(fetchedJob !== null);
  assert.strictEqual(fetchedJob.prompt, 'Implement a distributed actor model in TypeScript');

  // Subscription test
  let eventReceived = false;
  const unsub = jobQueue.subscribe(job.id, (evt) => {
    if (evt.type === 'job:thought') {
      eventReceived = true;
    }
  });
  jobQueue.emitEvent(job.id, 'job:thought', { thought: 'Analyzing requirements...' });
  assert.strictEqual(eventReceived, true, 'Job event listener should receive broadcast');
  unsub();

  // Cancel Job
  const cancelled = jobQueue.cancelJob(job.id, 'Test cleanup');
  assert.strictEqual(cancelled?.status, 'cancelled');

  console.log('   ✅ JobStore & Asynchronous JobQueue passed');

  // ── 3. Distributed Telemetry & Tracer ─────────────────────────────────────
  console.log('🔹 3. Testing AgentTracer & Langfuse Export...');
  const tracer = new AgentTracer(SANDBOX_DIR);

  const trace = tracer.startTrace({
    tenantId: customTenant.tenantId,
    sessionId: 'sess_test_1',
    jobId: job.id,
    rootSpanName: 'test_agent_turn',
  });

  const span1 = tracer.startSpan(trace.traceId, 'model_inference', 'llm', undefined, {
    model: 'gemma-4-31b',
    promptTokens: 120,
  });
  tracer.endSpan(trace.traceId, span1.spanId, { completionTokens: 45 });

  const span2 = tracer.startSpan(trace.traceId, 'file.write', 'tool', span1.spanId, {
    path: 'actor.ts',
  });
  tracer.endSpan(trace.traceId, span2.spanId, { bytes: 1024 });

  const finalTrace = tracer.endTrace(trace.traceId, { totalTokens: 165 });
  assert(finalTrace !== null);
  assert.strictEqual(finalTrace.status, 'completed');
  assert.strictEqual(finalTrace.spans.length, 2);

  const langfuseExport = tracer.exportLangfuse(trace.traceId);
  assert(langfuseExport !== null);
  assert.strictEqual(langfuseExport.id, trace.traceId);
  assert.strictEqual(langfuseExport.observations.length, 2);
  assert.strictEqual(langfuseExport.observations[0].type, 'GENERATION');
  assert.strictEqual(langfuseExport.observations[1].type, 'SPAN');

  console.log('   ✅ AgentTracer & Langfuse Export passed');

  // ── 4. End-to-End HTTP Server REST Endpoints ──────────────────────────────
  console.log('🔹 4. Testing BrainServer /v1/agent/* REST Endpoints...');
  const testPort = 3198;
  const brainServer = new BrainServer(testPort);
  await brainServer.start();
  // HTTP queued cancellation is tested separately from mid-flight cancellation below.
  // Hold the singleton worker stopped so the fixture cannot complete before the cancel request or call a real model.
  agentBackend.workerPool.stop();

  try {
    // 4.1 GET /v1/health
    const healthRes = await makeRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/health',
      method: 'GET',
    });
    assert.strictEqual(healthRes.status, 200);
    assert.strictEqual(healthRes.data.status, 'healthy');
    assert.strictEqual(healthRes.data.agentBackend, 'ready');

    // 4.2 GET /v1/agent/status
    const statusRes = await makeRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/agent/status',
      method: 'GET',
    });
    assert.strictEqual(statusRes.status, 200);
    assert.strictEqual(statusRes.data.backend, 'production-agent-harness');

    // 4.3 POST /v1/agent/jobs (Enqueuing an asynchronous agent job)
    const enqueueRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: '/v1/agent/jobs',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      {
        prompt: 'Hello from agent backend test',
        profileId: 'developer',
      }
    );
    assert.strictEqual(enqueueRes.status, 202);
    assert(enqueueRes.data.jobId.startsWith('job_'));
    assert.strictEqual(enqueueRes.data.status, 'queued');

    const createdJobId = enqueueRes.data.jobId;

    // 4.4 GET /v1/agent/jobs/:id
    const jobGetRes = await makeRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: `/v1/agent/jobs/${createdJobId}`,
      method: 'GET',
    });
    assert.strictEqual(jobGetRes.status, 200);
    assert.strictEqual(jobGetRes.data.job.id, createdJobId);

    // 4.5 POST /v1/agent/jobs/:id/cancel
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

    // 4.6 GET /v1/agent/tenants
    const tenantsRes = await makeRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/agent/tenants',
      method: 'GET',
    });
    assert.strictEqual(tenantsRes.status, 200);
    assert(Array.isArray(tenantsRes.data.tenants));

    // 4.7 POST /v1/agent/tenants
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
    assert.strictEqual(newTenantRes.data.tenant.name, 'Beta Testers LLC');

    // 4.8 POST /v1/agent/tenants/:id/keys
    const keyGenRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: `/v1/agent/tenants/${newTenantRes.data.tenant.tenantId}/keys`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      { label: 'API Key for Beta' }
    );
    assert.strictEqual(keyGenRes.status, 201);
    assert(keyGenRes.data.apiKey.startsWith('bk_live_'));

    console.log('   ✅ BrainServer /v1/agent/* REST Endpoints passed');

    // ── 5. .env Setup & Onboarding Procedure (Web /v1/env & CLI /env) ───────
    console.log('▶️ 5. Testing .env Setup & Onboarding Procedure (Web /v1/env & CLI /env)...');

    // 5.1 GET /v1/env
    const envGetRes = await makeRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/env',
      method: 'GET',
    });
    assert.strictEqual(envGetRes.status, 200);
    assert.strictEqual(envGetRes.data.success, true);
    assert(Array.isArray(envGetRes.data.variables));
    assert(envGetRes.data.envPath.includes(SANDBOX_DIR), 'Test .env must be isolated inside SANDBOX_DIR');

    // 5.2 POST /v1/env (batch update with allowlisted keys)
    const envPostRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: '/v1/env',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      {
        variables: {
          GEMINI_API_KEY: 'AIzaSyTestEnvOnboardingKey123456',
          PORT: '3199',
        },
      }
    );
    assert.strictEqual(envPostRes.status, 200);
    assert.strictEqual(envPostRes.data.success, true);
    assert.strictEqual(envPostRes.data.hasAnyApiKey, true);
    assert.strictEqual(envPostRes.data.needsOnboarding, false);
    const geminiVar = envPostRes.data.variables.find((v: any) => v.key === 'GEMINI_API_KEY');
    assert(geminiVar && geminiVar.isSet === true);
    assert(geminiVar.value.includes('...'), 'Secret API key must be masked');

    // 5.2b POST /v1/env rejects non-allowlisted custom keys with 403
    const envCustomRejectRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: '/v1/env',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      {
        variables: {
          CUSTOM_TEST_ENV_VAR: 'hello-world',
        },
      }
    );
    assert.strictEqual(envCustomRejectRes.status, 403);

    // 5.3 DELETE /v1/env/:key rejects non-allowlisted custom key with 403
    const envDelRejectRes = await makeRequest({
      hostname: '127.0.0.1',
      port: testPort,
      path: '/v1/env/CUSTOM_TEST_ENV_VAR',
      method: 'DELETE',
    });
    assert.strictEqual(envDelRejectRes.status, 403);

    // 5.4 CLI /env slash commands
    const cliHandlers = (await import('../../src/cli/cli-handlers.js')).default;
    const envListOut = await cliHandlers.handleCommand('/env list', {});
    assert(envListOut.message.includes('Brain .env Environment Variables'));
    const envSetOut = await cliHandlers.handleCommand('/env set CLI_TEST_VAR cli_val_99', {});
    assert(envSetOut.message.includes('CLI_TEST_VAR'));
    assert.strictEqual(process.env.CLI_TEST_VAR, 'cli_val_99');
    const envUnsetOut = await cliHandlers.handleCommand('/env unset CLI_TEST_VAR', {});
    assert(envUnsetOut.message.includes('removed from .env and runtime'));
    assert.strictEqual(process.env.CLI_TEST_VAR, undefined);

    console.log('   ✅ .env Setup & Onboarding Procedure (Web & CLI) passed');

    // ── 6. Step 7 Regression Guards (413 Cap, Cancel Race, HITL interruptId, Webhook Deliver) ──
    console.log('▶️ 6. Testing Step 7 Regression Guards...');

    // 6.1 Oversized (>2MB) JSON payload on POST /v1/agent/jobs returns HTTP 413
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
    assert.strictEqual(oversizeRes.status, 413, `Expected 413 for >2MB payload, got ${oversizeRes.status}`);

    // 6.2 Inbound webhook trigger creates task with deliver string contract ("platform:channelId")
    const webhookStoreMod = await import('../../src/modules/webhooks/webhook-store.js');
    const assistantMod = await import('../../src/modules/tasks/index.js');
    const webhookStoreInst = webhookStoreMod.default;
    const assistantInst = assistantMod.default;
    webhookStoreInst.registerWebhook({
      id: 'step7-deliver-hook',
      name: 'Step 7 Deliver Check',
      secret: 'step7-wh-secret',
      targetPlatform: 'telegram',
      targetChannelId: '-100888999',
      promptTemplate: 'Hook payload: {{payload}}',
    });
    const hookRes = await makeRequest(
      {
        hostname: '127.0.0.1',
        port: testPort,
        path: '/v1/hooks/step7-deliver-hook',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-brain-webhook-secret': 'step7-wh-secret',
        },
      },
      { event: 'deploy', ok: true }
    );
    assert.strictEqual(hookRes.status, 202, `Expected 202 from webhook trigger, got ${hookRes.status}`);
    assert(hookRes.data.taskId, 'Webhook trigger should return taskId');
    const enqueuedHookTask = assistantInst.getTask(hookRes.data.taskId);
    assert(enqueuedHookTask, 'Webhook task should exist in TaskAssistant');
    assert.strictEqual(enqueuedHookTask.deliver, 'telegram:-100888999');
    assert.strictEqual(hookRes.data.hookId, 'step7-deliver-hook');
    webhookStoreInst.deleteWebhook('step7-deliver-hook');
    webhookStoreInst.close();

    // 6.3 JobWorkerPool.executeJob() preserves cancelled status on mid-flight cancel & skips quota debit
    const { JobWorkerPool } = await import('../../src/server/agent-backend/queue/job-worker.js');
    const runnerMod = await import('../../src/core/engine/runner.js');
    const runnerInst = runnerMod.default as any;
    const quotaBefore = tenantStore.getTenant(customTenant.tenantId)!.quotas.usedTokens;
    const workerPool = new JobWorkerPool(jobQueue, tenantStore, 2);
    workerPool.stop();
    const raceJob = jobQueue.enqueueJob({
      tenantId: customTenant.tenantId,
      sessionId: 'sess_step7_race',
      prompt: 'Run long job then cancel mid-flight',
      profileId: 'developer',
      metadata: { model: modelManager.getActiveModelId() },
    });
    const origRunnerRun = runnerInst.run;
    try {
      runnerInst.run = async () => {
        assert.equal(isExplicitModelOverride(), true, 'Explicit async job model must remain pinned during its runner call');
        jobQueue.cancelJob(raceJob.id, 'Cancelled mid-flight by user');
        return { output: 'late result that must not overwrite cancelled', stats: { tokens: 777, apiCalls: 1 } };
      };
      await (workerPool as any).executeJob(raceJob);
    } finally {
      runnerInst.run = origRunnerRun;
    }
    const postRaceJob = jobQueue.getJob(raceJob.id);
    assert.strictEqual(postRaceJob?.status, 'cancelled', 'Mid-flight cancelled job must remain cancelled');
    assert.strictEqual(
      tenantStore.getTenant(customTenant.tenantId)!.quotas.usedTokens,
      quotaBefore,
      'Cancelled job must not debit tenant token quotas'
    );

    // 6.4 JobWorkerPool.approveJob / rejectJob rejects mismatched interruptId
    const hitlJob = jobQueue.enqueueJob({
      tenantId: customTenant.tenantId,
      sessionId: 'sess_step7_hitl',
      prompt: 'Requires confirmation',
      profileId: 'developer',
    });
    hitlJob.status = 'awaiting_approval';
    hitlJob.interrupt = {
      interruptId: 'int_expected_abc',
      payload: {},
      output: 'Approve shell action?',
      requiresConfirmation: true,
      timestamp: new Date().toISOString(),
    };
    jobQueue.updateJob(hitlJob);
    assert.strictEqual(await workerPool.approveJob(hitlJob.id, 'int_wrong_xyz'), false);
    assert.strictEqual(await workerPool.rejectJob(hitlJob.id, 'int_wrong_xyz', 'bad id'), false);
    assert.strictEqual(jobQueue.getJob(hitlJob.id)?.status, 'awaiting_approval');
    assert.strictEqual(await workerPool.approveJob(hitlJob.id, 'int_expected_abc'), true);
    assert.strictEqual(jobQueue.getJob(hitlJob.id)?.status, 'queued');

    console.log('   ✅ Step 7 Regression Guards passed');
  } finally {
    brainServer.stop();
    tenantStore.close();
    jobStore.close();
    tracer.close();
    try {
      if (fs.existsSync(SANDBOX_DIR)) {
        fs.rmSync(SANDBOX_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
    } catch (_) {}
  }

  console.log('\n🎉 ALL 5 Agent Backend & .env Onboarding test suites PASSED!\n');
}

run().catch((err) => {
  console.error('❌ Test failed with error:', err);
  process.exit(1);
});
