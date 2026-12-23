// tests/harness/telegram-loop-hardening.test.ts
// Regression suite covering Telegram real-world loop analysis fixes:
// 1. Superseded HITL immediate SQLite clear + race prevention
// 2. Desktop GUI sequential batch ordering & guardrail short-circuit
// 3. Multi-monitor keyboard vs pointer ComputerUseGuard mode
// 4. FallbackRouter single-pass TPM evaluation + CircuitBreaker health penalty + Stuck-Loop escalation threshold
// 5. DOLL dynamic tool name normalization + session profile skill derivation
// 6. DomainLibrary tag stripping, entity decoding & error deduplication

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import stateManager from '../../src/infra/state/index.js';
import engine from '../../src/core/engine/engine.js';
import agentLoop from '../../src/core/engine/agent-loop.js';
import responseDispatcher from '../../src/core/engine/response-dispatcher.js';
import { computerUseGuard } from '../../src/modules/desktop/index.js';
import { FallbackRouter } from '../../src/models/fallback-router.js';
import { CircuitBreaker } from '../../src/models/circuit-breaker.js';
import { TpmPacer } from '../../src/models/tpm-pacer.js';
import modelManager from '../../src/models/index.js';
import harness from '../../src/harness/index.js';
import { isReadOnlyShellCommand } from '../../src/guards/shell-guard.js';
import { DollManager, normalizeDollAllowedTools } from '../../src/modules/dolls/index.js';
import { DomainLibrary } from '../../src/core/memory/domain-library.js';
import PATHS from '../../src/infra/paths.js';

process.env.BRAIN_TEST_RUN = '1';

