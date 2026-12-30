// apps/api/tests/multimodal-service-api.test.ts
// HTTP API tests migrated from harness/brain/tests/core/multimodal-service-api.test.ts

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import test, { after } from 'node:test';
import {
  agentIdentityStore,
  closeAllSqliteDatabases,
  desktopDriver,
  modelManager,
  pathGuard,
  stateManager,
} from 'ryuis-brain/runtime';
import { normalizeInboundImages, extractOpenAiChatMessages } from '../src/middleware/vision-input.js';
import { handleDesktopRoutes } from '../src/routes/desktop-routes.js';
import { handleOpenAiCompatRoutes, buildOpenAiServiceSpec } from '../src/routes/openai-compat-routes.js';
import { handleSessionRoutes } from '../src/routes/session-routes.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-api-mm-'));
pathGuard.setWorkspaceRoot(tmpDir);
process.env.BRAIN_SERVER_TOKEN = 'test-admin-token-123';

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const TINY_PNG_B64_2 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8DAwAAABgMBgR3N938AAAAASUVORK5CYII=';

function makeMockReq(method: string, reqUrl: string, body?: any, headers: Record<string, string> = {}): any {
  const stream = new PassThrough();
  const payload = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  (stream as any).method = method;
  (stream as any).url = reqUrl;
  (stream as any).headers = {
    'content-type': 'application/json',
    ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
  };
  process.nextTick(() => {
    if (payload) stream.write(Buffer.from(payload));
    stream.end();
  });
  return stream;
}

function makeMockRes() {
  let status = 200;
  let body = '';
  const headers: Record<string, string> = {};
  const res: any = Object.assign(new EventEmitter(), {
    writableEnded: false,
    destroyed: false,
    setHeader(k: string, v: string) { headers[k.toLowerCase()] = String(v); },
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      status = code;
      for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = String(v);
    },
    end(chunk?: string | Buffer) { if (chunk) body += chunk.toString(); this.writableEnded = true; this.emit('finish'); },
    write(chunk: string|Buffer) { body += chunk.toString(); return true; },
    getStatus: () => status,
    getHeaders: () => headers,
    getBody: () => body,
    getJson: () => JSON.parse(body || '{}'),
  });
  return res;
}

after(() => {
  closeAllSqliteDatabases();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('POST /v1/desktop/input with verifyChange returns verification delta', async () => {
  let call = 0;
  const mockScreen = { virtualLeft: 0, virtualTop: 0, virtualWidth: 2, virtualHeight: 2, primaryWidth: 2, primaryHeight: 2, dpiScale: 1 };
  const mockWin = { handle: '1', pid: 1, processName: 'Test', title: 'Test', bounds: { x: 0, y: 0, width: 2, height: 2 }, isActive: true, isMinimized: false, isMaximized: false };
  desktopDriver.setCustomExecutor({
    async getScreenInfo() { return mockScreen; },
    async getCursorPosition() { return { x: 0, y: 0 }; },
    async listWindows() { return [mockWin]; },
    async getActiveWindow() { return mockWin; },
    async focusWindow() { return { success: true, window: mockWin }; },
    async capture(opts: any) {
      call++;
      return {
        format: opts?.format || 'png',
        width: 2,
        height: 2,
        originalWidth: 2,
        originalHeight: 2,
        screen: mockScreen,
        activeWindow: mockWin,
        base64: call === 1 ? TINY_PNG_B64 : TINY_PNG_B64_2,
        sizeBytes: 68,
        uiElements: [],
      };
    },
    async move() {},
    async click() {},
    async drag() {},
    async scroll() {},
    async typeText() {},
    async sendHotkey() {},
    async getUiTree() { return []; },
  });
  try {
    const res = makeMockRes();
    const handled = await handleDesktopRoutes(
      makeMockReq('POST', '/v1/desktop/input', { action: 'click', x: 200, y: 300, verifyChange: true, settleMs: 5 }),
      res,
      '/v1/desktop/input',
      'POST',
      { query: {} } as any
    );
    assert.equal(handled, true);
    assert.equal(res.getStatus(), 200);
    assert.equal(res.getJson().verification.changed, true);
  } finally {
    desktopDriver.setCustomExecutor(null);
  }
});

test('vision-input normalizes OpenAI image_url + data URI & respects size limits', async () => {
  const extracted = extractOpenAiChatMessages([
    { role: 'system', content: 'Be concise.' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Describe this icon.' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${TINY_PNG_B64}` } },
      ],
    },
  ]);
  assert.equal(extracted.systemPrompt, 'Be concise.');
  assert.equal(extracted.promptText, 'Describe this icon.');
  assert.equal(extracted.rawImages.length, 1);

  const normalized = await normalizeInboundImages(extracted.rawImages);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].mimeType, 'image/png');
  await assert.rejects(() =>
    normalizeInboundImages([{ mimeType: 'image/png', base64: TINY_PNG_B64 }], { maxBytesPerImage: 10 })
  );
});

