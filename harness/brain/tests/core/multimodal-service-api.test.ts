// tests/core/multimodal-service-api.test.ts
// Hermetic verification for Multimodal Vision/Image Gen, Desktop Frame Diff & Action Verification, and OpenAI-Compatible Business AI Service API

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import test, { after, before } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-multimodal-api-'));
const wsDir = path.join(tmpDir, 'workspace');
fs.mkdirSync(wsDir, { recursive: true });

const prevTestRun = process.env.BRAIN_TEST_RUN;
const prevDataDir = process.env.BRAIN_DATA_DIR;
const prevGeminiKey = process.env.GEMINI_API_KEY;
const prevOpenAiKey = process.env.OPENAI_API_KEY;
const prevServerToken = process.env.BRAIN_SERVER_TOKEN;

process.env.BRAIN_TEST_RUN = '1';
process.env.BRAIN_DATA_DIR = tmpDir;
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.OPENAI_API_KEY = 'test-openai-key';
process.env.BRAIN_SERVER_TOKEN = 'test-admin-token-123';

const { default: pathGuard } = await import('../../src/guards/path-guard.js');
pathGuard.setWorkspaceRoot(wsDir);

const { readImageAsync } = await import('../../src/agent-tools/file/index.js');
const { extractAndStripVisionImages } = await import('../../src/core/engine/response-dispatcher.js');
const { generateImage } = await import('../../src/models/image-gen.js');
const { compareFrameBuffers, desktopDriver } = await import('../../src/modules/desktop/index.js');
const { normalizeInboundImages, extractOpenAiChatMessages } = await import('../../src/server/middleware/vision-input.js');
const { handleDesktopRoutes } = await import('../../src/server/routes/desktop-routes.js');
const { handleOpenAiCompatRoutes, buildOpenAiServiceSpec } = await import('../../src/server/routes/openai-compat-routes.js');
const { handleSessionRoutes } = await import('../../src/server/routes/session-routes.js');
const { default: modelManager } = await import('../../src/models/index.js');
const { default: runner } = await import('../../src/core/engine/runner.js');
const { default: stateManager } = await import('../../src/infra/state/index.js');
const { default: agentIdentityStore } = await import('../../src/infra/agent-identity.js');
const { closeAllSqliteDatabases } = await import('../../src/infra/sqlite.js');

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const TINY_PNG_B64_2 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8DAwAAABgMBgR3N938AAAAASUVORK5CYII=';

function makeMockReq(method: string, reqUrl: string, body?: any, headers: Record<string, string> = {}): any {
  const stream = new PassThrough();
  (stream as any).method = method;
  (stream as any).url = reqUrl;
  (stream as any).headers = {
    'content-type': 'application/json',
    ...headers,
  };
  if (body !== undefined) stream.end(JSON.stringify(body));
  else stream.end();
  return stream;
}

function makeMockRes() {
  let statusCode = 200;
  let hdrs: Record<string, string> = {};
  let rawBody = '';
  const res: any = {
    writableEnded: false,
    destroyed: false,
    setHeader(k: string, v: string) {
      hdrs[k.toLowerCase()] = v;
    },
    writeHead(code: number, h: Record<string, string> = {}) {
      statusCode = code;
      for (const [k, v] of Object.entries(h)) hdrs[k.toLowerCase()] = v;
    },
    write(chunk: any) {
      rawBody += String(chunk);
    },
    end(chunk?: any) {
      if (chunk) rawBody += String(chunk);
      res.writableEnded = true;
    },
    getStatus: () => statusCode,
    getHeaders: () => hdrs,
    getText: () => rawBody,
    getJson: () => (rawBody ? JSON.parse(rawBody) : null),
  };
  return res;
}

before(async () => {
  await runner.initialize();
});

