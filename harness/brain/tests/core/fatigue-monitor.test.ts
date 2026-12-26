// tests/core/fatigue-monitor.test.ts
// Deterministic unit tests for Zone B Nociception / Fatigue Monitor (src/core/engine/fatigue-monitor.ts).

import assert from 'assert';
import {
  SessionFatigueMonitor,
  createInitialFatigueState,
  evaluateFatigueSnapshot,
  reduceFatigueState,
} from '../../src/core/engine/fatigue-monitor.js';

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
    console.log('  ✅ Multi-turn persistence & reset semantics verified.\n');
  }

  console.log('🎉 All Nociception / Fatigue Monitor tests passed!');
}

runTests();
