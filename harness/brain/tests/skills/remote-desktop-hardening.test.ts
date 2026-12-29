// tests/skills/remote-desktop-hardening.test.ts
// Regression suite for Session 0 isolation detection, AppCatalog resolution, Shell failure & stdin handling,
// Tool suggestion hints, Circuit-Breaker-aware escalation, Compactor deduplication, and Telegram HITL/photo UX.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import '../../src/composition/bootstrap.js';
import {
  desktopDriver,
  desktopSessionProbe,
  evaluateWindowsSessionState,
  appCatalog,
  normalizeAppQuery,
  scoreAppMatch,
  type DesktopExecutor,
} from '../../src/modules/desktop/index.js';
import * as systemSkill from '../../src/agent-tools/system/index.js';
import envSanitizer from '../../src/core/sandbox/env-sanitizer.js';
import { isReadOnlyShellCommand } from '../../src/guards/shell-guard.js';
import skillRegistry from '../../src/agent-tools/index.js';
import engine from '../../src/core/engine/engine.js';
import agentLoop from '../../src/core/engine/agent-loop.js';
import harness from '../../src/harness/index.js';
import modelManager from '../../src/models/index.js';
import { BudgetCompactor } from '../../src/core/context/budget/compactor.js';
import { DEFAULT_BUDGET_CONFIG } from '../../src/core/seeds/index.js';
import HarnessGateway from '../../src/gateway/index.js';
import TelegramBotProvider from '../../src/gateway/providers/telegram.js';
import runner from '../../src/core/engine/runner.js';
import PATHS from '../../src/infra/paths.js';
import pathGuard from '../../src/guards/path-guard.js';
import contextRouter from '../../src/core/context/context-router.js';
import promptBook from '../../src/prompts/index.js';
import responseDispatcher, { extractAndStripVisionImages } from '../../src/core/engine/response-dispatcher.js';
import { FallbackRouter } from '../../src/models/fallback-router.js';
import { CircuitBreaker } from '../../src/models/circuit-breaker.js';
import stateManager from '../../src/infra/state/index.js';
import { StateManager } from '../../src/infra/state/index.js';

