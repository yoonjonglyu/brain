import '../../src/composition/bootstrap.js';
import { runDesktopOperation } from '../../src/modules/desktop/operation-context.js';
// tests/skills/desktop-computer-use.test.ts
// Comprehensive verification suite for App-Agnostic Multimodal Vision Pipeline,
// DesktopDriver, ComputerUseGuard, Upgraded System Tools, and /desktop CLI commands.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { WindowsBridgeExecutor } from '../../src/modules/desktop/windows-bridge-executor.js';
import modelManager from '../../src/models/index.js';
import { resolveModelCapabilities } from '../../src/models/capabilities.js';
import { OpenAICompatibleProvider } from '../../src/models/providers/base.js';
import { GoogleProvider } from '../../src/models/providers/google.js';
import { AnthropicProvider } from '../../src/models/providers/anthropic.js';
import harness from '../../src/harness/index.js';
import contextRouter from '../../src/core/context/context-router.js';
import { extractAndStripVisionImages } from '../../src/core/engine/response-dispatcher.js';
import { downloadGatewayAttachment, extractVisionImagesFromAttachments } from '../../src/gateway/media-handler.js';
import {
  desktopDriver,
  computerUseGuard,
  normToPhysical,
  physicalToNorm,
  type DesktopExecutor,
} from '../../src/modules/desktop/index.js';
import * as systemSkill from '../../src/agent-tools/system/index.js';
import runner from '../../src/core/engine/runner.js';

