// apps/api/tests/routes-integration.test.ts
// Consolidated HTTP route integration tests migrated from harness/brain mixed core tests:
// gateways, cache-and-state, decision-model, routing-profiles, vendor-sync,
// full-system-e2e Scenario 3, hermes-e2e Phase 3, doll-sanctuary-interact,
// dolls-evolution, and plugin-and-mcp-hardening.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import url from 'node:url';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import {
  BrainApiServer,
} from '../src/index.js';
import { handleOpenAiCompatRoutes } from '../src/routes/openai-compat-routes.js';
import { handleSystemRoutes } from '../src/routes/system-routes.js';
import { handleDashboardRoutes, buildDashboardOverview } from '../src/routes/dashboard-routes.js';
import { handleDollRoutes } from '../src/routes/doll-routes.js';
import {
  PATHS,
  agentIdentityStore,
  closeAllSqliteDatabases,
  defaultDecisionEngine,
  dollManager,
  modelManager,
  pluginLoader,
  runner,
  skillLoader,
  skillTool,
} from 'ryuis-brain/runtime';

function makeMockReq(method: string, reqUrl: string, body?: any, headers: Record<string, string> = {}): any {
  const stream = new PassThrough();
  const payload = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  (stream as any).method = method;
  (stream as any).url = reqUrl;
  (stream as any).headers = {
    'content-type': 'application/json',
    ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
  };
  process.nextTick(() => {
    if (payload) stream.write(Buffer.from(payload));
    stream.end();
  });
  return stream;
}

function makeMockRes() {
  let status = 200;
  let body = '';
  const headers: Record<string, string> = {};
  const res: any = Object.assign(new EventEmitter(), {
    writableEnded: false,
    destroyed: false,
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = String(v);
    },
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      status = code;
      for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = String(v);
    },
    end(chunk?: string | Buffer) {
      if (chunk) body += chunk.toString();
      this.writableEnded = true; this.emit('finish');
    },
    write(chunk: string|Buffer) { body += chunk.toString(); return true; },
    getStatus: () => status,
    getHeaders: () => headers,
    getBody: () => body,
    getJson: () => JSON.parse(body || '{}'),
  });
  return res;
}

function httpRequest(
  port: number,
  reqPath: string,
  options: { method?: string; headers?: Record<string, string>; body?: any } = {}
): Promise<{ status: number; json: any; raw: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: options.method || 'GET',
        headers: {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers || {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {}
          resolve({ status: res.statusCode || 0, json, raw });
        });
      }
    );
    req.on('error', reject);
    if (options.body) req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    req.end();
  });
}

