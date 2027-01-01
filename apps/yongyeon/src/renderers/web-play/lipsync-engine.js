// apps/yongyeon/src/renderers/web-play/lipsync-engine.js
// Real-time 5-viseme (aa/ih/ou/ee/oh) audio formant + Korean Hangul Jamo lip-sync engine.
// Pure ES module: works identically in browser (Web Audio API + speechSynthesis) and Node unit tests.

export const VISEME_KEYS = ['aa', 'ih', 'ou', 'ee', 'oh'];

// Hangul medial vowel index (0..20) -> VRM 5-vowel viseme
// 0:ㅏ 1:ㅐ 2:ㅑ 3:ㅒ 4:ㅓ 5:ㅔ 6:ㅕ 7:ㅖ 8:ㅗ 9:ㅘ 10:ㅙ 11:ㅚ 12:ㅛ 13:ㅜ 14:ㅝ 15:ㅞ 16:ㅟ 17:ㅠ 18:ㅡ 19:ㅢ 20:ㅣ
const HANGUL_MEDIAL_TO_VISEME = [
  'aa', // 0  ㅏ
  'ee', // 1  ㅐ
  'aa', // 2  ㅑ
  'ee', // 3  ㅒ
  'ee', // 4  ㅓ
  'ee', // 5  ㅔ
  'ee', // 6  ㅕ
  'ee', // 7  ㅖ
  'oh', // 8  ㅗ
  'aa', // 9  ㅘ
  'ee', // 10 ㅙ
  'ih', // 11 ㅚ
  'oh', // 12 ㅛ
  'ou', // 13 ㅜ
  'ee', // 14 ㅝ
  'ee', // 15 ㅞ
  'ih', // 16 ㅟ
  'ou', // 17 ㅠ
  'ou', // 18 ㅡ
  'ih', // 19 ㅢ
  'ih', // 20 ㅣ
];

const LATIN_VOWEL_TO_VISEME = {
  a: 'aa',
  i: 'ih',
  y: 'ih',
  u: 'ou',
  w: 'ou',
  e: 'ee',
  o: 'oh',
};

export function createZeroVisemes() {
  return { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0, volume: 0 };
}

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Converts Korean Hangul / English text into a timed sequence of VRM 5-vowel visemes.
 */
export function textToVisemeTimeline(text, { charsPerSec = 11 } = {}) {
  const clean = String(text || '')
    .replace(/\[(?:emotion|motion|choices|action)\s*:[^\]]*\]/gi, '')
    .trim();
  if (!clean) return [];

  const cps = Math.max(3, Math.min(24, Number(charsPerSec) || 11));
  const baseDur = 1 / cps;
  const segments = [];
  let cursor = 0;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const code = ch.charCodeAt(0);

    if (code >= 0xAC00 && code <= 0xD7A3) {
      const offset = code - 0xAC00;
      const medialIndex = Math.floor((offset % 588) / 28);
      const finalIndex = offset % 28;
      const viseme = HANGUL_MEDIAL_TO_VISEME[medialIndex] || 'aa';
      // Slightly longer for syllables with a coda (받침)
      const dur = baseDur * (finalIndex === 0 ? 1.0 : 1.18);
      const intensity = viseme === 'aa' ? 0.92 : viseme === 'oh' ? 0.85 : viseme === 'ou' ? 0.78 : 0.76;
      segments.push({ startSec: cursor, endSec: cursor + dur, viseme, intensity });
      cursor += dur;
    } else if (/[a-zA-Z]/.test(ch)) {
      const lower = ch.toLowerCase();
      const viseme = LATIN_VOWEL_TO_VISEME[lower];
      if (viseme) {
        const dur = baseDur * 0.9;
        segments.push({ startSec: cursor, endSec: cursor + dur, viseme, intensity: 0.78 });
        cursor += dur;
      } else {
        const dur = baseDur * 0.42;
        segments.push({ startSec: cursor, endSec: cursor + dur, viseme: 'sil', intensity: 0.14 });
        cursor += dur;
      }
    } else if (/[.!?。！？]/.test(ch)) {
      const dur = baseDur * 2.2;
      segments.push({ startSec: cursor, endSec: cursor + dur, viseme: 'sil', intensity: 0 });
      cursor += dur;
    } else if (/[,;:~…]/.test(ch)) {
      const dur = baseDur * 1.25;
      segments.push({ startSec: cursor, endSec: cursor + dur, viseme: 'sil', intensity: 0 });
      cursor += dur;
    } else if (/\s/.test(ch)) {
      const dur = baseDur * 0.48;
      segments.push({ startSec: cursor, endSec: cursor + dur, viseme: 'sil', intensity: 0 });
      cursor += dur;
    } else if (/[0-9]/.test(ch)) {
      const dur = baseDur * 0.95;
      segments.push({ startSec: cursor, endSec: cursor + dur, viseme: 'oh', intensity: 0.62 });
      cursor += dur;
    }
  }

  return segments;
}

