// tests/memory/phase-a-companion.test.ts
// Hermetic Verification Suite for Phase A Companion & Continuity Architecture:
// A1: Pre-Turn Adaptive Memory Router (FTS5 + Vector RRF) + Pull-First preservation
// A2: Cognitive Post-Turn Extractor v2 (ISO dueAt, auto-resolution, writeScope, mood)
// A3: Persona Proactive Synthesizer + Unanswered Backoff Gate + Timeline Echo
// A4: Unified Cross-Channel User Timeline Projection + CLI /memory timeline

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import runner from '../../src/core/engine/runner.js';
import orchestrator from '../../src/core/skills/orchestrator.js';
import profileMemory from '../../src/core/memory/profile-memory.js';
import { setCustomEmbedder } from '../../src/core/memory/vector-index.js';
import unifiedTimeline from '../../src/core/memory/unified-timeline.js';
import preturnMemoryRouter from '../../src/core/memory/preturn-router.js';
import { runCognitiveExtractionAsync } from '../../src/modules/character/cognitive-extractor.js';
import { characterMemoryService } from '../../src/modules/character/character-memory.js';
import { evaluateInterruptionGate } from '../../src/modules/tasks/proactive-synthesizer.js';
import { ProactiveSensorHub } from '../../src/modules/tasks/proactive-sensor.js';
import { renderCrossChannelLinesXml, renderProfileContextXml } from '../../src/protocol/renderers.js';
import promptBook from '../../src/prompts/index.js';
import PATHS from '../../src/infra/paths.js';
import path from 'path';

