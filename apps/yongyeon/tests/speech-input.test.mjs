import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpeechInputController, cancelActiveSpeechInput } from '../src/renderers/web-play/speech-input.js';
import { createChatVoiceController } from '../src/renderers/web-play/ui/chat-voice-controller.js';
import fs from 'node:fs';
const boothUrl = new URL('../src/renderers/web-play/ui/broadcast-booth.js', import.meta.url);
// Browser-only Three.js is irrelevant to microphone wiring; stub only that dependency.
const boothSource = fs.readFileSync(boothUrl, 'utf8')
  .replace("'../agent-avatars.js'", "'data:text/javascript,export const AGENT_ARCHETYPES=[];export const resolveAgentArchetype=()=>null;'")
  .replace("'../speech-input.js'", JSON.stringify(new URL('../speech-input.js', boothUrl).href));
const { createBroadcastBoothController } = await import('data:text/javascript;base64,' + Buffer.from(boothSource).toString('base64'));
import { createShellRouter } from '../src/renderers/web-play/shells/shell-router.js';

function fixture() {
  const recorders = [];
  const doc = new EventTarget();
  const win = new EventTarget();
  doc.hidden = false;
  win.SpeechRecognition = class {
    constructor() { this.aborts = 0; recorders.push(this); }
    start() {}
    abort() { this.aborts++; }
  };
  return { doc, win, recorders };
}
const result = (text, final = true) => ({ results: [{ 0: { transcript: text }, isFinal: final }], resultIndex: 0 });
const noop = () => {};
function el() {
  const events = {}, attrs = {}, classes = new Set();
  return { events, attrs, classes, value: '', textContent: '', hidden: false, dataset: {}, style: {},
    addEventListener: (name, fn) => { events[name] = fn; },
    setAttribute: (name, val) => { attrs[name] = val; },
    classList: { add: name => classes.add(name), remove: name => classes.delete(name),
      toggle: (name, active) => active ? classes.add(name) : classes.delete(name) } };
}

test('one owner and one final result: late callback, interim, cross-surface takeover, cancel', () => {
  const f = fixture();
  const received = [], ui = [];
  const make = label => createSpeechInputController({ ...f, getContext: () => label,
    onTranscript: text => received.push([label, text]), onStateChange: active => ui.push([label, active]) });
  const a = make('chat'), b = make('booth');
  try {
    assert(a.toggle('ko-KR'));
    const first = f.recorders[0], oldResult = first.onresult, oldEnd = first.onend;
    oldResult(result('interim', false));
    assert.equal(received.length, 0);
    assert(b.toggle('ko-KR'));
    assert.equal(first.aborts, 1);
    oldResult(result('old capture'));
    oldEnd();
    assert(b.isRecording());
    const second = f.recorders[1], secondResult = second.onresult;
    secondResult(result('final'));
    secondResult(result('duplicate callback'));
    assert.deepEqual(received, [['booth', 'final']]);
    assert.equal(second.aborts, 1);
    assert(!b.isRecording());
    assert(a.toggle('ko-KR'));
    const third = f.recorders[2], thirdResult = third.onresult;
    assert.equal(a.toggle('ko-KR'), false);
    thirdResult(result('cancelled'));
    assert.equal(third.aborts, 1);
    assert.equal(received.length, 1);
  } finally { a.dispose(); b.dispose(); }
});

test('new context, hidden page, pagehide and start failure all discard stale recognition', () => {
  const f = fixture();
  let ctx = 'session-a', count = 0;
  const errors = [];
  const c = createSpeechInputController({ ...f, getContext: () => ctx, onTranscript: () => count++,
    onError: err => errors.push(err.message) });
  try {
    assert(c.toggle('en-US'));
    const stale = f.recorders.at(-1).onresult;
    ctx = 'session-b'; stale(result('stale'));
    assert.equal(count, 0);
    assert(!c.isRecording());
    c.toggle('ko-KR');
    const hiddenResult = f.recorders.at(-1).onresult;
    f.doc.hidden = true; f.doc.dispatchEvent(new Event('visibilitychange'));
    f.doc.hidden = false; hiddenResult(result('hidden'));
    assert.equal(count, 0);
    c.toggle('ko-KR');
    const goneResult = f.recorders.at(-1).onresult;
    f.win.dispatchEvent(new Event('pagehide')); goneResult(result('page gone'));
    assert.equal(count, 0);
    f.win.SpeechRecognition = class { start() { throw Error('permission denied'); } abort() {} };
    assert.equal(c.toggle('ko-KR'), false);
    assert(!c.isRecording());
    assert.deepEqual(errors, ['permission denied']);
  } finally { c.dispose(); }
});

