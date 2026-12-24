// tests/live-control/live-bridge-and-routes.test.ts
import assert from 'assert';
import { EventEmitter } from 'events';
import { Readable } from 'stream';
import { test } from 'node:test';
import { LiveSessionClient, type LiveTransport } from '../../src/models/live-session-client.js';
import { LiveStreamBridge } from '../../src/modules/live-control/live-bridge.js';
import { handleLiveRoutes } from '../../src/server/routes/live-routes.js';
import { triggerKillSwitchAsync } from '../../src/agent-tools/voice/index.js';

class MockLiveTransport implements LiveTransport {
  public sentPayloads: any[] = [];
  public closed = false;
  private onMsg?: (raw: string) => void;
  private onCloseCb?: (code?: number, reason?: string) => void;

  async connect(): Promise<void> {}
  send(payload: string): void {
    this.sentPayloads.push(JSON.parse(payload));
  }
  close(code?: number, reason?: string): void {
    this.closed = true;
    this.onCloseCb?.(code, reason);
  }
  onMessage(handler: (raw: string) => void): void {
    this.onMsg = handler;
  }
  onClose(handler: (code?: number, reason?: string) => void): void {
    this.onCloseCb = handler;
  }
  onError(): void {}

  emitServerMessage(obj: Record<string, any>): void {
    this.onMsg?.(JSON.stringify(obj));
  }
}

function createMockRes() {
  let status = 200;
  let body = '';
  const chunks: string[] = [];
  let ended = false;
  const res: any = {
    get writableEnded() {
      return ended;
    },
    writeHead(code: number) {
      status = code;
    },
    write(chunk: string) {
      chunks.push(chunk);
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
      ended = true;
    },
  };
  return {
    res,
    getStatus: () => status,
    getJson: () => JSON.parse(body || '{}'),
    getChunks: () => chunks,
  };
}

function createJsonReq(method: string, bodyObj?: any): any {
  const payload = bodyObj !== undefined ? [Buffer.from(JSON.stringify(bodyObj), 'utf8')] : [];
  const stream: any = Readable.from(payload);
  stream.method = method;
  stream.headers = { 'content-type': 'application/json' };
  return stream;
}

test('LiveSessionClient supports AUDIO modality and emits audio, text, transcript, and turnComplete events', async () => {
  const transport = new MockLiveTransport();
  const client = new LiveSessionClient({
    apiKey: 'test-key',
    responseModalities: ['AUDIO'],
    transport,
  });

  const events: string[] = [];
  client.on('ready', () => events.push('ready'));
  client.on('audio', (a) => events.push(`audio:${a.mimeType}:${a.data}`));
  client.on('text', (t) => events.push(`text:${t}`));
  client.on('transcript', (tr) => events.push(`transcript:${tr.role}:${tr.text}`));
  client.on('turnComplete', () => events.push('turnComplete'));

  await client.connect();
  assert.deepStrictEqual(transport.sentPayloads[0]?.setup?.generationConfig?.responseModalities, ['AUDIO']);

  transport.emitServerMessage({ setupComplete: {} });
  transport.emitServerMessage({
    serverContent: {
      outputTranscription: { text: '안녕하세요!' },
      modelTurn: {
        parts: [
          { text: 'Hello' },
          { inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } },
        ],
      },
      turnComplete: true,
    },
  });

  assert.deepStrictEqual(events, [
    'ready',
    'transcript:model:안녕하세요!',
    'text:Hello',
    'audio:audio/pcm;rate=24000:AAAA',
    'turnComplete',
  ]);
  client.disconnect();
});

test('LiveStreamBridge streams audio/video/text, broadcasts SSE events, and stops on global kill-switch', async () => {
  const bridge = new LiveStreamBridge();
  let transportRef: MockLiveTransport | null = null;

  const summary = await bridge.createSession({
    apiKey: 'test-key',
    modalities: ['AUDIO'],
    clientFactory: (cfg) => {
      transportRef = new MockLiveTransport();
      return new LiveSessionClient({ ...cfg, transport: transportRef });
    },
  });

  const reqEmitter = new EventEmitter() as any;
  const sse = createMockRes();
  assert.strictEqual(bridge.attachSseListener(summary.sessionId, reqEmitter, sse.res), true);

  assert.strictEqual(bridge.pushMedia(summary.sessionId, { kind: 'audio', data: 'UENN' }).ok, true);
  assert.strictEqual(bridge.pushMedia(summary.sessionId, { kind: 'video', data: 'SlBFRw==' }).ok, true);
  assert.strictEqual(bridge.pushMedia(summary.sessionId, { kind: 'text', data: 'What do you see?' }).ok, true);

  transportRef!.emitServerMessage({
    serverContent: {
      modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'T1VU' } }] },
    },
  });

  const listed = bridge.listSessions();
  assert.strictEqual(listed.length, 1);
  assert.strictEqual(listed[0].audioChunksIn, 1);
  assert.strictEqual(listed[0].videoFramesIn, 1);
  assert.strictEqual(listed[0].audioChunksOut, 1);
  assert.ok(sse.getChunks().some((c) => c.includes('event: audio') && c.includes('T1VU')));

  // Global kill-switch must stop active live session
  await triggerKillSwitchAsync(undefined, 'test-live-stop');
  assert.strictEqual(bridge.listSessions().length, 0);
  assert.strictEqual(transportRef!.closed, true);
});

test('handleLiveRoutes serves GET /v1/live/sessions and rejects missing session on media push', async () => {
  const bridge = new LiveStreamBridge();
  const listRes = createMockRes();
  const handledList = await handleLiveRoutes(
    createJsonReq('GET'),
    listRes.res,
    '/v1/live/sessions',
    'GET',
    {} as any,
    bridge
  );
  assert.strictEqual(handledList, true);
  assert.strictEqual(listRes.getStatus(), 200);
  assert.ok(Array.isArray(listRes.getJson().sessions));

  const mediaRes = createMockRes();
  const handledMedia = await handleLiveRoutes(
    createJsonReq('POST', { kind: 'audio', data: 'AAAA' }),
    mediaRes.res,
    '/v1/live/sessions/nonexistent/media',
    'POST',
    {} as any,
    bridge
  );
  assert.strictEqual(handledMedia, true);
  assert.strictEqual(mediaRes.getStatus(), 400);
});