async function runSuite() {
  console.log('🧪 [Telegram Loop Hardening Suite] Verifying P0-P2 Systemic Fixes...\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-tg-loop-'));

  try {
    // ── 1. Superseded HITL interrupt cleared synchronously in SQLite ─────────
    console.log('  ▶ 1. Verifying superseded HITL interrupt clears synchronously in StateManager...');
    const sessDir = path.join(tmpDir, 'sessions');
    const prevStateDir = PATHS.sessions;
    stateManager.setStateDir(sessDir);
    try {
      const s = stateManager.initSession('hitl-race-test', 'developer');
      s.interrupted = {
        interruptId: 'int-stale-1',
        toolCall: { request_id: 'r1', skill: 'shell', skillName: 'executeCommandAsync', args: { command: 'echo stale' } },
        state: { iteration: 1, currentInput: 'old', originalUserInput: 'old', currentHistory: [], stats: { apiCalls: 1, tokens: 10 }, rawOutput: '' },
      };
      stateManager.saveSessionSync(s);

      const origExec = harness.execute;
      let dbClearedMidTurn = false;
      harness.execute = async () => {
        const midTurnLoaded = stateManager.loadSession('hitl-race-test');
        dbClearedMidTurn = midTurnLoaded.interrupted === null;
        return '<agent_response><final_response>New turn done</final_response></agent_response>';
      };
      try {
        await engine.run(s, '새 질문입니다', []);
        assert.strictEqual(dbClearedMidTurn, true, 'Superseded HITL interrupt must be cleared in SQLite BEFORE model execution finishes');
      } finally {
        harness.execute = origExec;
      }
    } finally {
      stateManager.setStateDir(prevStateDir);
    }
    console.log('    ✅ Superseded HITL DB persistence verified');

    // ── 2. Desktop GUI sequential order & short-circuit on guard block ───────
    console.log('  ▶ 2. Verifying sequential desktop batching & guardrail short-circuit...');
    {
      const callOrder: string[] = [];
      const tracker: any = {
        lastSignature: '',
        failureStreak: 0,
        lastToolName: '',
        toolNameFailureStreak: 0,
        lastSuccessSignature: '',
        identicalSuccessStreak: 0,
        pollingCount: 0,
      };
      const sess: any = { sessionId: 'desktop-seq-test', context: { layer: {} }, history: [] };
      const dispatch = await responseDispatcher.handleToolCall(
        {
          tool_calls: [
            { request_id: 'd1', skill: 'system', skillName: 'focusWindowAsync', args: { target: 'Editor' } },
            { request_id: 'd2', skill: 'system', skillName: 'mouseClickAsync', args: { x: 100, y: 100 } },
            { request_id: 'd3', skill: 'system', skillName: 'typeKeysAsync', args: { text: 'hello' } },
            { request_id: 'd4', skill: 'system', skillName: 'sendHotkeyAsync', args: { hotkey: 'enter' } },
          ],
        },
        '',
        {
          session: sess,
          currentInput: 'click and type',
          currentHistory: [],
          stats: { apiCalls: 1, tokens: 10 },
          iteration: 0,
          maxIterations: 5,
          onProgress: null,
          modelOverride: null,
          toolGuardrailTracker: tracker,
        },
        async (tc) => {
          callOrder.push(tc.skillName);
          if (tc.skillName === 'mouseClickAsync') {
            return {
              toolResult: {
                request_id: tc.request_id,
                skill: tc.skill,
                skillName: tc.skillName,
                success: false,
                blocked: true,
                code: 'HUMAN_TAKEOVER_DETECTED',
                error: 'Human mouse takeover detected; paused 10s.',
              },
            };
          }
          return {
            toolResult: {
              request_id: tc.request_id,
              skill: tc.skill,
              skillName: tc.skillName,
              success: true,
              output: '{"success":true}',
            },
          };
        },
        () => false,
        (s) => s
      );

      assert.deepStrictEqual(callOrder, ['focusWindowAsync', 'mouseClickAsync'], 'Remaining typing/hotkey must NOT execute after mouseClick is blocked');
      assert.strictEqual(dispatch.action, 'continue');
      assert.strictEqual(tracker.failureStreak, 1, 'Skipped trailing calls must not inflate failureStreak');
    }
    console.log('    ✅ Desktop sequential ordering & short-circuit verified');

    // ── 3. ComputerUseGuard keyboard vs pointer takeover discrimination ──────
    console.log('  ▶ 3. Verifying ComputerUseGuard keyboard vs pointer takeover handling...');
    {
      computerUseGuard.reset();
      computerUseGuard.setForceTakeoverCheckForTests(true);
      computerUseGuard.recordAgentCursorMove(200, 200);

      // Keyboard check on dual-monitor jump does NOT trigger false pointer takeover
      const kbDecision = computerUseGuard.checkHumanTakeover({ x: 2600, y: 200 }, { mode: 'keyboard' });
      assert.strictEqual(kbDecision.allowed, true, 'Keyboard input must not lock on cross-monitor cursor delta');

      // Pointer check DOES trigger takeover when mouse moves sharply
      const ptrDecision = computerUseGuard.checkHumanTakeover({ x: 850, y: 200 }, { mode: 'pointer' });
      assert.strictEqual(ptrDecision.allowed, false);
      assert.strictEqual(ptrDecision.code, 'HUMAN_TAKEOVER_DETECTED');

      // Once takeover cooldown is active, keyboard ALSO stays paused cleanly
      const kbDuringCooldown = computerUseGuard.checkHumanTakeover({ x: 850, y: 200 }, { mode: 'keyboard' });
      assert.strictEqual(kbDuringCooldown.allowed, false);
      assert.strictEqual(kbDuringCooldown.code, 'HUMAN_TAKEOVER_DETECTED');
      computerUseGuard.reset();
    }
    console.log('    ✅ ComputerUseGuard keyboard/pointer policy verified');

    // ── 4. FallbackRouter dedupe, CircuitBreaker penalty & Escalation streak ─
    console.log('  ▶ 4. Verifying FallbackRouter single-check & CircuitBreaker health ranking...');
    {
      const cb = new CircuitBreaker();
      const pacer = new TpmPacer();
      let quotaCalls = 0;
      const origQuota = pacer.isQuotaExceeded.bind(pacer);
      pacer.isQuotaExceeded = (modelId: string, est: number, limit: number) => {
        if (modelId === 'primary-model') quotaCalls++;
        return origQuota(modelId, est, limit);
      };
      pacer.recordUsage('primary-model', 15000);

      const router = new FallbackRouter({ circuitBreaker: cb, tpmPacer: pacer });
      const chain = router.buildCandidateChain({
        requestedId: 'primary-model',
        defaultModelId: 'primary-model',
        registeredModelIds: ['primary-model', 'fast-fallback'],
        estimatedTokens: 2000,
        normalizeModelId: (id) => id,
        safetyHops: ['primary-model', 'fast-fallback'],
        getTpmLimit: (id) => (id === 'primary-model' ? 16000 : 100000),
      });
      assert.strictEqual(quotaCalls, 1, `Expected single TPM check for primary-model, got ${quotaCalls}`);
      assert.deepStrictEqual(chain, ['fast-fallback']);

      cb.recordOverload('slow-overloaded', 10000);
      cb.recordSuccess('fast-healthy', 1800);
      // After cooldown expires on slow-overloaded, penalty should still exceed fast-healthy
      cb.circuitCooldowns.delete('slow-overloaded');
      assert.ok(
        cb.getHealthPenalty('slow-overloaded') > cb.getHealthPenalty('fast-healthy'),
        'Recently overloaded model must have higher health penalty than healthy fast model'
      );

      // Verify escalation triggers at streak >= 2 (not 1) and picks healthier fallback over overloaded verifier
      const origHarnessExec = harness.execute;
      const origActive = modelManager.getActiveModelId();
      const origStages = { ...modelManager.stages };
      const origSafety = [...modelManager.safetyFallbackChain];
      const seenModels: Array<string | null> = [];

      modelManager.registerModel('__mock_worker_a__', {
        modelName: '__mock_worker_a__',
        generate: async () => ({ text: 'ok', modelId: '__mock_worker_a__', metrics: { durationMs: 100, tokens: { prompt: 1, completion: 1, total: 2 } } }),
      });
      modelManager.registerModel('__mock_verifier_overloaded__', {
        modelName: '__mock_verifier_overloaded__',
        generate: async () => ({ text: 'ok', modelId: '__mock_verifier_overloaded__', metrics: { durationMs: 100, tokens: { prompt: 1, completion: 1, total: 2 } } }),
      });
      modelManager.registerModel('__mock_fast_healthy__', {
        modelName: '__mock_fast_healthy__',
        generate: async () => ({ text: 'ok', modelId: '__mock_fast_healthy__', metrics: { durationMs: 100, tokens: { prompt: 1, completion: 1, total: 2 } } }),
      });
      modelManager.setActiveModel('__mock_worker_a__');
      modelManager.stages.verifier = '__mock_verifier_overloaded__';
      modelManager.safetyFallbackChain = ['__mock_fast_healthy__'];
      modelManager.circuitBreaker.recordOverload('__mock_verifier_overloaded__', 10000);
      modelManager.circuitBreaker.circuitCooldowns.delete('__mock_verifier_overloaded__'); // HALF-OPEN but penalized

      let step = 0;
      harness.execute = async (_r, _t, _i, opts: any) => {
        seenModels.push(opts?.modelOverride ?? null);
        step++;
        if (step <= 2) {
          return `<agent_response><tool_call><skill>shell</skill><skillName>runCommandAsync</skillName><args>{}</args></tool_call></agent_response>`;
        }
        return `<agent_response><final_response>Recovered</final_response></agent_response>`;
      };
      try {
        const s: any = { sessionId: 'esc-thresh-test', profile: { profileId: 'developer', name: 'Dev' }, context: { role: 'developer', layer: {} }, history: [] };
        await agentLoop.runStep(s, 'test esc', [], { apiCalls: 0, tokens: 0 }, 0, null, null, {
          executeTool: (tc, se, it) => engine._executeTool(tc, se, it),
          isReadOnlyShellCommand,
          formatOutput: (t) => t,
          truncateForHistory: (t) => t,
        });
        assert.strictEqual(seenModels[1], null, 'Single tool failure (streak=1) must stay on worker model');
        assert.strictEqual(seenModels[2], '__mock_fast_healthy__', 'Second tool failure must escalate to healthy candidate over penalized verifier');
      } finally {
        harness.execute = origHarnessExec;
        modelManager.stages = origStages;
        modelManager.safetyFallbackChain = origSafety;
        modelManager.circuitBreaker.reset();
        modelManager.models.delete('__mock_worker_a__');
        modelManager.models.delete('__mock_verifier_overloaded__');
        modelManager.models.delete('__mock_fast_healthy__');
        modelManager.setActiveModel(origActive);
      }
    }
    console.log('    ✅ FallbackRouter single TPM check, CircuitBreaker health penalty & escalation verified');

    // ── 5. DOLL tool normalization & profile skill alignment ─────────────────
    console.log('  ▶ 5. Verifying DOLL tool SSOT normalization & isolated profile alignment...');
    {
      const norm = normalizeDollAllowedTools(['web.searchAsync', 'file.writeFileAsync']);
      assert.ok(norm.includes('web.searchWebAsync'), `Legacy web.searchAsync must resolve to web.searchWebAsync, got: ${JSON.stringify(norm)}`);

      const dollsDbPath = path.join(tmpDir, 'dolls.db');
      const dollMgr = new DollManager(dollsDbPath);
      const genome = dollMgr.initDefaultDoll({ name: 'Aria' });
      // Inject legacy typo into saved genome to verify load-time normalization
      genome.autonomy.allowedTools = ['web.searchAsync', 'file.writeFileAsync'];
      dollMgr.store.saveDoll(genome);
      const reloaded = dollMgr.store.getDoll(genome.id)!;
      assert.ok(reloaded.autonomy.allowedTools.includes('web.searchWebAsync'));

      let observedSkills: string[] = [];
      let writeExecSuccess = false;
      dollMgr.updateDriveConfig(genome.id, 'craft', { enabled: true, weight: 0.99, cooldownMinutes: 0 });
      await dollMgr.tickHeartbeatIfDueAsync({
        force: true,
        now: new Date('2026-12-14T05:00:00Z'), // 14:00 KST (outside Quiet Hours)
        runner: {
          run: async (sess) => {
            observedSkills = [...(sess.context?.skills || [])];
            const exec = await engine._executeTool(
              { request_id: 'doll-file-1', skill: 'file', skillName: 'writeFileAsync', args: { filePath: 'notes/test_note.md', data: 'hello doll' } },
              sess,
              0
            );
            writeExecSuccess = Boolean(exec.toolResult?.success);
            return {
              output: JSON.stringify({ summary: 'Wrote note cleanly', shareWithUser: false, artifacts: ['notes/test_note.md'] }),
              stats: { tokens: 100, apiCalls: 1 },
            };
          },
        },
      });
      assert.ok(observedSkills.includes('file'), `Doll session skills must include 'file' derived from craft allowedTools, got: ${JSON.stringify(observedSkills)}`);
      assert.strictEqual(writeExecSuccess, true, 'Doll must be able to execute file.writeFileAsync inside isolated workspace without chat profile block');
      dollMgr.store.close();
    }
    console.log('    ✅ DOLL tool normalization & profile alignment verified');

    // ── 6. DomainLibrary reflection deduplication & entity cleanup ───────────
    console.log('  ▶ 6. Verifying DomainLibrary deduplication & tag stripping...');
    {
      const lib = new DomainLibrary({ storageDir: path.join(tmpDir, 'domain-lib') });
      const lesson = lib.reflect({
        taskPrompt: '안티그래비티 화면에 단축키 클릭 입력해줘',
        resultOutput: '완료',
        success: true,
        toolCalls: [
          { tool: 'system', error: '<tool_observation skill="system" status="error">Tool failed: &quot;System.Object[]&quot; error 1</tool_observation>' },
          { tool: 'system', error: '<tool_observation skill="system" status="error">Tool failed: &quot;System.Object[]&quot; error 2</tool_observation>' },
          { tool: 'system', error: '<tool_observation skill="system" status="error">Tool failed: &quot;System.Object[]&quot; error 3</tool_observation>' },
        ],
      });
      assert.strictEqual(lib.detectDomain('안티그래비티 화면에 클릭해줘'), 'desktop-automation');
      assert.strictEqual(lesson.toolGuidance.length, 1, `Duplicate failures must collapse into 1 line, got: ${JSON.stringify(lesson.toolGuidance)}`);
      assert.ok(lesson.toolGuidance[0].includes('(x3)'), `Collapsed entry must carry count (x3), got: ${lesson.toolGuidance[0]}`);
      assert.ok(!lesson.toolGuidance[0].includes('<tool_observation') && !lesson.toolGuidance[0].includes('&quot;'), 'Raw XML/HTML entities must be stripped');
      assert.ok(!lesson.keyLearnings.some((k) => k.includes('Single Responsibility Principle')), 'Desktop turn must not get unrelated SRP boilerplate');
      (lib as any)._db?.close?.();
    }
    console.log('    ✅ DomainLibrary deduplication & cleanup verified');

    console.log('\n🎉 [Success] Telegram Loop Hardening Suite passed 100% cleanly!\n');
  } finally {
    computerUseGuard.reset();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

runSuite().catch((err) => {
  console.error('❌ [Failure] Telegram Loop Hardening Suite failed:', err);
  process.exit(1);
});