after(() => {
  try {
    closeAllSqliteDatabases();
  } catch {}
  if (prevTestRun === undefined) delete process.env.BRAIN_TEST_RUN;
  else process.env.BRAIN_TEST_RUN = prevTestRun;
  if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
  else process.env.BRAIN_DATA_DIR = prevDataDir;
  if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = prevGeminiKey;
  if (prevOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = prevOpenAiKey;
  if (prevServerToken === undefined) delete process.env.BRAIN_SERVER_TOKEN;
  else process.env.BRAIN_SERVER_TOKEN = prevServerToken;
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

test('file.readImageAsync reads workspace image safely and strips _visionImage into session context', async () => {
  const sampleImg = path.join(wsDir, 'sample.png');
  fs.writeFileSync(sampleImg, Buffer.from(TINY_PNG_B64, 'base64'));

  const res = await readImageAsync('sample.png');
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.mimeType, 'image/png');
  assert.strictEqual(res._visionImage.base64, TINY_PNG_B64);

  const session: any = { context: {} };
  const toolRes: any = { output: JSON.stringify(res) };
  extractAndStripVisionImages(session, toolRes, { skill: 'file', skillName: 'readImageAsync' });

  assert.strictEqual(session.context._pendingVisionImages.length, 1);
  assert.strictEqual(session.context._pendingVisionImages[0].base64, TINY_PNG_B64);
  assert.strictEqual(toolRes.output.includes(TINY_PNG_B64), false);

  // Rejects non-image extension & path traversal
  await assert.rejects(() => readImageAsync('notes.txt'));
  await assert.rejects(() => readImageAsync('../outside.png'));
});

test('generateImage supports Google Gemini, Imagen, and OpenAI protocols and persists cleanly', async () => {
  const mockFetch = (async (input: string | URL) => {
    const u = String(input);
    if (u.includes(':generateContent')) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: 'Rendered azure dragon emblem' },
                  { inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes(':predict')) {
      return new Response(
        JSON.stringify({
          predictions: [{ bytesBase64Encoded: TINY_PNG_B64, mimeType: 'image/png' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.endsWith('/images/generations')) {
      return new Response(
        JSON.stringify({
          data: [{ b64_json: TINY_PNG_B64, revised_prompt: 'OpenAI stylized dragon' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: { message: 'unexpected' } }), { status: 404 });
  }) as unknown as typeof fetch;

  const gemRes = await generateImage({
    prompt: 'Blue dragon emblem',
    endpoint: 'google',
    model: 'gemini-2.5-flash-image',
    savePath: 'out-gem.png',
    fetchFn: mockFetch,
  });
  assert.strictEqual(gemRes.success, true);
  assert.strictEqual(gemRes.base64, TINY_PNG_B64);
  assert.ok(gemRes.filePath && fs.existsSync(gemRes.filePath));

  const imagenRes = await generateImage({
    prompt: 'Neon horizon',
    endpoint: 'google',
    model: 'imagen-3.0-generate-002',
    fetchFn: mockFetch,
  });
  assert.strictEqual(imagenRes.success, true);

  const oaiRes = await generateImage({
    prompt: 'Stylized dragon',
    endpoint: 'openai',
    model: 'gpt-image-1',
    fetchFn: mockFetch,
  });
  assert.strictEqual(oaiRes.success, true);
  assert.strictEqual(oaiRes.revisedPrompt, 'OpenAI stylized dragon');

  // Outbound attachment auto-tracking for generateImageAsync
  const session: any = { context: {} };
  extractAndStripVisionImages(
    session,
    { _visionImage: { mimeType: 'image/png', base64: TINY_PNG_B64, label: 'dragon' }, output: '{}' },
    { skill: 'system', skillName: 'generateImageAsync' }
  );
  assert.strictEqual(session.context._turnOutboundAttachments?.[0]?.type, 'photo');
});

test('compareFrameBuffers & DesktopDriver.executeVerifiedAction detect identical vs changed frames', async () => {
  const b1 = Buffer.from(TINY_PNG_B64, 'base64');
  const b2 = Buffer.from(TINY_PNG_B64_2, 'base64');

  const sameDiff = compareFrameBuffers(b1, b1);
  assert.strictEqual(sameDiff.exactMatch, true);
  assert.strictEqual(sameDiff.changed, false);
  assert.strictEqual(sameDiff.changeRatio, 0);

  const changedDiff = compareFrameBuffers(b1, b2);
  assert.strictEqual(changedDiff.exactMatch, false);
  assert.strictEqual(changedDiff.changed, true);
  assert.ok(changedDiff.changeRatio > 0);

  // Mocked DesktopExecutor round-trip
  let frameIdx = 0;
  let realPixels = true;
  desktopDriver.setCustomExecutor({
    getScreenInfo: async () => ({
      virtualLeft: 0,
      virtualTop: 0,
      virtualWidth: 1920,
      virtualHeight: 1080,
      primaryWidth: 1920,
      primaryHeight: 1080,
      dpiScale: 1,
    }),
    getCursorPosition: async () => ({ x: 500, y: 500 }),
    listWindows: async () => [],
    getActiveWindow: async () => ({
      handle: '1',
      pid: 100,
      processName: 'notepad',
      title: 'Notepad',
      bounds: { x: 0, y: 0, width: 800, height: 600 },
      isActive: true,
      isMinimized: false,
      isMaximized: false,
    }),
    focusWindow: async () => ({ success: true }),
    capture: async () => {
      const b64 = frameIdx++ % 2 === 0 ? TINY_PNG_B64 : TINY_PNG_B64_2;
      return {
        base64: b64,
        pixelSample: realPixels ? Buffer.alloc(3072, frameIdx % 2 ? 0 : 255).toString('base64') : undefined,
        format: 'jpeg',
        width: 640,
        height: 360,
        originalWidth: 1920,
        originalHeight: 1080,
        screen: {
          virtualLeft: 0,
          virtualTop: 0,
          virtualWidth: 1920,
          virtualHeight: 1080,
          primaryWidth: 1920,
          primaryHeight: 1080,
          dpiScale: 1,
        },
      };
    },
    move: async () => {},
    click: async () => {},
    drag: async () => {},
    scroll: async () => {},
    typeText: async () => {},
    sendHotkey: async () => {},
    getUiTree: async () => [],
  });

  try {
    const verified = await desktopDriver.executeVerifiedAction(
      async () => ({ success: true, x: 100, y: 100 }),
      { settleMs: 10, includeAfterFrame: true }
    );
    assert.strictEqual(verified.success, true);
    assert.strictEqual(verified.verification?.verified, true);
    assert.strictEqual(verified.verification?.changed, true);
    assert.ok((verified.verification?.changeRatio || 0) > 0);
    assert.strictEqual(verified.afterFrame?.base64, TINY_PNG_B64_2);

    realPixels = false;
    const encodedOnly = await desktopDriver.executeVerifiedAction(async () => ({success: true}), {settleMs: 0});
    assert.strictEqual(encodedOnly.verification?.verified, false);
    assert.strictEqual(encodedOnly.verification?.outcome, 'inconclusive');
    realPixels = true;
    // Also verify POST /v1/desktop/input with verifyChange: true
    const desktopApiRes = makeMockRes();
    const handledDesktop = await handleDesktopRoutes(
      makeMockReq('POST', '/v1/desktop/input', {
        action: 'click',
        x: 200,
        y: 300,
        verifyChange: true,
        settleMs: 5,
      }),
      desktopApiRes,
      '/v1/desktop/input',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(handledDesktop, true);
    assert.strictEqual(desktopApiRes.getStatus(), 200);
    assert.strictEqual(desktopApiRes.getJson().verification.changed, true);
  } finally {
    desktopDriver.setCustomExecutor(null);
  }
});

test('vision-input normalizes OpenAI image_url + data URI & respects size/count limits', async () => {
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

  assert.strictEqual(extracted.systemPrompt, 'Be concise.');
  assert.strictEqual(extracted.promptText, 'Describe this icon.');
  assert.strictEqual(extracted.rawImages.length, 1);

  const normalized = await normalizeInboundImages(extracted.rawImages);
  assert.strictEqual(normalized.length, 1);
  assert.strictEqual(normalized[0].mimeType, 'image/png');
  assert.strictEqual(normalized[0].base64, TINY_PNG_B64);

  await assert.rejects(() =>
    normalizeInboundImages([{ mimeType: 'image/png', base64: TINY_PNG_B64 }], { maxBytesPerImage: 10 })
  );
});

test('Business AI Service API: OpenAI chat/completions (direct sync + stream + vision), agent sticky session, images/gen, openapi.json, and session multimodal', async () => {
  // 1. OpenAPI 3.1 Spec
  const specRes = makeMockRes();
  await handleOpenAiCompatRoutes(makeMockReq('GET', '/v1/openapi.json'), specRes, '/v1/openapi.json', 'GET', { query: {} } as any);
  assert.strictEqual(specRes.getStatus(), 200);
  assert.strictEqual(specRes.getJson().openapi, '3.1.0');
  assert.ok(specRes.getJson().paths['/v1/chat/completions']);
  assert.strictEqual(buildOpenAiServiceSpec().openapi, '3.1.0');

  // 2. Issue a scoped Agent Identity token (bid_...) to test auth + revocation
  const issued = agentIdentityStore.issueIdentity({ label: 'TestBiz Corp', maxRiskTier: 2 });
  const revokedIssued = agentIdentityStore.issueIdentity({ label: 'Revoked Corp', maxRiskTier: 2 });
  agentIdentityStore.revokeIdentity(revokedIssued.identity.identityId, 'test-revoke');

  // 3. Register deterministic mock model in modelManager
  let receivedImages: any[] = [];
  const origDefault = modelManager.defaultModelId;
  const origActive = modelManager.activeModelId;
  modelManager.registerModel(
    'mock-biz-vision',
    {
      generate: async (prompt: string, opts: any) => {
        receivedImages = opts?.images || [];
        return {
          text: `BIZ_OK: ${prompt.slice(0, 40)} [imgs=${receivedImages.length}]`,
          metrics: { tokens: { prompt: 12, completion: 8, total: 20 } },
        };
      },
      generateStream: async (prompt: string, opts: any, onChunk: (c: string) => void) => {
        receivedImages = opts?.images || [];
        onChunk('chunk1 ');
        onChunk('chunk2');
        return {
          text: 'chunk1 chunk2',
          modelId: 'mock-biz-vision',
          metrics: { tokens: { prompt: 10, completion: 6, total: 16 } },
        };
      },
    },
    { contextWindow: 128000, tier: 1, capabilities: { supportsVision: true } }
  );

  const authHeaders = { authorization: `Bearer ${issued.token}` };

  try {
    // 3a. POST /v1/chat/completions (direct sync + multimodal image_url)
    const syncRes = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq(
        'POST',
        '/v1/chat/completions',
        {
          model: 'mock-biz-vision',
          brain_mode: 'direct',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Inspect card' },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${TINY_PNG_B64}` } },
              ],
            },
          ],
        },
        authHeaders
      ),
      syncRes,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(syncRes.getStatus(), 200);
    const syncJson = syncRes.getJson();
    assert.strictEqual(syncJson.object, 'chat.completion');
    assert.ok(syncJson.choices[0].message.content.includes('BIZ_OK: Inspect card [imgs=1]'));
    assert.strictEqual(syncJson.usage.total_tokens, 20);
    assert.strictEqual(syncJson.brain.mode, 'direct');

    // Verify revoked bid_ token is rejected with 401
    const revokedRes = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq(
        'POST',
        '/v1/chat/completions',
        { model: 'mock-biz-vision', brain_mode: 'direct', messages: [{ role: 'user', content: 'hi' }] },
        { authorization: `Bearer ${revokedIssued.token}` }
      ),
      revokedRes,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(revokedRes.getStatus(), 401);

    // 3b. POST /v1/chat/completions (direct streaming SSE)
    const streamRes = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq(
        'POST',
        '/v1/chat/completions',
        {
          model: 'mock-biz-vision',
          brain_mode: 'direct',
          stream: true,
          messages: [{ role: 'user', content: 'Stream test' }],
        },
        authHeaders
      ),
      streamRes,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(streamRes.getStatus(), 200);
    assert.ok(streamRes.getText().includes('chat.completion.chunk'));
    assert.ok(streamRes.getText().includes('chunk1 '));
    assert.ok(streamRes.getText().includes('data: [DONE]'));

    // 3c. POST /v1/chat/completions (agent mode with slash pass-through /status on tenant-scoped sticky session)
    const agentRes = makeMockRes();
    await handleOpenAiCompatRoutes(
      makeMockReq(
        'POST',
        '/v1/chat/completions',
        {
          brain_mode: 'agent',
          brain_session_id: 'crm-user-42',
          messages: [{ role: 'user', content: '/status' }],
        },
        authHeaders
      ),
      agentRes,
      '/v1/chat/completions',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(agentRes.getStatus(), 200);
    const agentJson = agentRes.getJson();
    assert.ok(agentJson.brain.sessionId.startsWith(`api-${issued.identity.identityId}-crm-user-42`));
    assert.ok(agentJson.choices[0].message.content.length > 0);
    stateManager.deleteSession(agentJson.brain.sessionId);

    // 3d. POST /v1/sessions/:id/chat with image + /status
    const sessImgRes = makeMockRes();
    await handleSessionRoutes(
      makeMockReq('POST', '/v1/sessions/test-web-vision-1/chat', {
        message: '/status',
        images: [{ mimeType: 'image/png', base64: TINY_PNG_B64 }],
      }),
      sessImgRes,
      '/v1/sessions/test-web-vision-1/chat',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(sessImgRes.getStatus(), 200);
    assert.strictEqual(sessImgRes.getJson().success, true);
    stateManager.deleteSession('test-web-vision-1');
  } finally {
    modelManager.models.delete('mock-biz-vision');
    delete modelManager.modelSettings['mock-biz-vision'];
    modelManager.defaultModelId = origDefault;
    modelManager.activeModelId = origActive;
  }
});


test('image generation refuses unsupported chat endpoint without sending prompt', async () => {
  let called = false;
  const result = await generateImage({
    prompt: 'fixture', endpoint: 'anthropic',
    fetchFn: (async () => { called = true; throw new Error('unexpected network'); }) as typeof fetch,
  });
  assert.equal(result.success, false);
  assert.equal(called, false);
  assert.match(result.error || '', /supported image endpoint/);
});
