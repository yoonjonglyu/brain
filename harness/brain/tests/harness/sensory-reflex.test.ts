// tests/harness/sensory-reflex.test.ts
// Deterministic integration tests for Nociception (multi-turn fatigue persistence & recovery)
// and Proprioception (host pressure -> bounded tool parallelism & compact-context reflex).

import assert from 'assert';
import { runWithConcurrencyLimit } from '../../src/core/engine/tool-dispatch-helpers.js';
import { SessionFatigueMonitor } from '../../src/core/engine/fatigue-monitor.js';
import {
  ProprioceptionMonitor,
  classifyHostPressure,
} from '../../src/infra/telemetry/index.js';

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runTests(): Promise<void> {
  console.log('🧪 [Test Suite] Starting Sensory Reflex Integration Tests...\n');

  // 1. Bounded concurrency runner preserves input order and enforces maxParallel cap
  {
    const items = [1, 2, 3, 4, 5, 6];
    let active = 0;
    let peak = 0;

    const results = await runWithConcurrencyLimit(items, 2, async (item) => {
      active++;
      if (active > peak) peak = active;
      // Earlier items take slightly longer so out-of-order completion is exercised
      await sleep((7 - item) * 4);
      active--;
      return item * 10;
    });

    assert.deepStrictEqual(results, [10, 20, 30, 40, 50, 60]);
    assert.ok(peak <= 2, `Expected peak concurrency <= 2, got ${peak}`);
    assert.strictEqual(active, 0);

    // Critical pressure cap (limit = 1) must serialize completely
    let serialPeak = 0;
    let serialActive = 0;
    const serialResults = await runWithConcurrencyLimit(['a', 'b', 'c'], 1, async (v) => {
      serialActive++;
      if (serialActive > serialPeak) serialPeak = serialActive;
      await sleep(5);
      serialActive--;
      return v.toUpperCase();
    });
    assert.deepStrictEqual(serialResults, ['A', 'B', 'C']);
    assert.strictEqual(serialPeak, 1);

    // Edge cases: empty array and non-positive limit
    const empty = await runWithConcurrencyLimit([], 3, async (x) => x);
    assert.deepStrictEqual(empty, []);
    const clamped = await runWithConcurrencyLimit([42], 0, async (x) => x + 1);
    assert.deepStrictEqual(clamped, [43]);
    console.log('  ✅ runWithConcurrencyLimit order preservation and cap enforcement verified.');
  }

  // 2. Multi-turn Nociception persistence (toState -> fromState) and clean-turn recovery
  {
    const turn1 = new SessionFatigueMonitor();
    turn1.record({ kind: 'tool_failure', errorCategory: 'enoent' });
    turn1.record({ kind: 'tool_failure', errorCategory: 'enoent' });
    turn1.record({ kind: 'compaction', level: 3 }); // +16
    turn1.record({ kind: 'xml_retry' }); // +15
    const snap1 = turn1.getSnapshot();
    assert.strictEqual(snap1.score, 55); // 12 + 12 + 16 + 15
    assert.strictEqual(snap1.level, 'elevated');
    assert.strictEqual(snap1.recommendation, 'compact_and_refocus');
    assert.deepStrictEqual(snap1.repeatedErrorCategory, { category: 'enoent', count: 2 });

    // Persist state across turn boundary
    const serialized = turn1.toState();
    const turn2 = SessionFatigueMonitor.fromState(serialized);
    const restored = turn2.getSnapshot();
    assert.strictEqual(restored.score, snap1.score);
    assert.strictEqual(restored.dominantPainSource, 'tool_failure');
    assert.deepStrictEqual(restored.repeatedErrorCategory, { category: 'enoent', count: 2 });

    // Clean turn decays fatigue by 10; unclean turn increments turnsCompleted without decay
    const afterClean = turn2.record({ kind: 'turn_completed', clean: true });
    assert.strictEqual(afterClean.score, 45);
    assert.strictEqual(afterClean.turnsCompleted, 1);

    const afterUnclean = turn2.record({ kind: 'turn_completed', clean: false });
    assert.strictEqual(afterUnclean.score, 45);
    assert.strictEqual(afterUnclean.turnsCompleted, 2);
    console.log('  ✅ Multi-turn SessionFatigueMonitor persistence and turn_completed recovery verified.');
  }

  // 3. Proprioception pressure -> adaptive parallelism & compact-context reflex wiring
  {
    const mon = new ProprioceptionMonitor();
    mon.recordModelLatency('test-model', 25000, false);
    mon.recordModelLatency('test-model', 45000, false);
    const latency = mon.getModelLatency('test-model');
    assert.ok(latency, 'Expected recorded model latency entry');
    assert.strictEqual(latency!.samples, 2);
    assert.strictEqual(latency!.errorCount, 2);
    assert.strictEqual(latency!.errorRate, 1);
    assert.ok(latency!.ewmaMs >= 30000, `Expected elevated EWMA >= 30000ms, got ${latency!.ewmaMs}`);

    const highPressure = classifyHostPressure({
      memoryUsedRatio: 0.5,
      cpuLoadPerCore: 0.2,
      walTotalBytes: 0,
      maxModelEwmaMs: latency!.ewmaMs,
    });
    assert.strictEqual(highPressure.pressureLevel, 'high');
    assert.strictEqual(highPressure.preferCompactContext, true);
    assert.strictEqual(highPressure.recommendedParallelism, 2);

    // Verify reflex cap flows cleanly into runWithConcurrencyLimit
    let peak = 0;
    let active = 0;
    const batch = await runWithConcurrencyLimit([1, 2, 3, 4], highPressure.recommendedParallelism, async (n) => {
      active++;
      if (active > peak) peak = active;
      await sleep(5);
      active--;
      return n;
    });
    assert.deepStrictEqual(batch, [1, 2, 3, 4]);
    assert.ok(peak <= highPressure.recommendedParallelism);
    console.log('  ✅ Proprioception latency -> pressure reflex -> bounded parallelism verified.\n');
  }

  console.log('🎉 All Sensory Reflex integration tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Sensory Reflex integration tests failed:', err);
  process.exit(1);
});
