import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const dir = path.resolve(import.meta.dirname, '..', 'public');
const source = fs.readFileSync(path.join(dir, 'companion-ui.js'), 'utf8');
const css = fs.readFileSync(path.join(dir, 'style.css'), 'utf8');
const ids = new Map();
function el() {
  const classes = new Set();
  return {
    dataset: {}, style: {}, textContent: '', children: [], className: '', events: {}, attrs: {},
    classList: { toggle: (name, value) => value ? classes.add(name) : classes.delete(name), add: (name) => classes.add(name), remove: (name) => classes.delete(name) },
    addEventListener(name, fn) { this.events[name] = fn; },
    setAttribute(name, value) { this.attrs[name] = value; },
    getAttribute(name) { return name === 'src' ? this.src : this.attrs[name]; },
    replaceChildren(...children) { this.children = children; },
    querySelector(selector) { return selector.startsWith('img') ? this.children.find((c) => c.className?.includes('is-sticker')) || null : null; },
  };
}
const documentEvents = {};
const doc = { hidden: false, getElementById(id) { if (!ids.has(id)) ids.set(id, el()); return ids.get(id); }, createElement: el, addEventListener(name, fn) { documentEvents[name] = fn; } };
const settings = new Map();
const state = { currentSessionId: 'a', activeView: 'chat', overview: { doll: { mounted: true } } };
let voices = [
  { lang: 'en-US', localService: false, default: true },
  { lang: 'en-US', localService: true, default: false },
  { lang: 'ko-KR', localService: true, default: true },
];
let calls = [], cancels = 0;
const speech = { getVoices: () => voices, addEventListener() {}, speak(u) { calls.push(u); }, cancel() { cancels++; } };
function Utterance(text) { this.text = text; }
const w = { SpeechSynthesisUtterance: Utterance, speechSynthesis: speech, BrainStore: { getState: () => state, setState() {} } };
const timers = new Map(); let serial = 0;
vm.runInNewContext(fs.readFileSync(path.join(dir, 'i18n.js'), 'utf8') + '\n' + source, { window: w, document: doc, localStorage: { getItem: (k) => settings.get(k), setItem: (k, v) => settings.set(k, v) },
  setTimeout: (fn) => { timers.set(++serial, fn); return serial; }, clearTimeout: (id) => timers.delete(id) });
