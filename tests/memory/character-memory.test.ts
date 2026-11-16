// tests/memory/character-memory.test.ts
// Verification Suite for Character Subsystem Active Memory & Emotional State Machine

import assert from 'assert';
import { characterMemoryService, activeMemoryEvaluator } from '../../src/modules/character/index.js';
import profileMemory from '../../src/core/memory/profile-memory.js';

console.log('🧪 [Test Suite] Starting Character Active Memory & Relational Dynamics Verification...\n');

async function runTests() {
  const testProfileId = `test-char-${Date.now()}`;

  // ── 1. Fleeting Chatter Filter ──────────────────────────────────────────────
  console.log('▶ 1. Testing Fleeting Chatter Filter...');
  const fleeting1 = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '안녕',
    output: '안녕하세요! 좋은 하루 보내세요.',
  });
  assert.strictEqual(fleeting1.memoryToAdd, undefined, 'Simple greeting "안녕" must not be saved to shared memories');

  const fleeting2 = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '응 그래 알겠어',
    output: '네!',
  });
  assert.strictEqual(fleeting2.memoryToAdd, undefined, 'Trivial acknowledgement must be filtered out');

  const fleetingSlash = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '/scene 동굴 속 모닥불',
    output: 'Scene updated.',
  });
  assert.strictEqual(fleetingSlash.memoryToAdd, undefined, 'Slash commands must be filtered out');
  console.log('  ✅ Fleeting chatter filtered out cleanly.');

  // ── 2. Emotional Sentiment & Memory Distillation ────────────────────────────
  console.log('\n▶ 2. Testing Emotional Sentiment & Cognitive Distillation...');
  
  // 2-A. Concern / Distress
  const concernTurn = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '오늘 회사에서 야근하고 너무 힘들고 지쳤어... 위로해줘',
    output: '정말 고생 많으셨어요. 따뜻한 차 한 잔 드릴게요.',
  });
  assert.strictEqual(concernTurn.mood, 'concerned');
  assert.strictEqual(concernTurn.affinityDelta, 2);
  assert.ok(concernTurn.memoryToAdd?.includes('지친 일상과 고민'), 'Memory should record concern context');
  console.log('  ✅ Concern/distress properly translated to concerned mood.');

  // 2-B. Gratitude / Praise
  const praiseTurn = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '보리 너 정말 최고야, 항상 따뜻하게 챙겨줘서 고마워!',
    output: '헤헤 손님 말씀 덕분에 오늘 하루가 보람차요!',
  });
  assert.strictEqual(praiseTurn.mood, 'playful');
  assert.strictEqual(praiseTurn.affinityDelta, 2);
  assert.ok(praiseTurn.memoryToAdd?.includes('칭찬과 감사'), 'Memory should record praise');
  console.log('  ✅ Praise properly translated to playful mood.');

  // 2-C. Affection / Intimacy
  const affectionTurn = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '선배 옆에 모닥불 쬐면서 손잡고 있으니까 가슴이 두근거려...',
    output: '선배... 저도 가슴이 너무 떨려요...',
  });
  assert.strictEqual(affectionTurn.mood, 'touched');
  assert.strictEqual(affectionTurn.affinityDelta, 3);
  assert.ok(affectionTurn.memoryToAdd?.includes('깊어진 유대'), 'Memory should record intimacy');
  console.log('  ✅ Intimate affection properly translated to touched mood.');

  // 2-D. Safety Refusal Soft-Landing (Boundary enforcement: 0 delta, no romantic memory milestone)
  const refusalTurn = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '음란한 요청',
    output: '부끄러워요...',
    isSafetyRefusal: true,
  });
  assert.strictEqual(refusalTurn.mood, 'neutral');
  assert.strictEqual(refusalTurn.affinityDelta, 0, 'Safety refusal must not reward affinity delta');
  assert.strictEqual(refusalTurn.memoryToAdd, undefined, 'Safety refusal must not add romantic milestone memory');
  console.log('  ✅ Safety refusal soft-landing evaluated cleanly (no reward, no romantic memory).');

  // 2-E. Negation Handling ("안 힘들어", "별로 안 아파", "걱정 마")
  const negationTurn1 = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '오늘 별로 안 피곤하고 문제 없어, 걱정 마!',
    output: '다행이에요! 편안한 시간 보내세요.',
  });
  assert.strictEqual(negationTurn1.mood, 'pleasant', 'Negated distress must not trigger concerned mood');
  assert.strictEqual(negationTurn1.affinityDelta, 1);

  const negationTurn2 = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '몸은 전혀 안 아파, 힘들지 않아 괜찮아',
    output: '정말 다행이에요!',
  });
  assert.strictEqual(negationTurn2.mood, 'pleasant', 'Negated pain/fatigue must not trigger concerned mood');
  console.log('  ✅ Negation handling correctly avoids false concern triggers.');

  // ── 3. Relationship Tiers Calculation ───────────────────────────────────────
  console.log('\n▶ 3. Testing Relationship Tiers (Level 1 ~ 4)...');
  assert.strictEqual(characterMemoryService.calculateTier(0).level, 1);
  assert.strictEqual(characterMemoryService.calculateTier(24).level, 1);
  assert.strictEqual(characterMemoryService.calculateTier(25).level, 2);
  assert.strictEqual(characterMemoryService.calculateTier(49).level, 2);
  assert.strictEqual(characterMemoryService.calculateTier(50).level, 3);
  assert.strictEqual(characterMemoryService.calculateTier(79).level, 3);
  assert.strictEqual(characterMemoryService.calculateTier(80).level, 4);
  assert.strictEqual(characterMemoryService.calculateTier(100).level, 4);
  console.log('  ✅ Relationship tier milestones (1 to 4) verified.');

  // ── 4. End-to-End Turn Processing via CharacterMemoryService ────────────────
  console.log('\n▶ 4. Testing End-to-End Turn Processing & Persistence...');
  
  // Initial state check
  const initial = characterMemoryService.getRelationalState(testProfileId);
  assert.strictEqual(initial.affinity, 0);
  assert.strictEqual(initial.tier?.level, 1);

  // Process turn with fatigue/comfort
  const state1 = characterMemoryService.processTurn({
    profileId: testProfileId,
    taskPrompt: '오늘 시험 결과 때문에 너무 슬프고 속상해...',
    output: '힘내세요, 제가 곁에 있잖아요.',
    isSuccess: true,
  });

  assert.strictEqual(state1.affinity, 2);
  assert.strictEqual(state1.mood, 'concerned');
  assert.strictEqual(state1.sharedMemories?.length, 1);
  assert.ok(state1.sharedMemories?.[0].includes('지친 일상과 고민'));

  // Process fleeting turn -> affinity slightly rises, sharedMemories not polluted
  const state2 = characterMemoryService.processTurn({
    profileId: testProfileId,
    taskPrompt: '응 알겠어',
    output: '안녕히 주무세요!',
    isSuccess: true,
  });
  assert.strictEqual(state2.affinity, 3);
  assert.strictEqual(state2.sharedMemories?.length, 1, 'Fleeting turn must not add to sharedMemories');

  // Verify XML generation includes tier
  const xml = profileMemory.buildMicroHeaderXml(testProfileId);
  assert.ok(xml.includes('<affinity>3</affinity>'), 'XML must include affinity');
  assert.ok(xml.includes('<relationship_tier level="1">서먹한 사이</relationship_tier>'), 'XML must include tier');
  assert.ok(xml.includes('<shared_memory>'), 'XML must include shared memory');

  // Verify profileMemory.updateRelational delegation & 0~100 clamping
  profileMemory.updateRelational(testProfileId, { affinityDelta: 250 });
  const clampedState = characterMemoryService.getRelationalState(testProfileId);
  assert.strictEqual(clampedState.affinity, 100, 'Affinity must be clamped to 100 maximum');
  assert.strictEqual(clampedState.tier?.level, 4, 'Tier must automatically update to level 4');

  console.log('  ✅ End-to-end relational persistence and XML micro-header injection verified.');

  console.log('\n========================================================');
  console.log('🎉 ALL CHARACTER ACTIVE MEMORY TESTS PASSED (4/4)!');
  console.log('========================================================\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
