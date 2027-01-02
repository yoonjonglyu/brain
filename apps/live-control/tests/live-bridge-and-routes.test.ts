// apps/live-control/tests/live-bridge-and-routes.test.ts
import assert from 'assert';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'events';
import { Readable } from 'stream';
import { test } from 'node:test';
import { LiveSessionClient, type LiveTransport } from '../src/live-session-client.js';
import { LiveStreamBridge } from '../src/live-bridge.js';
import { LiveControlServer } from '../src/server.js';
import { handleLiveRoutes } from '../src/live-routes.js';
import { triggerLiveKillSwitch } from '../src/kill-switch.js';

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

  assert.strictEqual(bridge.pushMedia(summary.sessionId, { kind: 'audio', data: 'UENN' }).ok, false);
  transportRef!.emitServerMessage({ setupComplete: {} });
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

  await triggerLiveKillSwitch('test-live-stop');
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

test('kill-switch stops a pending connection without sending setup even when transport opens late', async () => {
  const bridge = new LiveStreamBridge();
  let open!: () => void;
  const transport = new MockLiveTransport();
  transport.connect = () => new Promise<void>((resolve) => { open = resolve; });
  const pending = bridge.createSession({ clientFactory: (cfg) => new LiveSessionClient({ ...cfg, transport }) });
  await triggerLiveKillSwitch('test-pending-stop');
  assert.strictEqual(transport.closed, true);
  assert.strictEqual(bridge.listSessions().length, 0);
  open();
  await assert.rejects(pending, /cancelled/);
  assert.deepStrictEqual(transport.sentPayloads, []);
});

test('invalid Live options are rejected before provider connection', async () => {
  const bridge = new LiveStreamBridge();
  bridge.createSession = async () => { throw new Error('Unexpected provider connection'); };
  for (const body of [{ modalities: ['VIDEO'] }, { apiKey: 42 }, { modalities: ['AUDIO', 'TEXT'] }]) {
    const response = createMockRes();
    await handleLiveRoutes(
      createJsonReq('POST', body),
      response.res,
      '/v1/live/sessions',
      'POST',
      {} as any,
      bridge
    );
    assert.equal(response.getStatus(), 400);
  }
});