const ui = w.BrainCompanion;
const wrap = ids.get('comp-avatar-wrap');
const voiceBtn = ids.get('btn-voice-toggle');
const motionBtn = ids.get('btn-doll-motion');
ui.syncDollIdle({ mounted: true, id: 'aria', name: 'Aria' });
assert.equal(wrap.dataset.expression, 'idle');
assert.equal(wrap.dataset.motion, 'false', 'motion must be opt-in');
assert.equal(motionBtn.attrs['aria-pressed'], 'false');
motionBtn.events.click();
assert.equal(settings.get('brain_doll_motion'), 'true');
assert.equal(wrap.dataset.motion, 'true');
ui.updateFromActivity({ sessionId: 'a', dollId: 'aria', state: 'working' });
assert.equal(wrap.dataset.expression, 'working');
const image = wrap.children[0];
ui.updateFromActivity({ sessionId: 'a', dollId: 'aria', state: 'working' });
assert.equal(wrap.children[0], image, 'repeated activity must not restart image animation');
ui.updateFromActivity({ sessionId: 'other', dollId: 'aria', state: 'success' });
assert.equal(wrap.dataset.expression, 'working');
ui.updateFromActivity({ sessionId: 'a', dollId: 'aria', state: 'success' });
assert.equal(wrap.dataset.expression, 'success');
assert.equal(calls.length, 0, 'SSE must not cause speech');
ui.speakResponse('finished', 'a');
assert.equal(calls.length, 0, 'voice must be opt-in');
voiceBtn.events.click();
ui.speakResponse('finished', 'other');
assert.equal(calls.length, 0, 'wrong session must remain silent');
ui.speakResponse('finished', 'a');
assert.equal(calls.length, 1);
const first = calls[0];
assert.equal(first.voice.localService, true);
assert.equal(first.rate, 1.06);
first.onstart();
assert.equal(wrap.dataset.speaking, 'true');
ui.speakResponse('안녕', 'a');
assert.equal(calls.length, 2);
assert.equal(calls[1].lang, 'ko-KR');
first.onend();
calls[1].onstart();
assert.equal(wrap.dataset.speaking, 'true', 'old callback must not stop new utterance');
doc.hidden = true;
documentEvents.visibilitychange();
assert.equal(wrap.dataset.speaking, 'false');
assert.ok(cancels >= 2);
ui.speakResponse('hidden', 'a');
assert.equal(calls.length, 2);
doc.hidden = false;
state.activeView = 'dolls';
ui.speakResponse('wrong view', 'a');
assert.equal(calls.length, 2);
state.activeView = 'chat';
voices = [{ lang: 'en-US', localService: false }];
ui.speakResponse('remote', 'a');
assert.equal(calls.length, 2, 'remote-only voices must remain silent');
voices = [{ lang: 'ko-KR', localService: true }];
const eligible = { success: true, speechEligible: true, output: '말합니다.' };
const delayed = ui.beginVoiceTurn('a');
const latest = ui.beginVoiceTurn('a');
ui.finishVoiceTurn(delayed, eligible);
assert.equal(calls.length, 2);
ui.finishVoiceTurn(latest, eligible);
ui.finishVoiceTurn(latest, eligible);
assert.equal(calls.length, 3, 'one final response per turn');
const reply = ui.beginVoiceTurn('a');
ui.finishVoiceTurn(reply, { ...eligible, output: '안녕하세요. '.repeat(50) });
const old = calls.at(-1);
assert(old.text.length <= 180);
old.onend();
assert.equal(calls.length, 5, 'second chunk starts only at end of first');
const stopped = calls.at(-1);
const hidden = ui.beginVoiceTurn('a');
doc.hidden = true;
documentEvents.visibilitychange();
doc.hidden = false;
stopped.onend();
ui.finishVoiceTurn(hidden, eligible);
for (const flag of ['isAborted','isLoopBreaker','limitReached','isSafetyRefusal','interrupted','error','isCommand']) {
  ui.finishVoiceTurn(ui.beginVoiceTurn('a'), { ...eligible, [flag]: true });
}
ui.finishVoiceTurn(ui.beginVoiceTurn('a'), { ...eligible, speechEligible: false });
ui.finishVoiceTurn(ui.beginVoiceTurn('a'), { ...eligible, success: false });
const beforeReset = ui.beginVoiceTurn('a');
ui.resetForSession();
ui.finishVoiceTurn(beforeReset, eligible);
assert.equal(calls.length, 5, 'invalidated and failed responses stay silent');
assert.equal(wrap.dataset.expression, 'idle');
assert.equal(timers.size, 0);
// Drive the actual composer entry point with split SSE frames. The late
// response must not cross a navigation or consume the next speech turn.
const app = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
const sendSource = app.slice(app.indexOf('async function sendMessage()'), app.indexOf('// HITL Modal Handling'));
const noop = () => {};
const replies = [], errors = [];
const composer = {
  window: { BrainCompanion: ui }, TextDecoder, userInput: {value:'fixture',style:{}},
  chatRevision: 1, currentSessionId:'a', pendingChatImages:[], pendingMessageQueue:[],
  isSendingMessage:false, btnSend:null, currentLocale:'ko', renderChatImagePreview:noop,
  appendUserMessage:noop, appendAgentResponse: text => replies.push(text),
  showStatus:noop, hideStatus:noop, t: k => k, appendSystemMessage: text => errors.push(text),
};
function sse(value) {
  const bytes = new TextEncoder().encode('event: done\ndata: '+JSON.stringify(value)+'\n\n');
  return new Response(new ReadableStream({start(c) {
    c.enqueue(bytes.slice(0,bytes.length - 6)); c.enqueue(bytes.slice(bytes.length - 6)); c.close();
  }}),{headers:{'content-type':'text/event-stream'}});
}
vm.runInNewContext(sendSource,composer);
let resume;
composer.fetch = () => new Promise(r => resume = r);
const slow = composer.sendMessage();
composer.chatRevision++;
composer.currentSessionId = 'b';
state.currentSessionId = 'b';
ui.resetForSession();
resume(sse(eligible));
await slow;
assert.deepEqual(replies,[]);
composer.fetch = async () => sse(eligible);
composer.userInput.value='second';
await composer.sendMessage();
assert.deepEqual(replies,[eligible.output]);
assert.equal(calls.length,6);
composer.fetch = async () => new Response('event: progress\ndata: {}\n\n',{headers:{'content-type':'text/event-stream'}});
composer.userInput.value='third';
await composer.sendMessage();
assert.equal(errors.length,1);
assert.equal(calls.length,6);
state.currentSessionId='a';
ui.syncDollIdle({ mounted: false });
ui.updateFromActivity({ sessionId: 'a', state: 'working' });
assert.equal(ids.get('companion-strip').style.display, 'none');
assert.ok(css.includes('prefers-reduced-motion: reduce'));
console.log('Doll embodiment: opt-in motion, state handling, local-only foreground speech and silent fallback passed.');
