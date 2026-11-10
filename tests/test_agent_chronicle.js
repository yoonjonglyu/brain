// tests/test_agent_chronicle.js
// Verification suite for Agent Chronicle (Factual event & milestone history)
// Decoupled from role profiles: Represents the Agent's single, persistent journey log.

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

async function runTests() {
  console.log('========================================================');
  console.log('📖 Agent Chronicle (Milestone & Journey History) Verification');
  console.log('========================================================\n');

  const { agentChronicle, AgentChronicleManager } = require('../src/modules/chronicle/agent-chronicle');
  const tempFile = path.join(os.tmpdir(), `test-chronicle-${Date.now()}.json`);
  const chronicleManager = new AgentChronicleManager(tempFile);
  const origPath = agentChronicle.filePath;
  agentChronicle.filePath = tempFile;

  try {
  // --- 1. Testing Recording Events & Milestones ---
  console.log('--- 1. Testing Event & Milestone Recording ---');
  const ep1 = chronicleManager.recordEntry({
    event: '대규모 분산 트랜잭션 버그를 5시간 만에 해결함',
    outcome: '타임아웃 핸들러 및 멱등성 키 검증 로직 패치 완료',
    roleUsed: 'architect',
    significance: 'milestone',
    tags: ['debug', 'concurrency', 'trust'],
  });

  assert.strictEqual(ep1.significance, 'milestone');
  assert.strictEqual(ep1.roleUsed, 'architect');
  assert.ok(ep1.id.startsWith('ego-'));

  const ep2 = chronicleManager.recordEntry({
    event: '사용자와 코드 컨벤션에 대해 토론함',
    outcome: 'Airbnb 스타일 가이드 기반 린터 룰 확정',
    roleUsed: 'developer',
    significance: 'general',
    tags: ['craftsmanship', 'refactor'],
  });

  const chronicle = chronicleManager.getChronicle();
  assert.strictEqual(chronicle.episodes.length, 2);
  assert.strictEqual(chronicle.episodes[0].event, '대규모 분산 트랜잭션 버그를 5시간 만에 해결함');
  assert.strictEqual(chronicle.episodes[1].event, '사용자와 코드 컨벤션에 대해 토론함');

  console.log('  ✔ Factual episodes recorded cleanly across roles');
  console.log(`     • Total episodes: ${chronicle.episodes.length}`);

  // --- 2. Testing Zero-Prompt Self-Awareness Anchor ---
  console.log('\n--- 2. Testing Zero-Prompt Self-Awareness Anchor ---');
  const anchor = chronicleManager.getSelfAwarenessAnchor();
  console.log(`     • Anchor: ${anchor}`);
  console.log(`     • Length: ${anchor.length} characters (~${Math.ceil(anchor.length / 4)} tokens)`);

  assert.ok(anchor.includes('<agent_chronicle'));
  assert.ok(anchor.includes('entries="2"'));
  assert.ok(anchor.length < 200, 'Anchor must be ultra-lightweight (< 200 chars / ~50 tokens)');
  console.log('  ✔ Zero-prompt anchor strictly capped and descriptive');

  // --- 3. Testing Semantic & Significance Recall ---
  console.log('\n--- 3. Testing Semantic & Significance Recall ---');
  const milestones = chronicleManager.recallChronicle('', { significance: 'milestone' });
  assert.strictEqual(milestones.length, 1);
  assert.strictEqual(milestones[0].event, '대규모 분산 트랜잭션 버그를 5시간 만에 해결함');

  const queryResults = chronicleManager.recallChronicle('컨벤션 린터');
  assert.ok(queryResults.length >= 1);
  assert.ok(queryResults[0].outcome.includes('린터 룰 확정'));
  console.log('  ✔ Semantic query search and significance filtering verified');

  // --- 4. Testing Memory Agent Tool Integration ---
  console.log('\n--- 4. Testing Memory Agent Tool Integration ---');
  const memoryTool = require('../src/agent-tools/memory').default || require('../src/agent-tools/memory');

  const toolRecordRes = await memoryTool.recordChronicleAsync(
    '사용자와 함께 처음으로 성공적인 배포를 마침',
    'Docker 컨테이너 빌드 및 Kubernetes 배포 성공',
    {
      roleUsed: 'developer',
      significance: 'milestone',
    }
  );

  assert.strictEqual(toolRecordRes.success, true);

  const toolRecallRes = await memoryTool.recallChronicleAsync('Kubernetes 배포');
  assert.strictEqual(toolRecallRes.success, true);
  assert.ok(toolRecallRes.episodes.length > 0);
  assert.ok(toolRecallRes.episodes[0].outcome.includes('Kubernetes 배포 성공'));
  console.log('  ✔ Agent tool recordChronicleAsync and recallChronicleAsync verified');

  // --- 5. Testing Runner /chronicle Slash Command ---
  console.log('\n--- 5. Testing Runner /chronicle Slash Command ---');
  const runner = require('../src/core/execution/runner').default || require('../src/core/execution/runner');
  const mockSession = {
    profile: { profileId: 'developer' },
    history: [],
    context: {},
  };

  const addCmdRes = await runner.handleSlashCommand(
    mockSession,
    '/chronicle add 리팩토링 완료 | 작지만 단단한 구조로 최적화 성공'
  );
  assert.ok(addCmdRes.output.includes('에이전트 연대기 기록 완료'));

  const listCmdRes = await runner.handleSlashCommand(mockSession, '/chronicle');
  assert.ok(listCmdRes.output.includes('에이전트 연대기'));
  assert.ok(listCmdRes.output.includes('누적된 에피소드'));
  console.log('  ✔ Runner /chronicle add and list commands verified');

  // Cleanup test artifacts
  } finally {
    chronicleManager.close();
    agentChronicle.close();
    agentChronicle.filePath = origPath;
    try {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
      const dbFile = tempFile.replace(/\.json$/, '.db');
      if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
      const walFile = `${dbFile}-wal`;
      if (fs.existsSync(walFile)) fs.unlinkSync(walFile);
      const shmFile = `${dbFile}-shm`;
      if (fs.existsSync(shmFile)) fs.unlinkSync(shmFile);
    } catch (_) {}
  }

  console.log('\n========================================================');
  console.log('🎉 ALL AGENT CHRONICLE TESTS PASSED CLEANLY (5/5)!');
  console.log('========================================================\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