test('OpenAI compat /v1/openapi.json, /v1/chat/completions (bid_ auth, vision) & /v1/sessions/:id/chat', async () => {
  const specRes = makeMockRes();
  await handleOpenAiCompatRoutes(makeMockReq('GET', '/v1/openapi.json'), specRes, '/v1/openapi.json', 'GET', { query: {} } as any);
  assert.equal(specRes.getStatus(), 200);
  assert.equal(specRes.getJson().openapi, '3.1.0');
  assert.equal(buildOpenAiServiceSpec().openapi, '3.1.0');

  const issued = agentIdentityStore.issueIdentity({ label: 'TestBiz Corp', maxRiskTier: 2 });
  const revoked = agentIdentityStore.issueIdentity({ label: 'Revoked Corp', maxRiskTier: 2 });
  agentIdentityStore.revokeIdentity(revoked.identity.identityId, 'test-revoke');

  let receivedImages: any[] = [];
  let receivedSignal: AbortSignal | undefined;
  const origDefault = modelManager.defaultModelId;
  const origActive = modelManager.activeModelId;
  modelManager.registerModel(
    'mock-biz-vision',
    {
      generate: async (_prompt: string, opts: any) => {
        receivedImages = opts?.images || [];
        receivedSignal = opts?.signal;
        return { text: 'Vision OK', metrics: { tokens: { prompt: 5, completion: 3, total: 8 } } };
      },
    },
    { contextWindow: 128000, tier: 1 }
  );
  const prevForceAuth = process.env.BRAIN_FORCE_AUTH;
  process.env.BRAIN_FORCE_AUTH = 'true';
  try {
    const unauthRes = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', { model: 'mock-biz-vision', messages: [{ role: 'user', content: 'hi' }] }),
      unauthRes, '/v1/chat/completions', 'POST', { query: {} } as any
    );
    assert.equal(unauthRes.getStatus(), 401);

    const revokedRes = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', { model: 'mock-biz-vision', messages: [{ role: 'user', content: 'hi' }] }, { authorization: `Bearer ${revoked.token}` }),
      revokedRes, '/v1/chat/completions', 'POST', { query: {} } as any
    );
    assert.equal(revokedRes.getStatus(), 401);

    const authHeaders = { authorization: `Bearer ${issued.token}` };
    const visionRes = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', {
        model: 'mock-biz-vision',
        brain_mode: 'direct',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'check' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${TINY_PNG_B64}` } }] }],
      }, authHeaders),
      visionRes, '/v1/chat/completions', 'POST', { query: {} } as any
    );
    assert.equal(visionRes.getStatus(), 200);
    assert.equal(receivedImages.length, 1);
    assert.ok(receivedSignal && !receivedSignal.aborted, 'Normal body completion must not cancel model inference');
    assert.equal(visionRes.listenerCount('close'), 0, 'Response abort listener must be removed');

    const originalGenerate = modelManager.generate;
    let entered!: () => void;
    const generationStarted = new Promise<void>(resolve => { entered = resolve; });
    let disconnectedSignal: AbortSignal | undefined;
    try {
      modelManager.generate = (async (_prompt: string, opts: any) => {
        disconnectedSignal = opts.signal;
        entered();
        return await new Promise((_resolve, reject) => {
          if (opts.signal.aborted) reject(opts.signal.reason);
          else opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true });
        });
      }) as any;
      const disconnectedRes = makeMockRes();
      const disconnectedReq = makeMockReq('POST', '/v1/chat/completions', { model: 'mock-biz-vision', brain_mode: 'direct', brain_cache: false, messages: [{ role: 'user', content: 'disconnect-fixture' }] }, authHeaders);
      const pending = handleOpenAiCompatRoutes(disconnectedReq, disconnectedRes, '/v1/chat/completions', 'POST', { query: {} } as any);
      await generationStarted;
      disconnectedRes.destroyed = true;
      disconnectedRes.emit('close');
      await pending;
      assert.ok(disconnectedSignal?.aborted, 'Premature response close must abort inference');
      assert.equal(disconnectedRes.getBody(), '');
      assert.equal(disconnectedRes.listenerCount('close'), 0);
      assert.equal(disconnectedReq.listenerCount('aborted'), 0);
    } finally { modelManager.generate = originalGenerate; }

    const agentRes = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq('POST', '/v1/chat/completions', {
        model: 'mock-biz-vision',
        brain_mode: 'agent',
        user: 'crm-user-42',
        messages: [{ role: 'user', content: '/status' }],
      }, authHeaders),
      agentRes, '/v1/chat/completions', 'POST', { query: {} } as any
    );
    assert.equal(agentRes.getStatus(), 200);
    const sid = agentRes.getJson().brain.sessionId;
    assert.ok(sid.startsWith(`api-${issued.identity.identityId}-crm-user-42`));
    stateManager.deleteSession(sid);

    const sessRes = makeMockRes();
    await handleSessionRoutes(
      makeMockReq('POST', '/v1/sessions/test-web-vision-1/chat', {
        message: '/status',
        images: [{ mimeType: 'image/png', base64: TINY_PNG_B64 }],
      }),
      sessRes, '/v1/sessions/test-web-vision-1/chat', 'POST', { query: {} } as any
    );
    assert.equal(sessRes.getStatus(), 200);
    assert.equal(sessRes.getJson().success, true);
    stateManager.deleteSession('test-web-vision-1');
  } finally {
    if (prevForceAuth === undefined) delete process.env.BRAIN_FORCE_AUTH;
    else process.env.BRAIN_FORCE_AUTH = prevForceAuth;
    modelManager.models.delete('mock-biz-vision');
    delete modelManager.modelSettings['mock-biz-vision'];
    modelManager.defaultModelId = origDefault;
    modelManager.activeModelId = origActive;
  }
});