/**
 * Samples a viseme timeline at `elapsedSec` with a soft cosine syllable envelope.
 */
export function sampleVisemeTimeline(timeline, elapsedSec) {
  const out = createZeroVisemes();
  if (!Array.isArray(timeline) || timeline.length === 0 || elapsedSec < 0) {
    return out;
  }
  const totalDur = timeline[timeline.length - 1].endSec;
  if (elapsedSec >= totalDur) return out;

  for (let i = 0; i < timeline.length; i++) {
    const seg = timeline[i];
    if (elapsedSec < seg.startSec) break;
    if (elapsedSec <= seg.endSec) {
      if (seg.viseme === 'sil') return out;
      const dur = Math.max(0.001, seg.endSec - seg.startSec);
      const t = (elapsedSec - seg.startSec) / dur;
      // Soft rounded syllable envelope (peaks near 45% through syllable)
      const env = Math.sin(Math.pow(clamp01(t), 0.85) * Math.PI);
      const weight = clamp01(env * seg.intensity);
      out[seg.viseme] = weight;
      // Subtle co-articulation into adjacent syllable
      if (t > 0.62 && i + 1 < timeline.length) {
        const next = timeline[i + 1];
        if (next.viseme !== 'sil' && next.viseme !== seg.viseme) {
          const blend = clamp01((t - 0.62) / 0.38) * 0.28 * next.intensity;
          out[next.viseme] = Math.max(out[next.viseme], blend);
        }
      }
      out.volume = clamp01(Math.max(out.aa, out.ih, out.ou, out.ee, out.oh));
      return out;
    }
  }

  return out;
}

/**
 * Computes real-time 5-vowel viseme weights from Web Audio AnalyserNode byte buffers.
 * Uses 4 formant spectral bands (F1_low, F1_high, F2_mid, F2_high) + RMS noise-floor gating.
 */
export function computeFormantVisemes(freqBytes, timeBytes, sampleRate = 48000) {
  const out = createZeroVisemes();
  if (!freqBytes || freqBytes.length === 0) return out;

  // 1) RMS volume from time-domain waveform (or mean spectrum fallback)
  let rms = 0;
  if (timeBytes && timeBytes.length > 0) {
    let sumSq = 0;
    for (let i = 0; i < timeBytes.length; i++) {
      const s = (timeBytes[i] - 128) / 128;
      sumSq += s * s;
    }
    rms = Math.sqrt(sumSq / timeBytes.length);
  } else {
    let sum = 0;
    for (let i = 0; i < freqBytes.length; i++) sum += freqBytes[i] / 255;
    rms = sum / freqBytes.length;
  }

  const noiseFloor = 0.018;
  if (rms < noiseFloor) return out;

  const volume = clamp01((rms - noiseFloor) * 4.4);

  // 2) Integrate 4 spectral formant bands
  const nyquist = (Number(sampleRate) || 48000) * 0.5;
  const binHz = nyquist / freqBytes.length;

  const bandEnergy = (loHz, hiHz) => {
    const start = Math.max(0, Math.floor(loHz / binHz));
    const end = Math.min(freqBytes.length - 1, Math.ceil(hiHz / binHz));
    if (end < start) return 0;
    let sum = 0;
    for (let i = start; i <= end; i++) sum += freqBytes[i] / 255;
    return sum / (end - start + 1);
  };

  const f1Low = bandEnergy(220, 550);   // u / o / i low F1
  const f1High = bandEnergy(550, 1050); // a / o / e open F1
  const f2Mid = bandEnergy(1050, 1900); // a / e / o F2
  const f2High = bandEnergy(1900, 3400); // i / e bright F2

  const total = f1Low + f1High + f2Mid + f2High;
  if (total < 0.04) {
    out.aa = volume * 0.55;
    out.volume = volume;
    return out;
  }

  const n1L = f1Low / total;
  const n1H = f1High / total;
  const n2M = f2Mid / total;
  const n2H = f2High / total;

  // Spectral ratios -> VRM 5 vowel shapes
  const rawAa = Math.max(0, n1H * 1.45 + n2M * 0.45 - n1L * 0.35);
  const rawIh = Math.max(0, n2H * 1.65 + n1L * 0.35 - n1H * 0.35);
  const rawOu = Math.max(0, n1L * 1.55 - n2H * 0.65 - n2M * 0.25);
  const rawEe = Math.max(0, n2M * 0.95 + n2H * 0.85 + n1H * 0.2 - n1L * 0.3);
  const rawOh = Math.max(0, n1L * 0.9 + n1H * 0.75 + n2M * 0.25 - n2H * 0.55);

  const maxRaw = Math.max(rawAa, rawIh, rawOu, rawEe, rawOh, 0.001);
  const scale = volume / maxRaw;

  out.aa = clamp01(rawAa * scale);
  out.ih = clamp01(rawIh * scale);
  out.ou = clamp01(rawOu * scale);
  out.ee = clamp01(rawEe * scale);
  out.oh = clamp01(rawOh * scale);
  out.volume = volume;
  return out;
}

