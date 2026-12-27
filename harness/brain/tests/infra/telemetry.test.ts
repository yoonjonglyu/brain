// tests/infra/telemetry.test.ts
// Deterministic unit tests for Zone B Proprioception / Host Telemetry (src/infra/telemetry/index.ts).

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  ProprioceptionMonitor,
  classifyHostPressure,
  measureWalFootprint,
} from '../../src/infra/telemetry/index.js';

function runTests() {
  console.log('🧪 [Test Suite] Starting Proprioception / Host Telemetry Tests...\n');

  // 1. Pure pressure classification across all 4 tiers
  {
    const nominal = classifyHostPressure({
      memoryUsedRatio: 0.45,
      cpuLoadPerCore: 0.2,
      walTotalBytes: 1024,
      maxModelEwmaMs: 1200,
    });
    assert.strictEqual(nominal.pressureLevel, 'nominal');
    assert.strictEqual(nominal.recommendedParallelism, 4);
    assert.strictEqual(nominal.preferCompactContext, false);

    const moderate = classifyHostPressure({
      memoryUsedRatio: 0.78,
      cpuLoadPerCore: 0.3,
      walTotalBytes: 0,
      maxModelEwmaMs: 2000,
    });
    assert.strictEqual(moderate.pressureLevel, 'moderate');
    assert.strictEqual(moderate.recommendedParallelism, 3);
    assert.strictEqual(moderate.preferCompactContext, false);

    const high = classifyHostPressure({
      memoryUsedRatio: 0.87,
      cpuLoadPerCore: 0.4,
      walTotalBytes: 0,
      maxModelEwmaMs: 35000,
    });
    assert.strictEqual(high.pressureLevel, 'high');
    assert.strictEqual(high.recommendedParallelism, 2);
    assert.strictEqual(high.preferCompactContext, true);

    const critical = classifyHostPressure({
      memoryUsedRatio: 0.95,
      cpuLoadPerCore: 1.8,
      walTotalBytes: 0,
      maxModelEwmaMs: 1000,
    });
    assert.strictEqual(critical.pressureLevel, 'critical');
    assert.strictEqual(critical.recommendedParallelism, 1);
    assert.strictEqual(critical.preferCompactContext, true);
    console.log('  ✅ All 4 host pressure tiers verified deterministically.');
  }

  // 2. EWMA latency & error-rate tracking
  {
    const mon = new ProprioceptionMonitor();
    const first = mon.recordModelLatency('ollama/gemma4', 1000, true);
    assert.strictEqual(first.ewmaMs, 1000);
    assert.strictEqual(first.samples, 1);
    assert.strictEqual(first.errorRate, 0);

    const second = mon.recordModelLatency('ollama/gemma4', 2000, false);
    assert.strictEqual(second.ewmaMs, 1300); // 0.3*2000 + 0.7*1000
    assert.strictEqual(second.samples, 2);
    assert.strictEqual(second.errorCount, 1);
    assert.strictEqual(second.errorRate, 0.5);
    console.log('  ✅ EWMA latency and error-rate tracking verified.');
  }

  // 3. WAL footprint scanning & live sample DTO shape
  {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-telemetry-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'sessions.db-wal'), Buffer.alloc(4096));
      fs.mkdirSync(path.join(tmpDir, 'yongyeon'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'yongyeon', 'yongyeon.db-wal'), Buffer.alloc(8192));
      fs.writeFileSync(path.join(tmpDir, 'notes.txt'), 'ignored');

      // Default target set includes canonical nested DBs + top-level WAL fallback
      const wal = measureWalFootprint(tmpDir);
      assert.strictEqual(wal.walFiles, 2);
      assert.strictEqual(wal.walTotalBytes, 12288);

      // Explicit target list reads only specified DBs and deduplicates overlapping entries
      const explicitTarget = path.join(tmpDir, 'yongyeon', 'yongyeon.db');
      const targetedWal = measureWalFootprint(tmpDir, [explicitTarget, `${explicitTarget}-wal`]);
      assert.strictEqual(targetedWal.walFiles, 1);
      assert.strictEqual(targetedWal.walTotalBytes, 8192);

      const mon = new ProprioceptionMonitor();
      mon.recordModelLatency('gemini-2.5-pro', 900, true);
      const snap = mon.sample({ dataDir: tmpDir });
      assert.ok(snap.memory.totalMb > 0);
      assert.ok(snap.cpu.cores >= 1);
      assert.strictEqual(snap.storage.walFiles, 2);
      assert.strictEqual(snap.modelLatency['gemini-2.5-pro'].ewmaMs, 900);
      console.log('  ✅ Targeted WAL footprint measurement & live ProprioceptionSnapshot verified.\n');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  console.log('🎉 All Proprioception / Host Telemetry tests passed!');
}

runTests();