async function runDesktopComputerUseSuite() {
  console.log('🖥️ [Desktop Computer Use Suite] Testing Vision Pipeline, Guardrails, Driver, System Tools & CLI...\n');

  const dummyImg = {
    mimeType: 'image/jpeg',
    base64: Buffer.from('fake-jpeg-bytes').toString('base64'),
    label: 'test-frame',
  };

  try {
    // ── 1. Multimodal Provider Image Payloads ────────────────────────────────
    console.log('  ▶ 1. Verifying multimodal image parts across OpenAI / Google / Anthropic / Harness...');

    // 1A. OpenAI-Compatible Provider
    let capturedOaiPayload: any = null;
    const oai = new OpenAICompatibleProvider({
      modelName: 'gpt-4o-test',
      apiKey: 'dummy',
      capabilities: { supportsSystemInstruction: true },
    });
    oai.ai = {
      chat: {
        completions: {
          create: async (payload: any) => {
            capturedOaiPayload = payload;
            return { choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } };
          },
        },
      },
    } as any;
    await oai.generate('Look at screen', { system: 'sys', images: [dummyImg] });
    const oaiUserMsg = capturedOaiPayload.messages.find((m: any) => m.role === 'user');
    assert.ok(Array.isArray(oaiUserMsg.content), 'OpenAI user message content must be multimodal parts array');
    assert.strictEqual(oaiUserMsg.content[1].type, 'image_url');
    assert.ok(oaiUserMsg.content[1].image_url.url.startsWith('data:image/jpeg;base64,'));

    // 1B. Google Provider
    let capturedGoogleReq: any = null;
    const gProv = new GoogleProvider({ modelName: 'gemini-test', apiKey: 'dummy' });
    gProv.ai = {
      models: {
        generateContent: async (req: any) => {
          capturedGoogleReq = req;
          return { text: 'ok', usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 } };
        },
      },
    };
    await gProv.generate('Inspect this', { system: 'sys', images: [dummyImg] });
    assert.ok(Array.isArray(capturedGoogleReq.contents), 'Google contents must be array');
    assert.strictEqual(capturedGoogleReq.contents[0].parts[1].inlineData.mimeType, 'image/jpeg');
    assert.strictEqual(capturedGoogleReq.contents[0].parts[1].inlineData.data, dummyImg.base64);

    // 1C. Anthropic Provider
    const origFetch = globalThis.fetch;
    let capturedAnthropicBody: any = null;
    (globalThis as any).fetch = async (_url: any, init: any) => {
      capturedAnthropicBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          content: [{ type: 'text', text: 'ok' }],
          usage: { input_tokens: 10, output_tokens: 2 },
        }),
      };
    };
    try {
      const aProv = new AnthropicProvider({ modelName: 'claude-test', apiKey: 'dummy' });
      await aProv.generate('Click button', { system: 'sys', images: [dummyImg] });
      assert.ok(Array.isArray(capturedAnthropicBody.messages[0].content));
      assert.strictEqual(capturedAnthropicBody.messages[0].content[0].type, 'image');
      assert.strictEqual(capturedAnthropicBody.messages[0].content[0].source.data, dummyImg.base64);
    } finally {
      globalThis.fetch = origFetch;
    }

    // 1D. Harness -> ModelManager -> Provider image forwarding
    const origActiveModel = modelManager.getActiveModelId();
    let harnessCapturedImages: any[] | undefined;
    modelManager.registerModel('__test_vision_mock__', {
      modelName: '__test_vision_mock__',
      generate: async (_prompt: string, opts: any) => {
        harnessCapturedImages = opts?.images;
        return {
          text: '<final_response>Seen frame</final_response>',
          modelId: '__test_vision_mock__',
          metrics: { durationMs: 1, tokens: { prompt: 1, completion: 1, total: 2 } },
        };
      },
    });
    modelManager.setActiveModel('__test_vision_mock__');
    try {
      await harness.execute('developer', '', 'Describe active screen', { images: [dummyImg] });
      assert.ok(Array.isArray(harnessCapturedImages) && harnessCapturedImages.length === 1);
      assert.strictEqual(harnessCapturedImages![0].base64, dummyImg.base64);
    } finally {
      modelManager.models.delete('__test_vision_mock__');
      delete modelManager.modelSettings['__test_vision_mock__'];
      modelManager.setActiveModel(origActiveModel);
    }
    console.log('    ✅ Multimodal provider & Harness image routing verified');

    // ── 2. Image Observation Decay in ResponseDispatcher ─────────────────────
    console.log('  ▶ 2. Verifying ResponseDispatcher _visionImage extraction, stripping & 2-frame decay...');
    const fakeSession: any = { context: {} };
    for (let i = 1; i <= 3; i++) {
      const tr: any = {
        success: true,
        output: JSON.stringify({
          success: true,
          step: i,
          _visionImage: { mimeType: 'image/jpeg', base64: `frame-${i}`, label: `f${i}` },
        }),
      };
      extractAndStripVisionImages(fakeSession, tr, { skill: 'system', skillName: 'inspectDesktopAsync' });
      assert.ok(!tr.output.includes('_visionImage'), 'Raw base64 _visionImage must be stripped from tool output');
    }
    assert.strictEqual(fakeSession.context._pendingVisionImages.length, 2, 'Max 2 recent vision frames must be kept');
    assert.strictEqual(fakeSession.context._pendingVisionImages[0].base64, 'frame-2');
    assert.strictEqual(fakeSession.context._pendingVisionImages[1].base64, 'frame-3');
    assert.strictEqual(fakeSession.context._desktopActive, true);
    console.log('    ✅ Image Observation Decay & base64 XML stripping verified');

    // ── 3. ComputerUseGuard Policies ─────────────────────────────────────────
    console.log('  ▶ 3. Verifying ComputerUseGuard safety rules...');
    computerUseGuard.reset();

    // Sensitive app & title blocklist
    assert.strictEqual(computerUseGuard.checkWindowAllowed({ processName: '1Password', title: 'Vault' }).code, 'SENSITIVE_APP_BLOCKED');
    assert.strictEqual(computerUseGuard.checkWindowAllowed({ processName: 'chrome', title: '카드 결제 Checkout' }).code, 'SENSITIVE_APP_BLOCKED');

    // Window Scope Lock
    computerUseGuard.setAllowApps(['Code', 'Photoshop']);
    assert.strictEqual(computerUseGuard.checkWindowAllowed({ processName: 'Code', title: 'index.ts - VS Code' }).allowed, true);
    assert.strictEqual(computerUseGuard.checkWindowAllowed({ processName: 'Photoshop', title: 'poster.psd' }).allowed, true);
    assert.strictEqual(computerUseGuard.checkWindowAllowed({ processName: 'notepad', title: 'notes.txt' }).code, 'SCOPE_LOCK_VIOLATION');
    computerUseGuard.setAllowApps([]);

    // Risky hotkeys
    assert.strictEqual(computerUseGuard.checkHotkeyAllowed('Ctrl+Alt+Delete').code, 'RISKY_HOTKEY_BLOCKED');
    assert.strictEqual(computerUseGuard.checkHotkeyAllowed('Alt+F4').code, 'RISKY_HOTKEY_BLOCKED');
    assert.strictEqual(computerUseGuard.checkHotkeyAllowed('Alt+F4', true).allowed, true);
    assert.strictEqual(computerUseGuard.checkHotkeyAllowed('Ctrl+Shift+P').allowed, true);

    // Human takeover detection
    computerUseGuard.setForceTakeoverCheckForTests(true);
    computerUseGuard.recordAgentCursorMove(200, 200);
    const takeoverRes = computerUseGuard.checkHumanTakeover({ x: 850, y: 200 });
    assert.strictEqual(takeoverRes.allowed, false);
    assert.strictEqual(takeoverRes.code, 'HUMAN_TAKEOVER_DETECTED');
    computerUseGuard.setForceTakeoverCheckForTests(false);
    computerUseGuard.resumeKillSwitch();

    // Kill-Switch
    computerUseGuard.engageKillSwitch('Unit test stop');
    assert.strictEqual(computerUseGuard.isKillSwitchEngaged(), true);
    assert.strictEqual(computerUseGuard.checkWindowAllowed({ processName: 'Code', title: 'Ok' }).code, 'KILL_SWITCH_ENGAGED');
    computerUseGuard.resumeKillSwitch();
    assert.strictEqual(computerUseGuard.isKillSwitchEngaged(), false);
    console.log('    ✅ ComputerUseGuard rules verified');

    // ── 4. Multi-Monitor Coordinate Normalization + Mocked DesktopDriver ─────
    console.log('  ▶ 4. Verifying DPI-independent 0..1000 coords, SoM clickElement & Unicode typing...');
    const virtualScreen = {
      virtualLeft: -1920,
      virtualTop: 0,
      virtualWidth: 3840,
      virtualHeight: 1080,
      primaryWidth: 1920,
      primaryHeight: 1080,
      dpiScale: 1.5,
    };
    const pxCenter = normToPhysical(500, 500, virtualScreen);
    assert.ok(Math.abs(pxCenter.x - 0) <= 2, 'Center of dual [-1920..+1920) screen must map near X=0');
    assert.ok(Math.abs(pxCenter.y - 540) <= 2);
    const backNorm = physicalToNorm(pxCenter.x, pxCenter.y, virtualScreen);
    assert.ok(Math.abs(backNorm.x - 500) <= 2);

    const events: any[] = [];
    let currentCursor = { x: 0, y: 0 };
    let showMarks = true;
    let failCapture = false;
    let unknownWindow = false;
    let nativeStatus: "invoked" | "unsupported" | "stale" | "failed" | undefined;
    let activeWin = {
      handle: '1001',
      pid: 4242,
      processName: 'Code',
      title: 'Visual Studio Code',
      bounds: { x: 0, y: 0, width: 1200, height: 900 },
      isActive: true,
      isMinimized: false,
      isMaximized: false,
    };

    const mockExec: DesktopExecutor = {
      async getScreenInfo() { return virtualScreen; },
      async getCursorPosition() { return currentCursor; },
      async listWindows(filter) {
        const list = [
          activeWin,
          { handle: '2002', pid: 5555, processName: 'Photoshop', title: 'banner.psd', bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, isActive: false, isMinimized: false, isMaximized: true },
        ];
        return filter ? list.filter((w) => w.processName.toLowerCase().includes(filter.toLowerCase())) : list;
      },
      async getActiveWindow() { return unknownWindow ? null : activeWin; },
      async focusWindow(target) {
        events.push({ op: 'focus', target });
        if (target.toLowerCase().includes('photoshop') || target === '2002') {
          activeWin = { handle: '2002', pid: 5555, processName: 'Photoshop', title: 'banner.psd', bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, isActive: true, isMinimized: false, isMaximized: true };
        }
        return { success: true, window: activeWin };
      },
      async capture(opts) {
        events.push({ op: 'capture', opts });
        if (failCapture) throw new Error('fixture capture failure');
        return {
          format: opts.format,
          width: 1280,
          height: 360,
          originalWidth: 3840,
          originalHeight: 1080,
          screen: virtualScreen,
          activeWindow: activeWin,
          base64: Buffer.from('mock-frame-bytes').toString('base64'),
          sizeBytes: 16,
          uiElements: opts.includeUiTree && showMarks
            ? [{ name: 'Run Build', controlType: 'Button', automationId: 'btnBuild', runtimeId: nativeStatus ? '1:2:3' : undefined, isEnabled: true, isOffscreen: false, boundsPhysical: { x: 900, y: 100, width: 120, height: 40 } }]
            : [],
        };
      },
      async move(pxX, pxY) { currentCursor = { x: pxX, y: pxY }; events.push({ op: 'move', pxX, pxY }); },
      async click(pxX, pxY, button, doubleClick) { currentCursor = { x: pxX, y: pxY }; events.push({ op: 'click', pxX, pxY, button, doubleClick }); },
      async drag(x1, y1, x2, y2, button) { currentCursor = { x: x2, y: y2 }; events.push({ op: 'drag', x1, y1, x2, y2, button }); },
      async scroll(pxX, pxY, deltaX, deltaY) { events.push({ op: 'scroll', pxX, pxY, deltaX, deltaY }); },
      async typeText(text) { events.push({ op: 'type', text }); },
      async sendHotkey(keys) { events.push({ op: 'hotkey', keys }); },
      async getUiTree() { return []; },
      async invokeElement() { events.push({ op: "native-invoke" }); return {status: nativeStatus || "unsupported"}; },
    };

    desktopDriver.setCustomExecutor(mockExec);

    const inspectRes = await systemSkill.inspectDesktopAsync('', true, true);
    assert.strictEqual(inspectRes.success, true);
    assert.strictEqual(inspectRes.elementCount, 1);
    assert.ok(inspectRes._visionImage?.base64, 'inspectDesktopAsync must attach _visionImage');

    const somClickRes = await systemSkill.clickElementAsync(1);
    assert.strictEqual(somClickRes.success, true);
    assert.strictEqual(somClickRes.elementName, 'Run Build');
    assert.strictEqual(somClickRes.verification?.verified, false, 'Unchanged frame must not falsely verify the outcome');
    assert.strictEqual(somClickRes.verification?.outcome, 'no_change_observed');
    assert.strictEqual(somClickRes.dispatched, true);
    assert.ok(somClickRes.verification?.driftWarning, 'Unchanged mock frame must surface driftWarning');

    // Reusing the same SoM markId after a mutating action must be blocked as stale
    const staleSomRes = await systemSkill.clickElementAsync(1);
    assert.strictEqual(staleSomRes.success, false);
    assert.strictEqual(staleSomRes.code, 'STALE_SOM_CACHE');

    // Re-inspecting then switching active window must trigger WINDOW_DRIFT_DETECTED
    await systemSkill.inspectDesktopAsync('', true, true);
    activeWin = { handle: '2002', pid: 5555, processName: 'Photoshop', title: 'banner.psd', bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, isActive: true, isMinimized: false, isMaximized: true };
    const driftRes = await systemSkill.clickElementAsync(1);
    assert.strictEqual(driftRes.success, false);
    assert.strictEqual(driftRes.code, 'WINDOW_DRIFT_DETECTED');
    activeWin = { handle: '1001', pid: 4242, processName: 'Code', title: 'Visual Studio Code', bounds: { x: 0, y: 0, width: 1200, height: 900 }, isActive: true, isMinimized: false, isMaximized: false };

    // Empty/failed capture, geometry drift and cross-session marks must not dispatch input.
    await systemSkill.inspectDesktopAsync('', true, true);
    let clickCount = events.filter(e => e.op === 'click').length;
    showMarks = false;
    assert.strictEqual((await systemSkill.inspectDesktopAsync('', true, true)).elementCount, 0);
    assert.strictEqual((await desktopDriver.clickElement(1)).success, false);
    showMarks = true;
    await systemSkill.inspectDesktopAsync('', true, true);
    failCapture = true;
    await assert.rejects(() => desktopDriver.capture({includeUiTree: true}));
    failCapture = false;
    assert.strictEqual((await desktopDriver.clickElement(1)).success, false);
    await systemSkill.inspectDesktopAsync('', true, true);
    activeWin = {...activeWin, bounds: {...activeWin.bounds, x: 5}};
    assert.strictEqual((await desktopDriver.clickElement(1)).code, 'WINDOW_DRIFT_DETECTED');
    assert.strictEqual((await desktopDriver.click(500,500)).code, 'WINDOW_DRIFT_DETECTED');
    activeWin = {...activeWin, bounds: {...activeWin.bounds, x: 0}};
    await systemSkill.inspectDesktopAsync('', true, true);
    unknownWindow = true;
    assert.strictEqual((await desktopDriver.clickElement(1)).success, false);
    unknownWindow = false;
    await runDesktopOperation('fixture:A','inspect',()=>desktopDriver.capture({includeUiTree: true}));
    assert.strictEqual((await runDesktopOperation('fixture:B','click',()=>desktopDriver.clickElement(1))).code, 'STALE_SOM_CACHE');
    assert.strictEqual(events.filter(e => e.op === 'click').length, clickCount);
    const oldObservation = await systemSkill.inspectDesktopAsync('', true, true);
    const latestObservation = await systemSkill.inspectDesktopAsync('', true, true);
    assert.notStrictEqual(oldObservation.observationId, latestObservation.observationId);
    assert.strictEqual((await desktopDriver.clickElement(1, 'left', false, 'Run Build', oldObservation.observationId)).code, 'STALE_SOM_CACHE');
    assert.strictEqual((await desktopDriver.clickElement(999)).success, false);
    assert.strictEqual((await systemSkill.mouseClickAsync(1200,100)).code, 'INVALID_COORDINATES');
    assert.strictEqual((await desktopDriver.click(Number.NaN,100)).code, 'INVALID_COORDINATES');
    assert.strictEqual((await desktopDriver.clickElement(1, 'left', false, 'Wrong Target')).code, 'MARK_TARGET_MISMATCH');
    assert.strictEqual(events.filter(e => e.op === 'click').length, clickCount);
    nativeStatus = 'invoked';
    await systemSkill.inspectDesktopAsync('', true, true);
    assert.strictEqual((await desktopDriver.clickElement(1)).dispatchMethod, 'uia_invoke');
    assert.strictEqual(events.filter(e => e.op === 'click').length, clickCount);
    nativeStatus = 'failed';
    await systemSkill.inspectDesktopAsync('', true, true);
    assert.strictEqual((await desktopDriver.clickElement(1)).success, false);
    assert.strictEqual(events.filter(e => e.op === 'click').length, clickCount);
    nativeStatus = 'unsupported';
    await systemSkill.inspectDesktopAsync('', true, true);
    assert.strictEqual((await desktopDriver.clickElement(1)).success, true);
    assert.strictEqual(events.filter(e => e.op === 'click').length, clickCount+1);
    nativeStatus = undefined;
    await systemSkill.inspectDesktopAsync('', true, true);

    const typeRes = await systemSkill.typeKeysAsync('안녕하세요 Brain Desktop!');
    assert.strictEqual(typeRes.success, true);
    assert.strictEqual(events.find((e) => e.op === 'type').text, '안녕하세요 Brain Desktop!');

    const dragRes = await systemSkill.mouseDragAsync(200, 300, 700, 800);
    assert.strictEqual(dragRes.success, true);
    assert.strictEqual(events.find((e) => e.op === 'drag').button, 'left');

    const scrollRes = await systemSkill.mouseScrollAsync(500, 500, -240, 0);
    assert.strictEqual(scrollRes.success, true);
    assert.strictEqual(events.find((e) => e.op === 'scroll').deltaY, -240);

    const hotkeyRes = await systemSkill.sendHotkeyAsync('^s');
    assert.strictEqual(hotkeyRes.success, true);
    assert.strictEqual(hotkeyRes.hotkey, 'ctrl+s');

    const focusRes = await systemSkill.focusWindowAsync('Photoshop');
    assert.strictEqual(focusRes.success, true);
    assert.strictEqual(focusRes.window.processName, 'Photoshop');

    // Kill-Switch blocks inspect/click/type through tools
    computerUseGuard.engageKillSwitch('Emergency stop test');
    const blockedClick = await systemSkill.mouseClickAsync(500, 500);
    assert.strictEqual(blockedClick.success, false);
    assert.strictEqual(blockedClick.blocked, true);
    assert.strictEqual(blockedClick.code, 'KILL_SWITCH_ENGAGED');
    computerUseGuard.resumeKillSwitch();
    console.log('    ✅ System tools (inspect/clickElement/drift/stale-SoM/drag/scroll/Unicode/hotkey/focus) verified');

    // ── 5. /desktop CLI Slash Command ────────────────────────────────────────
    console.log('  ▶ 5. Verifying /desktop (/cu, /remote) slash commands...');
    const session = await runner.initialize();
    const stRes = await runner.handleSlashCommand(session, '/desktop status');
    assert.ok(stRes?.output.includes('Remote Desktop & Computer Use Status'));

    const winRes = await runner.handleSlashCommand(session, '/cu windows');
    assert.ok(winRes?.output.includes('Photoshop') || winRes?.output.includes('Code'));

    const allowRes = await runner.handleSlashCommand(session, '/desktop allow Code,Photoshop');
    assert.ok(allowRes?.output.includes('Scope Lock Updated'));
    assert.deepStrictEqual(computerUseGuard.getPolicy().allowApps, ['Code', 'Photoshop']);

    await runner.handleSlashCommand(session, '/desktop allow clear');
    assert.deepStrictEqual(computerUseGuard.getPolicy().allowApps, []);

    const stopCmdRes = await runner.handleSlashCommand(session, '/remote stop');
    assert.ok(stopCmdRes?.output.includes('Kill-Switch Engaged'));
    assert.strictEqual(computerUseGuard.isKillSwitchEngaged(), true);

    const resumeCmdRes = await runner.handleSlashCommand(session, '/desktop resume');
    assert.ok(resumeCmdRes?.output.includes('Resumed'));
    assert.strictEqual(computerUseGuard.isKillSwitchEngaged(), false);
    console.log('    ✅ /desktop CLI commands verified');

    // ── 6. Audit Hardening Checks (Routing, Vision Cap, Policy Persistence, Model Reload, TG Media) ──
    console.log('  ▶ 6. Verifying audit hardening (GUI routing, supportsVision, policy persistence, model reload, TG media)...');

    // 6A. GUI/Desktop natural-language routing -> system skill
    const guiPlan1 = contextRouter.route('포토샵에서 버튼 클릭해줘');
    assert.ok(guiPlan1.activeSkills.includes('system'), `Expected system skill for GUI query, got [${guiPlan1.activeSkills.join(', ')}]`);
    const guiPlan2 = contextRouter.route('[Desktop: Code] 빌드 버튼 클릭해줘');
    assert.ok(guiPlan2.activeSkills.includes('system'), `Expected system skill for [Desktop:] context, got [${guiPlan2.activeSkills.join(', ')}]`);

    // 6B. Vision capability inference & override
    assert.strictEqual(resolveModelCapabilities({ modelName: 'deepseek-r1' }).supportsVision, false);
    assert.strictEqual(resolveModelCapabilities({ modelName: 'gemma-4-31b' }).supportsVision, true);
    assert.strictEqual(resolveModelCapabilities({ modelName: 'deepseek-r1', capabilities: { supportsVision: true } }).supportsVision, true);

    // 6C. Durable desktop policy persistence (never restores killSwitchEngaged)
    const tmpPolDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-cu-pol-'));
    try {
      const polFile = path.join(tmpPolDir, 'desktop-policy.json');
      computerUseGuard.setPolicyFilePath(polFile);
      computerUseGuard.setAllowApps(['Code', 'Photoshop']);
      computerUseGuard.engageKillSwitch('Transient stop');
      assert.strictEqual(fs.existsSync(polFile), true, 'Policy JSON must be persisted');
      computerUseGuard.loadPersistedPolicy();
      assert.deepStrictEqual(computerUseGuard.getPolicy().allowApps, ['Code', 'Photoshop']);
      assert.strictEqual(computerUseGuard.isKillSwitchEngaged(), false, 'Kill-Switch must not auto-engage on reload');
    } finally {
      computerUseGuard.setPolicyFilePath(null);
      computerUseGuard.reset();
      fs.rmSync(tmpPolDir, { recursive: true, force: true });
    }

    // 6D. ModelManager options.model compatibility & reloadProviders preserving custom mocks
    const origActive = modelManager.getActiveModelId();
    modelManager.registerModel('__test_reload_preserve__', {
      modelName: '__test_reload_preserve__',
      generate: async () => ({ text: 'ok', modelId: '__test_reload_preserve__', metrics: { durationMs: 1, tokens: { prompt: 1, completion: 1, total: 2 } } }),
    });
    try {
      const chain = (modelManager as any)._prepareExecution('hi', { model: 'gemma-4-31b' });
      assert.strictEqual(chain[0], 'gemma-4-31b', '_prepareExecution must honor legacy options.model');
      modelManager.reloadProviders();
      assert.strictEqual(modelManager.models.has('__test_reload_preserve__'), true, 'reloadProviders must preserve mock models');
    } finally {
      modelManager.models.delete('__test_reload_preserve__');
      delete modelManager.modelSettings['__test_reload_preserve__'];
      modelManager.setActiveModel(origActive);
    }

    // 6E. Telegram getFile attachment resolution & vision image extraction
    const savedFetch = globalThis.fetch;
    (globalThis as any).fetch = async (urlStr: string) => {
      if (String(urlStr).includes('/getFile?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, result: { file_path: 'photos/shot_1.png' } }),
        };
      }
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'),
      };
    };
    let downloadedPath: string | undefined;
    try {
      const dlAtt = await downloadGatewayAttachment(
        { platform: 'telegram', name: 'shot.png', mimeType: 'image/png', fileId: 'FILE_123' },
        'tg-test-sess',
        {},
        { telegramBotToken: 'SECRET_BOT_TOKEN' }
      );
      assert.ok(dlAtt.localPath && fs.existsSync(dlAtt.localPath), 'Telegram attachment must download to scratch');
      downloadedPath = dlAtt.localPath;
      assert.ok(!String(dlAtt.url || '').includes('SECRET_BOT_TOKEN'), 'Bot token must not leak into attachment metadata');
      const vImgs = extractVisionImagesFromAttachments([dlAtt]);
      assert.strictEqual(vImgs.length, 1);
      assert.strictEqual(vImgs[0].mimeType, 'image/png');
      assert.ok(vImgs[0].base64.length > 10);
    } finally {
      globalThis.fetch = savedFetch;
      if (downloadedPath && fs.existsSync(downloadedPath)) {
        fs.rmSync(path.dirname(downloadedPath), { recursive: true, force: true });
      }
    }
    console.log('    ✅ Audit hardening checks verified');

    // ── 7. Live Bridge, Profile Skill Isolation, Feedback XML & Repeat Loop Breaker ──
    console.log('  ▶ 7. Verifying profile skill isolation, feedback XML unwrap, duplicate loop breaker & live bridge...');
    const { default: orchestrator } = await import('../../src/core/skills/orchestrator.js');
    const { default: promptBook } = await import('../../src/prompts/index.js');
    const { buildToolFeedbackXml } = await import('../../src/protocol/builder.js');
    const { default: responseDispatcher } = await import('../../src/core/engine/response-dispatcher.js');

    // 7A. Chat profile never exposes unauthorized system/git/shell skills
    const chatProfile = orchestrator.getProfile('chat');
    const chatSess = { profile: chatProfile || undefined, context: { role: 'chat', skills: chatProfile?.skills || [] } };
    const chatPlan = contextRouter.route('지금 컴퓨터 스크린샷 찍는게 가능한가?', chatSess as any, { roleId: 'chat', compactModel: true });
    assert.ok(!chatPlan.activeSkills.includes('system') && !chatPlan.inactiveSkills.includes('system'), 'Chat profile must NOT advertise unauthorized system skill');
    assert.ok(!chatPlan.activeSkills.includes('git') && !chatPlan.inactiveSkills.includes('git'), 'Chat profile must NOT advertise unauthorized git skill');

    // 7B. Developer profile selects system for desktop/computer-use & browser prompts even with stale file ledger
    const staleDevSess: any = {
      profile: orchestrator.getProfile('developer'),
      history: [{ turn: 1, input: 'read file', output: 'ok' }],
      context: {
        role: 'developer',
        skills: orchestrator.getProfile('developer')?.skills,
        ledger: {
          entities: {
            'file:README.md': { key: 'file:README.md', namespace: 'file', label: 'README.md', updatedTurn: 1 },
          },
          recentActions: [{ turn: 1, tool: 'file.readFileAsync', ok: true, summary: 'ok' }],
          pinnedFacts: [],
        },
      },
    };
    const cuScreenPlan = contextRouter.route('컴퓨터 유즈 테스트중이라 지금 컴퓨터 화면', staleDevSess, { roleId: 'developer', compactModel: true });
    assert.ok(cuScreenPlan.activeSkills.includes('system'), `Expected system for computer use screen prompt, got [${cuScreenPlan.activeSkills.join(', ')}]`);
    const cuChromePlan = contextRouter.route('크롬브라우저를 실행시켜서 구글에 ryuislabs 검색해줘', staleDevSess, { roleId: 'developer', compactModel: true });
    assert.ok(cuChromePlan.activeSkills.includes('system') || cuChromePlan.activeSkills.includes('shell'), 'Expected system or shell for chrome launch');

    // 7C. Tool feedback includes <args> & PromptBook must not double-wrap internal harness XML in CDATA
    const fbXml = buildToolFeedbackXml({
      request_id: 'req-dup-1',
      skill: 'shell',
      skillName: 'executeCommandAsync',
      args: { command: 'start chrome' },
      success: true,
      output: 'Command executed successfully.',
      summary: 'Command executed successfully.',
    });
    assert.ok(fbXml.includes('<args>'), 'Tool feedback XML must include <args>');
    const composedFb = promptBook.compose('developer', '', ['agent'], fbXml, { compactMode: true, iteration: 1 });
    assert.ok(!composedFb.user.includes(']] ]]><![CDATA['), 'Internal harness XML inside <user_input> must NOT split/corrupt inner CDATA');

    // 7D. ResponseDispatcher duplicate identical success guardrail (warns at 2, aborts at 3)
    const loopCtx: any = {
      session: { sessionId: 'loop-guard-test', context: { layer: { user_answer: 'open chrome' } } },
      currentInput: '',
      currentHistory: [],
      stats: { apiCalls: 1, tokens: 10 },
      iteration: 0,
      maxIterations: 10,
      onProgress: null,
      modelOverride: null,
      toolGuardrailTracker: {
        lastSignature: '',
        failureStreak: 0,
        lastToolName: '',
        toolNameFailureStreak: 0,
        lastSuccessSignature: 'shell.executeCommandAsync:{"command":"start chrome"}',
        identicalSuccessStreak: 1,
        pollingCount: 0,
      },
    };
    const fakeParsedDup: any = {
      tool_call: { request_id: 'r2', skill: 'shell', skillName: 'executeCommandAsync', args: { command: 'start chrome' }, isApproved: true },
    };
    const fakeExecFn = async () => ({
      toolResult: {
        request_id: 'r2',
        skill: 'shell',
        skillName: 'executeCommandAsync',
        args: { command: 'start chrome' },
        success: true,
        output: 'Command executed successfully.',
        summary: 'Command executed successfully.',
      },
    });
    const d2 = await responseDispatcher.handleToolCall(fakeParsedDup, '', loopCtx, fakeExecFn, () => true, (s) => s);
    assert.strictEqual(d2.action, 'continue', '2nd identical success should warn and continue once');
    assert.ok((await import('../../src/protocol/builder.js')).serializeTurnInputToXml(d2.nextInput).xml.includes('DUPLICATE CALL DETECTED'), '2nd identical success must inject <loop_warning>');

    const d3 = await responseDispatcher.handleToolCall(fakeParsedDup, '', loopCtx, fakeExecFn, () => true, (s) => s);
    assert.strictEqual(d3.action, 'return', '3rd consecutive identical success must gracefully break repeat loop');
    assert.ok(d3.result?.output?.includes('반복 호출'), 'Break result must explain duplicate stop clearly');

    // 7D-2. Verify DesktopDriver HUMAN_TAKEOVER_DETECTED returns doNotRetry: true & remediation
    {
      const mockTakeoverExec: DesktopExecutor = {
        getScreenInfo: async () => virtualScreen,
        getCursorPosition: async () => ({ x: 900, y: 200 }),
        listWindows: async () => [],
        getActiveWindow: async () => ({
          handle: '100',
          pid: 100,
          processName: 'notepad',
          title: 'Untitled - Notepad',
          bounds: { x: 0, y: 0, width: 800, height: 600 },
          isActive: true,
          isMinimized: false,
          isMaximized: false,
        }),
        focusWindow: async () => ({ success: true }),
        capture: async () => ({
          format: 'jpeg',
          width: 100,
          height: 100,
          originalWidth: 100,
          originalHeight: 100,
          sizeBytes: 1,
          base64: '',
          screen: virtualScreen,
        }),
        move: async () => {},
        click: async () => {},
        drag: async () => {},
        scroll: async () => {},
        typeText: async () => {},
        sendHotkey: async () => {},
        getUiTree: async () => [],
        dispose: async () => {},
      };
      desktopDriver.setCustomExecutor(mockTakeoverExec);
      computerUseGuard.setForceTakeoverCheckForTests(true);
      computerUseGuard.recordAgentCursorMove(100, 200);
      try {
        const blocked = await desktopDriver.click(500, 500, 'left', false, 'normalized');
        assert.strictEqual(blocked.success, false);
        assert.strictEqual(blocked.code, 'HUMAN_TAKEOVER_DETECTED');
        assert.strictEqual(blocked.doNotRetry, true, 'HUMAN_TAKEOVER_DETECTED must set doNotRetry: true');
        assert.ok(blocked.remediation && blocked.remediation.length > 0, 'HUMAN_TAKEOVER_DETECTED must include remediation guidance');
      } finally {
        computerUseGuard.setForceTakeoverCheckForTests(false);
        computerUseGuard.resumeKillSwitch();
      }
    }

    // 7E. Exercise the real RPC worker lifecycle without Win32/UIA or
    // any physical input: a synthetic child with the same JSON line protocol.
    {
      const children: ChildProcessWithoutNullStreams[] = [];
      const exitPromises: Promise<void>[] = [];
      const readyScript = [
        "console.log(JSON.stringify({ready:true}));",
        "require('node:readline').createInterface({input:process.stdin}).on('line',line=>{",
        "const req=JSON.parse(line);",
        `console.log(JSON.stringify({id:req.id,ok:true,data:${JSON.stringify(virtualScreen)}}));`,
        "});",
      ].join('\n');
      const executor = new WindowsBridgeExecutor({
        bootTimeoutMs: 2000,
        spawnWorker: () => {
          const script = children.length === 0 ? 'setInterval(() => {}, 1000)' : readyScript;
          const child = spawn(process.execPath, ['-e', script], { windowsHide: true, stdio: 'pipe' });
          children.push(child);
          exitPromises.push(new Promise<void>((resolve, reject) => {
            child.once('exit', () => resolve());
            child.once('error', reject);
          }));
          return child;
        },
      });
      let exitTimer: NodeJS.Timeout | undefined;
      try {
        await assert.rejects(executor.getScreenInfo(), /startup timed out/);
        assert.deepStrictEqual(await executor.getScreenInfo(), virtualScreen, 'Timed-out worker must not block a new handshake/RPC');
        assert.deepStrictEqual(await executor.getScreenInfo(), virtualScreen, 'Ready worker must be reusable');
        assert.strictEqual(children.length, 2);
        executor.dispose();
        await Promise.race([
          Promise.all(exitPromises),
          new Promise<never>((_, reject) => { exitTimer = setTimeout(() => reject(new Error('Synthetic bridge children did not exit')), 5000); }),
        ]);
      } finally {
        if (exitTimer) clearTimeout(exitTimer);
        executor.dispose();
        // Emergency test cleanup only for the exact synthetic child handles.
        for (const child of children) {
          if (child.exitCode === null && child.signalCode === null) child.kill();
        }
      }
    }

    // 7F. Real Windows bridge smoke is explicit opt-in: hosted runners cannot
    // guarantee a physical interactive desktop. Mock lifecycle/guard checks
    // above remain mandatory on every platform.
    if (process.platform === 'win32') {
      if (process.env.BRAIN_TEST_LIVE_DESKTOP === '1') {
        desktopDriver.setCustomExecutor(null);
        const health = await desktopDriver.getSessionHealth(true);
        assert.ok(health.interactive, `Live Windows bridge requires a verified interactive desktop: ${health.reason || 'headless'}`);
        try {
          const tStart = Date.now();
          const liveScreen = await desktopDriver.getScreenInfo(true);
          const elapsed = Date.now() - tStart;
          assert.ok(liveScreen.virtualWidth > 0 && liveScreen.virtualHeight > 0, 'Live Windows bridge must return virtual screen bounds');
          const maxMs = process.env.CI ? 20000 : 8000;
          assert.ok(elapsed < maxMs, `Live Windows bridge took too long: ${elapsed}ms`);
        } finally {
          await desktopDriver.dispose();
        }
      } else {
        console.log('    Skipping optional live Windows bridge check (set BRAIN_TEST_LIVE_DESKTOP=1 on an interactive desktop).');
      }
    }
    console.log('    ✅ Profile isolation, computer-use routing, XML unwrap, duplicate loop breaker & live bridge verified');

    console.log('\n🎉 [Success] Desktop Computer Use Suite passed 100% cleanly!\n');
  } finally {
    desktopDriver.setCustomExecutor(null);
    computerUseGuard.reset();
  }
}

runDesktopComputerUseSuite().catch((err) => {
  console.error('❌ [Failure] Desktop Computer Use test suite failed:', err);
  process.exit(1);
});