test('Live Studio closing while camera permission is pending releases the late stream', async () => {
  const ids = new Map<string, any>();
  const events: Record<string, Function> = {};
  function element(): any {
    return {
      style: {}, events: {}, textContent: '', value: 'audio',
      addEventListener(name: string, handler: Function) { this.events[name] = handler; },
      appendChild(child: any) { if (child.id) ids.set(child.id, child); },
    };
  }
  const nav = element();
  nav.parentElement = element();
  ids.set('nav-view-dolls', nav);
  const document = {
    readyState: 'complete',
    body: element(),
    createElement: element,
    getElementById(id: string) {
      if (!ids.has(id) && id.startsWith('brain-live-') && id !== 'brain-live-modal') ids.set(id, element());
      return ids.get(id) || null;
    },
  };
  const requests: Array<{ url: string; method: string }> = [];
  let mediaRequested = 0, stopped = 0, closes = 0, audioStops = 0, plays = 0;
  const rates: number[] = [];
  const urls: string[] = [];
  class Playback {
    currentTime = 0;
    state = 'running';
    createBuffer(_: number, length: number, rate: number) {
      rates.push(rate);
      return {duration:length/rate, copyToChannel(){}};
    }
    createBufferSource() { return {connect(){}, disconnect(){}, start(){plays++;}, stop(){audioStops++;}}; }
    close() { closes++; }
  }
  let grant!: (stream: unknown) => void;
  class FakeEvents {
    constructor(url: string) { urls.push(url); }
    addEventListener(name: string, handler: Function) { events[name] = handler; }
    close() {}
  }
  vm.runInNewContext(fs.readFileSync(path.resolve(import.meta.dirname, '../web/live-stream.js'), 'utf8'), {
    window: { location: { search: '' }, AudioContext:Playback }, document, URLSearchParams, localStorage: { getItem: () => '' },
    AbortController, setTimeout, clearTimeout, atob,
    navigator: { mediaDevices: { getUserMedia: () => { mediaRequested++; return new Promise((resolve) => { grant = resolve; }); } } },
    EventSource: FakeEvents,
    fetch: async (url: string, options: any) => {
      requests.push({ url, method: options.method });
      return { ok: true, json: async () => ({ sessionId: 'live-fixture', model: 'mock', streamUrl: 'https://fixture.invalid/mock-events' }) };
    },
  });
  ids.get('nav-live-studio').events.click();
  ids.get('brain-live-btn-connect').events.click();
  await new Promise((resolve) => setImmediate(resolve));
  events.connected({ data: JSON.stringify({ state: 'ready', sessionId:'live-fixture' }) });
  ids.get('brain-live-btn-cam').events.click();
  assert.equal(mediaRequested, 1);
  ids.get('brain-live-close').events.click();
  grant({ getTracks: () => [{ stop: () => stopped++ }] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, 1);
  assert.equal(requests.filter((r) => r.method === 'DELETE').length, 1);
  assert.equal(requests.filter((r) => r.url.endsWith('/media')).length, 0);
  assert.deepEqual(urls,['/v1/live/sessions/live-fixture/stream']);
  const connect = async () => {
    ids.get('brain-live-btn-connect').events.click();
    await new Promise(r=>setImmediate(r));
    events.ready({data: JSON.stringify({sessionId:'live-fixture'})});
  };
  const pcm = {data:JSON.stringify({data:'AQACAA==',mimeType:'audio/pcm;rate=16000'})};
  ids.get('nav-live-studio').events.click();
  await connect();
  const old = {...events};
  events.audio(pcm);
  events.audio(pcm);
  assert.deepEqual(rates,[16000,16000]);
  events.interrupted();
  assert.equal(audioStops,2);
  events.audio(pcm);
  events.turnComplete?.();
  ids.get('brain-live-btn-cam').events.click();
  events.error({});
  grant({getTracks:()=>[{stop:()=>stopped++}]});
  await new Promise(r=>setImmediate(r));
  assert.equal(audioStops,3);
  assert.equal(stopped,2);
  assert.equal(closes,2);
  assert.equal(ids.get('brain-live-status').textContent,'statusError');
  await connect();
  assert.equal(mediaRequested,2,'explicit reconnect must not reacquire devices');
  old.error({});
  old.closed();
  old.audio(pcm);
  old.interrupted();
  events.audio(pcm);
  assert.equal(plays,4);
  assert.equal(audioStops,3);
  events.closed();
  assert.equal(audioStops,4);
  assert.equal(closes,3);
  assert.equal(requests.filter(r=>r.method==='DELETE').length,3);
  ids.get('brain-live-btn-connect').events.click();
  await new Promise(r=>setImmediate(r));
  events.ready({data: JSON.stringify({sessionId:'live-other'})});
  events.audio(pcm);
  assert.equal(plays,4,'wrong readiness owner cannot enable playback');
  assert.equal(ids.get('brain-live-status').textContent,'statusError');
});

test('Live event lifecycle rejects stale frames and keeps concurrent listeners isolated',async()=>{
  const bridge = new LiveStreamBridge();
  const transport = new MockLiveTransport();
  const summary = await bridge.createSession({clientFactory: cfg => new LiveSessionClient({...cfg,transport})});
  const attach = () => {
    const mock=createMockRes(), req=new EventEmitter(), response=Object.assign(new EventEmitter(), mock.res);
    bridge.attachSseListener(summary.sessionId,req as any,response as any);
    return {req,response,mock};
  };
  const a=attach(), b=attach();
  const frame = {modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm;rate=24000',data:'AQACAA=='}}]}};
  transport.emitServerMessage({serverContent: frame});
  assert.equal(bridge.listSessions()[0].audioChunksOut,0);
  transport.emitServerMessage({setupComplete:{}});
  transport.emitServerMessage({serverContent:{interrupted:true,...frame}});
  assert.equal(bridge.listSessions()[0].audioChunksOut,0);
  a.req.emit('close');
  assert.equal(bridge.listSessions()[0].listeners,2);
  a.response.emit('close');
  assert.equal(bridge.listSessions()[0].listeners,1);
  transport.emitServerMessage({serverContent:frame});
  assert.equal(bridge.listSessions()[0].audioChunksOut,1);
  b.response.emit('close');
  assert(transport.closed);
  assert.deepEqual(bridge.listSessions(),[]);
  const next = new MockLiveTransport();
  const second = await bridge.createSession({clientFactory:cfg=>new LiveSessionClient({...cfg,transport:next})});
  const sink = createMockRes();
  bridge.attachSseListener(second.sessionId,new EventEmitter() as any,sink.res);
  next.emitServerMessage({error:{message:'fixture-secret'}});
  assert(next.closed);
  assert.equal(bridge.listSessions().length,0);
  assert(!sink.getChunks().join('').includes('fixture-secret'));
  assert.equal(sink.getChunks().filter(c=>c.includes('event: closed')).length,1);
});

test('Live server denies an untrusted browser origin before dispatch and aborts pending creation', async()=>{
  const bridge=new LiveStreamBridge();
  const server=new LiveControlServer({bridge});
  const blocked=createJsonReq('POST',{}), denied=createMockRes();
  blocked.url='/v1/live/kill-switch';
  blocked.headers.origin='https://untrusted.invalid';
  await server.handleRequest(blocked,denied.res);
  assert.equal(denied.getStatus(),403);
  const transport=new MockLiveTransport();
  let opened! :()=>void;
  transport.connect=()=>new Promise<void>(resolve=>opened=resolve);
  const create=bridge.createSession.bind(bridge);
  bridge.createSession=opts=>create({...opts,clientFactory:cfg=>new LiveSessionClient({...cfg,transport})});
  const req=createJsonReq('POST',{apiKey:'fixture'});
  const res=Object.assign(new EventEmitter(),createMockRes().res);
  const pending=handleLiveRoutes(req,res as any,'/v1/live/sessions','POST',{} as any,bridge);
  await new Promise(r=>setImmediate(r));
  res.emit('close');
  assert(transport.closed);
  opened();
  await pending;
  assert.equal(bridge.listSessions().length,0);
  assert.equal(transport.sentPayloads.length,0);
});

test('Live Control pure-JSON i18n catalogs have EN/KO parity, zero HTML tags, and sync with bundle.generated.js', () => {
  const dataDir = path.resolve(import.meta.dirname, '../web/i18n/data');
  const en = JSON.parse(fs.readFileSync(path.join(dataDir, 'studio.en.json'), 'utf8'));
  const ko = JSON.parse(fs.readFileSync(path.join(dataDir, 'studio.ko.json'), 'utf8'));
  const enKeys = Object.keys(en);
  const koKeys = Object.keys(ko);
  assert.deepEqual(enKeys.filter((k) => !koKeys.includes(k)), []);
  assert.deepEqual(koKeys.filter((k) => !enKeys.includes(k)), []);
  const htmlTagRe = /<\/?(?:a|b|br|code|div|em|h[1-6]|hr|i|img|li|ol|p|pre|span|strong|table|td|th|tr|ul)\b[^>]*>/i;
  for (const k of enKeys) {
    assert.ok(!htmlTagRe.test(en[k]), `HTML tag forbidden in en:${k}`);
    assert.ok(!htmlTagRe.test(ko[k]), `HTML tag forbidden in ko:${k}`);
    const ep = [...new Set(String(en[k]).match(/\{(\w+)\}/g) || [])].sort().join(',');
    const kp = [...new Set(String(ko[k]).match(/\{(\w+)\}/g) || [])].sort().join(',');
    assert.equal(ep, kp, `Placeholder mismatch in ${k}`);
  }
  const mem = new Map<string, string>();
  const docEl = { lang: '' };
  const sb: any = {
    globalThis: {},
    document: { documentElement: docEl, title: '' },
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, String(v)) },
  };
  sb.window = sb.globalThis;
  sb.globalThis.localStorage = sb.localStorage;
  vm.runInNewContext(fs.readFileSync(path.resolve(import.meta.dirname, '../web/i18n/bundle.generated.js'), 'utf8'), sb);
  assert.deepEqual({ ...sb.globalThis.__BRAIN_LIVE_LOCALES.en }, en);
  assert.deepEqual({ ...sb.globalThis.__BRAIN_LIVE_LOCALES.ko }, ko);
  vm.runInNewContext(fs.readFileSync(path.resolve(import.meta.dirname, '../web/i18n/index.js'), 'utf8'), sb);
  const rt = sb.globalThis.BrainLiveI18n;
  assert.equal(rt.STORAGE_KEY, 'brain_locale');
  const seen: string[] = [];
  rt.onLocaleChange((l: string) => seen.push(l));
  assert.equal(rt.setLocale('ko-KR'), true);
  assert.equal(mem.get('brain_locale'), 'ko');
  assert.deepEqual(seen, ['ko']);
  assert.equal(rt.t('statusReady', { sessionId: 's1' }), '준비 완료 (s1)');
});

