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
  createTurnStickerTracker,
  recordStickerDispatched,
  resolveDollExpression,
  shouldDispatchSticker,
} from '../../src/modules/dolls/index.js';
import { createGatewayDollCompanionHook, emitAgentActivityFromSignal } from '../../src/gateway/doll-companion-hook.js';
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

    // 3. Density Policy & Anti-Spam Cooldown Rules
    const trackerExpr = createTurnStickerTracker();
    const d1 = shouldDispatchSticker(rObs, trackerExpr, { sessionId: 's1', density: 'expressive' }, 1000);
    assert.strictEqual(d1.dispatch, true, 'Expressive mode should dispatch opening observing sticker');
    recordStickerDispatched(trackerExpr, rObs.state, 1000);

    // Same state within cooldown blocked
    const d2 = shouldDispatchSticker(rObs, trackerExpr, { sessionId: 's1', density: 'expressive' }, 3000);
    assert.strictEqual(d2.dispatch, false, 'Duplicate state within cooldown should be blocked');

    // Different state after cooldown allowed
    const d3 = shouldDispatchSticker(rWork, trackerExpr, { sessionId: 's1', density: 'expressive' }, 10_000);
    assert.strictEqual(d3.dispatch, true, 'Expressive transition after cooldown should dispatch');
    recordStickerDispatched(trackerExpr, rWork.state, 10_000);

    // Critical HITL bypasses normal per-turn cooldown
    const d4 = shouldDispatchSticker(rAwait, trackerExpr, { sessionId: 's1', density: 'expressive' }, 11_000);
    assert.strictEqual(d4.dispatch, true, 'Critical HITL interrupt must bypass normal cooldown');

    // Quiet density suppresses normal & success stickers
    const trackerQuiet = createTurnStickerTracker();
    assert.strictEqual(
      shouldDispatchSticker(rSuccess, trackerQuiet, { sessionId: 's2', density: 'quiet' }, 1000).dispatch,
      false,
      'Quiet density must not dispatch stickers'
    );

    // Milestone density requires >= 3 iterations for success sticker
    const trackerMile = createTurnStickerTracker();
    assert.strictEqual(
      shouldDispatchSticker(rObs, trackerMile, { sessionId: 's3', density: 'milestone', iterationCount: 1 }, 1000).dispatch,
      false,
      'Milestone mode must skip intermediate observing sticker'
    );
    assert.strictEqual(
      shouldDispatchSticker(rSuccess, trackerMile, { sessionId: 's3', density: 'milestone', iterationCount: 3 }, 1000).dispatch,
      true,
      'Milestone mode must dispatch success sticker after >= 3 iterations'
    );
    console.log('  ✅ 3. Density policy (expressive / milestone / quiet + cooldown/critical bypass) verified');

    // 4. DollStore default density = expressive & /doll density command
    const isolated = new DollManager(path.join(tmpDir, 'isolated-density.db'));
    const genome = isolated.initDefaultDoll({ name: 'Aria' });
    assert.strictEqual(genome.channel.interactionDensity, 'expressive', 'Default Doll density must be expressive');
    assert.strictEqual(genome.channel.sendStickers, true, 'Default sendStickers must be true');

    // Use global dollManager for /doll density CLI test + SSE hook test
    dollManager.initDefaultDoll({ name: 'Aria' });
    const densityRes = await dollHandler.execute(['density', 'milestone', 'stickers:off'], {} as any);
    assert.ok(densityRes && densityRes.output.includes('milestone'), '/doll density should update density');
    assert.strictEqual(dollManager.getMountedDoll()?.channel.sendStickers, false);

    // Reset back to expressive + ON and verify SSE + Telegram companion hook
    await dollHandler.execute(['density', 'expressive', 'stickers:on'], {} as any);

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
    const hook = createGatewayDollCompanionHook({
      provider: mockProvider,
      targetId: 999999,
      sessionId: 'telegram:999999',
    });

    emitAgentActivityFromSignal('telegram:999999', { type: 'thinking', iteration: 1 });
    hook.onProgress({ type: 'tool_call', skill: 'editor', skillName: 'editFileAsync', iteration: 2 });
    hook.onFinal({ interrupted: false });

    globalEventBus.off('agent:activity', listener);
    assert.ok(seenEvents.length >= 2, 'Expected agent:activity EventBus emissions');
    assert.ok(seenEvents.some((e) => e.state === 'working'), 'Expected working activity emission');
    assert.ok(seenEvents.some((e) => e.state === 'success'), 'Expected success activity emission');
    assert.ok(dispatchedFiles.length >= 1, 'Expected Telegram WebP sticker dispatch via hook');
    assert.ok(dispatchedFiles[0].filePath.endsWith('.webp'), 'Dispatched Telegram sticker must be WebP');
    console.log('  ✅ 4. DollStore defaults, /doll density command, SSE event bus & Gateway sticker hook verified');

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
