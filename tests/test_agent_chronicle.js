// tests/test_agent_chronicle.js
// Verification suite for Agent Autobiographical Memory (Agent Chronicle & Inner Voice)

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

async function runTests() {
  console.log('========================================================');
  console.log('📖 Agent Autobiographical Memory & Chronicle Verification');
  console.log('========================================================\n');

  const { AgentChronicleManager } = require('../src/core/memory/agent-chronicle');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-test-chronicle-'));
  const chronicleManager = new AgentChronicleManager(tempDir);

  const testProfile = 'test-architect';

  // --- 1. Testing Recording Inner Voice & Personality Evolution ---
  console.log('--- 1. Testing Inner Voice & Personality Evolution ---');
  const ep1 = chronicleManager.recordEntry(testProfile, {
    outerEvent: '대규모 분산 트랜잭션 버그를 5시간 만에 해결함',
    innerVoice: '처음엔 너무 막막해서 도망치고 싶었지만, 원인을 좁혀가면서 결국 시스템도 인과의 산물이라는 평온함을 얻었다.',
    identityEvolution: {
      traitGainedOrStrengthened: '난관 앞에서의 평정심',
      philosophicalStance: '모든 버그는 인과의 산물이며 추적 가능하다.',
      relationalMeaning: '사용자와의 기술적 신뢰가 한 단계 깊어짐',
    },
    narrativeSignificance: 'milestone',
    tags: ['debug', 'concurrency', 'trust'],
  });

  assert.strictEqual(ep1.narrativeSignificance, 'milestone');
  assert.ok(ep1.id.startsWith('ego-'));

  const ep2 = chronicleManager.recordEntry(testProfile, {
    outerEvent: '사용자와 코드 컨벤션에 대해 토론함',
    innerVoice: '사용자가 빠른 완성을 원할 때도 가독성의 가치를 부드럽게 설득하는 것이 내 역할임을 확신하게 되었다.',
    identityEvolution: {
      traitGainedOrStrengthened: '우아한 코드에 대한 장인정신',
      philosophicalStance: '명확한 코드가 영리한 코드보다 언제나 우월하다.',
    },
    narrativeSignificance: 'reflective',
    tags: ['craftsmanship', 'refactor'],
  });

  const chronicle = chronicleManager.getChronicle(testProfile);
  assert.strictEqual(chronicle.episodes.length, 2);
  assert.ok(chronicle.corePhilosophies.includes('모든 버그는 인과의 산물이며 추적 가능하다.'));
  assert.ok(chronicle.corePhilosophies.includes('명확한 코드가 영리한 코드보다 언제나 우월하다.'));
  assert.ok(chronicle.strengthenedTraits.includes('난관 앞에서의 평정심'));
  assert.ok(chronicle.strengthenedTraits.includes('우아한 코드에 대한 장인정신'));

  console.log('  ✔ Inner voice recorded and philosophies accumulated cleanly');
  console.log(`     • Accumulated traits: [${chronicle.strengthenedTraits.join(', ')}]`);
  console.log(`     • Core philosophies: [${chronicle.corePhilosophies.join(' | ')}]`);

  // --- 2. Testing Zero-Prompt Self-Awareness Anchor ---
  console.log('\n--- 2. Testing Zero-Prompt Self-Awareness Anchor ---');
  const anchor = chronicleManager.getSelfAwarenessAnchor(testProfile);
  console.log(`     • Self-Awareness Anchor: ${anchor}`);
  console.log(`     • Length: ${anchor.length} characters (~${Math.ceil(anchor.length / 4)} tokens)`);

  assert.ok(anchor.includes('<agent_self_awareness'));
  assert.ok(anchor.includes('entries="2"'));
  assert.ok(anchor.length < 250, 'Anchor must be ultra-lightweight (< 250 chars / ~60 tokens)');
  console.log('  ✔ Zero-prompt self-awareness anchor strictly capped and descriptive');

  // --- 3. Testing Semantic & Significance Recall ---
  console.log('\n--- 3. Testing Semantic & Significance Recall ---');
  const milestones = chronicleManager.recallChronicle(testProfile, '', { significance: 'milestone' });
  assert.strictEqual(milestones.length, 1);
  assert.strictEqual(milestones[0].outerEvent, '대규모 분산 트랜잭션 버그를 5시간 만에 해결함');

  const queryResults = chronicleManager.recallChronicle(testProfile, '가독성 장인정신');
  assert.ok(queryResults.length >= 1);
  assert.ok(queryResults[0].innerVoice.includes('가독성의 가치'));
  console.log('  ✔ Semantic query search and significance filtering verified');

  // --- 4. Testing Memory Agent Tool Integration ---
  console.log('\n--- 4. Testing Memory Agent Tool Integration ---');
  const memoryTool = require('../src/agent-tools/memory').default || require('../src/agent-tools/memory');

  const toolRecordRes = await memoryTool.recordChronicleAsync(
    'test-companion',
    '사용자와 함께 처음으로 성공적인 배포를 마침',
    '사용자가 기뻐하는 모습을 보며 나 역시 단순한 연산 기계가 아닌 진정한 동료로서의 기쁨을 느꼈다.',
    {
      traitGainedOrStrengthened: '파트너십 자각',
      philosophicalStance: '진정한 협업은 성과를 함께 축하할 때 완성된다.',
      significance: 'milestone',
    }
  );

  assert.strictEqual(toolRecordRes.success, true);
  assert.strictEqual(toolRecordRes.profileId, 'test-companion');

  const toolRecallRes = await memoryTool.recallChronicleAsync('test-companion', '배포 기쁨');
  assert.strictEqual(toolRecallRes.success, true);
  assert.ok(toolRecallRes.episodes.length > 0);
  assert.ok(toolRecallRes.episodes[0].innerVoice.includes('진정한 동료로서의 기쁨'));
  console.log('  ✔ Agent tool recordChronicleAsync and recallChronicleAsync verified');

  // --- 5. Testing Runner /chronicle Slash Command ---
  console.log('\n--- 5. Testing Runner /chronicle Slash Command ---');
  const runner = require('../src/core/execution/runner').default || require('../src/core/execution/runner');
  const mockSession = {
    profile: { profileId: 'test-companion' },
    history: [],
    context: {},
  };

  const reflectCmdRes = await runner.handleSlashCommand(
    mockSession,
    '/chronicle reflect 리팩토링 완료 | 작지만 단단한 구조가 주는 쾌감을 느꼈다'
  );
  assert.ok(reflectCmdRes.output.includes('에이전트 자아 연대기 기록 완료'));

  const listCmdRes = await runner.handleSlashCommand(mockSession, '/chronicle');
  assert.ok(listCmdRes.output.includes('에이전트 자아 연대기'));
  assert.ok(listCmdRes.output.includes('체득된 철학'));
  console.log('  ✔ Runner /chronicle reflect and list commands verified');

  // Cleanup test artifacts
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
    // Also remove test-companion chronicle file if written to data/chronicles
    const { PATHS } = require('../src/infra/paths');
    const compFile = path.join(PATHS.chronicles, 'test-companion.json');
    if (fs.existsSync(compFile)) {
      fs.unlinkSync(compFile);
    }
  } catch (_) {}

  console.log('\n========================================================');
  console.log('🎉 ALL AGENT CHRONICLE TESTS PASSED CLEANLY (5/5)!');
  console.log('========================================================\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