test('actual sanctuary composer protects receiver and draft; booth sends only current final result', async t => {
  const f = fixture();
  const oldWindow = globalThis.window, oldDocument = globalThis.document;
  const mic = el(), composer = el(), stageInput = el(), stageForm = el(), boothMic = el(), boothOpen = el(), boothExit = el();
  let submits = 0;
  stageForm.requestSubmit = () => { submits++; };
  const nodes = { 'btn-mic': mic, 'composer-input': composer, 'stage-chat-input': stageInput,
    'stage-chat-form': stageForm, 'btn-booth-mic': boothMic,
    'btn-inworld-broadcast': boothOpen, 'btn-booth-exit': boothExit };
  f.doc.getElementById = id => nodes[id] ?? null;
  f.doc.querySelectorAll = () => [];
  f.doc.querySelector = () => null;
  f.doc.body = { dataset: {} };
  f.win.location = { search: '' };
  globalThis.window = f.win; globalThis.document = f.doc;
  t.after(() => { cancelActiveSpeechInput(); globalThis.window = oldWindow; globalThis.document = oldDocument; });
  const state = { stage: null, activeTab: 'play', selectedChatTargetId: 'agent-a', composerMode: 'chat',
    unifiedAgents: [], voiceReplyEnabled: false };
  const chat = createChatVoiceController({ state, api: async () => ({ ok: false }), escapeHtml: String,
    getLang: () => 'ko', showSpeech: noop, applyWorld: noop, refreshBrief: async () => {},
    renderHideoutPanel: noop, runRollout: async () => {}, switchTab: noop });
  chat.mount();
  mic.events.click();
  let rec = f.recorders.at(-1), stale = rec.onresult;
  chat.setChatTarget('agent-b');
  composer.value = 'new target draft';
  stale(result('old target speech'));
  assert.equal(composer.value, 'new target draft');
  assert.equal(rec.aborts, 1);
  mic.events.click();
  rec = f.recorders.at(-1); stale = rec.onresult;
  composer.value = 'edited while recording';
  stale(result('late speech'));
  assert.equal(composer.value, 'edited while recording');
  mic.events.click();
  f.recorders.at(-1).onresult(result('valid input'));
  assert.equal(composer.value, 'valid input');
  assert.equal(mic.attrs['aria-pressed'], 'false');

  const booth = createBroadcastBoothController({
    api: async () => ({ ok: false }), escapeHtml: String, t: key => key, getLang: () => 'ko',
    getWorld: () => null, getStage: () => null, getActiveTab: () => state.activeTab,
    getChatTarget: () => state.selectedChatTargetId, getPreferredRenderer: () => '3d',
    setPreferredRenderer: noop, setActiveCamPreset: noop, ensureStageInitialized: async () => {},
    updateCameraHud: noop, getVoiceReplyEnabled: () => false, showSpeech: noop,
    soundscape: { playChime: noop }, triggerEmote: noop, metaverseHud: { syncProgressUi: noop },
    gameSettings: {}, saveGameSettings: noop, applyGameSettingsToStage: noop, syncAgentVrmsToStage: noop,
    renderSpiritsRail: noop,
  });
  booth.mount();
  await boothOpen.events.click();
  boothMic.events.click();
  rec = f.recorders.at(-1); stale = rec.onresult;
  chat.setChatTarget('agent-c');
  stale(result('wrong recipient')); assert.equal(submits, 0);
  boothMic.events.click();
  rec = f.recorders.at(-1); stale = rec.onresult;
  await boothExit.events.click();
  stale(result('closed booth')); assert.equal(submits, 0);
  await boothOpen.events.click();
  boothMic.events.click();
  rec = f.recorders.at(-1); stale = rec.onresult;
  const router = createShellRouter({ state, stageCtrl: {}, modsPanel: {} });
  router.switchTab('lab');
  stale(result('left booth shell')); assert.equal(submits, 0);
  state.activeTab = 'play';
  boothMic.events.click();
  const good = f.recorders.at(-1).onresult;
  good(result('valid speech')); good(result('duplicate'));
  assert.equal(submits, 1);
  assert.equal(stageInput.value, 'valid speech');
  assert.equal(boothMic.attrs['aria-pressed'], 'false');
});
