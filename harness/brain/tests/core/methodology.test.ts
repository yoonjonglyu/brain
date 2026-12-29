// tests/core/methodology.test.ts
// Core Cognitive Methodology Kernel tests:
// 1. Dynamic Key-Value classification via IntentDictionary (zero hardcoded regexes)
// 2. Runtime KV extensibility (learning unseen archetype & verification signals)
// 3. Playbook directives & PromptBook Invariant #1 / #6 compliance
// 4. Deterministic CompletionGate (tool_executions.db reuse, stale verification rejection, honest unverified, retry cap)
// 5. Closed-loop Bio-Reflexes (FatigueMonitor + ProprioceptionMonitor + DomainLibrary trigger)
// 6. AgentLoop end-to-end verification bounce integration

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import '../../src/composition/bootstrap.js';
import { IntentDictionary } from '../../src/core/intent/intent-dictionary.js';
import {
  buildMethodologyDirective,
  classifyTaskArchetype,
  collectTurnEvidence,
  createInitialMethodologyState,
  evaluateClosedLoopReflex,
  evaluateCompletionGate,
  learnMethodologySignal,
  loadMethodologyRules,
  METHODOLOGY_ARCHETYPE_CATEGORY,
  METHODOLOGY_VERIFICATION_CATEGORY,
} from '../../src/core/methodology/index.js';
import { renderMethodologyDirectiveXml } from '../../src/protocol/renderers.js';
import { serializeTurnInputToXml } from '../../src/protocol/builder.js';
import promptBook from '../../src/prompts/index.js';
import { evaluateFatigueSnapshot, createInitialFatigueState } from '../../src/core/engine/fatigue-monitor.js';
import { AgentLoop } from '../../src/core/engine/agent-loop.js';
import harness from '../../src/harness/index.js';
import toolExecutionJournal, { type ToolExecutionRecord } from '../../src/infra/tool-execution-journal.js';

