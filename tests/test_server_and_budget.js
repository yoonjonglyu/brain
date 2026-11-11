// scripts/test_server_and_budget.js
// Enterprise Harness v2.0 Phase 3 & 4 통합 테스트
// 1. Context Budget Manager & 4단계 컴팩션 테스트
// 2. Multichannel Web & REST API Server 엔드포인트 테스트

'use strict';
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
const assert = require('assert');
const http = require('http');
const budgetManager = require('../src/core/context/budget');
const promptBook = require('../src/prompts');
const BrainServer = require('../src/server/server');

async function makeRequest(port, path, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: '127.0.0.1',
      port,
      path,
      method,
      headers: {
        'Content-Type': 'application/json',
      },
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) {}
        resolve({ statusCode: res.statusCode, data, json, headers: res.headers });
      });
    });

    req.on('error', reject);
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function runTests() {
  console.log('🧪 [Test Suite] Starting Budget Compaction & Web Server Integration Tests...\n');

  // ── 1. Context Budget Manager Tests ───────────────────────────────────────
  console.log('▶ Test 1: Token estimation & Slot inspection');
  const enTokens = budgetManager.estimateTokens('Hello world! This is a test.');
  const koTokens = budgetManager.estimateTokens('안녕하세요! 이것은 테스트입니다.');
  assert(enTokens > 0, 'English tokens should be > 0');
  assert(koTokens > 0, 'Korean tokens should be > 0');
  console.log(`  ✅ Token estimation verified: EN=${enTokens}, KO=${koTokens}`);

  const mockSession = {
    context: {
      role: 'coder',
      template: 'code-edit',
      layer: { user_answer: '테스트 요청', working_memory: { item: ['결정사항 1'] } },
      cache: { taskGoal: '목표', findings: { file1: '대용량 분석 결과' } },
    },
  };

  const slots = budgetManager.inspectSlots(mockSession, { system: 'System prompt', user: 'User prompt' }, [
    { turn: 1, input: 'Hi', output: 'Hello' },
  ]);
  assert(slots.totalTokens > 0, 'Slots total should be calculated');
  console.log(`  ✅ Slots inspected: Total=${slots.totalTokens} tokens (A=${slots.slotA_static}, B=${slots.slotB_anchor}, C=${slots.slotC_memory})\n`);

  // ── 2. Compaction Level Tests ─────────────────────────────────────────────
  console.log('▶ Test 2: 4-Stage Compaction Execution');

  // L1 Test: Tool Result Delta Offloading
  const longOutput = '<tool_observation skill="file" status="success">' + 'A'.repeat(500) + '</tool_observation>';
  const historyWithBigTool = [
    { turn: 1, input: 'read file', output: longOutput },
    { turn: 2, input: 'next', output: 'ok' },
  ];
  budgetManager._applyLevel1Offloading(historyWithBigTool);
  assert(historyWithBigTool[0].output.includes('artifact_ref="hash-'), 'L1 must offload tool result body and attach artifact ref');
  console.log('  ✅ Level 1 (Tool Result Delta Offload) verified.');

  // L2 Test: Micro-Summarization
  const historyManyTurns = [
    { turn: 1, input: 'Turn 1 user', output: 'Turn 1 agent' },
    { turn: 2, input: 'Turn 2 user', output: 'Turn 2 agent' },
    { turn: 3, input: 'Turn 3 user', output: 'Turn 3 agent' },
    { turn: 4, input: 'Turn 4 user', output: 'Turn 4 agent' },
    { turn: 5, input: 'Turn 5 user', output: 'Turn 5 agent' },
  ];
  budgetManager._applyLevel2Summarization(historyManyTurns);
  assert.strictEqual(historyManyTurns.length, 4, 'History condensed: 1 summary turn + 3 recent turns');
  assert(historyManyTurns[0].output.includes('<turn_summary'), 'Summary turn attached');
  console.log('  ✅ Level 2 (Sliding Window Micro-Summarization) verified.');

  // L3 Test: Cache Eviction
  const bigCacheSession = {
    context: {
      cache: {
        findings: { a: 1, b: 2, c: 3, d: 4 },
        processedAssets: Array.from({ length: 20 }, (_, i) => `file_${i}.js`),
      },
    },
  };
  budgetManager._applyLevel3CacheEviction(bigCacheSession);
  assert(Object.keys(bigCacheSession.context.cache.findings).length <= 2, 'L3 must evict half of findings');
  assert(bigCacheSession.context.cache.processedAssets.length <= 10, 'L3 must prune processedAssets');
  console.log('  ✅ Level 3 (Knowledge Cache Eviction) verified.');

  // L4 Test: Emergency Compaction
  const emergencyOptions = { history: [{ turn: 1, input: 'a', output: 'b' }] };
  budgetManager._applyLevel4Emergency(mockSession, emergencyOptions);
  assert.strictEqual(emergencyOptions.history.length, 0, 'L4 must clear history');
  assert(mockSession.context.layer.chat_summary.includes('긴급 정리'), 'L4 attaches compaction notice');
  console.log('  ✅ Level 4 (Emergency Semantic Compaction) verified.\n');

  // L5 Test: Rolling compactSessionHistory & /compact command test
  console.log('▶ Test 2.1: Rolling Session Compaction & /compact');
  const rollingSession = {
    history: [
      { turn: 1, input: '1번 질문', output: '1번 답변' },
      { turn: 2, input: '2번 질문', output: '2번 답변' },
      { turn: 3, input: '3번 질문', output: '3번 답변' },
      { turn: 4, input: '4번 질문', output: '4번 답변' },
      { turn: 5, input: '5번 질문', output: '5번 답변' },
    ],
    context: {
      layer: {},
      cache: { findings: { k1: 'val1', k2: 'val2', k3: 'val3' } },
    },
  };
  budgetManager.compactSessionHistory(rollingSession, 3);
  assert.ok(rollingSession.context.layer.chat_summary.includes('1번 질문'), 'Evicted turns rolled into chat_summary');

  const compactRes = await budgetManager.compactSessionAsync(rollingSession, { keepTurns: 2 });
  assert.strictEqual(compactRes.remainingTurns, 2, 'compactSessionAsync should keep requested turns');
  assert.ok(compactRes.compacted, 'compactSessionAsync should report compacted=true');
  console.log('  ✅ Rolling history compaction & compactSessionAsync verified.\n');

  // ── 3. Multi-Channel Web & API Server Tests ───────────────────────────────
  console.log('▶ Test 3: Web Dashboard & REST API Endpoints');
  const testPort = 3199;
  const server = new BrainServer(testPort);
  await server.start();

  try {
    // 3.1 Health Check
    const healthRes = await makeRequest(testPort, '/v1/health');
    assert.strictEqual(healthRes.statusCode, 200, 'Health endpoint should return 200');
    assert.strictEqual(healthRes.json?.status, 'healthy');
    console.log('  ✅ GET /v1/health verified: status=healthy');

    // 3.2 Profiles list
    const profilesRes = await makeRequest(testPort, '/v1/profiles');
    assert.strictEqual(profilesRes.statusCode, 200);
    assert(Array.isArray(profilesRes.json?.profiles), 'Profiles should be an array');
    console.log(`  ✅ GET /v1/profiles verified: [${profilesRes.json.profiles.map(p => p.profileId).join(', ')}]`);

    // 3.3 Static Web Dashboard UI
    const staticRes = await makeRequest(testPort, '/');
    assert.strictEqual(staticRes.statusCode, 200);
    assert(staticRes.data.includes('Brain Agent'), 'Web UI HTML should contain Brain Agent');
    console.log('  ✅ GET / (Web Dashboard SPA) served successfully.');

    // 3.4 Profile Switch via API
    const switchRes = await makeRequest(testPort, '/v1/sessions/test-session/switch', 'POST', { profileId: 'chat' });
    assert.strictEqual(switchRes.statusCode, 200);
    assert.strictEqual(switchRes.json?.session?.profile?.profileId, 'chat');
    console.log('  ✅ POST /v1/sessions/:id/switch verified.');

  } finally {
    server.stop();
  }

  console.log('\n🎉 ALL BUDGET COMPACTION & SERVER TESTS PASSED SUCCESSFULLY!');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('❌ Integration test failed:', err);
  process.exit(1);
});
