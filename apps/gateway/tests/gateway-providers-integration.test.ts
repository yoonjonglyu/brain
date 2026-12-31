// apps/gateway/tests/gateway-providers-integration.test.ts
// Consolidated integration suite for checks migrated from harness/brain mixed tests:
// IPC singleton lock, Telegram whitelist, dead MESSAGE_ID_INVALID guard, thread session IDs,
// GatewayProgressStreamer, attachment download/vision extraction, and HITL callback scope buttons.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  GatewayProgressStreamer,
  HarnessGateway,
  TelegramBotProvider,
  downloadGatewayAttachment,
  extractAttachmentsFromMessage,
  extractVisionImagesFromAttachments,
  formatAttachmentPromptContext,
  formatMarkdownToTelegramHtml,
  resolveGatewaySessionId,
} from '../src/index.js';
import { closeAllSqliteDatabases, desktopDriver, runner } from 'ryuis-brain/runtime';

async function run() {
  console.log('🧪 [Gateway Providers Integration] Running consolidated gateway checks...\n');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-gw-int-'));

  try {
    // 1. IPC singleton lock & duplicate protection
    const socket =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\brain-gw-int-${process.pid}-${Date.now()}`
        : path.join(temp, 'gateway.sock');
    const gw1 = new HarnessGateway({ dataDir: path.join(temp, 'gw-one'), ipcSocket: socket });
    const gw2 = new HarnessGateway({ dataDir: path.join(temp, 'gw-two'), ipcSocket: socket });
    try {
      await gw1.startIpcServer();
      const ping = await gw1.sendIpcCommand('ping');
      assert.equal(ping.pid, process.pid);
      assert.equal(ping.ipcAddress, socket);
      await assert.rejects(gw2.startIpcServer());
      assert.equal((await gw1.sendIpcCommand('ping')).pid, process.pid);
      console.log('  ✅ 1. IPC singleton lock & duplicate protection verified');
    } finally {
      await gw2.close();
      await gw1.close();
    }

    // 2. Telegram ChatId whitelist & safe HTML formatter
    const tgAuth = new TelegramBotProvider({
      botToken: 'dummy_token',
      chatId: '1000000001',
      allowedChatIds: '1000000001, 12345678',
    });
    assert.equal(tgAuth.isChatAllowed('1000000001'), true);
    assert.equal(tgAuth.isChatAllowed(12345678), true);
    assert.equal(tgAuth.isChatAllowed('99999999'), false);
    assert.equal(tgAuth.isChatAllowed(''), false);

    const formatted = formatMarkdownToTelegramHtml('# Header <tag>\n**Bold** & `inline`\n```ts\nconst x = 1 < 2;\n```');
    assert.ok(formatted.includes('<b>Header &lt;tag&gt;</b>'));
    assert.ok(formatted.includes('<b>Bold</b> &amp; <code>inline</code>'));
    assert.ok(formatted.includes('<pre><code>const x = 1 &lt; 2;</code></pre>'));
    console.log('  ✅ 2. Telegram ChatId whitelist & safe HTML formatter verified');

    // Outbox sends must not retry an accepted request after losing the response.
    {
      const savedFetch = globalThis.fetch;
      const provider = new TelegramBotProvider({ botToken: 'fixture', chatId: 'fixture', singleAttempt: true });
      let accepted = 0;
      try {
        globalThis.fetch = async () => { accepted++; throw new Error('fetch failed: ECONNRESET'); };
        await assert.rejects(provider.sendMessage('fixture'), /ECONNRESET/);
        assert.equal(accepted, 1);
        await assert.rejects(provider.sendHitlKeyboard('fixture', 'fixture'), /ECONNRESET/);
        assert.equal(accepted, 2);
      } finally {
        globalThis.fetch = savedFetch;
      }
    }

    // 3. Telegram editMessageText stops retrying dead MESSAGE_ID_INVALID messages
    {
      const provider = new TelegramBotProvider({ botToken: 'test-token', chatId: '123' });
      let fetchCalls = 0;
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        fetchCalls++;
        return {
          ok: false,
          status: 400,
          json: async () => ({ ok: false, description: 'Bad Request: MESSAGE_ID_INVALID' }),
        } as any;
      }) as typeof fetch;
      try {
        await provider.editMessageText('123', 999, 'first');
        const skipped = await provider.editMessageText('123', 999, 'second');
        assert.equal(fetchCalls, 1);
        assert.equal(skipped?.skipped, true);
        console.log('  ✅ 3. Dead MESSAGE_ID_INVALID retry suppression verified');
      } finally {
        globalThis.fetch = origFetch;
      }
    }

    // 4. Thread session isolation, Progress Streamer & Attachment extraction
    assert.equal(resolveGatewaySessionId('slack', 'C01', '1700.123', 'channel'), 'slack-C01');
    assert.equal(resolveGatewaySessionId('slack', 'C01', '1700.123', 'thread'), 'slack-C01-1700.123');
    const edited: Array<{ id: string | number; text: string }> = [];
    const streamer = new GatewayProgressStreamer({
      minIntervalMs: 200,
      sendMessage: async () => 'msg-1',
      updateMessage: async (id, text) => {
        edited.push({ id, text });
      },
    });
    await streamer.start();
    await streamer.pushStep('Searching files');
    await streamer.flush();
    await streamer.finish('✅ Done.');
    assert.ok(edited.some((e) => e.text.includes('Searching files')));
    assert.ok(edited.some((e) => e.text === '✅ Done.'));

    const slackAtts = extractAttachmentsFromMessage('slack', {
      files: [{ id: 'F1', name: 'error.log', mimetype: 'text/plain', size: 120, url_private_download: 'https://slack/f1' }],
    });
    assert.equal(slackAtts.length, 1);
    assert.ok(formatAttachmentPromptContext(slackAtts).includes('error.log'));
    console.log('  ✅ 4. Thread session isolation, progress streamer & attachment extraction verified');

    // 5. Telegram attachment scratch download & vision image extraction (no token leak)
    {
      const savedFetch = globalThis.fetch;
      globalThis.fetch = (async (u: any) => {
        if (String(u).includes('/getFile')) {
          return { ok: true, status: 200, json: async () => ({ ok: true, result: { file_path: 'photos/shot_1.png' } }) } as any;
        }
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'),
        } as any;
      }) as typeof fetch;
      let dlPath: string | undefined;
      try {
        const dlAtt = await downloadGatewayAttachment(
          { platform: 'telegram', name: 'shot.png', mimeType: 'image/png', fileId: 'FILE_123' },
          'tg-test-sess',
          {},
          { telegramBotToken: 'SECRET_BOT_TOKEN' }
        );
        assert.ok(dlAtt.localPath && fs.existsSync(dlAtt.localPath));
        dlPath = dlAtt.localPath;
        assert.ok(!String(dlAtt.url || '').includes('SECRET_BOT_TOKEN'));
        const vImgs = extractVisionImagesFromAttachments([dlAtt]);
        assert.equal(vImgs.length, 1);
        assert.equal(vImgs[0].mimeType, 'image/png');
        console.log('  ✅ 5. Telegram scratch download & vision extraction (token-safe) verified');
      } finally {
        globalThis.fetch = savedFetch;
        if (dlPath && fs.existsSync(dlPath)) {
          fs.rmSync(path.dirname(dlPath), { recursive: true, force: true });
        }
      }
    }

    // 6. Telegram HITL scope buttons (64-byte cap) & sendPhoto + no duplicate reasoning bubble
    {
      const fetchLog: Array<{ url: string; body?: any; isFormData?: boolean }> = [];
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (u: any, init?: any) => {
        const isFormData = init?.body instanceof FormData;
        let body: any = undefined;
        if (!isFormData && typeof init?.body === 'string') {
          try { body = JSON.parse(init.body); } catch {}
        }
        fetchLog.push({ url: String(u), body, isFormData });
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 77 } }) } as any;
      }) as typeof fetch;

      const mockScreen = { virtualLeft: 0, virtualTop: 0, virtualWidth: 1920, virtualHeight: 1080, primaryWidth: 1920, primaryHeight: 1080, dpiScale: 1 };
      const mockWin = { handle: '1', pid: 1, processName: 'Code', title: 'Test', bounds: { x: 0, y: 0, width: 1200, height: 800 }, isActive: true, isMinimized: false, isMaximized: false };
      desktopDriver.setCustomExecutor({
        async getScreenInfo() { return mockScreen; },
        async getCursorPosition() { return { x: 0, y: 0 }; },
        async listWindows() { return [mockWin]; },
        async getActiveWindow() { return mockWin; },
        async focusWindow() { return { success: true, window: mockWin }; },
        async capture(opts: any) {
          return {
            format: opts?.format || 'png', width: 2, height: 2, originalWidth: 2, originalHeight: 2,
            screen: mockScreen, activeWindow: mockWin,
            base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
            sizeBytes: 68, uiElements: [],
          };
        },
        async move() {}, async click() {}, async drag() {}, async scroll() {}, async typeText() {}, async sendHotkey() {}, async getUiTree() { return []; },
      });

      const gw = new HarnessGateway({
        dataDir: path.join(temp, 'gw-hitl'),
        telegram: { botToken: 'tg-tok', chatId: '12345', allowedChatIds: ['12345'] },
      });
      try {
        const tg = gw.Providers.telegram as TelegramBotProvider;
        const recordedHitl: any[] = [];
        gw.setHitlHandler(async (approved, id, _user, _chat, _platform, scope) => {
          recordedHitl.push({ approved, id, scope });
          return { success: true };
        });

        await tg.sendHitlKeyboard('11111111-2222-4333-8444-555555555555', 'Approve test?');
        const kbCall = fetchLog.find((c) => c.url.endsWith('/sendMessage') && c.body?.reply_markup);
        assert.ok(kbCall);
        const flat = kbCall!.body.reply_markup.inline_keyboard.flat();
        assert.ok(flat.some((b: any) => b.callback_data.startsWith('hitl_approve_once:')));
        assert.ok(flat.some((b: any) => b.callback_data.startsWith('hitl_approve_session:')));
        assert.ok(flat.some((b: any) => b.callback_data.startsWith('hitl_reject:')));
        for (const b of flat) {
          assert.ok(Buffer.byteLength(b.callback_data, 'utf8') <= 64);
        }

        await gw.handleTelegramCallback({ id: 'cb-1', data: 'hitl_approve_once:int-1', from: { id: 12345, username: 'tester' }, message: { chat: { id: 12345 }, message_id: 50 } });
        await gw.handleTelegramCallback({ id: 'cb-2', data: 'hitl_approve_session:int-2', from: { id: 12345, username: 'tester' }, message: { chat: { id: 12345 }, message_id: 51 } });
        assert.deepEqual(recordedHitl[0], { approved: true, id: 'int-1', scope: 'once' });
        assert.deepEqual(recordedHitl[1], { approved: true, id: 'int-2', scope: 'session' });

        const sess = await runner.initialize();
        const snapRes = await runner.handleSlashCommand(sess, '/desktop snap');
        assert.ok(snapRes?.attachments?.length === 1);

        const botHooks: { message?: (msg: any) => Promise<void> } = {};
        tg.bot = { on: (ev: string, fn: any) => { if (ev === 'message') botHooks.message = fn; }, stopPolling: async () => {} };
        tg.webhook(async () => ({ output: 'Final reply ok' }), async () => ({ output: snapRes!.output, attachments: snapRes!.attachments }));

        const beforeCmd = fetchLog.length;
        await botHooks.message!({ chat: { id: 12345 }, from: { id: 12345, username: 'tester' }, text: '/desktop snap' });
        const cmdCalls = fetchLog.slice(beforeCmd);
        assert.ok(cmdCalls.some((c) => c.url.endsWith('/sendPhoto') && c.isFormData));

        const beforeChat = fetchLog.length;
        await botHooks.message!({ chat: { id: 12345 }, from: { id: 12345, username: 'tester' }, text: 'hello' });
        const chatCalls = fetchLog.slice(beforeChat);
        assert.ok(!chatCalls.some((c) => String(c.body?.text || '').includes('Agent is reasoning')));
        console.log('  ✅ 6. Telegram HITL scope buttons, sendPhoto & duplicate reasoning suppression verified');
      } finally {
        await gw.close();
        desktopDriver.setCustomExecutor(null);
        globalThis.fetch = origFetch;
      }
    }
  } finally {
    closeAllSqliteDatabases();
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
  }

  console.log('\n🎉 [Gateway Providers Integration] All checks passed!');
}

run().catch((err) => {
  console.error('❌ gateway-providers-integration.test.ts failed:', err);
  closeAllSqliteDatabases();
  process.exit(1);
});
