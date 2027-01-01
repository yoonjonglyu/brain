import test from 'node:test';
import assert from 'node:assert/strict';
import { createLipSyncController } from '../src/renderers/web-play/lipsync-engine.js';

function browser(t, voices = [{ lang: 'ko-KR', localService: true }]) {
  const utterances = [];
  const synth = { getVoices: () => voices, speak: u => utterances.push(u), cancel() { this.cancels++; }, cancels: 0 };
  const saved = globalThis.fetch;
  globalThis.window = { speechSynthesis: synth };
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.fetch = async () => { throw Error('Unexpected fetch'); };
  t.after(() => { delete globalThis.window; delete globalThis.SpeechSynthesisUtterance; globalThis.fetch = saved; });
  return { utterances, synth };
}

test('local speech queues long Korean text, keeps one owner and ignores stale callbacks', async t => {
  const { utterances, synth } = browser(t);
  const ctrl = createLipSyncController();
  const opts = { voice: 'browser:local' };
  const text = '가'.repeat(319) + '😀 중간입니다. ' + '나'.repeat(330) + ' 끝.';
  const progress = [];
  await ctrl.speak(text, { ...opts, onCharProgress: n => progress.push(n) });
  assert.equal(utterances.length, 1);
  for (let i = 0; i < utterances.length && i < 10; i++) {
    assert(utterances[i].text.length <= 320 && utterances[i].text.isWellFormed());
    utterances[i].onend();
  }
  assert.equal(utterances.map(u => u.text).join(''), text);
  assert.equal(progress.at(-1), 1);
  assert.equal(ctrl.isSpeaking(), false);
  await ctrl.speak(text, opts);
  const pending = utterances.at(-1);
  createLipSyncController().stop();
  assert.equal(synth.cancels, 0);
  await ctrl.speak('교체', opts);
  pending.onend();
  assert.equal(utterances.at(-1).text, '교체');
  assert.equal(synth.cancels, 1);
  utterances.at(-1).onerror();
  assert.equal(ctrl.isSpeaking(), false);
});

test('remote-only browser voices do not count as local playback', async t => {
  const { utterances } = browser(t, [{ lang:'ko-KR', localService:false }]);
  const ctrl = createLipSyncController();
  assert.equal((await ctrl.speak('테스트', {voice:'browser:local'})).ok, false);
  assert.equal(utterances.length, 0);
});

test('server TTS waits for playback, aborts body reads and does not decode stale audio', async t => {
  browser(t);
  const sources = [], requests = [];
  let decodes = 0, release;
  window.AudioContext = class {
    state = 'running'; currentTime = 0;
    createAnalyser() { return {connect(){}, frequencyBinCount: 8}; }
    createBufferSource() { const s = {connect(){},start(){},stop(){},disconnect(){}}; sources.push(s); return s; }
    async decodeAudioData() { decodes++; return {duration:1}; }
  };
  globalThis.fetch = async (_, opts) => {
    requests.push(opts);
    return {ok:true, headers:new Headers({'content-type':'audio/wav'}), arrayBuffer: async () =>
      requests.length === 1 ? new ArrayBuffer(8) : new Promise(r => release = r)};
  };
  const ctrl = createLipSyncController();
  await ctrl.speak('합성입니다. '.repeat(120), {voice:'gemini:Kore'});
  assert.equal(requests.length,1);
  assert(JSON.parse(requests[0].body).text.length <= 420);
  sources[0].onended();
  await new Promise(r => setImmediate(r));
  assert.equal(requests.length,2);
  assert.equal(JSON.parse(requests[1].body).voice,'gemini:Kore');
  ctrl.stop();
  assert(requests[1].signal.aborted);
  release(new ArrayBuffer(8));
  await new Promise(r => setImmediate(r));
  assert.equal(decodes,1);
  assert.equal(sources.length,1);
});

test('POST /api/voice/tts honors operator model and voice, aborts on close and never suggests remote fallback', async t => {
  const { Readable } = await import('node:stream');
  const { EventEmitter } = await import('node:events');
  const { createLiveVoiceRouter } = await import('../src/server/routes/live-voice.js');
  const route = createLiveVoiceRouter({});
  const saved = { ...process.env };
  const fetch = globalThis.fetch;
  t.after(() => { process.env = saved; globalThis.fetch = fetch; });
  process.env = { ...saved, GEMINI_API_KEY: 'fixture', YONGYEON_TTS_PROVIDER: 'gemini',
    YONGYEON_TTS_MODEL: 'models/fixture-A', YONGYEON_TTS_VOICE: 'Kore' };
  const calls = [];
  let started;
  const waiting = new Promise(r => started = r);
  globalThis.fetch = async (url, opts) => {
    calls.push([url,JSON.parse(opts.body),opts.signal]);
    if (calls.length === 3) {
      started();
      return new Promise((_,reject) => opts.signal.addEventListener('abort', () => reject(opts.signal.reason)));
    }
    if (calls.length > 3) throw Error('sensitive fixture');
    return Response.json({candidates:[{content:{parts:[{text:'ignore'}, {inlineData:{
      data: Buffer.alloc(240).toString('base64'), mimeType:'audio/L16;rate=24000'
    }}]}}]});
  };
  function request(text,voice) {
    const res = Object.assign(new EventEmitter(), {writeHead(_, h){this.headers = h;},end(body){this.body = body;}});
    const req = Readable.from([Buffer.from(JSON.stringify({text,voice}))]);
    const done = route(req, res, {pathname:'/api/voice/tts',method:'POST'});
    return {res,done};
  }
  const a = request('fixture');
  await a.done;
  assert.equal(a.res.headers['X-TTS-Voice'],'Kore');
  assert.match(calls[0][0], /models\/fixture-A:generateContent$/);
  assert.equal(a.res.body.toString('ascii',0,4),'RIFF');
  process.env.YONGYEON_TTS_MODEL = 'fixture-B';
  await request('fixture').done;
  assert.match(calls[1][0], /models\/fixture-B:generateContent$/);
  const c = request('pending','gemini:Leda');
  await waiting;
  c.res.emit('close');
  assert(calls[2][2].aborted);
  await c.done;
  assert.equal(c.res.body, undefined);
  const d = request('fault');
  await d.done;
  assert.equal(JSON.parse(d.res.body).fallback,'silent');
  assert(!d.res.body.includes('sensitive fixture'));
  assert.equal(calls.length,4);
});