async function runPhaseATests() {
  console.log('🧪 [Test Suite] Starting Phase A Companion & Continuity Architecture Tests...\n');

  const suffix = Date.now();
  const personaId = `character-phasea-${suffix}`;
  const writeScopeId = `scope-phasea-${suffix}`;
  const createdAtomIds: string[] = [];

  try {
    orchestrator.saveProfile({
      profileId: personaId,
      name: 'Seoyeon',
      baseProfileId: 'persona',
      category: 'persona',
      isConversational: true,
      instruction: 'You are Seoyeon, a warm café owner who remembers user routines thoughtfully.',
      tone: 'warm, gentle',
      memoryPolicy: {
        writeScope: writeScopeId,
        readScopes: [personaId, writeScopeId],
        enablePresence: true,
        enableConsolidation: true,
        enableProactive: true,
        enableAutoRecall: true,
        enableCrossChannelContinuity: true,
        proactive: {
          quietHours: { start: 2, end: 3 },
          minCooldownHours: 1,
          maxDailyPings: 5,
          maxUnansweredPings: 2,
          enableVoiceSynthesis: true,
        },
      },
    });

    // ── A1: Pre-Turn Adaptive Memory Router & Invariant Preservation ──────────
    console.log('▶ 1. Testing Pre-Turn Adaptive Memory Router (RRF) & Pull-First Invariant...');
    setCustomEmbedder(async (text: string) => {
      const lower = text.toLowerCase();
      if (lower.includes('coffee') || lower.includes('ethiopian') || lower.includes('drink') || lower.includes('brew')) {
        return [0.95, 0.05, 0.0];
      }
      if (lower.includes('sql') || lower.includes('database') || lower.includes('schema')) {
        return [0.05, 0.95, 0.0];
      }
      return [0.0, 0.0, 1.0];
    });

    const coffeeAtom = profileMemory.upsertAtom({
      scopeId: writeScopeId,
      kind: 'preference',
      slotKey: 'beverage.morning',
      content: 'Loves pour-over Ethiopian coffee beans',
      importance: 4,
    });
    createdAtomIds.push(coffeeAtom.id);
    await profileMemory.indexAtomEmbeddingAsync(coffeeAtom.id);

    const personaSession: any = {
      sessionId: `web-test-${suffix}`,
      profile: orchestrator.getProfile(personaId),
      context: { role: personaId, channel: 'web' },
      history: [],
    };

    // Note: query shares zero lexical words ("what warm drink should I brew?") yet retrieves Ethiopian coffee atom via dense vector!
    const bundle = await preturnMemoryRouter.prepareAsync(personaSession, 'what warm drink should I brew today?');
    assert.ok(bundle !== null, 'Persona profile must activate PreTurnMemoryRouter');
    assert.ok(
      bundle.atoms.some((a) => a.id === coffeeAtom.id),
      'Dense vector RRF should automatically recall coffee preference on synonymous query'
    );

    // Check PromptBook invariant: <system> identical across turns, recalled atom injected into <user_request> only
    personaSession.context._turnMemoryRecall = bundle.atoms;
    const p1 = promptBook.compose(personaId, '', [], 'what warm drink should I brew today?', { session: personaSession });
    assert.ok(
      p1.user.includes('Ethiopian coffee'),
      'Pre-turn recalled atom must appear in <profile_context> inside <user_request>'
    );

    const p2 = promptBook.compose(personaId, '', [], 'different prompt text', { session: { ...personaSession, context: { role: personaId } } });
    assert.strictEqual(p1.system, p2.system, 'Invariant 1: <system> must remain byte-stable regardless of recalled memory');

    // Coding developer profile must stay Pull-First unless explicitly opted in
    const devSession: any = {
      sessionId: `cli-dev-${suffix}`,
      profile: orchestrator.getProfile('developer'),
      context: { role: 'developer' },
      history: [],
    };
    const devBundle = await preturnMemoryRouter.prepareAsync(devSession, 'what warm drink should I brew today?');
    assert.strictEqual(devBundle, null, 'Invariant 3: default developer profile must remain Pull-First (null preturn bundle)');
    console.log('  ✅ Pre-turn semantic auto-recall & Pull-First/System invariants verified');

    // ── A2: Cognitive Post-Turn Extractor v2 ──────────────────────────────────
    console.log('\n▶ 2. Testing Cognitive Post-Turn Extractor v2 (ISO dueAt, writeScope, resolveCommitmentIds)...');
    const oldCommit = profileMemory.upsertAtom({
      scopeId: writeScopeId,
      kind: 'commitment',
      content: 'Finish architecture presentation slides',
      dueAt: new Date(Date.now() - 3600000).toISOString(),
      importance: 4,
    });
    createdAtomIds.push(oldCommit.id);

    const extractRes = await runCognitiveExtractionAsync(
      {
        profileId: personaId,
        taskPrompt: '아까 발표 무사히 끝냈어! 그리고 내일 오후 3시에 치과 예약 잡았어.',
        output: '수고 많으셨어요! 내일 치과 일정도 기억해 둘게요.',
      },
      {
        scopeId: writeScopeId,
        now: new Date('2026-11-22T12:00:00+09:00'),
        generateFn: async () =>
          JSON.stringify({
            atoms: [
              {
                kind: 'commitment',
                slotKey: 'schedule.dentist',
                content: 'Dentist appointment at 3pm',
                importance: 4,
                dueAt: '2026-11-23T15:00:00+09:00',
              },
            ],
            resolveCommitmentIds: [oldCommit.id],
            mood: 'excited',
          }),
      }
    );

    assert.strictEqual(extractRes.atomsUpserted, 1);
    assert.deepStrictEqual(extractRes.commitmentsResolved, [oldCommit.id]);
    assert.strictEqual(extractRes.moodUpdated, 'excited');

    const resolvedList = profileMemory.queryAtoms(writeScopeId, '', { status: 'resolved', limit: 20, touchRecall: false });
    assert.ok(resolvedList.some((a) => a.id === oldCommit.id), 'Completed commitment must be marked resolved');

    const newCommits = profileMemory.queryAtoms(writeScopeId, 'Dentist', { status: 'active', touchRecall: false });
    assert.strictEqual(newCommits.length, 1);
    assert.ok(newCommits[0].dueAt && !Number.isNaN(Date.parse(newCommits[0].dueAt)));
    createdAtomIds.push(newCommits[0].id);

    const relAfterExtract = profileMemory.load(personaId);
    assert.strictEqual(relAfterExtract.relational?.mood, 'excited');
    console.log('  ✅ Cognitive Extractor v2 verified');

    // ── A3: Persona Proactive Synthesizer, Backoff Gate & Timeline Echo ───────
    console.log('\n▶ 3. Testing Proactive Synthesizer, Unanswered Backoff Gate & Timeline Echo...');
    assert.strictEqual(evaluateInterruptionGate({ unansweredCount: 0, maxUnansweredPings: 2 }).allowed, true);
    assert.strictEqual(evaluateInterruptionGate({ unansweredCount: 2, maxUnansweredPings: 2 }).allowed, false);

    // Move dueAt to the past so probeCompanionImpulses triggers due_commitment
    const dueComm = profileMemory.upsertAtom({
      scopeId: writeScopeId,
      kind: 'commitment',
      content: 'Submit portfolio review',
      dueAt: '2026-11-22T09:00:00+09:00',
      importance: 5,
    });
    createdAtomIds.push(dueComm.id);

    const sensor = new ProactiveSensorHub();
    sensor.cooldownFile = path.join(PATHS.tasks, `phase_a_cooldown_${suffix}.json`);

    const synthImpulses = await sensor.probeCompanionImpulses({
      profileId: personaId,
      now: new Date('2026-11-22T14:00:00+09:00'),
      generateFn: async () => '오늘 포트폴리오 리뷰는 잘 마무리하셨나요?',
    });
    assert.strictEqual(synthImpulses.length, 1);
    assert.strictEqual(synthImpulses[0].synthesizedByLlm, true);
    assert.ok(synthImpulses[0].message.includes('[Seoyeon]') && synthImpulses[0].message.includes('포트폴리오'));

    const deliveredCount = await sensor.notifyCompanionImpulses(synthImpulses, 'local');
    assert.strictEqual(deliveredCount, 1);

    const recAfterPing1 = profileMemory.load(personaId);
    assert.strictEqual(recAfterPing1.relational?.unansweredProactiveCount, 1);

    // Simulate 2nd unanswered ping -> hits maxUnansweredPings: 2 threshold
    recAfterPing1.relational!.unansweredProactiveCount = 2;
    profileMemory.save(personaId, recAfterPing1);
    const stretchComm = profileMemory.upsertAtom({
      scopeId: writeScopeId,
      kind: 'commitment',
      content: 'Evening stretching reminder',
      dueAt: '2026-11-22T10:00:00+09:00',
      importance: 4,
    });
    createdAtomIds.push(stretchComm.id);

    sensor.cooldownFile = path.join(PATHS.tasks, `phase_a_cooldown_2_${suffix}.json`);
    const blockedImpulses = await sensor.probeCompanionImpulses({
      profileId: personaId,
      now: new Date('2026-11-22T15:00:00+09:00'),
      generateFn: async () => 'Should be gated by backoff',
    });
    assert.strictEqual(blockedImpulses.length, 0, 'Unanswered backoff gate must suppress ping once threshold is reached');

    // User replies -> resets unanswered counter
    characterMemoryService.resetUnansweredProactiveCount(personaId);
    assert.strictEqual(profileMemory.load(personaId).relational?.unansweredProactiveCount, 0);
    console.log('  ✅ Proactive synthesizer, backoff gate & reset verified');

    // ── A4: Cross-Channel Unified Timeline Projection ─────────────────────────
    console.log('\n▶ 4. Testing Cross-Channel Unified Timeline & XML Projection...');
    const nowMs = Date.now();
    unifiedTimeline.recordEvent({
      scopeId: writeScopeId,
      channel: 'web',
      sessionId: 'default-session',
      role: 'user',
      content: '웹에서 먼저 내일 서울 출장 일정을 정리해뒀어',
      createdAt: new Date(nowMs - 2 * 3600000).toISOString(),
    });
    unifiedTimeline.recordEvent({
      scopeId: writeScopeId,
      channel: 'telegram',
      sessionId: 'telegram-999',
      role: 'user',
      content: 'Same-session message that should not duplicate current Telegram history',
      createdAt: new Date(nowMs - 10 * 60000).toISOString(),
    });

    const tgSession: any = {
      sessionId: 'telegram-999',
      profile: orchestrator.getProfile(personaId),
      context: { role: personaId, gateway: { platform: 'telegram', targetId: '999' } },
      history: [],
    };
    const tgBundle = await preturnMemoryRouter.prepareAsync(tgSession, '서울 출장 준비물 뭐였지?', { nowMs });
    assert.ok(tgBundle !== null);
    const joinedContinuity = renderCrossChannelLinesXml(tgBundle.crossChannelEvents, 420).join('\n');
    assert.ok(joinedContinuity.includes('channel="web"'), 'Web event must project into Telegram turn');
    assert.ok(joinedContinuity.includes('channel="proactive"'), 'Proactive ping must project into Telegram turn');
    assert.ok(!joinedContinuity.includes('Same-session message'), 'Same-session non-proactive turn must be excluded');

    const headerXml = renderProfileContextXml(
      profileMemory.getMicroHeaderSnapshot(personaId, 950, '서울 출장', {
        readScopes: [personaId, writeScopeId],
        enablePresence: true,
        preloadedAtoms: tgBundle.atoms,
        crossChannelEvents: tgBundle.crossChannelEvents,
      }),
      950
    );
    assert.ok(headerXml.includes('<cross_channel_event channel="web"'));
    assert.ok(headerXml.trim().endsWith('</profile_context>'), 'XML trimming must preserve closing </profile_context> tag');
    console.log('  ✅ Cross-channel continuity projection & XML safety verified');

    // ── 5. CLI Commands (/memory policy & /memory timeline) ───────────────────
    console.log('\n▶ 5. Testing CLI /memory policy flags & /memory timeline...');
    const cliSession = await runner.initialize();
    runner.switchProfile(cliSession, personaId);
    const polShow = await runner.handleSlashCommand(cliSession, '/memory policy show');
    assert.ok(polShow && polShow.output?.includes('enableAutoRecall'));
    assert.ok(polShow && polShow.output?.includes('enableCrossChannelContinuity'));

    const tlRes = await runner.handleSlashCommand(cliSession, `/memory timeline ${personaId}`);
    assert.ok(tlRes && tlRes.output?.includes('Cross-Channel Continuity Timeline'));
    assert.ok(tlRes && tlRes.output?.includes('웹에서 먼저 내일 서울 출장'));
    console.log('  ✅ CLI /memory policy & /memory timeline verified');

    console.log('\n🎉 ALL PHASE A COMPANION & CONTINUITY TESTS PASSED CLEANLY!');
  } finally {
    setCustomEmbedder(null);
    for (const id of createdAtomIds) {
      try {
        profileMemory.deleteAtom(id);
      } catch (_) {}
    }
    try {
      unifiedTimeline.clearScope(writeScopeId);
    } catch (_) {}
    try {
      orchestrator.deleteProfile(personaId);
    } catch (_) {}
  }
}

runPhaseATests().catch((err) => {
  console.error('❌ Phase A test failed:', err);
  process.exit(1);
});