/**
 * Browser controller coordinating TTS fetch (/api/voice/tts), Web Audio AnalyserNode,
 * Korean Hangul Jamo fallback timeline, speechSynthesis fallback, and EMA smoothing.
 */
export function createLipSyncController({ onWeights, onAmplitude, onStateChange } = {}) {
  let audioCtx = null;
  let analyser = null;
  let activeSource = null;
  let freqBuf = null;
  let timeBuf = null;
  let abortCtrl = null;

  let mode = 'idle'; // 'idle' | 'audio' | 'speech-synth' | 'silent-timeline'
  let provider = 'idle';
  let activeTimeline = [];
  let activeDuration = 0;
  let elapsed = 0;
  let playbackStartCtxTime = 0;
  let speaking = false;
  let charProgressCb = null;
  let textLength = 0;
  let generation = 0;
  let browserUtterance = null;
  let advance = null;

  function finishPart(token) {
    if (token !== generation) return;
    speaking = false;
    mode = 'idle';
    charProgressCb?.(1);
    if (token !== generation) return;
    const next = advance;
    advance = null;
    if (next) void next();
    else emitState();
  }

  const current = createZeroVisemes();

  function emitState() {
    onStateChange?.({ speaking, mode, provider });
  }

  function ensureAudioContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audioCtx) {
      audioCtx = new AudioCtor();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.45;
      analyser.connect(audioCtx.destination);
      freqBuf = new Uint8Array(analyser.frequencyBinCount);
      timeBuf = new Uint8Array(analyser.fftSize);
    }
    return audioCtx;
  }

  async function unlockAudio() {
    const ctx = ensureAudioContext();
    if (!ctx) return false;
    if (ctx.state !== 'running') {
      let timer;
      try {
        await Promise.race([ctx.resume(), new Promise(resolve => { timer = setTimeout(resolve, 1500); })]);
      } catch { return false; } finally { clearTimeout(timer); }
    }
    return ctx.state === 'running';
  }

  function stopInternal(keepToken = false) {
    if (!keepToken) generation++;
    if (abortCtrl) {
      try { abortCtrl.abort(); } catch {}
      abortCtrl = null;
    }
    if (activeSource) {
      try {
        activeSource.onended = null;
        activeSource.stop();
        activeSource.disconnect();
      } catch {}
      activeSource = null;
    }
    advance = null;
    if (browserUtterance) {
      browserUtterance = null;
      try { window.speechSynthesis.cancel(); } catch {}
    }
    provider = 'idle';
    activeTimeline = [];
    activeDuration = 0;
    elapsed = 0;
    mode = 'idle';
    speaking = false;
    charProgressCb = null;
    textLength = 0;
    emitState();
  }

  function pickLocalBrowserVoice(cleanText, preferredLang) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices?.() || [];
    const hasHangul = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/.test(String(cleanText || ''));
    const hasLatin = /[A-Za-z]/.test(String(cleanText || ''));
    const target = hasHangul ? 'ko' : (hasLatin ? 'en' : (preferredLang === 'en' ? 'en' : 'ko'));
    const secondary = target === 'en' ? 'ko' : 'en';
    return (
      voices.find((v) => v.localService && v.lang?.toLowerCase().startsWith(target)) ||
      voices.find((v) => v.localService && v.lang?.toLowerCase().startsWith(secondary)) ||
      null
    );
  }

  function startTimelineFallback(cleanText, { useBrowserSynth, rate, lang, myGen, onCharProgress }) {
    if (myGen !== generation) return;
    activeTimeline = textToVisemeTimeline(cleanText, { charsPerSec: 11 * (Number(rate) || 1) });
    activeDuration = activeTimeline.length > 0 ? activeTimeline[activeTimeline.length - 1].endSec : 0;
    elapsed = 0;
    charProgressCb = onCharProgress || null;
    textLength = cleanText.length;

    if (useBrowserSynth && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        const localVoice = pickLocalBrowserVoice(cleanText, lang);
        if (!localVoice) throw new Error('No local browser voice');
        const u = new SpeechSynthesisUtterance(cleanText);
        u.voice = localVoice;
        u.lang = localVoice.lang;
        u.rate = Math.max(0.7, Math.min(1.5, Number(rate) || 1.0));
        u.onend = () => {
          if (myGen !== generation || browserUtterance !== u) return;
          browserUtterance = null;
          finishPart(myGen);
        };
        u.onerror = () => {
          if (myGen !== generation || browserUtterance !== u) return;
          browserUtterance = null;
          advance = null;
          provider = 'unavailable';
          finishPart(myGen);
        };
        browserUtterance = u;
        mode = 'speech-synth';
        provider = 'browser';
        speaking = true;
        window.speechSynthesis.speak(u);
        if (browserUtterance === u) emitState();
        return;
      } catch {
        browserUtterance = null;
      }
    }
    advance = null;
    mode = 'silent-timeline';
    provider = useBrowserSynth ? 'unavailable' : 'muted';
    speaking = activeDuration > 0;
    emitState();
  }

  async function speak(text, { muted = false, ttsEndpoint = '/api/voice/tts', voice, emotion = 'idle', rate = 1.0, pitch = 1.0, lang, onCharProgress } = {}) {
    stopInternal();
    const cleanText = String(text || '')
      .replace(/\[(?:emotion|motion|choices|action)\s*:[^\]]*\]/gi, '')
      .trim();
    if (!cleanText) return { ok: false, provider: 'idle' };

    const myGen = generation;
    // Bound each request to the engine's actual limit. Never prefetch a later
    // sentence before the current one ends (including billable providers).
    const limit = voice === 'browser:local' ? 320 : 420;
    const total = cleanText.length;
    let offset = 0;
    function nextPart() {
      if (myGen !== generation) return;
      const start = offset;
      let end = Math.min(total, start + limit);
      if (end < total) {
        const prefix = cleanText.slice(start, end);
        const boundary = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('? '),
          prefix.lastIndexOf('! '), prefix.lastIndexOf('\n'));
        const cut = boundary >= 0 ? boundary : prefix.lastIndexOf(' ');
        if (cut >= limit / 3) end = start + cut + 1;
        if (/[\uD800-\uDBFF]/.test(cleanText[end - 1])) end--;
      }
      offset = end;
      advance = end < total ? nextPart : null;
      const progress = onCharProgress && (n => onCharProgress((start + (end - start) * n) / total));
      return playPart(cleanText.slice(start, end), progress);
    }
    if (!muted) return nextPart();
    return playPart(cleanText, onCharProgress);

    async function playPart(cleanText, onCharProgress) {
      if (muted) {
        startTimelineFallback(cleanText, { useBrowserSynth: false, rate, lang, myGen, onCharProgress });
        return { ok: true, provider: 'muted' };
      }

      if (voice === 'browser:local') {
        startTimelineFallback(cleanText, { useBrowserSynth: true, rate, lang, myGen, onCharProgress });
        return { ok: provider === 'browser', provider };
      }

      // Resume AudioContext synchronously inside the user gesture BEFORE awaiting fetch()!
      let ctx;
      try { ctx = ensureAudioContext(); } catch { ctx = null; }
      if (ctx && ctx.state !== 'running') await unlockAudio();
      if (myGen !== generation) return { ok: false, provider: 'cancelled' };

      // Request synthesized audio from local Yongyeon TTS endpoint
      if (typeof fetch === 'function' && ctx?.state === 'running' && analyser) {
        const ac = new AbortController();
        abortCtrl = ac;
        const timeout = setTimeout(() => ac.abort(), 35000);
        try {
          const res = await fetch(ttsEndpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'audio/*, application/json' },
            body: JSON.stringify({ text: cleanText, voice, emotion, rate, pitch, lang }),
            signal: ac.signal,
          });
          if (myGen !== generation) return { ok: false, provider: 'cancelled' };
          const ct = String(res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && ct.startsWith('audio/')) {
            const arrBuf = await res.arrayBuffer();
            if (myGen !== generation) return { ok: false, provider: 'cancelled' };
            const audioBuf = await ctx.decodeAudioData(arrBuf);
            ac.signal.throwIfAborted();
            if (myGen !== generation) return { ok: false, provider: 'cancelled' };

            const source = ctx.createBufferSource();
            source.buffer = audioBuf;
            source.connect(analyser);
            activeSource = source;

            const baseTimeline = textToVisemeTimeline(cleanText, { charsPerSec: 11 });
            const rawDur = baseTimeline.length > 0 ? baseTimeline[baseTimeline.length - 1].endSec : 1;
            const timeScale = audioBuf.duration / Math.max(0.1, rawDur);
            activeTimeline = baseTimeline.map((s) => ({
              ...s,
              startSec: s.startSec * timeScale,
              endSec: s.endSec * timeScale,
            }));
            activeDuration = audioBuf.duration;
            elapsed = 0;
            playbackStartCtxTime = ctx.currentTime;
            charProgressCb = onCharProgress || null;
            textLength = cleanText.length;
            provider = res.headers.get('x-tts-provider') || 'local-tts';
            mode = 'audio';
            speaking = true;

            source.onended = () => {
              if (myGen !== generation || activeSource !== source) return;
              activeSource = null;
              source.disconnect();
              finishPart(myGen);
            };
            source.start(0);
            emitState();
            return { ok: true, provider };
          }
        } catch {
          if (myGen !== generation) return { ok: false, provider: 'cancelled' };
        } finally {
          clearTimeout(timeout);
          if (abortCtrl === ac) abortCtrl = null;
        }
      }

      advance = null;
      startTimelineFallback(cleanText, { useBrowserSynth: false, rate, lang, myGen, onCharProgress });
      provider = 'unavailable';
      emitState();
      return { ok: false, provider: 'unavailable' };
    }
  }

  function step(dt = 0.016) {
    const safeDt = Math.max(0.001, Math.min(0.1, Number(dt) || 0.016));
    let target = createZeroVisemes();

    if (speaking) {
      if (mode === 'audio' && audioCtx && analyser && freqBuf && timeBuf) {
        elapsed = Math.max(0, audioCtx.currentTime - playbackStartCtxTime);
        analyser.getByteFrequencyData(freqBuf);
        analyser.getByteTimeDomainData(timeBuf);
        const formant = computeFormantVisemes(freqBuf, timeBuf, audioCtx.sampleRate);
        const jamo = sampleVisemeTimeline(activeTimeline, elapsed);
        // Blend 70% real-time formant analysis + 30% Hangul jamo shape for crisp articulation
        for (const k of VISEME_KEYS) {
          const gate = formant.volume > 0.01 ? 1 : 0.15;
          target[k] = clamp01(formant[k] * 0.7 + jamo[k] * 0.3 * gate);
        }
        target.volume = clamp01(Math.max(formant.volume, target.aa, target.ih, target.ou, target.ee, target.oh));
      } else {
        elapsed += safeDt;
        const jamo = sampleVisemeTimeline(activeTimeline, elapsed);
        // Slightly soften lip movement when muted (typewriter sync)
        const scale = mode === 'silent-timeline' ? 0.65 : 1.0;
        for (const k of VISEME_KEYS) target[k] = clamp01(jamo[k] * scale);
        target.volume = clamp01(jamo.volume * scale);
        if (activeDuration > 0 && elapsed >= activeDuration + 0.08 && mode === 'silent-timeline') {
          speaking = false;
          mode = 'idle';
          charProgressCb?.(1);
          emitState();
        }
      }

      if (charProgressCb && activeDuration > 0 && textLength > 0) {
        charProgressCb(clamp01(elapsed / activeDuration));
      }
    }

    // Asymmetric EMA smoothing (fast attack, natural softer release)
    for (const k of [...VISEME_KEYS, 'volume']) {
      const rate = target[k] > current[k] ? 22 : 14;
      const alpha = 1 - Math.exp(-rate * safeDt);
      current[k] = current[k] + (target[k] - current[k]) * alpha;
      if (current[k] < 0.004 && target[k] === 0) current[k] = 0;
    }

    const snapshot = {
      aa: current.aa,
      ih: current.ih,
      ou: current.ou,
      ee: current.ee,
      oh: current.oh,
      volume: current.volume,
      speaking,
      provider,
      mode,
    };
    onWeights?.(snapshot);
    onAmplitude?.(snapshot.volume);
    return snapshot;
  }

  function destroy() {
    stopInternal();
    if (audioCtx) {
      try { audioCtx.close(); } catch {}
      audioCtx = null;
      analyser = null;
    }
  }

  return {
    speak,
    unlockAudio,
    stop: () => stopInternal(),
    step,
    isSpeaking: () => speaking,
    getState: () => ({ speaking, mode, provider }),
    destroy,
  };
}
