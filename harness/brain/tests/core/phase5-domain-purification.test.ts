// tests/core/phase5-domain-purification.test.ts
// Verifies Phase 5 deliverables:
// 1. P2-1: HALF_OPEN recovery probe timestamps persist across FallbackRouter restarts & clear on CLOSED
// 2. Pure models/pricing.ts & models/runtime-hooks.ts contracts (merge semantics, fallback estimator)
// 3. P2-3: windowsHide: true on base-driver.ts, docker-driver.ts, script-runner.ts
// 4. profile-memory-scoring.ts pure tokenization & scoring helpers

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ModelHealthStore } from '../../src/models/model-health.js';
import { FallbackRouter } from '../../src/models/fallback-router.js';
import { CircuitBreaker } from '../../src/models/circuit-breaker.js';
import {
  resolveModelPricingRates,
  setModelMetadataProvider,
} from '../../src/models/pricing.js';
import {
  registerModelCostHooks,
  getModelCostHooks,
  registerTokenEstimator,
  estimateModelTokens,
  registerTaskClassifierHooks,
  clearTaskClassifierHooks,
  getTaskClassifierHooks,
} from '../../src/models/runtime-hooks.js';
import {
  tokenizeMemoryQuery,
  scoreMemoryText,
} from '../../src/core/memory/profile-memory-scoring.js';

