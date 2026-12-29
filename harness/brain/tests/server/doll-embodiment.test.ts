import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { resolveCockpitStaticDir } from '../../src/server/server.js';

const dir = resolveCockpitStaticDir();
const source = fs.readFileSync(path.join(dir, 'companion-ui.js'), 'utf8');
const css = fs.readFileSync(path.join(dir, 'style.css'), 'utf8');
const ids = new Map<string, any>();
function el(): any {
  const classes = new Set<string>();
  return {
    dataset: {}, style: {}, textContent: '', children: [], className: '', events: {}, attrs: {},
    classList: { toggle: (name: string, value: boolean) => value ? classes.add(name) : classes.delete(name), add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) },
    addEventListener(name: string, fn: Function) { this.events[name] = fn; },
    setAttribute(name: string, value: string) { this.attrs[name] = value; },
    getAttribute(name: string) { return name === 'src' ? this.src : this.attrs[name]; },
    replaceChildren(...children: any[]) { this.children = children; },
    querySelector(selector: string) { return selector.startsWith('img') ? this.children.find((c: any) => c.className?.includes('is-sticker')) || null : null; },
  };
}
const documentEvents: Record<string, Function> = {};
const doc: any = { hidden: false, getElementById(id: string) { if (!ids.has(id)) ids.set(id, el()); return ids.get(id); }, createElement: el, addEventListener(name: string, fn: Function) { documentEvents[name] = fn; } };
const settings = new Map<string, string>();
const state = { currentSessionId: 'a', activeView: 'chat', overview: { doll: { mounted: true } } };
let voices: any[] = [
  { lang: 'en-US', localService: false, default: true },
  { lang: 'en-US', localService: true, default: false },
  { lang: 'ko-KR', localService: true, default: true },
];
let calls: any[] = [], cancels = 0;
const speech = { getVoices: () => voices, addEventListener() {}, speak(u: any) { calls.push(u); }, cancel() { cancels++; } };
function Utterance(this: any, text: string) { this.text = text; }
const w: any = { SpeechSynthesisUtterance: Utterance, speechSynthesis: speech, BrainStore: { getState: () => state, setState() {} } };
const timers = new Map<number, Function>(); let serial = 0;
vm.runInNewContext(fs.readFileSync(path.join(dir, 'i18n.js'), 'utf8') + '\n' + source, { window: w, document: doc, localStorage: { getItem: (k: string) => settings.get(k), setItem: (k: string, v: string) => settings.set(k, v) },
  setTimeout: (fn: Function) => { timers.set(++serial, fn); return serial; }, clearTimeout: (id: number) => timers.delete(id) });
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
ui.speakResponse('\uc548\ub155', 'a');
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
ui.resetForSession();
assert.equal(wrap.dataset.expression, 'idle');
assert.equal(timers.size, 0);
ui.syncDollIdle({ mounted: false });
ui.updateFromActivity({ sessionId: 'a', state: 'working' });
assert.equal(ids.get('companion-strip').style.display, 'none');
assert.ok(css.includes('prefers-reduced-motion: reduce'));
console.log('Doll embodiment: opt-in motion, state handling, local-only foreground speech and silent fallback passed.');
