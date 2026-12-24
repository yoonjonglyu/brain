// Opt-in, bounded live test: one configured Google model, synthetic data only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import type { DrivePlugin } from '../src/modules/dolls/types.js';

function argument(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
}

async function main() {
  const modelId = argument('--model') || 'gemma-4-26b';
  const envFile = argument('--env-file');
  const pauseMs = Math.max(0, Math.min(90_000, Number(argument('--pause-ms') || 0)));
  const exerciseBlocked = process.argv.includes('--exercise-blocked');
  // Only this provider's credential is loaded into process memory; no file copy or output.
  if (!process.env.GEMINI_API_KEY && envFile) {
    const key = dotenv.parse(fs.readFileSync(path.resolve(envFile))).GEMINI_API_KEY;
    if (key) process.env.GEMINI_API_KEY = key;
  }
  if (!process.env.GEMINI_API_KEY) throw new Error('Gemini credential unavailable. Supply GEMINI_API_KEY or --env-file.');
  // Refuse Vertex/private endpoints and avoid contacting other providers. No live workspace or user memory.
  process.env.GOOGLE_GENAI_USE_VERTEXAI = 'false';
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-doll-live-'));
  process.env.BRAIN_HOME = path.join(temp, 'home');
  process.env.BRAIN_DATA_DIR = path.join(temp, 'data');
  process.env.BRAIN_TEST_RUN = 'true';
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'warn';
  delete process.env.BRAIN_WORKSPACE;
  delete process.env.WORKSPACE_ROOT;
  delete process.env.DATA_PATH;
  delete process.env.LOG_PATH;
  const [{ default: models }, { default: manager }, { default: runner }, { default: stateManager }] =
    await Promise.all([
      import('../src/models/index.js'), import('../src/modules/dolls/index.js'),
      import('../src/core/engine/runner.js'), import('../src/infra/state/index.js')
    ]);
  try {
    const spec = models.modelSettings[modelId];
    if (!spec || spec.endpoint !== 'google' || !models.models.has(modelId)) throw new Error('Select a Google model from the repository registry.');
    for (const id of [...models.models.keys()]) if (id !== modelId) models.models.delete(id);
    models.setActiveModel(modelId);
    const priorInvoke = models._invokeModel.bind(models);
    let calls = 0;
    let actualTokens = 0;
    models._invokeModel = async (id, prompt, options) => {
      if (id !== modelId || ++calls > 12) throw new Error('Live test model/call limit reached.');
      if (!Number.isFinite(options?.dollOutputCap) || options.dollOutputCap > 1024) throw new Error('Unbounded Doll model call refused.');
      const output = await priorInvoke(id, prompt, options);
      actualTokens += Number(options?._callMeta?.usage?.total || 0);
      return output;
    };
    const genome = manager.initDefaultDoll({ id: 'synthetic-live-eval', name: 'LiveEval', userRelation: 'synthetic test identity' });
    genome.autonomy.allowedTools = [];
    genome.autonomy.maxDailyAutonomousRuns = 1;
    genome.autonomy.dailyTokenBudget = 9000;
    genome.autonomy.timezone = 'UTC';
    genome.autonomy.quietHours = { start: 0, end: 0 };
    for (const id of Object.keys(genome.drives) as (keyof typeof genome.drives)[]) {
      genome.drives[id].enabled = id === 'craft';
      genome.drives[id].cooldownMinutes = 0;
    }
    manager.store.saveDoll(genome);
    const focus = 'Synthetic three-step verification plan for an imaginary desk';
    const plugin: DrivePlugin = {
      id: 'craft', label: 'Synthetic test', allowedTools: [],
      evaluate: () => ({ driveId: 'craft', urgency: 1, focus, reason: 'Isolated live verification', journalKind: 'craft' }),
      buildPrompt: () => [
        'This is a synthetic verification. Do not use tools or contact anyone.',
        'Complete exactly one of three ordered phases based solely on the persisted intention checkpoint below.',
        'No checkpoint: phase A, identify a desk organization criterion. Set outcome continue, nextAction "phase B: classify objects".',
        'Checkpoint containing PHASE_A: phase B, classify imaginary objects. Set outcome continue, nextAction "phase C: verify plan".',
        'Checkpoint containing PHASE_B: phase C, verify the plan. Set outcome complete, nextAction empty.',
        'Emit ONLY the normal XML final_response that contains a JSON object. JSON keys: summary (brief and containing exactly one of PHASE_A, PHASE_B or PHASE_C), outcome, nextAction, shareWithUser:false, shareMessage:"", artifacts:[].',
      ].join('\n'),
    };
    manager.driveRegistry.register(plugin);
    let intentionId = '';
    let day = 0;
    const now = new Date();
    for (let i = 0; i < 3; i++) {
      if (i > 0 && pauseMs > 0) await new Promise(resolve => setTimeout(resolve, pauseMs));
      if (i === 1 && exerciseBlocked) {
        const before = manager.store.getIntention(genome.id, intentionId);
        const blocked = await manager.tickHeartbeatIfDueAsync({
          force: true, now: new Date(now.getTime() + day++ * 24 * 3600_000),
          dispatcher: async () => { throw new Error('Injected failure must not deliver'); },
          runner: { run: async () => ({ error: new Error('503 synthetic provider overload'), stats: { tokens: 0 } }) },
        });
        assert.equal(blocked.failed, true);
        assert.equal(blocked.intention?.status, 'blocked');
        assert.equal(blocked.intention?.id, intentionId);
        assert.equal(blocked.intention?.checkpoint, before?.checkpoint);
        assert.equal(blocked.intention?.nextAction, before?.nextAction);
        console.log(JSON.stringify({ injectedFailure: '503', checkpointPreserved: true, modelCalls: calls }));
        manager.store.close();
      }
      // Simulated day boundaries; actual provider requests and persistence, not elapsed real days.
      const at = new Date(now.getTime() + day++ * 24 * 3600_000);
      const result = await manager.tickHeartbeatIfDueAsync({
        force: true, now: at,
        dispatcher: async () => { throw new Error('Live test attempted external delivery'); },
        runner: { run: async (session, input, history) => {
          session.context.model = modelId;
          return runner.run(session, input, history);
        } },
      });
      const expected = ['PHASE_A', 'PHASE_B', 'PHASE_C'][i];
      const status = i < 2 ? 'active' : 'completed';
      console.log(JSON.stringify({ tick: i + 1, model: modelId, executed: result.executed,
        failed: result.failed || false, skippedReason: result.skippedReason || null,
        tokens: result.tokensUsed || 0, intentionStatus: result.intention?.status,
        checkpoint: result.intention?.checkpoint, nextAction: result.intention?.nextAction,
        ...(result.failed ? { diagnostic: String(result.output || 'unknown').replace(/AIza[A-Za-z0-9_-]{25,}/g, '[redacted]').replace(/([?&]key=)[^&\\s]+/gi, '$1[redacted]').slice(0, 300) } : {}) }));
      assert.equal(result.executed, true);
      assert.equal(result.failed, false);
      assert.equal(result.sharedWithUser, false);
      assert.ok(result.intention, 'Missing intention');
      assert.equal(result.intention.status, status);
      const phases = [...new Set(result.intention.checkpoint.match(/\bPHASE_[ABC]\b/g) || [])];
      assert.deepEqual(phases, [expected], 'Incorrect persisted phase');
      if (i < 2) assert.match(result.intention.nextAction, i === 0 ? /phase\s+B.*classify/i : /phase\s+C.*verify/i);
      if (!intentionId) intentionId = result.intention.id;
      assert.equal(result.intention.id, intentionId, 'Intention ID changed across ticks');
      manager.store.close();
      const restored = manager.store.listIntentions(genome.id).find(j => j.id === intentionId);
      assert.equal(restored?.checkpoint, result.intention.checkpoint, 'Checkpoint did not persist on reopen');
    }
    console.log(JSON.stringify({ result: 'PASS', model: modelId, ticks: 3, injectedFailure: exerciseBlocked, modelCalls: calls, reportedTokens: actualTokens }));
  } finally {
    manager.store.close();
    stateManager.close();
    const absolute = path.resolve(temp);
    const root = path.resolve(os.tmpdir());
    if (path.dirname(absolute) === root && path.basename(absolute).startsWith('brain-doll-live-')) {
      try { fs.rmSync(absolute, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }); } catch {}
    }
  }
}
main().then(() => process.exit(0)).catch(err => {
  // No request headers, credential, full provider responses, or real user data in the report.
  console.error('DOLL LIVE EVAL FAILED:', String(err?.message || err).slice(0, 500));
  process.exit(1);
});
