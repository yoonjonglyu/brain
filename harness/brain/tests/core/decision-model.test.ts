// tests/core/decision-model.test.ts
// Offline unit tests for System 1 DecisionModelAdapter, CalibrationLedger, DryRunWorldModel & adaptive hook.

import assert from 'assert';
import http from 'http';
import url from 'url';
import {
  CalibrationLedger,
  CompositeDecisionEngine,
  DryRunWorldModel,
  HeuristicDecisionAdapter,
  JevDecisionAdapter,
  SmallLlmDecisionAdapter,
  createDecisionEngine,
  defaultDecisionEngine,
  evaluateConfidenceGate,
} from '../../src/models/decision/index.js';
import { handleDashboardRoutes } from '../../src/server/routes/dashboard-routes.js';
import {
  AdaptiveExecutionPolicy,
  evaluateAdaptiveDecisionAsync,
} from '../../src/core/engine/adaptive-execution.js';

process.env.BRAIN_TEST_RUN = '1';

async function runTests() {
  console.log('🧪 [Decision Model Suite] Verifying System 1 Adapters, Calibration & DryRunWorldModel...\n');

  // 1. HeuristicDecisionAdapter (choice, score, noul, batchEvaluate)
  const heuristic = new HeuristicDecisionAdapter();
  const choiceRes = await heuristic.choice(
    { task: 'doll_drive', state: { scores: { craft: 0.9, care: 0.2, order: 0.1 } } },
    'Pick next drive',
    [
      { id: 'craft', description: 'Build relic' },
      { id: 'care', description: 'Check pond' },
      { id: 'order', description: 'Tidy archive' },
    ]
  );
  assert.strictEqual(choiceRes.source, 'heuristic');
  assert.strictEqual(choiceRes.value, 'craft');
  assert.ok(choiceRes.probabilities);
  const probSum = Object.values(choiceRes.probabilities!).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(probSum - 1) < 1e-2, `Probabilities should sum to ~1, got ${probSum}`);

  const scoreInvalid = await heuristic.score(
    { task: 'rollout_eval', state: { valid: false, riskScore: 1 } },
    'Evaluate plan',
    ['safety', 'goal_fit']
  );
  assert.strictEqual(scoreInvalid.value, 0);
  assert.ok(scoreInvalid.confidence >= 0.85);

  const noulQuiet = await heuristic.noul(
    { task: 'should_ping_user', state: { quietHours: true, urgency: 0.95, summary: 'hello world summary' } },
    'Should ping user?'
  );
  assert.strictEqual(noulQuiet.value, false);
  assert.ok(noulQuiet.confidence >= 0.85);

  const batch = await heuristic.batchEvaluate(
    { task: 'probe', state: { valid: true, progress: 0.9, risk: 0.1, repeatedFailure: false } },
    [
      { kind: 'score', id: 's1', question: 'Fit?', rubric: ['fit'] },
      { kind: 'noul', id: 'n1', statement: 'Progressed?' },
    ]
  );
  assert.strictEqual(typeof batch.s1.value, 'number');
  assert.strictEqual(batch.n1.value, true);
  console.log('  ✅ 1. HeuristicDecisionAdapter verified');

  // 2. Confidence Gate invariant (high-risk ALWAYS hitl)
  assert.strictEqual(evaluateConfidenceGate(0.95, false), 'execute');
  assert.strictEqual(evaluateConfidenceGate(0.7, false), 'escalate');
  assert.strictEqual(evaluateConfidenceGate(0.4, false), 'hitl');
  assert.strictEqual(evaluateConfidenceGate(0.99, true), 'hitl');
  console.log('  ✅ 2. Confidence Gate safety invariant verified');

  // 3. JevDecisionAdapter mock success & HTTP error fallback
  const okJev = new JevDecisionAdapter({
    baseUrl: 'http://127.0.0.1:9999',
    apiKey: 'test-key',
    fetchImpl: (async () => ({
      ok: true,
      json: async () => ({ value: true, confidence: 0.93, inputTokens: 42 }),
    })) as unknown as typeof fetch,
  });
  const jevRes = await okJev.noul({ task: 'goal_progressed', state: {} }, 'Did it progress?');
  assert.strictEqual(jevRes.source, 'jev');
  assert.strictEqual(jevRes.value, true);
  assert.strictEqual(jevRes.confidence, 0.93);
  assert.strictEqual(jevRes.inputTokens, 42);

  // 4. SmallLlmDecisionAdapter JSON extraction
  const small = new SmallLlmDecisionAdapter({
    completeJson: async () => 'Sure! ```json\n{"value":"care","confidence":0.88}\n```',
  });
  const smallRes = await small.choice(
    { task: 'doll_drive', state: {} },
    'Pick drive',
    [
      { id: 'care', description: 'Care' },
      { id: 'craft', description: 'Craft' },
    ]
  );
  assert.strictEqual(smallRes.source, 'small-llm');
  assert.strictEqual(smallRes.value, 'care');
  assert.strictEqual(smallRes.confidence, 0.88);
  console.log('  ✅ 3. JevDecisionAdapter & SmallLlmDecisionAdapter verified');

  // 5. CompositeDecisionEngine fallback chain (jev fails -> small-llm -> heuristic) + turn cap
  const engine = createDecisionEngine({
    maxCallsPerTurn: 2,
    jev: {
      baseUrl: 'http://127.0.0.1:9999',
      apiKey: 'k',
      fetchImpl: (async () => {
        throw new Error('simulated jev outage');
      }) as unknown as typeof fetch,
    },
    smallLlm: {
      completeJson: async () => JSON.stringify({ value: false, confidence: 0.91 }),
    },
  });
  const r1 = await engine.noul({ task: 'should_ping_user', state: { urgency: 0.9, summary: 'Important update!' } }, 'Ping?');
  assert.strictEqual(r1.source, 'small-llm');
  assert.strictEqual(r1.value, false);
  const r2 = await engine.noul({ task: 'goal_progressed', state: { success: true } }, 'Progress?');
  assert.strictEqual(r2.source, 'small-llm');
  // 3rd call exceeds maxCallsPerTurn=2 -> falls back directly to zero-cost heuristic
  const r3 = await engine.noul({ task: 'goal_progressed', state: { success: true } }, 'Progress?');
  assert.strictEqual(r3.source, 'heuristic');
  engine.resetTurnBudget();
  assert.strictEqual(engine.getTurnCallCount(), 0);
  const summary = engine.ledger.getMetricsSummary();
  assert.strictEqual(summary.totalDecisions, 3);
  assert.strictEqual(summary.bySource['small-llm'], 2);
  assert.strictEqual(summary.bySource.heuristic, 1);
  console.log('  ✅ 4. CompositeDecisionEngine fallback chain & turn budget verified');

  // 6. CalibrationLedger exact Brier score & ECE
  const ledger = new CalibrationLedger();
  const e1 = ledger.recordDecision({ task: 't', source: 'jev', confidence: 0.9, gateTier: 'execute', predictedPositive: true });
  const e2 = ledger.recordDecision({ task: 't', source: 'jev', confidence: 0.9, gateTier: 'execute', predictedPositive: true });
  ledger.recordOutcome(e1.id, true);  // (0.9 - 1)^2 = 0.01
  ledger.recordOutcome(e2.id, false); // (0.9 - 0)^2 = 0.81 -> mean = 0.41
  const brier = ledger.computeBrierScore();
  assert.ok(brier !== null && Math.abs(brier - 0.41) < 1e-5, `Expected Brier 0.41, got ${brier}`);
  const ece = ledger.computeECE(10);
  assert.ok(ece !== null && Math.abs(ece - 0.4) < 1e-5, `Expected ECE 0.4, got ${ece}`);
  console.log('  ✅ 5. CalibrationLedger Brier score & ECE verified');

  // 7. DryRunWorldModel safety boundary (reuses shell-guard)
  const wm = new DryRunWorldModel();
  const safeSim = await wm.simulate({ filesTouched: [] }, [
    { kind: 'shell', command: 'git status' },
    { kind: 'file_write', path: 'src/app.ts' },
  ]);
  assert.strictEqual(safeSim.valid, true);
  assert.strictEqual(safeSim.violations.length, 0);
  assert.strictEqual(safeSim.predictedDeltas.filesTouched, 1);

  const blockedSim = await wm.simulate({ filesTouched: [] }, [
    { kind: 'shell', command: 'rm -rf /' },
  ]);
  assert.strictEqual(blockedSim.valid, false);
  assert.ok(blockedSim.violations.includes('hardline_blocked'));

  const envSim = await wm.simulate({ filesTouched: [] }, [
    { kind: 'file_write', path: '.env' },
  ]);
  assert.ok(envSim.riskHints.some((h) => h.includes('sensitive_path_write')));
  const err = wm.computeError(safeSim, { filesTouched: [], estimatedTokens: 0 }, { filesTouched: ['src/app.ts'], estimatedTokens: 280 });
  assert.strictEqual(err, 0);
  console.log('  ✅ 6. DryRunWorldModel hardline/sensitive-path simulation verified');

  // 8. evaluateAdaptiveDecisionAsync opt-in escalation & explicitModel preservation
  const mockManager = {
    models: new Map([['verifier-pro', {}]]),
    getStageModel: (stage: string) => (stage === 'verifier' ? 'verifier-pro' : null),
    isCircuitOpen: () => false,
    getModelCapabilities: () => ({ supportsVision: true }),
  };
  const alwaysEscalate = new CompositeDecisionEngine({
    smallLlm: { completeJson: async () => JSON.stringify({ value: true, confidence: 0.92 }) },
  });
  const policyNormal = new AdaptiveExecutionPolicy({ enabled: true, originalGoal: 'hello', explicitModel: false });
  const escalated = await evaluateAdaptiveDecisionAsync(
    policyNormal,
    { iteration: 1, hasImages: false, repeatedFailure: false, repeatedSuccess: false, baseline: 'base', manager: mockManager, excluded: new Set() },
    alwaysEscalate
  );
  assert.ok(escalated && escalated.modelId === 'verifier-pro');

  const policyExplicit = new AdaptiveExecutionPolicy({ enabled: true, originalGoal: 'hello', explicitModel: true });
  const keptExplicit = await evaluateAdaptiveDecisionAsync(
    policyExplicit,
    { iteration: 1, hasImages: false, repeatedFailure: false, repeatedSuccess: false, baseline: 'base', manager: mockManager, excluded: new Set() },
    alwaysEscalate
  );
  assert.strictEqual(keptExplicit, null, 'explicitModel must never be overridden by System 1');
  console.log('  ✅ 7. evaluateAdaptiveDecisionAsync verified');

  // 8. Dashboard HTTP routes: GET /v1/models/decision/metrics & POST /v1/world-model/dry-run
  await defaultDecisionEngine.noul({ task: 'probe', state: { success: true } }, 'OK?');
  const srv = http.createServer(async (req, res) => {
    const parsedUrl = url.parse(req.url || '', true);
    const handled = await handleDashboardRoutes(req, res, parsedUrl.pathname || '/', req.method || 'GET', parsedUrl);
    if (!handled) {
      res.writeHead(404);
      res.end('not found');
    }
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const addr = srv.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    const metricsRes = await fetch(`${base}/v1/models/decision/metrics`);
    assert.strictEqual(metricsRes.status, 200);
    const metricsBody = await metricsRes.json() as any;
    assert.strictEqual(metricsBody.success, true);
    assert.ok(metricsBody.totalDecisions >= 1);

    const overviewRes = await fetch(`${base}/v1/dashboard/overview`);
    assert.strictEqual(overviewRes.status, 200);
    const overviewBody = await overviewRes.json() as any;
    assert.ok(overviewBody.decision && overviewBody.decision.totalDecisions >= 1);

    const badDryRun = await fetch(`${base}/v1/world-model/dry-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actions: 'nope' }),
    });
    assert.strictEqual(badDryRun.status, 400);

    const dryRunRes = await fetch(`${base}/v1/world-model/dry-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actions: [
          { kind: 'shell', command: 'git status' },
          { kind: 'shell', command: 'rm -rf /' },
          { kind: 'file_write', path: '.env' },
        ],
      }),
    });
    assert.strictEqual(dryRunRes.status, 200);
    const dryRunBody = await dryRunRes.json() as any;
    assert.strictEqual(dryRunBody.success, true);
    assert.strictEqual(dryRunBody.worldModel, 'dry-run-harness');
    assert.strictEqual(dryRunBody.valid, false);
    assert.ok(dryRunBody.violations.includes('hardline_blocked'));
    assert.ok(dryRunBody.riskHints.some((h: string) => h.includes('sensitive_path_write')));

    // Calibration feedback endpoint
    const rec = defaultDecisionEngine.ledger.recordDecision({
      task: 'feedback_test',
      source: 'heuristic',
      confidence: 0.9,
      gateTier: 'execute',
      predictedPositive: true,
    });
    const badFb = await fetch(`${base}/v1/models/decision/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decisionId: '', actualPositive: 'yes' }),
    });
    assert.strictEqual(badFb.status, 400);

    const missingFb = await fetch(`${base}/v1/models/decision/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decisionId: 'does_not_exist', actualPositive: true }),
    });
    assert.strictEqual(missingFb.status, 404);

    const okFb = await fetch(`${base}/v1/models/decision/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decisionId: rec.id, actualPositive: true }),
    });
    assert.strictEqual(okFb.status, 200);
    const okFbBody = await okFb.json() as any;
    assert.strictEqual(okFbBody.success, true);
    assert.ok(typeof okFbBody.brierScore === 'number');

    // Cycle 9: ledger & evaluate endpoints
    const badEval = await fetch(`${base}/v1/models/decision/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'probe', statement: '' }),
    });
    assert.strictEqual(badEval.status, 400);

    const evalRes = await fetch(`${base}/v1/models/decision/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'goal_progressed', statement: 'Did tests pass?', state: { success: true } }),
    });
    assert.strictEqual(evalRes.status, 200);
    const evalBody = await evalRes.json() as any;
    assert.strictEqual(evalBody.success, true);
    assert.ok(evalBody.decisionId);
    assert.strictEqual(typeof evalBody.result.value, 'boolean');

    const ledgerRes = await fetch(`${base}/v1/models/decision/ledger?limit=5`);
    assert.strictEqual(ledgerRes.status, 200);
    const ledgerBody = await ledgerRes.json() as any;
    assert.strictEqual(ledgerBody.success, true);
    assert.ok(Array.isArray(ledgerBody.entries) && ledgerBody.entries.length >= 1);
    assert.strictEqual(ledgerBody.entries[0].id, evalBody.decisionId);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  console.log('  ✅ 8. Dashboard System 1 metrics & dry-run HTTP routes verified\n');
  console.log('🎉 [Decision Model Suite] All checks passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
