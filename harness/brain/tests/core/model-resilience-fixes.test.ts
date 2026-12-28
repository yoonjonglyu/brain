// tests/core/model-resilience-fixes.test.ts
import assert from 'assert';
import { test } from 'node:test';
import { CircuitBreaker } from '../../src/models/circuit-breaker.js';
import { FallbackRouter } from '../../src/models/fallback-router.js';
import { executeWithRetry } from '../../src/models/providers/base.js';

test('FallbackRouter commitProbe=false preview does not steal HALF_OPEN recovery probe from dispatch', () => {
  const cb = new CircuitBreaker({ maxFailures: 1, cooldownMs: 100 });
  const router = new FallbackRouter({
    circuitBreaker: cb,
    halfOpenProbeIntervalMs: 5000,
    persistHalfOpenProbes: false,
  });

  // Push primary into OPEN -> HALF_OPEN after cooldown
  cb.recordFailure('primary-model', 503);
  cb.circuitCooldowns.set('primary-model', Date.now() - 1);
  assert.strictEqual(cb.isHalfOpen('primary-model'), true);

  // Seed persisted probe timestamp far enough in the past that a periodic probe is due
  (router as any)._halfOpenLastSeenAt.set('primary-model', Date.now() - 10_000);

  const common = {
    requestedId: 'primary-model',
    configuredFallback: 'backup-model',
    defaultModelId: 'primary-model',
    registeredModelIds: ['primary-model', 'backup-model'],
    estimatedTokens: 100,
    normalizeModelId: (id: string) => id,
    safetyHops: ['backup-model'],
  };

  // 1st call: read-only preview (resolveHealthyModelId / getFallbackChainPreview)
  const preview = router.buildCandidateChain({ ...common, commitProbe: false });
  assert.strictEqual(preview[0], 'primary-model', 'Preview should reflect upcoming recovery probe');

  // 2nd call: actual dispatch MUST still receive the HALF_OPEN probe!
  const dispatch = router.buildCandidateChain({ ...common, commitProbe: true });
  assert.strictEqual(dispatch[0], 'primary-model', 'Dispatch must not be hijacked after read-only preview');

  // 3rd call immediately after real dispatch: now cooled down until next interval
  const immediateNext = router.buildCandidateChain({ ...common, commitProbe: true });
  assert.strictEqual(immediateNext[0], 'backup-model', 'Subsequent dispatch inside interval should reroute to CLOSED backup');
});

test('executeWithRetry honors top-level options.timeoutMs even when SDK executor ignores AbortSignal', async () => {
  const startedAt = Date.now();
  await assert.rejects(
    () =>
      executeWithRetry(
        'TestProvider',
        {
          kind: 'chat',
          runtime: 'cloud',
          modalities: { input: ['text'], output: ['text'] },
          classificationSource: 'heuristic',
          capacityClass: 'standard',
          compactPromptMode: false,
          supportsSystemInstruction: true,
          supportsVision: false,
          supportsTools: true,
          supportsReasoning: false,
          timeoutMs: 5000,
          maxRetries: 0,
          contextWindow: 128000,
          maxOutputTokens: 8192,
          tpmLimit: null,
          rpmLimit: null,
          historyBudgetFloor: 2000,
        },
        { timeoutMs: 120, disableRetries: true },
        async () => {
          // Intentionally ignore signal to simulate a hung SDK call
          await new Promise((r) => setTimeout(r, 3000));
          return 'late';
        }
      ),
    /timed out after 120ms/i
  );
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed < 1000, `Expected prompt timeout rejection (<1000ms), got ${elapsed}ms`);
});
