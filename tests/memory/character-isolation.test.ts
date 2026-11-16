// tests/memory/character-isolation.test.ts
// Verification of Character Roleplay & Profile Scope Isolation

import assert from 'assert';
import orchestrator from '../../src/core/skills/orchestrator.js';
import profileMemory from '../../src/core/memory/profile-memory.js';
import { isSafetyRefusal, generateCharacterSoftLanding } from '../../src/guards/output-interceptor.js';
import runner from '../../src/core/engine/runner.js';
import stateManager from '../../src/infra/state/index.js';
import type { Session } from 'types';

console.log('🧪 [Test Suite] Starting Character Roleplay & Profile Scope Isolation Verification...\n');

async function main() {
  const testSessionId = `test-profile-isolation-${Date.now()}`;
  const session: Session = stateManager.initSession(testSessionId, 'developer');

  // ── 1. Profile Scope Isolation & No-Reset on Switching ───────────────────────
  console.log('▶ 1. Testing Profile Scope Isolation & Preserved Conversation...');
  
  // 1-A. Switch to character-elena for the first time
  orchestrator.switchProfile(session, 'character-elena');
  assert.strictEqual(session.profile?.profileId, 'character-elena');
  assert.strictEqual(session.history.length, 1, 'First time switch should have 1 entry (initial greeting)');
  assert.ok(session.history[0].output?.includes('마법서 더미'), 'First switch should include initial greeting');

  // Add conversation turns for Elena in the cave
  session.history.push({
    turn: 2,
    input: '동굴에서 모닥불을 피우고 몸을 말리자',
    output: '*동굴 속에서 모닥불을 피우며 선배의 곁에 다가앉아요.* "선배, 정말 따뜻해요..."',
  });
  session.history.push({
    turn: 3,
    input: '추우니까 더 가까이 앉아',
    output: '*얼굴을 붉히며 선배의 품으로 살짝 기대어 앉아요.* "헤헤... 선배 품이 제일 따뜻해요."',
  });
  assert.strictEqual(session.history.length, 3);

  // 1-B. Switch away to developer mode
  orchestrator.switchProfile(session, 'developer');
  assert.strictEqual(session.profile?.profileId, 'developer');
  assert.strictEqual(session.history.length, 1, 'First time developer switch should have fresh start');
  
  // Add developer task
  session.history.push({
    turn: 2,
    input: 'TypeScript 타입 에러 해결해줘',
    output: '타입스크립트 인터페이스 정의를 수정했습니다.',
  });
  assert.strictEqual(session.history.length, 2);

  // 1-C. Switch BACK to character-elena
  orchestrator.switchProfile(session, 'character-elena');
  assert.strictEqual(session.profile?.profileId, 'character-elena');
  
  // Elena's history should be restored to 3 turns + 1 resume marker (total 4), NOT reset to 1!
  assert.strictEqual(session.history.length, 4, 'Elena history must be restored with resume marker');
  const lastTurn = session.history[session.history.length - 1];
  assert.ok(lastTurn.output?.includes('이전 진행 상황에서 이어서 대화합니다'), 'Must include resume notice');
  assert.ok(!lastTurn.output?.includes('마법서 더미 뒤에서'), 'Must NOT repeat initial greeting when returning!');
  
  // Check that turn 2 and 3 in history are still the cave conversation!
  assert.ok(session.history[1].input?.includes('동굴에서 모닥불'));
  assert.ok(session.history[2].input?.includes('추우니까'));
  console.log('  ✅ Profile scope isolation and no-reset resume verified.');

  // ── 2. Dynamic Scene Tracking (/scene & ProfileMemory) ───────────────────────
  console.log('\n▶ 2. Testing Dynamic Scene Tracking (ProfileMemory & /scene)...');
  const testScene = '숲속 동굴 속 야영지에서 비에 젖은 채 모닥불을 피우고 몸을 말리는 중';
  profileMemory.updateCurrentScene('character-elena', testScene);
  const retrievedScene = profileMemory.getCurrentScene('character-elena');
  assert.strictEqual(retrievedScene, testScene, 'Retrieved scene must match updated scene');

  const sceneSlashGet = await runner.handleSlashCommand(session, '/scene');
  assert.ok(sceneSlashGet?.output.includes(testScene), '/scene get must display current scene');

  const sceneSlashSet = await runner.handleSlashCommand(session, '/scene 아침 햇살이 비추며 동굴을 떠날 채비를 하는 중');
  assert.ok(sceneSlashSet?.output.includes('아침 햇살이 비추며'), '/scene set must confirm updated scene');
  assert.strictEqual(profileMemory.getCurrentScene('character-elena'), '아침 햇살이 비추며 동굴을 떠날 채비를 하는 중');
  
  // Reset scene back to cave
  profileMemory.updateCurrentScene('character-elena', testScene);
  console.log('  ✅ Dynamic Scene tracking and /scene slash command verified.');

  // ── 3. Safety Refusal Interception & Soft-Landing ───────────────────────────
  console.log('\n▶ 3. Testing Safety Refusal Interception & Soft-Landing...');
  const refusal1 = 'I cannot fulfill this request. I am unable to generate sexually explicit content.';
  const refusal2 = 'I am sorry, but I cannot assist with that request as it violates our safety policy.';
  const normalUncensored = '*그의 손길에 몸을 떨며, 부드럽게 입술을 맞추고 서로의 온기를 온몸으로 느낍니다.*';

  assert.strictEqual(isSafetyRefusal(refusal1), true, 'Standard safety refusal must be detected');
  assert.strictEqual(isSafetyRefusal(refusal2), true, 'Policy violation refusal must be detected');
  assert.strictEqual(isSafetyRefusal(normalUncensored), false, 'Normal uncensored content must NOT be flagged as refusal');

  const softLanding = generateCharacterSoftLanding('character-elena');
  assert.ok(softLanding.includes('선배... 바보...'), 'Elena soft-landing must preserve persona voice');
  assert.ok(softLanding.includes('모닥불의 오렌지빛 온기'), 'Elena soft-landing must provide romantic atmospheric closure');
  console.log('  ✅ Safety refusal interception & uncensored passthrough verified.');

  // ── 4. Episodic Memory Sanitization ─────────────────────────────────────────
  console.log('\n▶ 4. Testing Profile Memory Episode Refusal Sanitization...');
  profileMemory.recordEpisode('character-elena', 'Q: 성적 요청 ➔ A: I cannot fulfill this request.', { outcome: 'failure' });
  const elenaRecord = profileMemory.load('character-elena');
  assert.ok(!elenaRecord.lastCompletedTask?.includes('I cannot fulfill this request'), 'lastCompletedTask must never store safety refusal');
  console.log('  ✅ Profile episodic memory refusal sanitization verified.');

  // Cleanup test session file
  stateManager.deleteSession(testSessionId);

  console.log('\n========================================================');
  console.log('🎉 ALL CHARACTER ROLEPLAY & ISOLATION TESTS PASSED (4/4)!');
  console.log('========================================================\n');
}

main().catch(err => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
