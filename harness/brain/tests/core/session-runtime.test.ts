// tests/core/session-runtime.test.ts
// Verifies Phase 2 Self-Contained SessionRuntime, typed TurnScope, ephemeral key stripping,
// and HITL pause -> resume desktopActive preservation (Audit P2-2 regression test).

import assert from 'assert';
import {
  SessionRuntime,
  getTurnScope,
  setDesktopActive,
  isDesktopActive,
  getPendingVisionImages,
  setPendingVisionImages,
  setActiveAbortSignal,
  getActiveAbortSignal,
  setLastTurnFailed,
  wasLastTurnFailed,
  resetTurnEphemeral,
  snapshotInterruptState,
  restoreInterruptState,
  stripEphemeralContextKeys,
} from '../../src/core/session/index.js';
import engine from '../../src/core/engine/engine.js';
import agentLoop from '../../src/core/engine/agent-loop.js';
import computerUseGuard from '../../src/modules/desktop/computer-use-guard.js';
import stateManager from '../../src/infra/state/index.js';
import { bootstrapBrainComposition } from '../../src/composition/bootstrap.js';

async function run() {
  console.log('🧪 [SessionRuntime & TurnScope Suite] Starting verification...\n');

  // 1. Per-session serialization & re-entrant locking + AbortSignal cleanup
  const runtime = new SessionRuntime();
  const s1: any = { sessionId: 'sess-lock-1', context: {}, history: [], metadata: {} };
  const s2: any = { sessionId: 'sess-lock-2', context: {}, history: [], metadata: {} };
  const events: string[] = [];

  const p1 = runtime.withSessionLock(s1, async () => {
    events.push('s1-start');
    assert.ok(getActiveAbortSignal(s1), 'AbortSignal must be bound inside lock');
    // Re-entrant acquisition on same session must not deadlock
    await runtime.withSessionLock(s1, async () => {
      events.push('s1-reenter');
    });
    await new Promise((r) => setTimeout(r, 25));
    events.push('s1-end');
  });
  const p2 = runtime.withSessionLock(s1, async () => {
    events.push('s1-second-start');
    events.push('s1-second-end');
  });
  const p3 = runtime.withSessionLock(s2, async () => {
    events.push('s2-concurrent');
  });
  await Promise.all([p1, p2, p3]);
  assert.strictEqual(events.indexOf('s1-end') < events.indexOf('s1-second-start'), true, 'Same-session turns must serialize');
  assert.ok(events.includes('s1-reenter'));
  assert.ok(events.includes('s2-concurrent'));
  assert.strictEqual(getActiveAbortSignal(s1), undefined, 'AbortSignal must be cleaned up after lock exits');

  runtime.accumulateSessionStats(s1, { apiCalls: 2, tokens: 120 });
  runtime.accumulateSessionStats(s1, { apiCalls: 1, tokens: 80 });
  assert.strictEqual(s1.metadata.totalApiCalls, 3);
  assert.strictEqual(s1.metadata.totalTokensUsed, 200);
  assert.strictEqual(runtime.nextHistoryTurn([{ turn: 4, input: 'a', output: 'b' } as any]), 5);
  assert.ok(runtime.capHistoryOutput('x'.repeat(200), 50).includes('Truncated'));
  console.log('  ✅ 1. SessionRuntime serialization, re-entrancy, AbortSignal & accounting verified');

  // 2. TurnScope isolation, interrupt preservation & ephemeral stripping
  const sA: any = { sessionId: 'scope-a', context: { role: 'developer', model: 'm1' } };
  const sB: any = { sessionId: 'scope-b', context: { role: 'chat' } };
  setDesktopActive(sA, true);
  setPendingVisionImages(sA, [
    { mimeType: 'image/jpeg', base64: 'aaa' },
    { mimeType: 'image/jpeg', base64: 'bbb' },
    { mimeType: 'image/jpeg', base64: 'ccc' },
  ]);
  assert.strictEqual(getPendingVisionImages(sA).length, 2, 'Vision images must cap at latest 2 frames');
  assert.strictEqual(isDesktopActive(sB), false, 'TurnScope must isolate sessions');

  setLastTurnFailed(sA, true);
  const snap = snapshotInterruptState(sA);
  assert.strictEqual(snap.desktopActive, true);
  assert.strictEqual(snap.visionImagesCount, 2);

  resetTurnEphemeral(sA, { preserveForInterrupt: true, preserveLastTurnFailed: true });
  assert.strictEqual(isDesktopActive(sA), true, 'Interrupt reset must preserve desktopActive');
  assert.strictEqual(wasLastTurnFailed(sA), true, 'resetTurnEphemeral must preserve lastTurnFailed when requested');
  assert.strictEqual(getPendingVisionImages(sA).length, 0);

  const sRestored: any = { sessionId: 'scope-restored', context: {} };
  restoreInterruptState(sRestored, snap);
  assert.strictEqual(isDesktopActive(sRestored), true, 'restoreInterruptState must restore desktopActive');
  assert.ok(getTurnScope(sRestored).desktopActive);

  setActiveAbortSignal(sA, new AbortController().signal);
  const stripped = stripEphemeralContextKeys({
    role: 'developer',
    _pendingVisionImages: [{ base64: 'secret' }],
    _activeAbortSignal: new AbortController().signal,
    _desktopActive: true,
    _turnOutboundAttachments: [{ type: 'photo' }],
    _turnMemoryRecall: [{}],
    _turnCrossChannelLines: ['x'],
    _lastApprovedToolSig: 'sig',
  });
  assert.deepStrictEqual(Object.keys(stripped), ['role'], 'stripEphemeralContextKeys must remove all transient keys');
  console.log('  ✅ 2. TurnScope isolation, interrupt preservation & ephemeral stripping verified');

  // 3. Audit P2-2 Regression: HITL resume restores desktopActive so Kill-Switch triggers immediately
  bootstrapBrainComposition();
  const sHitl: any = {
    sessionId: 'hitl-desktop-p22',
    profile: { profileId: 'developer', skills: ['system'] },
    context: { role: 'developer', skills: ['system'] },
    history: [],
    interrupted: {
      interruptId: 'int-p22-1',
      toolCall: { skill: 'system', skillName: 'mouseClickAsync', args: { x: 100, y: 100 } },
      state: { iteration: 0, currentHistory: [], stats: { apiCalls: 1, tokens: 10 }, desktopActive: true },
    },
  };
  stateManager.saveSessionSync(sHitl, true);
  computerUseGuard.engageKillSwitch('P2-2 regression test');
  try {
    const origExec = engine._executeTool.bind(engine);
    engine._executeTool = async () => ({
      toolResult: { request_id: 'r1', skill: 'system', skillName: 'mouseClickAsync', success: true, output: 'ok', summary: 'ok', tokens_used: 0 },
    });
    const origRunStep = agentLoop.runStep.bind(agentLoop);
    let sawDesktopActive = false;
    try {
      const res = await engine.resume(sHitl, 'int-p22-1', true, 'approved');
      sawDesktopActive = Boolean(res.isAborted && String(res.output).includes('Kill-Switch'));
      assert.strictEqual(sawDesktopActive, true, 'Kill-Switch MUST fire on resumed desktop session when desktopActive was preserved');
    } finally {
      engine._executeTool = origExec;
      agentLoop.runStep = origRunStep;
    }
  } finally {
    computerUseGuard.resumeKillSwitch();
    stateManager.deleteSession(sHitl.sessionId);
  }
  console.log('  ✅ 3. Audit P2-2 HITL resume desktopActive Kill-Switch regression verified');

  console.log('\n🎉 [Success] All SessionRuntime & TurnScope tests passed cleanly!');
}

run().catch((err) => {
  console.error('❌ SessionRuntime test failed:', err);
  process.exit(1);
});
