// tests/server/gateways.test.ts
// Brain Web & CLI Gateway Integration Verification Test Suite

import assert from 'assert';
import http from 'http';
import { BrainServer } from '../../src/server/server';
import handlers from '../../src/cli/cli-handlers';
import runner from '../../src/core/engine/runner';
import stateManager from '../../src/infra/state';

let serverInstance: any = null;

function fetchJson(url: string, options: any = {}): Promise<{ status?: number; data?: any; body?: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const headers = { ...(options.headers || {}) };
    if (serverInstance && serverInstance.serverToken && !headers['x-brain-token'] && !headers['authorization']) {
      headers['x-brain-token'] = serverInstance.serverToken;
    }
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: options.method || 'GET',
        headers,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(body) });
          } catch (e) {
            resolve({ status: res.statusCode, body });
          }
        });
      }
    );
    req.on('error', reject);
    if (options.body) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

async function run() {
  console.log('🧪 [Test Suite] Starting Web & CLI Gateway Verification...');

  // 1. CLI Gateway Tests
  console.log('\n🖥️ 1. Testing Command Line Gateway (/skills, /tasks, /harness2, /status)...');
  const session = await runner.initialize();
  const mockContext: any = {
    session,
    currentSessionId: 'test-cli-session',
    stateManager,
    ui: {
      printMessage: () => {},
    },
  };

  const skillsRes = await handlers.handleCommand('/skills', mockContext);
  assert(skillsRes.message.includes('Skill') || skillsRes.message.includes('스킬'), 'CLI /skills must output skills catalog');
  console.log('    ✅ CLI /skills command verified');

  const tasksRes = await handlers.handleCommand('/tasks', mockContext);
  assert(tasksRes.message.includes('24/7 비서 태스크 현황'), 'CLI /tasks must output assistant status');
  console.log('    ✅ CLI /tasks command verified');

  const addRes = await handlers.handleCommand('/task CLI 임시 태스크 | 취소 삭제 테스트', mockContext);
  assert(addRes.message.includes('접수 완료'), 'CLI /task enqueue verified');
  const matchId = addRes.message.match(/ID:\s*(task-[^\s\n]+)/);
  if (matchId) {
    const cliTaskId = matchId[1];
    const cancelRes = await handlers.handleCommand(`/task cancel ${cliTaskId}`, mockContext);
    assert(cancelRes.message.includes('중지/취소 완료'), 'CLI /task cancel must succeed');
    console.log('    ✅ CLI /task cancel verified');
    const delRes = await handlers.handleCommand(`/task delete ${cliTaskId}`, mockContext);
    assert(delRes.message.includes('영구 삭제 완료'), 'CLI /task delete must succeed');
    console.log('    ✅ CLI /task delete verified');
  }

  const harness2Res = await handlers.handleCommand('/harness2', mockContext);
  assert(harness2Res.message.includes('Harness²'), 'CLI /harness2 must output Harness² status');
  console.log('    ✅ CLI /harness2 command verified');

  const statusRes = await handlers.handleCommand('/status', mockContext);
  assert(statusRes.message.includes('현재 세션 및 에이전트 상태'), 'CLI /status must output session status');
  console.log('    ✅ CLI /status command verified');

  const gateListRes = await handlers.handleCommand('/gate list', mockContext);
  assert(typeof gateListRes.message === 'string', 'CLI /gate list must return string message');
  const gateStatusMissingRes = await handlers.handleCommand('/gate status nonexistent-gate-999', mockContext);
  assert(gateStatusMissingRes.message.includes('not found'), 'CLI /gate status must gracefully handle missing gate');
  console.log('    ✅ CLI /gate list & /gate status verified');

  // 2. Web Gateway (BrainServer) Tests
  console.log('\n🌐 2. Testing Web Gateway Server & API Endpoints...');
  const TEST_PORT = 49210;
  const server = new BrainServer(TEST_PORT);
  serverInstance = server;
  await server.start();

  try {
    // Health check
    const health = await fetchJson(`http://localhost:${TEST_PORT}/v1/health`);
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.data.status, 'healthy');
    console.log('    ✅ GET /v1/health verified');

    // Skills API
    const skillsApi = await fetchJson(`http://localhost:${TEST_PORT}/v1/skills`);
    assert.strictEqual(skillsApi.status, 200);
    assert(Array.isArray(skillsApi.data.skills), 'Skills must be an array');
    const skillNames = skillsApi.data.skills.map((s: any) => s.name);
    assert(skillNames.includes('editor'), 'Must include editor skill');
    assert(skillNames.includes('git'), 'Must include git skill');
    assert(skillNames.includes('web'), 'Must include web skill');
    assert(skillNames.includes('system'), 'Must include system skill');
    console.log(`    ✅ GET /v1/skills verified (${skillNames.length} skills: [${skillNames.join(', ')}])`);

    // Harness2 APIs
    const h2Status = await fetchJson(`http://localhost:${TEST_PORT}/v1/harness2/status`);
    assert.strictEqual(h2Status.status, 200);
    assert(Array.isArray(h2Status.data.components), 'Components must be array');
    console.log('    ✅ GET /v1/harness2/status verified');

    const h2Domains = await fetchJson(`http://localhost:${TEST_PORT}/v1/harness2/domains`);
    assert.strictEqual(h2Domains.status, 200);
    assert(Array.isArray(h2Domains.data.domains), 'Domains must be array');
    console.log(`    ✅ GET /v1/harness2/domains verified (${h2Domains.data.domains.length} domains)`);

    // Gateway Status & Gates API
    const gwStatus = await fetchJson(`http://localhost:${TEST_PORT}/v1/gateway/status`);
    assert.strictEqual(gwStatus.status, 200);
    assert(gwStatus.data.skillsCount >= 7, 'Skills count must be at least 7');
    assert(gwStatus.data.gates && typeof gwStatus.data.gates.total === 'number', 'Gateway status must include gates count');
    const gwGates = await fetchJson(`http://localhost:${TEST_PORT}/v1/gateway/gates`);
    assert.strictEqual(gwGates.status, 200);
    assert(Array.isArray(gwGates.data.gates), 'GET /v1/gateway/gates must return gates array');
    console.log('    ✅ GET /v1/gateway/status & /v1/gateway/gates verified');

    // Tasks Management APIs (Cancel, Delete, Clear)
    const taskEnqueue = await fetchJson(`http://localhost:${TEST_PORT}/v1/assistant/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { title: '임시 취소 테스트 태스크', prompt: '취소 테스트' },
    });
    assert.strictEqual(taskEnqueue.status, 201);
    const testTaskId = taskEnqueue.data.task.id;

    // Cancel task
    const cancelRes = await fetchJson(`http://localhost:${TEST_PORT}/v1/assistant/tasks/${testTaskId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { reason: '테스트 취소' },
    });
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(cancelRes.data.task.status, 'cancelled');
    console.log(`    ✅ POST /v1/assistant/tasks/:id/cancel verified ([${testTaskId}] -> cancelled)`);

    // Delete task
    const deleteRes = await fetchJson(`http://localhost:${TEST_PORT}/v1/assistant/tasks/${testTaskId}`, {
      method: 'DELETE',
    });
    assert.strictEqual(deleteRes.status, 200);
    assert.strictEqual(deleteRes.data.deleted.id, testTaskId);
    console.log(`    ✅ DELETE /v1/assistant/tasks/:id verified ([${testTaskId}] deleted)`);

    // Slash command interception in chat API
    const chatCmdRes = await fetchJson(`http://localhost:${TEST_PORT}/v1/sessions/test-web/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { message: '/skills' },
    });
    assert.strictEqual(chatCmdRes.status, 200);
    assert.strictEqual(chatCmdRes.data.isCommand, true);
    assert(chatCmdRes.data.output.includes('Skill') || chatCmdRes.data.output.includes('스킬'), 'Must return skills output directly without calling LLM');
    console.log('    ✅ POST /v1/sessions/:id/chat slash command interceptor verified');

    // Static HTML serving
    const htmlRes: any = await new Promise((resolve) => {
      http.get(`http://localhost:${TEST_PORT}/`, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, text }));
      });
    });
    assert.strictEqual(htmlRes.status, 200);
    assert(htmlRes.text.includes('btn-open-skills'), 'HTML must include skills modal trigger');
    assert(htmlRes.text.includes('btn-open-tasks'), 'HTML must include tasks modal trigger');
    assert(htmlRes.text.includes('btn-open-harness2'), 'HTML must include harness2 modal trigger');
    console.log('    ✅ Static Web Dashboard index.html verified');
  } finally {
    server.stop();
  }

  console.log('\n🎉 [Success] All Web and CLI Gateway tests passed cleanly!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