async function run() {
  console.log('🧪 [Phase 5] Verifying HALF_OPEN persistence, models purification, windowsHide & scoring split...\n');

  // 1. P2-1: Persisted HALF_OPEN probe timestamp survives a fresh FallbackRouter instance
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-phase5-'));
  const healthFile = path.join(tmpDir, 'model-health.json');
  try {
    const store = new ModelHealthStore();
    store.setFilePath(healthFile);

    const oldTs = Date.now() - 15 * 60 * 1000; // 15m ago (> 10m probe interval)
    store.updateBreakerSnapshot('primary-model', {
      state: 'HALF_OPEN',
      failureCount: 1,
      overloadStreak: 1,
      quarantineStreak: 0,
      cooldownUntil: oldTs,
    }, { immediate: true });
    store.recordHalfOpenProbe('primary-model', oldTs);
    store.flushSync();

    // Simulate process restart with a brand new store & router
    const restartedStore = new ModelHealthStore();
    restartedStore.setFilePath(healthFile);
    assert.strictEqual(restartedStore.getHalfOpenProbeAt('primary-model'), oldTs);

    const fakeCb = new CircuitBreaker();
    (fakeCb as any).isOpen = () => false;
    (fakeCb as any).isHalfOpen = (id: string) => id === 'primary-model';
    (fakeCb as any).getHealthPenalty = () => 0;
    (fakeCb as any).hasQuarantineStreak = () => false;

    const router = new FallbackRouter({
      circuitBreaker: fakeCb,
      halfOpenProbeIntervalMs: 10 * 60 * 1000,
      getHalfOpenProbeAt: (id) => restartedStore.getHalfOpenProbeAt(id),
      recordHalfOpenProbe: (id, ts) => restartedStore.recordHalfOpenProbe(id, ts),
      clearHalfOpenProbe: (id) => restartedStore.clearHalfOpenProbe(id),
    });

    const chain = router.buildCandidateChain({
      requestedId: 'primary-model',
      configuredFallback: 'backup-model',
      defaultModelId: 'backup-model',
      registeredModelIds: ['primary-model', 'backup-model'],
      estimatedTokens: 100,
      normalizeModelId: (id) => id,
    });
    assert.strictEqual(chain[0], 'primary-model', 'Restarted router must grant immediate HALF_OPEN probe after persisted interval elapsed');

    // Immediate subsequent call within interval must reroute back to healthy backup
    const chain2 = router.buildCandidateChain({
      requestedId: 'primary-model',
      configuredFallback: 'backup-model',
      defaultModelId: 'backup-model',
      registeredModelIds: ['primary-model', 'backup-model'],
      estimatedTokens: 100,
      normalizeModelId: (id) => id,
    });
    assert.strictEqual(chain2[0], 'backup-model', 'Second call inside probe interval must prefer CLOSED backup');

    // CLOSED snapshot clears persisted lastHalfOpenProbeAt
    restartedStore.updateBreakerSnapshot('primary-model', {
      state: 'CLOSED',
      failureCount: 0,
      overloadStreak: 0,
      quarantineStreak: 0,
      cooldownUntil: null,
    }, { immediate: true });
    assert.strictEqual(restartedStore.getHalfOpenProbeAt('primary-model'), null);
    console.log('  ✅ 1. P2-1 HALF_OPEN recovery probe persistence & CLOSED reset verified');

    // 2. models/pricing.ts & models/runtime-hooks.ts
    const prevMeta = (setModelMetadataProvider as any);
    setModelMetadataProvider((id) =>
      id === 'custom-local' ? { endpoint: 'ollama', isLocal: true } : null
    );
    assert.strictEqual(resolveModelPricingRates('custom-local').source, 'local');
    assert.strictEqual(resolveModelPricingRates('claude-3-5-haiku').source, 'fallback');
    assert.strictEqual(resolveModelPricingRates('any', { inputPer1M: 1, outputPer1M: 2 }).source, 'explicit');
    assert.ok(prevMeta);

    const prevCost = getModelCostHooks();
    registerModelCostHooks({
      checkBudgetGuard: () => ({ allowed: true }),
      recordUsage: () => {},
    });
    assert.ok(getModelCostHooks());
    registerModelCostHooks(prevCost);

    registerTokenEstimator(null);
    assert.strictEqual(estimateModelTokens('12345678'), 2);
    registerTokenEstimator((t) => t.length * 10);
    assert.strictEqual(estimateModelTokens('abc'), 30);
    registerTokenEstimator(null);

    const prevClassifier = { ...getTaskClassifierHooks() };
    clearTaskClassifierHooks();
    registerTaskClassifierHooks({ lookupIntent: () => ({ matched: true, targetKey: 'coding' }) });
    registerTaskClassifierHooks({ matchSemanticAsync: async () => 'reasoning' });
    assert.strictEqual(getTaskClassifierHooks().lookupIntent?.('specialized_model', 'x')?.targetKey, 'coding');
    assert.strictEqual(await getTaskClassifierHooks().matchSemanticAsync?.('x'), 'reasoning');
    clearTaskClassifierHooks();
    registerTaskClassifierHooks(prevClassifier);
    console.log('  ✅ 2. models/pricing.ts & models/runtime-hooks.ts contracts verified');

    // 3. P2-3: windowsHide: true present on child-process calls
    const baseDriverSrc = fs.readFileSync(path.resolve('src/core/sandbox/drivers/base-driver.ts'), 'utf8');
    const dockerDriverSrc = fs.readFileSync(path.resolve('src/core/sandbox/drivers/docker-driver.ts'), 'utf8');
    const scriptRunnerSrc = fs.readFileSync(path.resolve('src/modules/tasks/script-runner.ts'), 'utf8');
    assert.ok(baseDriverSrc.includes('windowsHide: true'), 'base-driver.ts must set windowsHide: true');
    assert.ok(dockerDriverSrc.includes("execSync('docker info'") && dockerDriverSrc.includes('timeout: 3000, windowsHide: true'), 'docker-driver.ts docker info must set windowsHide: true');
    assert.ok(scriptRunnerSrc.includes('windowsHide: true'), 'script-runner.ts exec must set windowsHide: true');
    console.log('  ✅ 3. P2-3 windowsHide: true verified across sandbox & script runner');

    // 4. profile-memory-scoring.ts pure helpers
    const toks = tokenizeMemoryQuery('TypeScript 리팩터링 하고 해줘');
    assert.ok(toks.includes('typescript') && toks.includes('리팩터링'));
    assert.ok(!toks.includes('하고') && !toks.includes('해줘'));
    assert.ok(scoreMemoryText('TypeScript 리팩터링 완료', 'typescript', toks) > scoreMemoryText(' unrelated ', 'typescript', toks));
    console.log('  ✅ 4. profile-memory-scoring.ts pure helpers verified');

    console.log('\n🎉 All Phase 5 domain purification tests passed!');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