async function runHardeningTests() {
  console.log('🧪 [Test Suite] Starting Remote Desktop & Telegram Hardening Suite...\n');

  // ── 1. DesktopSessionProbe & Session 0 Fail-Fast ──────────────────────────
  console.log('  ▶ 1. Testing DesktopSessionProbe (Session 0 detection & guard)...');
  {
    const s0 = evaluateWindowsSessionState({
      sessionId: 0,
      userInteractive: false,
      userName: 'SYSTEM',
      userProfile: 'C:\\WINDOWS\\system32\\config\\systemprofile',
    });
    assert.strictEqual(s0.interactive, false);
    assert.strictEqual(s0.isSystemAccount, true);
    assert.ok(s0.reason?.includes('Session 0'));
    assert.ok(s0.remediation?.includes('brain gateway startup'));

    const s1 = evaluateWindowsSessionState({
      sessionId: 1,
      userInteractive: true,
      userName: 'demo',
      userProfile: 'C:\\Users\\demo',
    });
    assert.strictEqual(s1.interactive, true);
    assert.strictEqual(s1.isSystemAccount, false);

    // Probe timeout/malformed output may leave a normal username but no
    // verified session ID. Never treat that as permission to access the GUI.
    for (const sessionId of [null, -1, NaN]) {
      const unknown = evaluateWindowsSessionState({
        sessionId,
        userInteractive: true,
        userName: 'demo',
        userProfile: 'C:\\Users\\demo',
      });
      assert.strictEqual(unknown.interactive, false);
      assert.match(unknown.reason || '', /could not verify/);
    }

    desktopDriver.setCustomExecutor(null);
    desktopSessionProbe.setCustomProbeForTests(async () => s0);
    try {
      const cap = await desktopDriver.capture({ format: 'jpeg' });
      assert.strictEqual(cap.success, false);
      assert.strictEqual(cap.code, 'SESSION_NOT_INTERACTIVE');
      assert.ok(cap.remediation?.includes('brain gateway'));

      const focus = await desktopDriver.focusWindow('Code');
      assert.strictEqual(focus.success, false);
      assert.strictEqual(focus.code, 'SESSION_NOT_INTERACTIVE');

      const openBlocked = await systemSkill.openAppAsync('Antigravity IDE');
      assert.strictEqual(openBlocked.success, false);
      assert.strictEqual(openBlocked.code, 'SESSION_NOT_INTERACTIVE');
    } finally {
      desktopSessionProbe.setCustomProbeForTests(null);
    }
    console.log('    ✅ Session 0 detection & fail-fast guards verified');
  }

  // ── 2. Sandbox EnvSanitizer OS Shell Variables ────────────────────────────
  console.log('  ▶ 2. Testing EnvSanitizer OS shell variables & secret stripping...');
  {
    const sanitized = envSanitizer.sanitize({}, {
      PATH: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\demo',
      LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local',
      APPDATA: 'C:\\Users\\demo\\AppData\\Roaming',
      PROGRAMFILES: 'C:\\Program Files',
      DISPLAY: ':0',
      OPENAI_API_KEY: 'dummy-openai-fixture',
      TELEGRAM_BOT_TOKEN: 'dummy-telegram-fixture',
      DB_PASSWORD: 'dummy-db-fixture',
    });
    assert.strictEqual(sanitized.LOCALAPPDATA, 'C:\\Users\\demo\\AppData\\Local');
    assert.strictEqual(sanitized.APPDATA, 'C:\\Users\\demo\\AppData\\Roaming');
    assert.strictEqual(sanitized.USERPROFILE, 'C:\\Users\\demo');
    assert.strictEqual(sanitized.PROGRAMFILES, 'C:\\Program Files');
    assert.strictEqual(sanitized.DISPLAY, ':0');
    assert.strictEqual(sanitized.OPENAI_API_KEY, undefined);
    assert.strictEqual(sanitized.TELEGRAM_BOT_TOKEN, undefined);
    assert.strictEqual(sanitized.DB_PASSWORD, undefined);
    console.log('    ✅ Non-secret OS env vars preserved & secrets stripped');
  }

  // ── 3. AppCatalog Fuzzy Discovery & Verified openAppAsync Errors ──────────
  console.log('  ▶ 3. Testing AppCatalog dynamic resolution & openAppAsync non-false-success...');
  {
    assert.strictEqual(normalizeAppQuery('Antigravity IDE.lnk'), 'antigravity ide');
    appCatalog.setCustomProviderForTests(async () => [
      {
        name: 'Antigravity IDE',
        executablePath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe',
        source: 'desktop',
      },
      {
        name: 'Visual Studio Code',
        executablePath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe',
        source: 'start_menu',
        aliases: ['VSCode', 'Code'],
      },
    ]);
    desktopSessionProbe.setCustomProbeForTests(async () => ({
      interactive: true,
      platform: process.platform,
      sessionId: 1,
      userName: 'demo',
      isSystemAccount: false,
      checkedAt: Date.now(),
    }));
    try {
      assert.ok(scoreAppMatch('AntigravityIDE', (await appCatalog.list())[0]) >= 90);
      const resolved = await appCatalog.resolve('AntigravityIDE');
      assert.ok(resolved.best);
      assert.strictEqual(
        resolved.best!.entry.executablePath,
        'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe'
      );

      const findRes = await systemSkill.findAppsAsync('vscode');
      assert.strictEqual(findRes.success, true);
      assert.strictEqual(findRes.apps[0].name, 'Visual Studio Code');

      const missingOpen = await systemSkill.openAppAsync('totally-nonexistent-app-xyz-999');
      assert.strictEqual(missingOpen.success, false, 'Missing app must NOT return false success');
      assert.ok(missingOpen.error.includes('not found'));
    } finally {
      appCatalog.setCustomProviderForTests(null);
      desktopSessionProbe.setCustomProbeForTests(null);
    }
    console.log('    ✅ AppCatalog fuzzy matching & openAppAsync failure verification passed');
  }

  // ── 4. Shell Stdin Non-Hang, Exit Code Failure Propagation & Guard Policy ─
  console.log('  ▶ 4. Testing shell stdin EOF, exit-code error propagation & read-only policy...');
  {
    const stdinEofOut = await skillRegistry.run('shell', 'executeCommandAsync', {
      command: 'node -e "let n=0; process.stdin.on(\'data\',d=>n+=d.length); process.stdin.on(\'end\',()=>console.log(\'EOF_OK:\'+n))"',
      waitMsBeforeAsync: 2000,
    });
    assert.ok(String(stdinEofOut).includes('EOF_OK:0'), `Non-daemon stdin should close cleanly, got: ${stdinEofOut}`);

    const failExec = await engine._executeTool({
      request_id: 'sh-fail-1',
      skill: 'shell',
      skillName: 'executeCommandAsync',
      args: { command: 'node -e "console.log(\'bad out\'); process.exit(2)"' },
    });
    assert.strictEqual(failExec.toolResult.success, false, 'Non-zero exit code must produce toolResult.success === false');
    assert.ok(String(failExec.toolResult.output).includes('Error (Exit Code 2):'));

    assert.strictEqual(isReadOnlyShellCommand('tasklist | findstr /i "node"'), true);
    assert.strictEqual(isReadOnlyShellCommand('where node'), true);
    assert.strictEqual(isReadOnlyShellCommand('git log | powershell -c whoami'), false);
    console.log('    ✅ Shell stdin non-hang, exit-code detection & policy verified');
  }

  // ── 5. SkillRegistry Unknown Function Suggestion ──────────────────────────
  console.log('  ▶ 5. Testing SkillRegistry tool hallucination suggestion...');
  {
    let errMsg = '';
    try {
      await skillRegistry.run('shell', 'runCommandAsync', { command: 'echo hi' });
    } catch (e: any) {
      errMsg = e.message;
    }
    assert.ok(errMsg.includes("Did you mean 'executeCommandAsync'?"), `Unexpected error: ${errMsg}`);
    assert.ok(errMsg.includes('Available functions:'));
    console.log('    ✅ Tool hallucination suggestion verified');
  }

  // ── 6. AgentLoop Circuit-Breaker-Aware Escalation & Compactor Dedupe ──────
  console.log('  ▶ 6. Testing Circuit-Breaker-aware escalation & chat_summary deduplication...');
  {
    const origExecute = harness.execute;
    const origActive = modelManager.getActiveModelId();
    const origStages = { ...modelManager.stages };
    const seenOverrides: any[] = [];

    modelManager.registerModel('__mock_worker__', {
      modelName: '__mock_worker__',
      generate: async () => ({ text: 'ok', modelId: '__mock_worker__', metrics: { durationMs: 1, tokens: { prompt: 1, completion: 1, total: 2 } } }),
    });
    modelManager.registerModel('__mock_verifier_broken__', {
      modelName: '__mock_verifier_broken__',
      generate: async () => { throw new Error('503 broken'); },
    });
    modelManager.setActiveModel('__mock_worker__');
    modelManager.stages.verifier = '__mock_verifier_broken__';
    for (let i = 0; i < 4; i++) modelManager.circuitBreaker.recordFailure('__mock_verifier_broken__');

    let stepIdx = 0;
    harness.execute = async (_role, _tpl, _inp, opts: any) => {
      seenOverrides.push(opts?.modelOverride ?? null);
      stepIdx++;
      if (stepIdx === 1) {
        return `<agent_response><tool_call><skill>shell</skill><skillName>runCommandAsync</skillName><args>{}</args></tool_call></agent_response>`;
      }
      return `<agent_response><final_response>Done cleanly</final_response></agent_response>`;
    };

    try {
      const testSess: any = {
        sessionId: 'cb-esc-test',
        profile: { profileId: 'developer', name: 'Dev' },
        context: { role: 'developer', template: '', layer: {} },
        history: [],
      };
      const loopRes = await agentLoop.runStep(
        testSess,
        'Run command',
        [],
        { apiCalls: 0, tokens: 0 },
        0,
        null,
        null,
        {
          executeTool: (tc, s, it) => engine._executeTool(tc, s, it),
          isReadOnlyShellCommand,
          formatOutput: (t) => t,
          truncateForHistory: (t) => t,
        }
      );
      assert.strictEqual(loopRes.output, 'Done cleanly');
      assert.ok(
        seenOverrides.every((ov) => ov !== '__mock_verifier_broken__'),
        `Escalation must NOT pick open circuit-breaker model, got: ${JSON.stringify(seenOverrides)}`
      );
    } finally {
      harness.execute = origExecute;
      modelManager.stages = origStages;
      modelManager.circuitBreaker.reset();
      modelManager.models.delete('__mock_worker__');
      modelManager.models.delete('__mock_verifier_broken__');
      delete modelManager.modelSettings['__mock_worker__'];
      delete modelManager.modelSettings['__mock_verifier_broken__'];
      modelManager.setActiveModel(origActive);
    }

    const compactor = new BudgetCompactor(() => DEFAULT_BUDGET_CONFIG, (t) => String(t || '').length);
    const sumSess: any = { context: { layer: {} } };
    compactor.mergeIntoChatSummary(sumSess, '[Turn ?] Q: 코드에디터야 -> A: 안녕하세요');
    compactor.mergeIntoChatSummary(sumSess, '[Turn 2] Q: 코드에디터야 -> A: 안녕하세요');
    const summaryLines = String(sumSess.context.layer.chat_summary).split('\n').filter(Boolean);
    assert.strictEqual(summaryLines.length, 1, 'Duplicate turn-prefix summary lines must collapse cleanly');
    console.log('    ✅ Circuit-Breaker escalation skip & chat_summary deduplication verified');
  }

  // ── 7. Telegram sendPhoto, HITL Scopes, Progress Dedupe & /desktop snap ───
  console.log('  ▶ 7. Testing Telegram sendPhoto, HITL scopes, no duplicate greeting & /desktop snap...');
  {
    const origFetch = globalThis.fetch;
    const fetchLog: Array<{ url: string; method: string; body: any; isFormData: boolean }> = [];
    (globalThis as any).fetch = async (url: string, init: any = {}) => {
      const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
      const body = isFormData ? init.body : (typeof init.body === 'string' ? JSON.parse(init.body) : null);
      fetchLog.push({ url, method: init.method || 'GET', body, isFormData });
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 101 } }),
      } as any;
    };

    const tempGwDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-tg-hardening-'));
    const fakeScreen = {
      virtualLeft: 0,
      virtualTop: 0,
      virtualWidth: 1920,
      virtualHeight: 1080,
      primaryWidth: 1920,
      primaryHeight: 1080,
      dpiScale: 1,
    };
    const mockExec: DesktopExecutor = {
      async getScreenInfo() { return fakeScreen; },
      async getCursorPosition() { return { x: 100, y: 100 }; },
      async listWindows() { return []; },
      async getActiveWindow() {
        return {
          handle: '1',
          pid: 100,
          processName: 'Code',
          title: 'VS Code',
          bounds: { x: 0, y: 0, width: 1200, height: 800 },
          isActive: true,
          isMinimized: false,
          isMaximized: false,
        };
      },
      async focusWindow() { return { success: true }; },
      async capture(opts) {
        return {
          format: opts.format,
          width: 1280,
          height: 720,
          originalWidth: 1920,
          originalHeight: 1080,
          screen: fakeScreen,
          base64: Buffer.from('mock-jpeg-bytes').toString('base64'),
          sizeBytes: 15,
        };
      },
      async move() {},
      async click() {},
      async drag() {},
      async scroll() {},
      async typeText() {},
      async sendHotkey() {},
      async getUiTree() { return []; },
    };

    desktopDriver.setCustomExecutor(mockExec);
    try {
      const gw = new HarnessGateway({
        dataDir: tempGwDir,
        telegram: { botToken: 'tg-tok', chatId: '12345', allowedChatIds: ['12345'] },
      });
      const tg = gw.Providers.telegram as TelegramBotProvider;
      const recordedHitl: any[] = [];
      gw.setHitlHandler(async (approved, id, _user, _chat, _platform, scope) => {
        recordedHitl.push({ approved, id, scope });
        return { success: true };
      });

      // 7a. HITL keyboard includes 1회 승인 & 세션 승인 within 64-byte Telegram callback limit
      await tg.sendHitlKeyboard('11111111-2222-4333-8444-555555555555', 'Approve test?');
      const kbCall = fetchLog.find((c) => c.url.endsWith('/sendMessage') && c.body?.reply_markup);
      assert.ok(kbCall, 'sendHitlKeyboard should send inline_keyboard');
      const flatButtons = kbCall!.body.reply_markup.inline_keyboard.flat();
      assert.ok(flatButtons.some((b: any) => b.callback_data.startsWith('hitl_approve_once:')));
      assert.ok(flatButtons.some((b: any) => b.callback_data.startsWith('hitl_approve_session:')));
      assert.ok(flatButtons.some((b: any) => b.callback_data.startsWith('hitl_reject:')));
      for (const b of flatButtons) {
        assert.ok(Buffer.byteLength(b.callback_data, 'utf8') <= 64, `Callback exceeds 64B: ${b.callback_data}`);
      }

      // 7b. handleTelegramCallback routes once/session scope cleanly
      await gw.handleTelegramCallback({
        id: 'cb-1',
        data: 'hitl_approve_once:int-1',
        from: { id: 12345, username: 'tester' },
        message: { chat: { id: 12345 }, message_id: 50 },
      });
      await gw.handleTelegramCallback({
        id: 'cb-2',
        data: 'hitl_approve_session:int-2',
        from: { id: 12345, username: 'tester' },
        message: { chat: { id: 12345 }, message_id: 51 },
      });
      assert.deepStrictEqual(recordedHitl[0], { approved: true, id: 'int-1', scope: 'once' });
      assert.deepStrictEqual(recordedHitl[1], { approved: true, id: 'int-2', scope: 'session' });

      // 7c. /desktop snap produces photo attachment & Telegram webhook sends sendPhoto + no duplicate reasoning bubble
      const sess = await runner.initialize();
      const snapRes = await runner.handleSlashCommand(sess, '/desktop snap');
      assert.ok(snapRes && snapRes.output.includes('스냅샷 캡처 완료'));
      assert.ok(Array.isArray(snapRes.attachments) && snapRes.attachments.length === 1);
      assert.strictEqual(snapRes.attachments[0].type, 'photo');

      const botHooks: { message?: (msg: any) => Promise<void> } = {};
      tg.bot = {
        on: (ev: string, fn: (msg: any) => Promise<void>) => {
          if (ev === 'message') botHooks.message = fn;
        },
        stopPolling: async () => {},
      };
      tg.webhook(
        async () => ({ output: 'Final reply ok' }),
        async () => ({ output: snapRes.output, attachments: snapRes.attachments })
      );
      assert.ok(botHooks.message, 'Telegram webhook must register message handler');

      const beforeCmdIdx = fetchLog.length;
      await botHooks.message!({ chat: { id: 12345 }, from: { id: 12345, username: 'tester' }, text: '/desktop snap' });
      const cmdCalls = fetchLog.slice(beforeCmdIdx);
      assert.ok(cmdCalls.some((c) => c.url.endsWith('/sendMessage')), 'Command reply text should be sent');
      assert.ok(cmdCalls.some((c) => c.url.endsWith('/sendPhoto') && c.isFormData), 'Command photo attachment should use FormData /sendPhoto');

      const beforeChatIdx = fetchLog.length;
      await botHooks.message!({ chat: { id: 12345 }, from: { id: 12345, username: 'tester' }, text: 'hello' });
      const chatCalls = fetchLog.slice(beforeChatIdx);
      assert.ok(
        !chatCalls.some((c) => String(c.body?.text || '').includes('Agent is reasoning')),
        'TelegramBotProvider must not emit duplicate fixed reasoning message'
      );

      await gw.close();
    } finally {
      desktopDriver.setCustomExecutor(null);
      globalThis.fetch = origFetch;
      try { fs.rmSync(tempGwDir, { recursive: true, force: true }); } catch {}
    }
    console.log('    ✅ Telegram sendPhoto, HITL scope buttons, progress dedupe & /desktop snap verified');
  }

  // ── 8. Strict On-Demand Routing, Global Screenshots, Auto-Photo & Cross-Vendor Fallback ─
  console.log('  ▶ 8. Testing on-demand routing, global screenshot storage, auto-photo & cross-vendor fallback...');
  {
    // 8a. Capability questions & unmatched queries stay Tier 0 without eager code-edit or tool injection
    const capPlan1 = contextRouter.route('어디까지 가능한지 안내해줘', { profile: { profileId: 'developer' } } as any);
    const capPlan2 = contextRouter.route('안티그래비티나 코덱스 클로드 같은거 조작하는 영역은 어디까지 가능해?', { profile: { profileId: 'developer' } } as any);
    const generalPlan = contextRouter.route('오늘 점심 메뉴 추천해줘', { profile: { profileId: 'developer' } } as any);
    assert.strictEqual(capPlan1.tier, 0);
    assert.deepStrictEqual(capPlan1.activeSkills, []);
    assert.strictEqual(capPlan2.tier, 0);
    assert.deepStrictEqual(capPlan2.activeSkills, []);
    assert.strictEqual(generalPlan.tier, 0);
    assert.deepStrictEqual(generalPlan.activeSkills, []);

    const tgCapPrompt = promptBook.compose('developer', 'code-edit', ['agent'], '어디까지 가능한지 안내해줘', {
      session: { sessionId: 'telegram-1000000001' },
      iteration: 0,
    });
    assert.ok(!tgCapPrompt.user.includes('<active_skill name="code-edit"'), 'Tier 0 capability query must not inject code-edit');
    assert.ok(!tgCapPrompt.user.includes('<skill name="file"'), 'Tier 0 must not eagerly inject file schema');
    assert.ok(tgCapPrompt.user.includes('auto_photo_delivery="true"'), 'Telegram runtime_environment must advertise auto_photo_delivery');

    // 8b. Screenshots saved globally in PATHS.screenshots (not PROJECT_ROOT/.brain/scratch)
    const fakeScreen = {
      virtualLeft: 0, virtualTop: 0, virtualWidth: 1920, virtualHeight: 1080,
      primaryWidth: 1920, primaryHeight: 1080, dpiScale: 1,
    };
    const mockCaptureExec: DesktopExecutor = {
      async getScreenInfo() { return fakeScreen; },
      async getCursorPosition() { return { x: 0, y: 0 }; },
      async listWindows() { return []; },
      async getActiveWindow() { return null; },
      async focusWindow() { return { success: true }; },
      async capture(opts) {
        const buf = Buffer.from('mock-shot-bytes');
        if (opts.savePath) {
          fs.mkdirSync(path.dirname(opts.savePath), { recursive: true });
          fs.writeFileSync(opts.savePath, buf);
        }
        return {
          format: opts.format,
          width: 1920,
          height: 1080,
          originalWidth: 1920,
          originalHeight: 1080,
          screen: fakeScreen,
          sizeBytes: buf.length,
          base64: buf.toString('base64'),
        };
      },
      async move() {}, async click() {}, async drag() {}, async scroll() {},
      async typeText() {}, async sendHotkey() {}, async getUiTree() { return []; },
    };

    const createdShots: string[] = [];
    desktopDriver.setCustomExecutor(mockCaptureExec);
    try {
      const defShot = await systemSkill.captureScreenAsync();
      assert.strictEqual(defShot.success, true);
      createdShots.push(defShot.filePath);
      assert.ok(
        path.resolve(defShot.filePath).startsWith(path.resolve(PATHS.screenshots)),
        `Default screenshot must reside in PATHS.screenshots (${PATHS.screenshots}), got ${defShot.filePath}`
      );

      const relShot = await systemSkill.captureScreenAsync('relative-shot.png');
      assert.strictEqual(relShot.success, true);
      createdShots.push(relShot.filePath);
      assert.strictEqual(
        path.resolve(relShot.filePath),
        path.resolve(path.join(PATHS.screenshots, 'relative-shot.png')),
        'Relative targetPath must resolve under PATHS.screenshots'
      );
    } finally {
      desktopDriver.setCustomExecutor(null);
      for (const p of createdShots) {
        try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch {}
      }
    }

    // 8c. Outbound screenshot auto-attachment & turn-end cleanup
    const sessAtt: any = { sessionId: 'tg-att-1', context: { layer: {} }, history: [] };
    const trMock: any = {
      success: true,
      output: JSON.stringify({
        success: true,
        filePath: path.join(PATHS.screenshots, 'shot.png'),
        _visionImage: { mimeType: 'image/png', base64: Buffer.from('png').toString('base64'), label: 'shot' },
      }),
    };
    extractAndStripVisionImages(sessAtt, trMock, { skill: 'system', skillName: 'captureScreenAsync' });
    const finRes = responseDispatcher.handleFinalResponse(
      { final_response: 'Captured and ready.' },
      {
        session: sessAtt,
        currentInput: '',
        currentHistory: [],
        stats: { apiCalls: 1, tokens: 10 },
        iteration: 1,
        maxIterations: 5,
        onProgress: null,
        modelOverride: null,
        toolGuardrailTracker: { lastSignature: '', failureStreak: 0, lastToolName: '', toolNameFailureStreak: 0, lastSuccessSignature: '', identicalSuccessStreak: 0, pollingCount: 0 },
      },
      (s) => s
    );
    assert.ok(Array.isArray(finRes.result?.attachments) && finRes.result!.attachments.length === 1);
    assert.strictEqual(finRes.result!.attachments[0].type, 'photo');

    // 8d. Cross-vendor fallback hops append cleanly when primary + safety hops are open
    const cb = new CircuitBreaker();
    for (let i = 0; i < 4; i++) cb.recordFailure('gemma-4-26b');
    const fbRouter = new FallbackRouter({ circuitBreaker: cb });
    const hops = fbRouter.buildCandidateChain({
      requestedId: 'gemma-4-26b',
      defaultModelId: 'gemma-4-26b',
      registeredModelIds: ['gemma-4-26b', 'openrouter/claude-sonnet-5.5'],
      estimatedTokens: 500,
      normalizeModelId: (id) => id,
      safetyHops: [],
      extraFallbackHops: ['openrouter/claude-sonnet-5.5'],
    });
    assert.strictEqual(hops[0], 'openrouter/claude-sonnet-5.5');
    console.log('    ✅ Strict on-demand routing, global screenshots, auto-photo & cross-vendor fallback verified');
  }

  // ── 9. Audit Regression Verification (Tier 0 Catalog, FactLedger Expiry, DB Strip, Vision Fallback) ──
  console.log('  ▶ 9. Testing Tier 0 Pull catalog visibility, FactLedger expiry, false-positive tighten, DB strip & vision fallback...');
  {
    // 9a. Tier 0 greeting still exposes compact skill/knowledge Pull catalog & < 1200 tokens
    const pHello = promptBook.compose('coder', '', ['agent'], 'hello', {});
    assert.strictEqual(pHello.contextPlan.tier, 0);
    assert.strictEqual(pHello.contextPlan.activeSkills.length, 0);
    assert.ok(pHello.user.includes('<pull_catalog>'), 'Tier 0 greeting must expose <pull_catalog>');
    assert.ok(pHello.user.includes('<tools via='), 'Tier 0 greeting must expose <tools> inside <pull_catalog>');
    assert.ok(pHello.user.includes('<skills via='), 'Tier 0 greeting must expose <skills> inside <pull_catalog>');
    assert.ok(pHello.user.includes('<memory via='), 'Tier 0 greeting must expose <memory> inside <pull_catalog>');

    // 9b. FactLedger lastAction expires after > 2 turns (no permanent Tier 0 defeat)
    const agedSession: any = {
      sessionId: 'aged-ledger-sess',
      history: Array.from({ length: 6 }, (_, i) => ({ turn: i + 1, input: 'q', output: 'a' })),
      context: {
        role: 'developer',
        skills: ['file', 'editor', 'web', 'cron', 'system', 'skill', 'memory'],
        ledger: {
          entities: {},
          recentActions: [{ turn: 1, tool: 'file.readFileAsync', ok: true, summary: 'read' }],
          pinnedFacts: [],
        },
      },
    };
    const staleActionPlan = contextRouter.route('Explain dependency injection conceptually please', agedSession);
    assert.strictEqual(staleActionPlan.tier, 0, 'Expired lastAction must allow Tier 0 on conceptual questions');
    assert.strictEqual(staleActionPlan.activeSkills.length, 0);

    // 9c. Tightened triggers do not misfire on filenames or everyday Korean phrases
    const plainPlan1 = contextRouter.route('What does src/index.ts export in general terms?', { context: { role: 'developer', skills: ['file', 'editor', 'web', 'cron', 'system'] } } as any);
    assert.ok(!plainPlan1.activeSkills.includes('web'), 'Local filename src/index.ts must NOT trigger web skill');
    const plainPlan2 = contextRouter.route('오늘 저녁에 무슨 원리인지 알려줄래', { context: { role: 'developer', skills: ['file', 'editor', 'web', 'cron', 'system'] } } as any);
    assert.ok(!plainPlan2.activeSkills.includes('cron') && !plainPlan2.activeSkills.includes('editor'), 'Everyday Korean phrasing must NOT trigger cron/editor');

    // 9d. StateManager strips ephemeral base64/turn keys when saving to SQLite
    const tmpDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-state-strip-'));
    const sm = new StateManager(tmpDbDir);
    try {
      const s = sm.initSession('strip-test-1', 'developer');
      (s.context as any)._pendingVisionImages = [{ mimeType: 'image/png', base64: 'SECRET_BASE64_BLOB' }];
      (s.context as any)._turnMemoryRecall = [{ id: 'a1', content: 'temp' }];
      sm.saveSessionSync(s);
      const reloaded = sm.loadSession('strip-test-1');
      assert.strictEqual((reloaded.context as any)._pendingVisionImages, undefined, '_pendingVisionImages must not persist to SQLite');
      assert.strictEqual((reloaded.context as any)._turnMemoryRecall, undefined, '_turnMemoryRecall must not persist to SQLite');
    } finally {
      sm.close();
      try { fs.rmSync(tmpDbDir, { recursive: true, force: true }); } catch {}
    }

    // 9e. FallbackRouter skips text-only models when requiresVision=true
    const visionRouter = new FallbackRouter({ circuitBreaker: new CircuitBreaker() });
    const visionChain = visionRouter.buildCandidateChain({
      requestedId: 'text-only-model',
      defaultModelId: 'vision-model',
      registeredModelIds: ['text-only-model', 'vision-model'],
      estimatedTokens: 500,
      normalizeModelId: (id) => id,
      safetyHops: [],
      requiresVision: true,
      supportsVision: (id) => id !== 'text-only-model',
    });
    assert.strictEqual(visionChain[0], 'vision-model', 'FallbackRouter must skip text-only model for vision requests');
    console.log('    ✅ Audit regression checks (Tier 0 catalog, FactLedger expiry, trigger hygiene, DB strip & vision fallback) verified');
  }

  // ── 10. Hermes-Aligned Global Workspace Root & Per-Session /cd Isolation ──
  console.log('  ▶ 10. Testing Hermes-aligned global workspace root & per-session isolation...');
  {
    const prevGwMode = process.env.BRAIN_GATEWAY_MODE;
    const prevBrainWs = process.env.BRAIN_WORKSPACE;
    const prevExplicitWs = pathGuard.getExplicitWorkspaceRoot();
    try {
      pathGuard.setWorkspaceRoot(null);
      delete process.env.BRAIN_WORKSPACE;
      process.env.BRAIN_GATEWAY_MODE = 'true';

      const gwDefault = pathGuard.getWorkspaceRoot();
      assert.strictEqual(
        path.resolve(gwDefault),
        path.resolve(PATHS.workspace),
        `Gateway mode default workspace must be PATHS.workspace (${PATHS.workspace}), got ${gwDefault}`
      );
      assert.notStrictEqual(
        path.resolve(gwDefault),
        path.resolve(PATHS.packageRoot),
        'Gateway mode default workspace must NOT be Brain source repo'
      );

      const customWs = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-ws-override-'));
      try {
        process.env.BRAIN_WORKSPACE = customWs;
        assert.strictEqual(path.resolve(pathGuard.getWorkspaceRoot()), path.resolve(customWs));

        const scopedSession: any = {
          sessionId: 'telegram-ws-test',
          profile: { profileId: 'developer', skills: ['file'] },
          context: { role: 'developer', skills: ['file'], workspaceRoot: customWs },
        };
        const scopedPrompt = promptBook.compose('developer', '', ['agent'], 'check workspace', {
          session: scopedSession,
        });
        assert.ok(
          scopedPrompt.user.includes(customWs.replace(/\\/g, '\\')) || scopedPrompt.user.includes(customWs),
          'Prompt <runtime_environment> must reflect per-session workspaceRoot'
        );

        const cdReset = await runner.handleSlashCommand(scopedSession, '/workspace reset');
        assert.ok(cdReset?.output.includes('[Workspace Root]'));
        assert.strictEqual(scopedSession.context.workspaceRoot, undefined, '/workspace reset must clear session workspaceRoot');
      } finally {
        try { fs.rmSync(customWs, { recursive: true, force: true }); } catch {}
      }
    } finally {
      if (prevGwMode === undefined) delete process.env.BRAIN_GATEWAY_MODE;
      else process.env.BRAIN_GATEWAY_MODE = prevGwMode;
      if (prevBrainWs === undefined) delete process.env.BRAIN_WORKSPACE;
      else process.env.BRAIN_WORKSPACE = prevBrainWs;
      pathGuard.setWorkspaceRoot(prevExplicitWs);
    }
    console.log('    ✅ Global ~/.brain/workspace default, BRAIN_WORKSPACE override & per-session isolation verified');
  }

  console.log('\n🎉 [Success] Remote Desktop & Telegram Hardening Suite passed 100% cleanly!\n');
}

runHardeningTests().catch((err) => {
  console.error('❌ [Failure] Remote Desktop & Telegram Hardening Suite failed:', err);
  process.exit(1);
});
