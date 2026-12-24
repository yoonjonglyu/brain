// tests/harness/doll-work-interaction.test.ts
// Verifies Transparent SD Sticker Pack, Zero-Token Expression Mapper, Density Policy, Telegram sendSticker & SSE agent:activity

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import dollManager, {
  DEFAULT_EXPRESSION_STATES,
  DollManager,
  StickerPackManager,
  beginTurnOnTracker,
  createTurnStickerTracker,
  recordStickerDispatched,
  resolveDollExpression,
  shouldDispatchSticker,
} from '../../src/modules/dolls/index.js';
import {
  createGatewayDollCompanionHook,
  emitAgentActivityFromSignal,
  resetSessionStickerTrackers,
} from '../../src/gateway/doll-companion-hook.js';
import { GatewayProgressStreamer } from '../../src/gateway/progress-updater.js';
import { CircuitBreaker } from '../../src/models/circuit-breaker.js';
import { inspectSelfAsync } from '../../src/agent-tools/self/index.js';
import { globalEventBus } from '../../src/kernel/event-bus.js';
import { TelegramBotProvider } from '../../src/gateway/providers/telegram.js';
import { dollHandler } from '../../src/commands/doll.js';

process.env.BRAIN_TEST_RUN = '1';

async function runTests() {
  console.log('🧪 [Doll Work Interaction Suite] Verifying SD Stickers, Mapper, Policy & Hooks...\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-doll-interaction-'));
  const prevDataDir = process.env.BRAIN_DATA_DIR;
  process.env.BRAIN_DATA_DIR = tmpDir;

  try {
    // 1. Sticker Pack Manifest & 7 Transparent PNG/WebP Assets
    const packMgr = new StickerPackManager();
    const manifest = packMgr.getManifest('aria');
    assert.strictEqual(manifest.transparent, true, 'Manifest must declare transparent=true');
    assert.strictEqual(manifest.size, 512, 'Manifest sticker size must be 512');

    for (const st of DEFAULT_EXPRESSION_STATES) {
      const pngRes = packMgr.resolveStickerFile('aria', st, 'png');
      const webpRes = packMgr.resolveStickerFile('aria', st, 'webp');
      assert.ok(pngRes && fs.existsSync(pngRes.filePath), `Missing transparent PNG for state '${st}'`);
      assert.ok(webpRes && fs.existsSync(webpRes.filePath), `Missing transparent WebP for state '${st}'`);

      // Verify PNG header is RGBA (colorType 6) and 512x512
      const pngHeader = fs.readFileSync(pngRes.filePath).subarray(0, 29);
      assert.strictEqual(pngHeader.subarray(12, 16).toString('ascii'), 'IHDR', `Invalid PNG IHDR for ${st}`);
      const width = pngHeader.readUInt32BE(16);
      const height = pngHeader.readUInt32BE(20);
      const colorType = pngHeader.readUInt8(25);
      assert.strictEqual(width, 512, `Expected 512px width for ${st}`);
      assert.strictEqual(height, 512, `Expected 512px height for ${st}`);
      assert.strictEqual(colorType, 6, `Expected RGBA PNG colorType=6 (alpha channel) for ${st}`);
    }
    console.log('  ✅ 1. Verified 7 transparent 512x512 RGBA PNG + WebP sticker assets & manifest');

    // 2. Deterministic Zero-Token Expression Mapper
    const rAwait = resolveDollExpression({ type: 'interrupt', skill: 'shell', skillName: 'runCommandAsync' });
    assert.strictEqual(rAwait.state, 'awaiting');
    assert.strictEqual(rAwait.isCritical, true);

    const rTakeover = resolveDollExpression({ code: 'HUMAN_TAKEOVER_DETECTED' });
    assert.strictEqual(rTakeover.state, 'sweating');
    assert.strictEqual(rTakeover.isCritical, true);

    const rObs = resolveDollExpression({ type: 'tool_call', skill: 'file', skillName: 'readFileAsync' });
    assert.strictEqual(rObs.state, 'observing');
    assert.strictEqual(rObs.isCritical, false);

    const rWork = resolveDollExpression({ type: 'tool_call', skill: 'editor', skillName: 'editFileAsync' });
    assert.strictEqual(rWork.state, 'working');

    const rSuccess = resolveDollExpression({ type: 'final_response' });
    assert.strictEqual(rSuccess.state, 'success');
    assert.strictEqual(rSuccess.isMilestone, true);

    const rResting = resolveDollExpression({}, { inQuietHours: true });
    assert.strictEqual(rResting.state, 'resting');

    const rIdle = resolveDollExpression({}, { inQuietHours: false });
    assert.strictEqual(rIdle.state, 'idle');
    console.log('  ✅ 2. Deterministic zero-token expression mapping verified across all 7 states');

    // 3. Density Policy, Casual Chat Suppression & Cross-Turn Anti-Spam Cooldown Rules
    const trackerExpr = createTurnStickerTracker();
    // Casual 0-tool 1-turn chat must NOT spam working/success stickers
    const dCasualStart = shouldDispatchSticker(
      rWork,
      trackerExpr,
      { sessionId: 's1', density: 'expressive', signalType: 'thinking', toolsUsedInTurn: 0, iterationCount: 1 },
      1000
    );
    assert.strictEqual(dCasualStart.dispatch, false, 'Casual 0-tool thinking turn must not dispatch sticker');

    const dCasualEnd = shouldDispatchSticker(
      rSuccess,
      trackerExpr,
      { sessionId: 's1', density: 'expressive', signalType: 'final_response', toolsUsedInTurn: 0, iterationCount: 1 },
      5000
    );
    assert.strictEqual(dCasualEnd.dispatch, false, 'Casual 0-tool 1-turn reply must not dispatch completion sticker');

    const d1 = shouldDispatchSticker(
      rObs,
      trackerExpr,
      { sessionId: 's1', density: 'expressive', signalType: 'tool_call', toolsUsedInTurn: 1, iterationCount: 1 },
      10_000
    );
    assert.strictEqual(d1.dispatch, true, 'Expressive mode should dispatch opening observing sticker on tool_call');
    recordStickerDispatched(trackerExpr, rObs.state, 10_000);

    // Same state within cooldown blocked
    const d2 = shouldDispatchSticker(
      rObs,
      trackerExpr,
      { sessionId: 's1', density: 'expressive', signalType: 'tool_call', toolsUsedInTurn: 2, iterationCount: 1 },
      15_000
    );
    assert.strictEqual(d2.dispatch, false, 'Duplicate state within cooldown should be blocked');

    // Too-soon transition (<25s) blocked by cooldown
    const dTooSoon = shouldDispatchSticker(
      rWork,
      trackerExpr,
      { sessionId: 's1', density: 'expressive', signalType: 'tool_call', toolsUsedInTurn: 2, iterationCount: 2 },
      20_000
    );
    assert.strictEqual(dTooSoon.dispatch, false, 'Transition within 25s cooldown must be blocked');

    // Different state after 25s cooldown allowed
    const d3 = shouldDispatchSticker(
      rWork,
      trackerExpr,
      { sessionId: 's1', density: 'expressive', signalType: 'tool_call', toolsUsedInTurn: 2, iterationCount: 2 },
      40_000
    );
    assert.strictEqual(d3.dispatch, true, 'Expressive transition after 25s cooldown should dispatch');
    recordStickerDispatched(trackerExpr, rWork.state, 40_000);

    // Next turn within 90s cross-turn cooldown blocked (critical HITL still bypasses!)
    beginTurnOnTracker(trackerExpr);
    const dCrossTurnBlocked = shouldDispatchSticker(
      rObs,
      trackerExpr,
      { sessionId: 's1', density: 'expressive', signalType: 'tool_call', toolsUsedInTurn: 1, iterationCount: 1 },
      60_000
    );
    assert.strictEqual(dCrossTurnBlocked.dispatch, false, 'Cross-turn sticker within 90s cooldown must be blocked');

    // Critical HITL bypasses cross-turn & per-turn cooldowns
    const d4 = shouldDispatchSticker(
      rAwait,
      trackerExpr,
      { sessionId: 's1', density: 'expressive', signalType: 'interrupt', iterationCount: 1 },
      61_000
    );
    assert.strictEqual(d4.dispatch, true, 'Critical HITL interrupt must bypass normal cooldowns');

    // Quiet density suppresses normal & success stickers
    const trackerQuiet = createTurnStickerTracker();
    assert.strictEqual(
      shouldDispatchSticker(rSuccess, trackerQuiet, { sessionId: 's2', density: 'quiet', toolsUsedInTurn: 2, iterationCount: 3 }, 1000).dispatch,
      false,
      'Quiet density must not dispatch stickers'
    );

    // Milestone density requires >= 3 iterations for success sticker
    const trackerMile = createTurnStickerTracker();
    assert.strictEqual(
      shouldDispatchSticker(rObs, trackerMile, { sessionId: 's3', density: 'milestone', signalType: 'tool_call', toolsUsedInTurn: 1, iterationCount: 1 }, 1000).dispatch,
      false,
      'Milestone mode must skip intermediate observing sticker'
    );
    assert.strictEqual(
      shouldDispatchSticker(rSuccess, trackerMile, { sessionId: 's3', density: 'milestone', signalType: 'final_response', toolsUsedInTurn: 2, iterationCount: 3 }, 1000).dispatch,
      true,
      'Milestone mode must dispatch success sticker after >= 3 iterations'
    );
    console.log('  ✅ 3. Density policy, casual-turn suppression, cross-turn cooldown & critical bypass verified');

    // 4. DollStore default density = expressive & /doll density command
    const isolated = new DollManager(path.join(tmpDir, 'isolated-density.db'));
    const genome = isolated.initDefaultDoll({ name: 'Aria' });
    assert.strictEqual(genome.channel.interactionDensity, 'expressive', 'Default Doll density must be expressive');
    assert.strictEqual(genome.channel.sendStickers, true, 'Default sendStickers must be true');

    // Use global dollManager for /doll density CLI test + SSE hook test
    const mounted = dollManager.initDefaultDoll({ name: 'Aria' });
    // Fixed policy clock: CI and developers may run in any timezone or quiet hour.
    mounted.autonomy.timezone = 'UTC';
    mounted.autonomy.quietHours = { start: 23, end: 8 };
    dollManager.store.saveDoll(mounted);
    const densityRes = await dollHandler.execute(['density', 'milestone', 'stickers:off'], {} as any);
    assert.ok(densityRes && densityRes.output.includes('milestone'), '/doll density should update density');
    assert.strictEqual(dollManager.getMountedDoll()?.channel.sendStickers, false);

    // Reset back to expressive + ON and verify SSE + Telegram companion hook
    await dollHandler.execute(['density', 'expressive', 'stickers:on'], {} as any);
    resetSessionStickerTrackers();

    const seenEvents: any[] = [];
    const listener = (p: any) => { seenEvents.push(p); };
    globalEventBus.on('agent:activity', listener);

    const dispatchedFiles: any[] = [];
    const mockProvider = {
      sendSticker: async (filePath: string | Buffer, opts?: Record<string, any>) => {
        dispatchedFiles.push({ filePath: String(filePath), opts });
        return { ok: true };
      },
    };
    const hookCasual = createGatewayDollCompanionHook({
      provider: mockProvider,
      targetId: 999998,
      sessionId: 'telegram:casual-only',
      now: new Date('2026-12-24T12:00:00Z'),
    });
    hookCasual.onProgress({ type: 'thinking', iteration: 1 });
    hookCasual.onFinal({ interrupted: false });
    assert.strictEqual(dispatchedFiles.length, 0, 'Casual 1-turn message with no tools must not send stickers');

    const hook = createGatewayDollCompanionHook({
      provider: mockProvider,
      targetId: 999999,
      sessionId: 'telegram:999999',
      now: new Date('2026-12-24T12:00:00Z'),
    });

    emitAgentActivityFromSignal('telegram:999999', { type: 'thinking', iteration: 1 });
    hook.onProgress({ type: 'tool_call', skill: 'editor', skillName: 'editFileAsync', iteration: 2 });
    hook.onFinal({ interrupted: false });

    globalEventBus.off('agent:activity', listener);
    assert.ok(seenEvents.length >= 2, 'Expected agent:activity EventBus emissions');
    assert.ok(seenEvents.some((e) => e.state === 'working'), 'Expected working activity emission');
    assert.ok(seenEvents.some((e) => e.state === 'success'), 'Expected success activity emission');
    assert.ok(dispatchedFiles.length >= 1, 'Expected Telegram WebP sticker dispatch on tool turn');
    assert.ok(dispatchedFiles[0].filePath.endsWith('.webp'), 'Dispatched Telegram sticker must be WebP');
    console.log('  ✅ 4. DollStore defaults, /doll density command, casual-chat skip, SSE & Gateway hook verified');

    // 5. TelegramBotProvider.sendSticker FormData multipart transport (mocked global fetch)
    const prevFetch = globalThis.fetch;
    let capturedUrl = '';
    let capturedBody: any = null;
    (globalThis as any).fetch = async (urlStr: string, init: any) => {
      capturedUrl = urlStr;
      capturedBody = init?.body;
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 42 } }),
      };
    };
    try {
      const tg = new TelegramBotProvider({ botToken: 'test-token-123', chatId: '12345' });
      const sampleWebp = packMgr.resolveStickerFile('aria', 'working', 'webp')!.filePath;
      const sendRes = await tg.sendSticker(sampleWebp, { disable_notification: true });
      assert.strictEqual(sendRes.ok, true);
      assert.ok(capturedUrl.endsWith('/sendSticker'), `Expected /sendSticker endpoint, got ${capturedUrl}`);
      assert.ok(capturedBody instanceof FormData, 'Expected FormData body in sendSticker');
    } finally {
      globalThis.fetch = prevFetch;
    }
    console.log('  ✅ 5. TelegramBotProvider.sendSticker FormData multipart API verified');

    // 6. GatewayProgressStreamer duplicate-edit suppression, CircuitBreaker 503 backoff & RSI architecture inspect
    let updateCalls = 0;
    const streamer = new GatewayProgressStreamer({
      minIntervalMs: 1,
      sendMessage: async () => 101,
      updateMessage: async () => { updateCalls += 1; },
      deleteMessage: async () => {},
    });
    await streamer.start('⏳ Analyzing...');
    await streamer.pushStep('Step A');
    await new Promise((r) => setTimeout(r, 250));
    await streamer.pushStep('Step A'); // duplicate step must not re-call editMessageText
    await new Promise((r) => setTimeout(r, 250));
    await streamer.finish();
    assert.strictEqual(updateCalls, 1, 'Duplicate progress steps must not issue redundant editMessageText calls');

    const cb = new CircuitBreaker();
    cb.recordOverload('test-overloaded-model');
    const firstCooldown = (cb.circuitCooldowns.get('test-overloaded-model') || 0) - Date.now();
    cb.recordOverload('test-overloaded-model');
    const secondCooldown = (cb.circuitCooldowns.get('test-overloaded-model') || 0) - Date.now();
    assert.ok(secondCooldown > firstCooldown + 15_000, 'Repeated overload must escalate cooldown exponentially');

    const selfReport = await inspectSelfAsync('architecture', 24);
    assert.ok(selfReport.sections.architecture?.srcModules?.includes('modules'), 'RSI self.inspectSelfAsync architecture must report src modules');
    assert.strictEqual(selfReport.readOnly, true);
    console.log('  ✅ 6. GatewayProgressStreamer dedupe, CircuitBreaker exponential 503 backoff & RSI architecture inspection verified');

    console.log('\n🎉 All Doll Work Interaction checks PASSED!\n');
  } finally {
    if (prevDataDir !== undefined) process.env.BRAIN_DATA_DIR = prevDataDir;
    else delete process.env.BRAIN_DATA_DIR;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ [Doll Work Interaction Suite] Failed:', err);
  process.exit(1);
});