function makeRecord(overrides: Partial<ToolExecutionRecord>): ToolExecutionRecord {
  const now = new Date().toISOString();
  return {
    toolCallId: `tc-${Math.random().toString(36).slice(2, 10)}`,
    sessionId: 'meth-test',
    iteration: 0,
    skill: 'editor',
    skillName: 'replaceTextAsync',
    argsHash: 'hash',
    argsPreview: '{}',
    riskTier: 2,
    status: 'succeeded',
    attempt: 1,
    parentCallId: null,
    interruptId: null,
    approvalScope: null,
    error: null,
    summary: 'ok',
    executionMs: 10,
    exitCode: null,
    touchedFiles: [],
    policyDecision: null,
    actorId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function main() {
  console.log('🧪 [Test Suite] Core Cognitive Methodology Kernel\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-methodology-'));
  const dictPath = path.join(tmpDir, 'semantic_dictionary.db');
  const dict = new IntentDictionary(dictPath);
  const rules = loadMethodologyRules();

  try {
    // 1. Dynamic Key-Value classification from baseline seeds
    console.log('▶ 1. Dynamic Key-Value Classification (Baseline Seeds + Runtime Extension)');
    assert.strictEqual(classifyTaskArchetype({ text: '이 에러 왜 나는지 고쳐줘', tier: 1 }, { dictionary: dict, rules }), 'debug');
    assert.strictEqual(classifyTaskArchetype({ text: '새 엔드포인트 구현해줘', tier: 1 }, { dictionary: dict, rules }), 'implement');
    assert.strictEqual(classifyTaskArchetype({ text: '중복 모듈을 리팩토링해줘', tier: 1 }, { dictionary: dict, rules }), 'refactor');
    assert.strictEqual(classifyTaskArchetype({ text: '아키텍처 설계 방안을 비교해줘', tier: 1 }, { dictionary: dict, rules }), 'design');
    assert.strictEqual(classifyTaskArchetype({ text: '설정 파일 상태를 확인해줘', tier: 1 }, { dictionary: dict, rules }), 'investigate');
    assert.strictEqual(classifyTaskArchetype({ text: '안녕하세요', tier: 1 }, { dictionary: dict, rules }), 'direct');
    assert.strictEqual(classifyTaskArchetype({ text: '안녕!', tier: 0 }, { dictionary: dict, rules }), 'direct');
    assert.strictEqual(classifyTaskArchetype({ text: '에러 고쳐', tier: 1, isPersona: true }, { dictionary: dict, rules }), 'direct');
    assert.strictEqual(classifyTaskArchetype({ text: 'anything', tier: 1, templateId: 'make-plan' }, { dictionary: dict, rules }), 'design');
    assert.strictEqual(classifyTaskArchetype({ text: 'anything', tier: 1, templateId: 'review' }, { dictionary: dict, rules }), 'investigate');

    // Runtime KV extensibility: unseen phrase becomes immediately classifiable with 0 code changes
    assert.strictEqual(
      classifyTaskArchetype({ text: '블루스크린터짐 확인해', tier: 1 }, { dictionary: dict, rules }),
      'investigate',
      'Unseen slang should not match debug before learning'
    );
    learnMethodologySignal(METHODOLOGY_ARCHETYPE_CATEGORY, 'debug', '블루스크린터짐', 'user', dict);
    assert.strictEqual(
      classifyTaskArchetype({ text: '블루스크린터짐 확인해', tier: 1 }, { dictionary: dict, rules }),
      'debug',
      'Learned KV signal must immediately classify unseen phrase as debug'
    );
    console.log('  ✅ Baseline seed classification & runtime KV extensibility verified.');

    // 2. Playbook DTOs & PromptBook Invariant #1 / #6
    console.log('▶ 2. Playbook Directives & Invariant #1 / #6 Compliance');
    const directState = createInitialMethodologyState('direct', { rules });
    assert.strictEqual(buildMethodologyDirective(directState, { iteration: 0, rules }), null, 'direct turn must inject 0 tokens');

    const debugState = createInitialMethodologyState('debug', { rules });
    const dir0 = buildMethodologyDirective(debugState, { iteration: 0, rules });
    assert.ok(dir0 && !dir0.compact && dir0.sourceOrder[0] === 'L1');
    const dir1 = buildMethodologyDirective(debugState, { iteration: 1, rules });
    assert.ok(dir1 && dir1.compact && !dir1.firstMove);

    const renderedXml = renderMethodologyDirectiveXml(dir0);
    assert.ok(renderedXml.includes('<methodology archetype="debug" phase="GROUND" ladder="L1&gt;L2&gt;L4">'));

    const pWithout = promptBook.compose('developer', 'code-edit', ['agent', 'coding'], 'fix crash', { iteration: 0 });
    const pWith = promptBook.compose('developer', 'code-edit', ['agent', 'coding'], 'fix crash', {
      iteration: 0,
      methodologyDirective: dir0,
    });
    assert.strictEqual(pWithout.system, pWith.system, 'Invariant #1: <system> must stay byte-identical');
    assert.ok(pWith.user.includes('<methodology archetype="debug"'), 'Methodology directive must appear in <user_request><directives>');

    // Invariant #6 check: no XML literals inside src/core/methodology/*.ts
    const methDir = path.resolve(import.meta.dirname, '..', '..', 'src', 'core', 'methodology');
    for (const file of fs.readdirSync(methDir).filter((f) => f.endsWith('.ts'))) {
      const content = fs.readFileSync(path.join(methDir, file), 'utf8');
      assert.ok(!content.includes('<methodology'), `${file} must not emit XML strings directly (Invariant #6)`);
      assert.ok(!content.includes('<system_feedback'), `${file} must not emit XML strings directly (Invariant #6)`);
    }
    const serializedGate = serializeTurnInputToXml({
      kind: 'system_feedback',
      subtype: 'methodology_gate',
      touchedFiles: ['src/a.ts'],
      reason: 'Missing verification',
      suggestedCheck: 'Run tests',
    });
    assert.strictEqual(serializedGate.isHarnessPayload, true);
    assert.ok(serializedGate.xml.includes('<system_feedback type="methodology_gate">'));
    console.log('  ✅ Invariant #1 (<system> immutability) and Invariant #6 (pure DTOs) verified.');

    // 3. Deterministic CompletionGate
    console.log('▶ 3. Deterministic CompletionGate & Dynamic Verification KV');
    const t0 = '2026-12-30T00:00:00.000Z';
    const t1 = '2026-12-30T00:00:01.000Z';
    const t2 = '2026-12-30T00:00:02.000Z';
    const t3 = '2026-12-30T00:00:03.000Z';

    // 3a. Zero mutations -> not_applicable
    const noMutEv = collectTurnEvidence({ sessionId: 's', turnStartedAt: t0, records: [], dictionary: dict, rules });
    assert.strictEqual(evaluateCompletionGate(debugState, noMutEv, 'Done', { dictionary: dict, rules }).outcome, 'not_applicable');

    // 3b. Mutation with NO post-mutation verification -> reject
    const mutOnlyEv = collectTurnEvidence({
      sessionId: 's',
      turnStartedAt: t0,
      records: [
        makeRecord({ createdAt: t0, skill: 'shell', skillName: 'executeCommandAsync', argsPreview: JSON.stringify({ command: 'npm test' }), exitCode: 0 }),
        makeRecord({ createdAt: t1, skill: 'editor', skillName: 'replaceTextAsync', touchedFiles: ['src/app.ts'] }),
      ],
      dictionary: dict,
      rules,
    });
    assert.strictEqual(mutOnlyEv.verificationPassed, false, 'Pre-mutation test pass must NOT count as post-mutation verification');
    const rejectDecision = evaluateCompletionGate(createInitialMethodologyState('debug', { rules }), mutOnlyEv, 'Fixed!', { dictionary: dict, rules });
    assert.strictEqual(rejectDecision.decision, 'reject_for_verification');

    // 3c. Mutation followed by passing KV verify_command -> verified
    const verifiedEv = collectTurnEvidence({
      sessionId: 's',
      turnStartedAt: t0,
      records: [
        makeRecord({ createdAt: t1, skill: 'editor', skillName: 'replaceTextAsync', touchedFiles: ['src/app.ts'] }),
        makeRecord({ createdAt: t2, skill: 'shell', skillName: 'executeCommandAsync', argsPreview: JSON.stringify({ command: 'pnpm run typecheck' }), exitCode: 0 }),
      ],
      dictionary: dict,
      rules,
    });
    assert.strictEqual(evaluateCompletionGate(debugState, verifiedEv, 'Done!', { dictionary: dict, rules }).outcome, 'verified');

    // 3d. Dynamic KV verification command learning
    learnMethodologySignal(METHODOLOGY_VERIFICATION_CATEGORY, 'verify_command', 'my-custom-checker', 'user', dict);
    const customVerifyEv = collectTurnEvidence({
      sessionId: 's',
      turnStartedAt: t0,
      records: [
        makeRecord({ createdAt: t1, skill: 'editor', skillName: 'replaceTextAsync', touchedFiles: ['src/app.ts'] }),
        makeRecord({ createdAt: t2, skill: 'shell', skillName: 'executeCommandAsync', argsPreview: JSON.stringify({ command: 'my-custom-checker --all' }), exitCode: 0 }),
      ],
      dictionary: dict,
      rules,
    });
    assert.strictEqual(customVerifyEv.verificationPassed, true, 'Custom learned KV verify_command must pass CompletionGate');

    // 3e. Blocked verification + honest unverified response -> honest_unverified
    const blockedEv = collectTurnEvidence({
      sessionId: 's',
      turnStartedAt: t0,
      records: [
        makeRecord({ createdAt: t1, skill: 'editor', skillName: 'replaceTextAsync', touchedFiles: ['src/app.ts'] }),
        makeRecord({ createdAt: t2, status: 'blocked', policyDecision: 'sandbox_denied', skill: 'shell', skillName: 'executeCommandAsync' }),
      ],
      dictionary: dict,
      rules,
    });
    assert.strictEqual(
      evaluateCompletionGate(debugState, blockedEv, '수정 완료했지만 샌드박스 제약으로 미검증 상태입니다. 로컬에서 실행하세요.', { dictionary: dict, rules }).outcome,
      'honest_unverified'
    );

    // 3f. Doc-only edit + readback -> verified
    const docEv = collectTurnEvidence({
      sessionId: 's',
      turnStartedAt: t0,
      records: [
        makeRecord({ createdAt: t1, skill: 'file', skillName: 'writeFileAsync', touchedFiles: ['docs/README.md'] }),
        makeRecord({ createdAt: t3, skill: 'file', skillName: 'readFileAsync', argsPreview: JSON.stringify({ filePath: 'docs/README.md' }) }),
      ],
      dictionary: dict,
      rules,
    });
    assert.strictEqual(docEv.verificationPassed, true, 'Doc-only edit verified by readback must pass');

    // 3g. Retry cap prevents infinite bounce loops
    const retriedState = createInitialMethodologyState('debug', { rules });
    retriedState.gateRejects = 1;
    assert.strictEqual(
      evaluateCompletionGate(retriedState, mutOnlyEv, 'Done', { dictionary: dict, rules }).outcome,
      'unverified_after_retry'
    );
    console.log('  ✅ CompletionGate (stale rejection, custom KV command, honest unverified, doc readback, retry cap) verified.');

    // 4. Closed-loop bio-reflexes
    console.log('▶ 4. Closed-Loop Bio-Reflexes (Fatigue + Proprioception + Domain Recall)');
    const baseHost = {
      sampledAt: t0,
      memory: { totalMb: 8192, freeMb: 4096, usedMb: 4096, usedRatio: 0.5, processRssMb: 120, heapUsedMb: 60 },
      cpu: { cores: 4, loadAvg1m: 1, loadPerCore: 0.25, platform: 'linux' as const },
      storage: { dataDir: tmpDir, walTotalBytes: 0, walFiles: 0 },
      modelLatency: {},
      pressureLevel: 'high' as const,
      recommendedParallelism: 2,
      preferCompactContext: true,
      reasons: ['high cpu'],
    };
    const elevatedFatigue = evaluateFatigueSnapshot({ ...createInitialFatigueState(), score: 35, errorCategoryCounts: { shell: 2 } });
    const rElev = evaluateClosedLoopReflex(createInitialMethodologyState('debug', { rules }), elevatedFatigue, baseHost, rules);
    assert.strictEqual(rElev.action, 'refocus');
    assert.strictEqual(rElev.parallelCap, 2);
    assert.strictEqual(rElev.triggerDomainLesson, true);

    const fatiguedFatigue = evaluateFatigueSnapshot({ ...createInitialFatigueState(), score: 65 });
    const rPivot = evaluateClosedLoopReflex(createInitialMethodologyState('debug', { rules }), fatiguedFatigue, baseHost, rules);
    assert.strictEqual(rPivot.action, 'pivot');
    assert.strictEqual(rPivot.nextPhase, 'DIAGNOSE');
    assert.strictEqual(rPivot.incrementPivots, true);

    const criticalFatigue = evaluateFatigueSnapshot({ ...createInitialFatigueState(), score: 90 });
    const rEsc = evaluateClosedLoopReflex(createInitialMethodologyState('debug', { rules }), criticalFatigue, baseHost, rules);
    assert.strictEqual(rEsc.action, 'escalate');
    assert.strictEqual(rEsc.nextPhase, 'ESCALATE');
    console.log('  ✅ Closed-loop bio-reflexes verified.');

    // 5. AgentLoop end-to-end verification bounce
    console.log('▶ 5. AgentLoop End-to-End CompletionGate Bounce Integration');
    const origExecute = harness.executeWithStats;
    const sid = `meth-e2e-${Date.now()}`;
    const callIds: string[] = [];
    let step = 0;
    try {
      (harness as any).executeWithStats = async (stats: any, _r: string, _t: string, input: any, opts: any) => {
        step++;
        stats.apiCalls++;
        if (step === 1) {
          assert.ok(opts.methodologyDirective, 'Turn 0 must pass methodologyDirective');
          const id = `${sid}-edit-1`;
          callIds.push(id);
          toolExecutionJournal.recordAttempt({ toolCallId: id, sessionId: sid, iteration: 0, skill: 'editor', skillName: 'replaceTextAsync', args: { filePath: 'src/demo.ts' } });
          toolExecutionJournal.markOutcome(id, { status: 'succeeded', touchedFiles: ['src/demo.ts'] });
          return '<agent_response><thinking>Done editing.</thinking><final_response>Edited src/demo.ts.</final_response></agent_response>';
        }
        // Step 2 MUST be the methodology_gate bounce!
        assert.strictEqual(input?.kind, 'system_feedback');
        assert.strictEqual(input?.subtype, 'methodology_gate');
        const vid = `${sid}-verify-2`;
        callIds.push(vid);
        toolExecutionJournal.recordAttempt({ toolCallId: vid, sessionId: sid, iteration: 1, skill: 'shell', skillName: 'executeCommandAsync', args: { command: 'pnpm run typecheck' } });
        toolExecutionJournal.markOutcome(vid, { status: 'succeeded', exitCode: 0 });
        return '<agent_response><thinking>Verified.</thinking><final_response>Edited and verified src/demo.ts.</final_response></agent_response>';
      };

      const sess: any = {
        sessionId: sid,
        id: sid,
        profile: { profileId: 'developer', name: 'Developer' },
        context: { role: 'developer', template: 'code-edit', layer: {}, runtime: {} },
        history: [],
      };
      const loop = new AgentLoop();
      const res = await loop.runStep(
        sess,
        'src/demo.ts 버그 고쳐줘',
        [],
        { apiCalls: 0, tokens: 0 },
        0,
        null,
        null,
        {
          executeTool: async () => ({ toolResult: { success: true, output: 'ok' } }),
          isReadOnlyShellCommand: () => true,
          formatOutput: (t: string) => t,
          truncateForHistory: (t: string) => t,
        }
      );
      assert.strictEqual(step, 2, 'AgentLoop must bounce premature final_response exactly once');
      assert.ok(res.output.includes('Edited and verified src/demo.ts.'));
      assert.strictEqual(sess.context.runtime.methodology.gateOutcome, 'verified');
      console.log('  ✅ AgentLoop end-to-end CompletionGate bounce verified.');
    } finally {
      (harness as any).executeWithStats = origExecute;
    }

    // 6. Modernized built-in tool wrappers (memory KV signal tools + system host resources)
    console.log('▶ 6. Modernized Tool Wrappers (memory.learnSignalAsync/listSignalsAsync + system.getHostResourcesAsync)');
    const { learnSignalAsync, listSignalsAsync } = await import('../../src/agent-tools/memory/index.js');
    const learnedToolRes = await learnSignalAsync(METHODOLOGY_ARCHETYPE_CATEGORY, 'debug', '커널패닉증상');
    assert.strictEqual(learnedToolRes.success, true);
    const listedCat = await listSignalsAsync(METHODOLOGY_ARCHETYPE_CATEGORY);
    assert.strictEqual(listedCat.success, true);
    assert.ok(listedCat.entriesByKey.debug.some((e: any) => e.keyword === '커널패닉증상'));
    const listedAll = await listSignalsAsync();
    assert.strictEqual(listedAll.success, true);
    assert.ok(listedAll.categories.some((c: any) => c.category === METHODOLOGY_ARCHETYPE_CATEGORY));

    const { getHostResourcesAsync } = await import('../../src/agent-tools/system/index.js');
    const resSnap = await getHostResourcesAsync(false);
    assert.strictEqual(resSnap.success, true);
    assert.ok(['nominal', 'moderate', 'high', 'critical'].includes(resSnap.pressureLevel));
    assert.ok(typeof resSnap.recommendedParallelism === 'number' && resSnap.recommendedParallelism >= 1);
    console.log('  ✅ Modernized memory & system tool wrappers verified.');

    console.log('\n🎉 ALL METHODOLOGY TESTS PASSED!\n');
  } finally {
    dict.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ Methodology test failed:', err);
  process.exit(1);
});