function readSseSnapshot(port: number, token: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/v1/events/stream',
        method: 'GET',
        headers: { 'x-brain-token': token },
      },
      (res) => {
        let buf = '';
        res.on('data', (chunk) => {
          buf += chunk.toString();
          if (buf.includes('event: snapshot')) {
            req.destroy();
            resolve(buf);
          }
        });
        res.on('error', () => resolve(buf));
      }
    );
    req.setTimeout(3000, () => {
      req.destroy();
      reject(new Error('SSE snapshot timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function run() {
  console.log('🧪 [Routes Integration] Running consolidated HTTP route checks...\n');

  // 1. Live BrainApiServer: auth 401/200, 12 routes, SSE snapshot, tasks CRUD, sessions CRUD & slash cmd
  const testToken = 'routes-integration-token-987654';
  const prevForce = process.env.BRAIN_FORCE_AUTH;
  const prevToken = process.env.BRAIN_SERVER_TOKEN;
  process.env.BRAIN_FORCE_AUTH = 'true';
  process.env.BRAIN_SERVER_TOKEN = testToken;

  const server = new BrainApiServer({ port: 0, host: '127.0.0.1', skipRuntimeInit: false });
  await server.start();
  try {
    const port = server.port;
    const authHeaders = { 'x-brain-token': testToken };

    const health = await httpRequest(port, '/v1/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.status, 'healthy');

    const unauth = await httpRequest(port, '/v1/models');
    assert.equal(unauth.status, 401);

    for (const ep of [
      '/v1/models',
      '/v1/models/routing',
      '/v1/models/decision/metrics',
      '/v1/skills',
      '/v1/plugins',
      '/v1/plugins/catalog',
      '/v1/profiles',
      '/v1/memory/domains',
      '/v1/memory/domains/guidance?domain=general',
      '/v1/gateway/status',
      '/v1/dashboard/overview',
      '/v1/rsi/status',
      '/v1/rsi/diagnoses',
      '/v1/dolls/status',
    ]) {
      const r = await httpRequest(port, ep, { headers: authHeaders });
      assert.equal(r.status, 200, `GET ${ep} expected 200, got ${r.status}: ${r.raw.slice(0, 160)}`);
    }

    // Dry-run world model validation + execution
    await defaultDecisionEngine.noul({ task: 'probe', state: { success: true } }, 'OK?');
    const badDry = await httpRequest(port, '/v1/world-model/dry-run', {
      method: 'POST',
      headers: authHeaders,
      body: { actions: 'nope' },
    });
    assert.equal(badDry.status, 400);

    const dryRunRes = await httpRequest(port, '/v1/world-model/dry-run', {
      method: 'POST',
      headers: authHeaders,
      body: {
        actions: [
          { kind: 'shell', command: 'git status' },
          { kind: 'shell', command: 'rm -rf /' },
          { kind: 'file_write', path: '.env' },
        ],
      },
    });
    assert.equal(dryRunRes.status, 200);
    assert.equal(dryRunRes.json.success, true);

    // SSE snapshot
    const sse = await readSseSnapshot(port, testToken);
    assert.ok(sse.includes('event: snapshot'), 'SSE stream must emit snapshot');

    // Tasks enqueue/cancel/delete
    const taskEnqueue = await httpRequest(port, '/v1/assistant/tasks', {
      method: 'POST',
      headers: authHeaders,
      body: { title: 'Temporary cancel test task', prompt: 'Cancel test' },
    });
    assert.equal(taskEnqueue.status, 201);
    const taskId = taskEnqueue.json.task.id;

    const cancelRes = await httpRequest(port, `/v1/assistant/tasks/${taskId}/cancel`, {
      method: 'POST',
      headers: authHeaders,
      body: { reason: 'Test cancellation' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.task.status, 'cancelled');

    const delRes = await httpRequest(port, `/v1/assistant/tasks/${taskId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 200);

    // Slash command & session delete
    const tmpSessId = 'test-routes-integration-sess';
    const cmdRes = await httpRequest(port, `/v1/sessions/${tmpSessId}/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: { message: '/skills' },
    });
    assert.equal(cmdRes.status, 200);
    assert.equal(cmdRes.json.isCommand, true);

    const listSess = await httpRequest(port, '/v1/sessions', { headers: authHeaders });
    assert.equal(listSess.status, 200);
    assert.ok((listSess.json.sessions || []).some((s: any) => s.sessionId === tmpSessId && s.updatedAt));

    const delSess = await httpRequest(port, `/v1/sessions/${tmpSessId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delSess.status, 200);
    const delMissing = await httpRequest(port, `/v1/sessions/${tmpSessId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delMissing.status, 404);

    // Static HTML serving
    const htmlRes = await httpRequest(port, '/');
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.raw.includes('btn-open-skills'));
    assert.ok(htmlRes.raw.includes('btn-open-tasks'));
    console.log('  ✅ 1. Live server auth, 14 GET routes, dry-run, SSE, tasks & sessions CRUD verified');
  } finally {
    await server.stopAsync();
    if (prevForce === undefined) delete process.env.BRAIN_FORCE_AUTH;
    else process.env.BRAIN_FORCE_AUTH = prevForce;
    if (prevToken === undefined) delete process.env.BRAIN_SERVER_TOKEN;
    else process.env.BRAIN_SERVER_TOKEN = prevToken;
  }

  // 2. OpenAI API response caching & tenant isolation + /v1/system/cache
  const idA = agentIdentityStore.issueIdentity({ label: 'cache-a', maxRiskTier: 2 });
  const idB = agentIdentityStore.issueIdentity({ label: 'cache-b', maxRiskTier: 2 });
  let providerCalls = 0;
  modelManager.registerModel(
    'mock-cache-model',
    {
      generate: async () => {
        providerCalls++;
        return {
          text: `CALL#${providerCalls}`,
          metrics: { tokens: { prompt: 10, completion: 5, total: 15 } },
        };
      },
    },
    { contextWindow: 128000, tier: 1 }
  );
  try {
    const reqBody = {
      model: 'mock-cache-model',
      brain_mode: 'direct',
      temperature: 0.1,
      messages: [{ role: 'user', content: 'What is our SLA?' }],
    };
    const r1 = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', reqBody, { authorization: `Bearer ${idA.token}` }),
      r1,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.equal(r1.getStatus(), 200);
    assert.equal(r1.getHeaders()['x-brain-cache'], 'MISS');
    assert.equal(providerCalls, 1);

    const r2 = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', reqBody, { authorization: `Bearer ${idA.token}` }),
      r2,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.equal(r2.getHeaders()['x-brain-cache'], 'HIT');
    assert.equal(providerCalls, 1);

    const r3 = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', reqBody, { authorization: `Bearer ${idB.token}` }),
      r3,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.equal(r3.getHeaders()['x-brain-cache'], 'MISS');
    assert.equal(providerCalls, 2);

    const cacheStats = makeMockRes();
    await handleSystemRoutes(makeMockReq('GET', '/v1/system/cache'), cacheStats, '/v1/system/cache', 'GET', { query: {} } as any);
    assert.equal(cacheStats.getStatus(), 200);
    assert.ok(cacheStats.getJson().stats.apiResponse.hits >= 1);

    const cacheClear = makeMockRes();
    await handleSystemRoutes(makeMockReq('DELETE', '/v1/system/cache'), cacheClear, '/v1/system/cache', 'DELETE', { query: {} } as any);
    assert.equal(cacheClear.getStatus(), 200);
    assert.equal(cacheClear.getJson().stats.apiResponse.size, 0);
    console.log('  ✅ 2. OpenAI API response cache tenant isolation & /v1/system/cache verified');
  } finally {
    modelManager.models.delete('mock-cache-model');
    delete modelManager.modelSettings['mock-cache-model'];
  }

  // 3. Routing API GET/POST /v1/models/routing
  const getRouting = makeMockRes();
  assert.equal(await handleSystemRoutes(makeMockReq('GET', '/v1/models/routing'), getRouting, '/v1/models/routing', 'GET', { query: {} } as any), true);
  assert.equal(getRouting.getStatus(), 200);

  const postRouting = makeMockRes();
  assert.equal(
    await handleSystemRoutes(
      makeMockReq('POST', '/v1/models/routing', { strategy: 'economy', autoSpecialized: false, dryRun: true }),
      postRouting,
      '/v1/models/routing',
      'POST',
      { query: {} } as any
    ),
    true
  );
  assert.equal(postRouting.getStatus(), 200);
  assert.equal(postRouting.getJson().applied.profile.id, 'economy');
  console.log('  ✅ 3. GET/POST /v1/models/routing verified');

  // 4. Doll sanctuary HTTP validation & secret redaction + buildDashboardOverview().doll
  dollManager.store.close();
  dollManager.initDefaultDoll({ name: 'Aria' });
  const badEvt = makeMockRes();
  await handleDollRoutes(
    makeMockReq('POST', '/v1/dolls/interact', { event: 'delete_everything', sourceId: 's1' }),
    badEvt,
    '/v1/dolls/interact',
    'POST',
    url.parse('/v1/dolls/interact', true)
  );
  assert.equal(badEvt.getStatus(), 400);

  const okEvt = makeMockRes();
  await handleDollRoutes(
    makeMockReq('POST', '/v1/dolls/interact', {
      event: 'rollout_feedback',
      sourceId: 'yy-rollout-trace-1',
      summary: 'Completed with sk-secretvalue12345 redacted',
    }),
    okEvt,
    '/v1/dolls/interact',
    'POST',
    url.parse('/v1/dolls/interact', true)
  );
  assert.equal(okEvt.getStatus(), 200);
  assert.ok(okEvt.getJson().journalEntry?.summary?.includes('[REDACTED]'));
  const overview = buildDashboardOverview();
  assert.ok(overview.doll && typeof overview.doll.mounted === 'boolean');
  console.log('  ✅ 4. Doll sanctuary route validation, redaction & overview summary verified');

  // 5. Skills & Plugins REST CRUD
  const restSkillName = `api-rest-skill-${Date.now()}`;
  const restPluginName = `api-rest-plugin-${Date.now()}`;
  try {
    const postSkill = makeMockRes();
    await handleSystemRoutes(
      makeMockReq('POST', '/v1/skills/standard', {
        name: restSkillName,
        description: 'Created over REST',
        instructions: '# REST Skill\nStep 1: Verify',
        tools: ['file'],
        tags: ['rest'],
      }),
      postSkill,
      '/v1/skills/standard',
      'POST',
      { query: {} } as any
    );
    assert.equal(postSkill.getStatus(), 201);

    const patchSkill = makeMockRes();
    await handleSystemRoutes(
      makeMockReq('PATCH', `/v1/skills/standard/${restSkillName}`, {
        targetText: 'Step 1: Verify',
        replacementText: 'Step 1: Verified via PATCH',
      }),
      patchSkill,
      `/v1/skills/standard/${restSkillName}`,
      'PATCH',
      { query: {} } as any
    );
    assert.equal(patchSkill.getStatus(), 200);
    assert.ok(skillLoader.getSkill(restSkillName)?.instructions.includes('Verified via PATCH'));

    const postPlug = makeMockRes();
    await handleSystemRoutes(
      makeMockReq('POST', '/v1/plugins/scaffold', { name: restPluginName, description: 'REST scaffolded plugin' }),
      postPlug,
      '/v1/plugins/scaffold',
      'POST',
      { query: {} } as any
    );
    assert.equal(postPlug.getStatus(), 201);
    assert.equal(postPlug.getJson().loaded, true);

    const delPlug = makeMockRes();
    await handleSystemRoutes(makeMockReq('DELETE', `/v1/plugins/${restPluginName}`), delPlug, `/v1/plugins/${restPluginName}`, 'DELETE', { query: {} } as any);
    assert.equal(delPlug.getStatus(), 200);
    console.log('  ✅ 5. Skills & Plugins REST CRUD verified');
  } finally {
    await skillTool.removeSkillAsync(restSkillName, 'local').catch(() => {});
    await pluginLoader.unloadPlugin(restPluginName).catch(() => {});
    const pDir = path.join(PATHS.userHome, 'plugins', restPluginName);
    if (fs.existsSync(pDir)) fs.rmSync(pDir, { recursive: true, force: true });
    dollManager.store.close();
  }

  // Silence unused import warnings
  assert.ok(typeof handleDashboardRoutes === 'function');
  assert.ok(typeof runner.initialize === 'function');

  closeAllSqliteDatabases();
  console.log('\n🎉 [Routes Integration] All checks passed!');
}

run().catch((err) => {
  console.error('❌ routes-integration.test.ts failed:', err);
  closeAllSqliteDatabases();
  process.exit(1);
});
