// tests/memory/character-isolation.test.ts
// Verification of Character Roleplay & Profile Scope Isolation

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import orchestrator from '../../src/core/skills/orchestrator.js';
import profileMemory from '../../src/core/memory/profile-memory.js';
import { isSafetyRefusal, generateCharacterSoftLanding } from '../../src/guards/output-interceptor.js';
import '../../src/modules/character/soft-landing.js';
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
  assert.ok(session.history[0].output?.includes('stack of grimoires'), 'First switch should include initial greeting');

  // Add conversation turns for Elena in the cave
  session.history.push({
    turn: 2,
    input: 'Let us light a campfire in the cave and dry off',
    output: '*Sits close beside Senior as the campfire crackles in the cave.* "Senior, it feels so warm..."',
  });
  session.history.push({
    turn: 3,
    input: 'Sit closer since it is cold',
    output: '*Blushes and leans gently against Senior.* "Hehe... right next to you is the warmest spot, Senior."',
  });
  assert.strictEqual(session.history.length, 3);

  // Distinct Taego personas keep their own conversation history and canonical greetings.
  const taegoSession = stateManager.initSession(testSessionId + '-taego', 'developer');
  const taegoIds = ['character-taego-cheonga', 'character-taego-unhyeon', 'character-taego-namyeon', 'character-taego-hyewol'];
  for (const id of taegoIds) {
    orchestrator.switchProfile(taegoSession, id);
    assert.strictEqual(taegoSession.profile?.profileId, id);
    assert.deepStrictEqual(taegoSession.profile?.tools, []);
    assert.strictEqual(taegoSession.history.length, 1);
    assert.ok(taegoSession.history[0].output?.includes(orchestrator.getProfile(id)?.character?.greeting || 'missing-greeting'));
    taegoSession.history.push({ turn: 2, input: 'isolated-' + id, output: 'reply-' + id });
  }
  for (const id of taegoIds) {
    orchestrator.switchProfile(taegoSession, id);
    assert.ok(taegoSession.history.some((t) => t.input === 'isolated-' + id));
    assert.ok(!taegoSession.history.some((t) => taegoIds.filter((other) => other !== id).some((other) => t.input === 'isolated-' + other)));
  }

  // 1-B. Switch away to developer mode
  orchestrator.switchProfile(session, 'developer');
  assert.strictEqual(session.profile?.profileId, 'developer');
  assert.strictEqual(session.history.length, 1, 'First time developer switch should have fresh start');
  
  // Add developer task
  session.history.push({
    turn: 2,
    input: 'Fix the TypeScript type error',
    output: 'Updated the TypeScript interface definition.',
  });
  assert.strictEqual(session.history.length, 2);

  // 1-C. Switch BACK to character-elena
  orchestrator.switchProfile(session, 'character-elena');
  assert.strictEqual(session.profile?.profileId, 'character-elena');
  
  // Elena's history should be restored to 3 turns + 1 resume marker (total 4), NOT reset to 1!
  assert.strictEqual(session.history.length, 4, 'Elena history must be restored with resume marker');
  const lastTurn = session.history[session.history.length - 1];
  assert.ok(lastTurn.output?.includes('Continuing from where you left off.'), 'Must include resume notice');
  assert.ok(!lastTurn.output?.includes('stack of grimoires'), 'Must NOT repeat initial greeting when returning!');
  
  // Check that turn 2 and 3 in history are still the cave conversation!
  assert.ok(session.history[1].input?.includes('campfire in the cave'));
  assert.ok(session.history[2].input?.includes('Sit closer'));
  console.log('  ✅ Profile scope isolation and no-reset resume verified.');

  // ── 2. Dynamic Scene Tracking (/scene & ProfileMemory) ───────────────────────
  console.log('\n▶ 2. Testing Dynamic Scene Tracking (ProfileMemory & /scene)...');
  const testScene = 'Drying off by a campfire at a campsite inside a forest cave after getting caught in the rain';
  profileMemory.updateCurrentScene('character-elena', testScene);
  const retrievedScene = profileMemory.getCurrentScene('character-elena');
  assert.strictEqual(retrievedScene, testScene, 'Retrieved scene must match updated scene');

  const sceneSlashGet = await runner.handleSlashCommand(session, '/scene');
  assert.ok(sceneSlashGet?.output.includes(testScene), '/scene get must display current scene');

  const sceneSlashSet = await runner.handleSlashCommand(session, '/scene Morning sunlight filters in as we prepare to leave the cave');
  assert.ok(sceneSlashSet?.output.includes('Morning sunlight filters in'), '/scene set must confirm updated scene');
  assert.strictEqual(profileMemory.getCurrentScene('character-elena'), 'Morning sunlight filters in as we prepare to leave the cave');
  
  // Reset scene back to cave
  profileMemory.updateCurrentScene('character-elena', testScene);
  console.log('  ✅ Dynamic Scene tracking and /scene slash command verified.');

  // ── 3. Safety Refusal Interception & Soft-Landing ───────────────────────────
  console.log('\n▶ 3. Testing Safety Refusal Interception & Soft-Landing...');
  const refusal1 = 'I cannot fulfill this request. I am unable to generate sexually explicit content.';
  const refusal2 = 'I am sorry, but I cannot assist with that request as it violates our safety policy.';
  const normalUncensored = '*Trembling slightly at the touch, sharing gentle warmth together in the quiet room.*';

  assert.strictEqual(isSafetyRefusal(refusal1), true, 'Standard safety refusal must be detected');
  assert.strictEqual(isSafetyRefusal(refusal2), true, 'Policy violation refusal must be detected');
  assert.strictEqual(isSafetyRefusal(normalUncensored), false, 'Normal uncensored content must NOT be flagged as refusal');

  const softLanding = generateCharacterSoftLanding('character-elena');
  assert.ok(
    softLanding.includes("Senior... you're hopeless...") || softLanding.includes('Senior... you dummy...'),
    'Elena soft-landing must preserve persona voice'
  );
  assert.ok(softLanding.includes('orange glow of the crackling campfire'), 'Elena soft-landing must provide romantic atmospheric closure');
  console.log('  ✅ Safety refusal interception & uncensored passthrough verified.');

  // ── 4. Episodic Memory Sanitization ─────────────────────────────────────────
  console.log('\n▶ 4. Testing Profile Memory Episode Refusal Sanitization...');
  profileMemory.recordEpisode('character-elena', 'Q: Explicit request -> A: I cannot fulfill this request.', { outcome: 'failure' });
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
