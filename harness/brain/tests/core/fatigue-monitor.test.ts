// tests/core/fatigue-monitor.test.ts
// Deterministic unit tests for Zone B Nociception / Fatigue Monitor (src/core/engine/fatigue-monitor.ts).

import assert from 'assert';
import {
  SessionFatigueMonitor,
  applyFatigueTimeDecay,
  createInitialFatigueState,
  evaluateFatigueSnapshot,
  reduceFatigueState,
} from '../../src/core/engine/fatigue-monitor.js';
import {
  evaluateStepMethodology,
  initTurnMethodology,
} from '../../src/core/engine/methodology-loop-bridge.js';
import { withLocale } from '../../src/infra/i18n/index.js';

function runTests() {
  console.log('🧪 [Test Suite] Starting Nociception / Fatigue Monitor Tests...\n');

  // 1. Fresh baseline
  {
    const mon = new SessionFatigueMonitor();
    const snap = mon.getSnapshot();
    assert.strictEqual(snap.score, 0);
    assert.strictEqual(snap.level, 'fresh');
    assert.strictEqual(snap.recommendation, 'continue');
    assert.strictEqual(snap.dominantPainSource, null);
    console.log('  ✅ Fresh initial state verified.');
  }

  // 2. Repeated tool failures escalate into elevated -> fatigued -> critical
  {
    const mon = new SessionFatigueMonitor();
    mon.record({ kind: 'tool_failure', errorCategory: 'path_denied' });
    mon.record({ kind: 'tool_failure', errorCategory: 'path_denied' });
    let snap = mon.record({ kind: 'tool_failure', errorCategory: 'path_denied' }); // 12+12+18 = 42
    assert.strictEqual(snap.level, 'elevated');
    assert.strictEqual(snap.recommendation, 'compact_and_refocus');
    assert.strictEqual(snap.dominantPainSource, 'tool_failure');
    assert.deepStrictEqual(snap.repeatedErrorCategory, { category: 'path_denied', count: 3 });

    mon.record({ kind: 'compaction', level: 4 }); // +16 -> 58
    snap = mon.record({ kind: 'xml_retry' }); // +15 -> 73
    assert.strictEqual(snap.level, 'fatigued');
    assert.strictEqual(snap.recommendation, 'switch_model_or_pause');

    snap = mon.record({ kind: 'security_breach' }); // +25 -> 98
    assert.strictEqual(snap.level, 'critical');
    assert.strictEqual(snap.recommendation, 'force_refresh');
    assert.ok(snap.reasons.length >= 3);
    console.log('  ✅ Escalation thresholds (fresh -> elevated -> fatigued -> critical) verified.');
  }

  // 3. Productive successes and clean turns decay fatigue score
  {
    let state = createInitialFatigueState();
    state = reduceFatigueState(state, { kind: 'duplicate_warning' }); // 14
    state = reduceFatigueState(state, { kind: 'compaction', level: 3 }); // 30
    assert.strictEqual(evaluateFatigueSnapshot(state).level, 'elevated');

    state = reduceFatigueState(state, { kind: 'tool_success', mutating: true }); // 22
    state = reduceFatigueState(state, { kind: 'turn_completed', clean: true }); // 12
    const snap = evaluateFatigueSnapshot(state);
    assert.strictEqual(snap.score, 12);
    assert.strictEqual(snap.level, 'fresh');
    assert.strictEqual(snap.recommendation, 'continue');
    console.log('  ✅ Productive recovery & decay verified.');
  }

  // 4. Multi-turn state persistence (toState / fromState) & Reset
  {
    const mon = new SessionFatigueMonitor();
    mon.record({ kind: 'security_breach' });
    mon.record({ kind: 'duplicate_warning' });
    const saved = mon.toState();
    const restored = SessionFatigueMonitor.fromState(saved);
    assert.strictEqual(restored.getSnapshot().score, 39);
    assert.strictEqual(restored.getSnapshot().securityBreaches, 1);
    assert.strictEqual(restored.getSnapshot().duplicateWarnings, 1);

    restored.reset();
    const snap = restored.getSnapshot();
    assert.strictEqual(snap.score, 0);
    assert.strictEqual(snap.securityBreaches, 0);
    assert.strictEqual(snap.dominantPainSource, null);
    console.log('  ✅ Multi-turn persistence & reset semantics verified.');
  }

  // 5. Offline-safe timestamp-driven lazy decay (grace / half-life / 2h reset / legacy fallback)
  {
    const t0 = Date.parse('2027-01-02T10:00:00.000Z');
    let state = createInitialFatigueState();
    for (let i = 0; i < 4; i++) {
      state = reduceFatigueState(state, { kind: 'tool_failure', errorCategory: 'voice.tts' }, undefined, t0);
    }
    const baseScore = state.score; // 12 + 12 + 18 + 18 = 60
    assert.strictEqual(baseScore, 60);
    assert.strictEqual(state.errorCategoryCounts['voice.tts'], 4);

    // Within 5-minute grace window: unchanged
    const inGrace = applyFatigueTimeDecay(state, t0 + 4 * 60 * 1000);
    assert.strictEqual(inGrace.score, 60);
    assert.strictEqual(inGrace.errorCategoryCounts['voice.tts'], 4);

    // After 30 minutes (1 half-life): score & error counts halved
    const halfLife = applyFatigueTimeDecay(state, t0 + 30 * 60 * 1000);
    assert.strictEqual(halfLife.score, 30);
    assert.strictEqual(halfLife.errorCategoryCounts['voice.tts'], 2);

    // After 2 hours: full reset to fresh
    const reset = applyFatigueTimeDecay(state, t0 + 2 * 60 * 60 * 1000);
    assert.strictEqual(reset.score, 0);
    assert.strictEqual(evaluateFatigueSnapshot(reset).level, 'fresh');
    assert.deepStrictEqual(reset.errorCategoryCounts, {});

    // Legacy state without lastUpdatedAt decays via fallbackLastUpdatedAt
    const legacyState = { ...state };
    delete (legacyState as any).lastUpdatedAt;
    const restoredLegacy = SessionFatigueMonitor.fromState(legacyState, {}, {
      nowMs: t0 + 30 * 60 * 1000,
      fallbackLastUpdatedAt: new Date(t0).toISOString(),
    });
    assert.strictEqual(restoredLegacy.getSnapshot().score, 30);
    console.log('  ✅ Offline-safe timestamp decay (grace, 30m half-life, 2h reset, legacy fallback) verified.');
  }

  // 6. L5 escalation never pauses a healthy turn with zero current-turn pain events
  {
    const session: any = { sessionId: 's-l5', profile: { profileId: 'developer' }, context: { role: 'developer' } };
    const ctx = initTurnMethodology(session, 'check status', 'check status', true);
    const critSnap = {
      ...evaluateFatigueSnapshot(createInitialFatigueState()),
      score: 94,
      level: 'critical' as const,
      recommendation: 'force_refresh' as const,
      reasons: ['historical pain'],
    };
    const hostSnap: any = { pressureLevel: 'nominal' };
    const stats: any = { apiCalls: 1, tokens: 100 };

    const zeroPain = evaluateStepMethodology(ctx, session, 1, critSnap, hostSnap, stats, [], false, false);
    assert.strictEqual(zeroPain.escalationResult, undefined);

    const withPain = evaluateStepMethodology(ctx, session, 1, critSnap, hostSnap, stats, [], false, true);
    assert.ok(withPain.escalationResult && withPain.escalationResult.isLoopBreaker);
    assert.match(withPain.escalationResult.output, /Methodology Escalation — L5/);

    // Verify Korean L5 escalation rendering via session locale
    const koSession: any = { sessionId: 's-l5-ko', profile: { profileId: 'developer' }, context: { role: 'developer', locale: 'ko' } };
    const koCtx = initTurnMethodology(koSession, '상태 확인', '상태 확인', true);
    const koRes = withLocale('ko', () => evaluateStepMethodology(koCtx, koSession, 1, critSnap, hostSnap, stats, [], false, true));
    assert.ok(koRes.escalationResult);
    assert.match(koRes.escalationResult.output, /방법론 에스컬레이션 — L5/);
    assert.match(koRes.escalationResult.output, /세션 피로도가 임계/);
    assert.match(koRes.escalationResult.output, /선택지:/);
    console.log('  ✅ Zero-pain current-turn L5 guard & EN/KO L5 localization verified.\n');
  }

  console.log('🎉 All Nociception / Fatigue Monitor tests passed!');
}

runTests();