test('LiveStreamBridge resolves companion systemInstruction when bindCompanion is enabled and skips when disabled', async () => {
  const bridge = new LiveStreamBridge();
  const captured: string[] = [];
  bridge.setSystemInstructionResolver((requested) => `BOUND_DOLL:${requested || 'none'}`);

  const makeFactory = () => (cfg: any) => {
    captured.push(String(cfg.systemInstruction || ''));
    const transport = new MockLiveTransport();
    const client = new LiveSessionClient({
      model: cfg.model,
      apiKey: 'test-key',
      responseModalities: cfg.responseModalities,
      systemInstruction: cfg.systemInstruction,
      transport,
    });
    return client;
  };

  const s1 = await bridge.createSession({
    apiKey: 'test-key',
    modalities: ['AUDIO'],
    bindCompanion: true,
    clientFactory: makeFactory(),
  });
  assert.equal(captured[0], 'BOUND_DOLL:none');

  const s2 = await bridge.createSession({
    apiKey: 'test-key',
    modalities: ['AUDIO'],
    systemInstruction: 'ExplicitInstr',
    bindCompanion: false,
    clientFactory: makeFactory(),
  });
  assert.equal(captured[1], 'ExplicitInstr');

  // Verify HTTP POST /v1/live/sessions rejects non-boolean companionMode
  const reqBad = createJsonReq('POST', { apiKey: 'test-key', companionMode: 'yes' });
  const mockBad = createMockRes();
  const handledBad = await handleLiveRoutes(reqBad, mockBad.res, '/v1/live/sessions', 'POST', {} as any, bridge);
  assert.equal(handledBad, true);
  assert.equal(mockBad.getStatus(), 400);

  bridge.stopSession(s1.sessionId, 'test-done');
  bridge.stopSession(s2.sessionId, 'test-done');
});
