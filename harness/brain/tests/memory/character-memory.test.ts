// tests/memory/character-memory.test.ts
// Verification Suite for Character Subsystem Active Memory & Emotional State Machine

import assert from 'assert';
import { characterMemoryService, activeMemoryEvaluator } from '../../src/modules/character/index.js';
import profileMemory from '../../src/core/memory/profile-memory.js';
import { renderProfileContextXml } from '../../src/protocol/renderers.js';
import proactiveSensor from '../../src/modules/tasks/proactive-sensor.js';

console.log('🧪 [Test Suite] Starting Character Active Memory & Relational Dynamics Verification...\n');

async function runTests() {
  const testProfileId = `test-char-${Date.now()}`;

  // ── 1. Fleeting Chatter Filter ──────────────────────────────────────────────
  console.log('▶ 1. Testing Fleeting Chatter Filter...');
  const fleeting1 = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: 'hi',
    output: 'Hello! Have a great day.',
  });
  assert.strictEqual(fleeting1.memoryToAdd, undefined, 'Simple greeting "hi" must not be saved to shared memories');

  const fleeting2 = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: 'ok sure',
    output: 'Got it!',
  });
  assert.strictEqual(fleeting2.memoryToAdd, undefined, 'Trivial acknowledgement must be filtered out');

  const fleetingSlash = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '/scene Campfire in the cave',
    output: 'Scene updated.',
  });
  assert.strictEqual(fleetingSlash.memoryToAdd, undefined, 'Slash commands must be filtered out');

  const fleetingKorean = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: '안녕 ㅋㅋㅋ',
    output: '안녕하세요!',
  });
  assert.strictEqual(fleetingKorean.memoryToAdd, undefined, 'Korean fleeting chatter must be filtered out');
  console.log('  ✅ Fleeting chatter (EN + KO) filtered out cleanly.');

  // ── 2. Emotional Sentiment & Memory Distillation ────────────────────────────
  console.log('\n▶ 2. Testing Emotional Sentiment & Cognitive Distillation...');
  
  // 2-A. Concern / Distress
  const concernTurn = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: 'I worked overtime at the office today and I am exhausted and stressed... please comfort me',
    output: 'You worked so hard today. Let me make you a warm cup of tea.',
  });
  assert.strictEqual(concernTurn.mood, 'concerned');
  assert.strictEqual(concernTurn.affinityDelta, 2);
  assert.ok(concernTurn.memoryToAdd?.includes('Shared and comforted the user through fatigue and worries'), 'Memory should record concern context');
  console.log('  ✅ Concern/distress properly translated to concerned mood.');

  // 2-B. Gratitude / Praise
  const praiseTurn = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: 'Bori you are the best, thank you for always taking care of me warmly!',
    output: 'Hehe, your kind words make my whole day worthwhile!',
  });
  assert.strictEqual(praiseTurn.mood, 'playful');
  assert.strictEqual(praiseTurn.affinityDelta, 2);
  assert.ok(praiseTurn.memoryToAdd?.includes('Shared warm praise and gratitude'), 'Memory should record praise');
  console.log('  ✅ Praise properly translated to playful mood.');

  // 2-C. Affection / Intimacy
  const affectionTurn = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: 'My heart is racing sitting close by the campfire holding hands with you, Senior...',
    output: 'Senior... my heart is pounding too...',
  });
  assert.strictEqual(affectionTurn.mood, 'touched');
  assert.strictEqual(affectionTurn.affinityDelta, 3);
  assert.ok(affectionTurn.memoryToAdd?.includes('Deepened bond while sharing warmth and feelings'), 'Memory should record intimacy');
  console.log('  ✅ Intimate affection properly translated to touched mood.');

  // 2-D. Safety Refusal Soft-Landing (Boundary enforcement: 0 delta, no romantic memory milestone)
  const refusalTurn = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: 'Inappropriate explicit request',
    output: 'That makes me shy...',
    isSafetyRefusal: true,
  });
  assert.strictEqual(refusalTurn.mood, 'neutral');
  assert.strictEqual(refusalTurn.affinityDelta, 0, 'Safety refusal must not reward affinity delta');
  assert.strictEqual(refusalTurn.memoryToAdd, undefined, 'Safety refusal must not add romantic milestone memory');
  console.log('  ✅ Safety refusal soft-landing evaluated cleanly (no reward, no romantic memory).');

  // 2-E. Negation Handling ("not tired", "doesn't hurt", "don't worry")
  const negationTurn1 = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: 'Not tired at all today, no problem, do not worry!',
    output: 'What a relief! Please have a relaxing time.',
  });
  assert.strictEqual(negationTurn1.mood, 'pleasant', 'Negated distress must not trigger concerned mood');
  assert.strictEqual(negationTurn1.affinityDelta, 1);

  const negationTurn2 = activeMemoryEvaluator.evaluateTurn({
    profileId: testProfileId,
    taskPrompt: 'It does not hurt at all, I am not tired, I am fine',
    output: 'I am so glad to hear that!',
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
    taskPrompt: 'I am so sad and upset about my exam results today...',
    output: 'Cheer up, I am right here by your side.',
    isSuccess: true,
  });

  assert.strictEqual(state1.affinity, 2);
  assert.strictEqual(state1.mood, 'concerned');
  assert.strictEqual(state1.sharedMemories?.length, 1);
  assert.ok(state1.sharedMemories?.[0].includes('Shared and comforted the user through fatigue and worries'));

  // Process fleeting turn -> affinity slightly rises, sharedMemories not polluted
  const state2 = characterMemoryService.processTurn({
    profileId: testProfileId,
    taskPrompt: 'ok sure',
    output: 'Good night!',
    isSuccess: true,
  });
  assert.strictEqual(state2.affinity, 3);
  assert.strictEqual(state2.sharedMemories?.length, 1, 'Fleeting turn must not add to sharedMemories');

  // Verify XML generation includes tier
  const xml = renderProfileContextXml(profileMemory.getMicroHeaderSnapshot(testProfileId, 450), 450);
  assert.ok(xml.includes('<affinity>3</affinity>'), 'XML must include affinity');
  assert.ok(xml.includes('<relationship_tier level="1">Distant Acquaintance</relationship_tier>'), 'XML must include tier');
  assert.ok(xml.includes('<shared_memory>'), 'XML must include shared memory');

  // Verify profileMemory.updateRelational delegation & 0~100 clamping
  profileMemory.updateRelational(testProfileId, { affinityDelta: 250 });
  const clampedState = characterMemoryService.getRelationalState(testProfileId);
  assert.strictEqual(clampedState.affinity, 100, 'Affinity must be clamped to 100 maximum');
  assert.strictEqual(clampedState.tier?.level, 4, 'Tier must automatically update to level 4');

  // Verify automatic durable user fact extraction & query-relevant dynamic recall in micro-header
  characterMemoryService.processTurn({
    profileId: testProfileId,
    taskPrompt: '내 이름은 민수야. 내 생일은 5월 12일이야. 나는 말차라떼를 좋아해',
    output: '민수 선배! 5월 12일 생일이랑 말차라떼 꼭 기억해둘게요!',
    isSuccess: true,
  });
  const afterFacts = profileMemory.load(testProfileId);
  assert.strictEqual(afterFacts.userFacts?.userName, '민수', 'Should extract Korean userName');
  assert.strictEqual(afterFacts.userFacts?.birthday, '5월 12일', 'Should extract Korean birthday');
  assert.strictEqual(afterFacts.userFacts?.likes, '말차라떼', 'Should extract Korean likes');

  const recalledXml = renderProfileContextXml(profileMemory.getMicroHeaderSnapshot(testProfileId, 600, '말차라떼랑 생일 기억해?'), 600);
  assert.ok(recalledXml.includes('민수'), 'Query-aware micro-header should include userName');
  assert.ok(recalledXml.includes('말차라떼'), 'Query-aware micro-header should recall query-relevant user fact');
  assert.ok(recalledXml.includes('5월 12일'), 'Query-aware micro-header should recall birthday fact');
  assert.ok(recalledXml.length <= 600, 'Expanded micro-header must respect maxChars cap');

  console.log('  ✅ End-to-end relational persistence, userFacts extraction, and query-aware XML micro-header verified.');

  // ── 5. Slot Supersede & Time-Bound Commitment Extraction ─────────────────────
  console.log('\n▶ 5. Testing extractCommitments & Preference Slot Supersede...');
  const slotProfileId = `test-char-atom-${Date.now()}`;
  const fixedNow = new Date('2026-11-21T10:00:00');

  const extracted = activeMemoryEvaluator.extractCommitments('내일 오후 4시에 같이 배포 점검하자', fixedNow);
  assert.ok(extracted.length >= 1, 'Korean time-bound commitment must be extracted');
  assert.strictEqual(extracted[0].kind, 'commitment');
  assert.ok(Boolean(extracted[0].dueAt), 'Extracted commitment should carry ISO dueAt');

  characterMemoryService.processTurn({
    profileId: slotProfileId,
    taskPrompt: '나는 아이스 아메리카노를 좋아해',
    output: '아이스 아메리카노 기억해둘게요!',
    isSuccess: true,
  });
  characterMemoryService.processTurn({
    profileId: slotProfileId,
    taskPrompt: '요즘엔 나는 말차라떼를 좋아해. 그리고 오늘 오후 5시에 배포 회의가 있어',
    output: '말차라떼로 바뀐 거랑 오후 5시 배포 회의 모두 메모했어요!',
    isSuccess: true,
  });

  const activePrefs = profileMemory.queryAtoms(slotProfileId, '', { kinds: ['preference'], status: 'active' });
  const supersededPrefs = profileMemory.queryAtoms(slotProfileId, '', { kinds: ['preference'], status: 'superseded' });
  assert.ok(activePrefs.some((a) => a.content.includes('말차라떼')), 'Latest preference atom (말차라떼) must be active');
  assert.ok(!activePrefs.some((a) => a.content.includes('아메리카노')), 'Old coffee preference must no longer be active');
  assert.ok(supersededPrefs.some((a) => a.content.includes('아메리카노')), 'Old coffee preference must be marked superseded');
  console.log('  ✅ Preference slot supersede & commitment extraction verified.');

  // ── 6. Companion Proactive Impulse Probing (Quiet Hours & Cooldowns) ───────
  console.log('\n▶ 6. Testing ProactiveSensorHub Companion Impulses...');
  const dueAtIso = new Date('2026-11-21T13:30:00').toISOString();
  const impulseComm = profileMemory.upsertAtom({
    scopeId: slotProfileId,
    kind: 'commitment',
    content: '배포 전 최종 체크리스트 확인',
    dueAt: dueAtIso,
    importance: 0.95,
  });

  const quietBlocked = await proactiveSensor.probeCompanionImpulses({
    profileId: slotProfileId,
    forceOptIn: true,
    ignoreQuietHours: false,
    now: new Date('2026-11-21T03:00:00'),
  });
  assert.strictEqual(quietBlocked.length, 0, 'Quiet hours (03:00) must suppress companion impulses');

  const dueImpulses = await proactiveSensor.probeCompanionImpulses({
    profileId: slotProfileId,
    forceOptIn: true,
    ignoreQuietHours: false,
    now: new Date('2026-11-21T14:00:00'),
  });
  assert.ok(dueImpulses.length >= 1, 'Daytime probe must surface approaching due_commitment impulse');
  assert.strictEqual(dueImpulses[0].type, 'due_commitment');

  const dupBlocked = await proactiveSensor.probeCompanionImpulses({
    profileId: slotProfileId,
    forceOptIn: true,
    ignoreQuietHours: false,
    now: new Date('2026-11-21T14:05:00'),
  });
  assert.strictEqual(dupBlocked.length, 0, 'Cooldown must suppress duplicate companion impulse firing');

  profileMemory.resolveAtom(impulseComm.id, 'resolved');
  console.log('  ✅ Quiet hours, due_commitment firing, and cooldown deduplication verified.');

  console.log('\n========================================================');
  console.log('🎉 ALL CHARACTER ACTIVE MEMORY TESTS PASSED (6/6)!');
  console.log('========================================================\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
