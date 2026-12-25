// apps/yongyeon/src/renderers/web-play/soundscape.js
// Procedural Web Audio API soundscape for Yongyeon Sanctuary.
// OFF by default — AudioContext is created lazily only on explicit user opt-in.

const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0];

export function createSanctuarySoundscape() {
  let ctx = null;
  let masterGain = null;
  let bedGainNode = null;
  let ambientSource = null;
  let enabled = false;
  let lastFootstepMs = 0;

  function ensureContext() {
    if (ctx) return ctx;
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    ctx = new AudioCtx();
    masterGain = ctx.createGain();
    masterGain.gain.value = 0;
    masterGain.connect(ctx.destination);

    // Gentle filtered water/mist ambient bed (looped 3s pink-ish noise buffer)
    const sampleRate = ctx.sampleRate || 44100;
    const bufLen = sampleRate * 3;
    const buf = ctx.createBuffer(1, bufLen, sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufLen; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.015) * 0.45;
    }

    ambientSource = ctx.createBufferSource();
    ambientSource.buffer = buf;
    ambientSource.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;

    const bedGain = ctx.createGain();
    bedGain.gain.value = 0.14;
    bedGainNode = bedGain;

    ambientSource.connect(filter);
    filter.connect(bedGain);
    bedGain.connect(masterGain);
    ambientSource.start();
    return ctx;
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    if (!enabled) {
      if (ctx && masterGain) {
        try {
          masterGain.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
        } catch {}
      }
      return false;
    }
    const c = ensureContext();
    if (!c) {
      enabled = false;
      return false;
    }
    if (c.state === 'suspended') {
      c.resume().catch(() => {});
    }
    masterGain.gain.setTargetAtTime(0.65, c.currentTime, 0.28);
    return true;
  }

  function toggle() {
    return setEnabled(!enabled);
  }

  function playBell() {
    if (!enabled || !ctx || !masterGain) return;
    const now = ctx.currentTime;
    const partials = [
      { freq: 196.0, amp: 0.26, decay: 2.6 },
      { freq: 392.0, amp: 0.12, decay: 1.9 },
      { freq: 587.3, amp: 0.06, decay: 1.3 },
      { freq: 740.0, amp: 0.03, decay: 0.9 },
    ];
    for (const p of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(p.amp, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(now);
      osc.stop(now + p.decay + 0.05);
    }
  }

  function playChime(kind = 'jade') {
    if (!enabled || !ctx || !masterGain) return;
    const now = ctx.currentTime;
    const seq =
      kind === 'celebrate'
        ? [PENTATONIC_HZ[0], PENTATONIC_HZ[2], PENTATONIC_HZ[4]]
        : kind === 'greet'
        ? [PENTATONIC_HZ[1], PENTATONIC_HZ[3]]
        : [PENTATONIC_HZ[2]];
    seq.forEach((freq, idx) => {
      const t = now + idx * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.11, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.72);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(t);
      osc.stop(t + 0.76);
    });
  }

  function playFootstep() {
    if (!enabled || !ctx || !masterGain) return;
    const nowMs = Date.now();
    if (nowMs - lastFootstepMs < 360) return;
    lastFootstepMs = nowMs;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(92 + Math.random() * 18, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.065);
    filter.type = 'lowpass';
    filter.frequency.value = 220;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  function setWeather(weather) {
    if (!ctx || !bedGainNode) return;
    const w = String(weather || 'clear').toLowerCase();
    const target = w === 'storm' ? 0.34 : w === 'rain' ? 0.28 : w === 'mist' ? 0.18 : 0.12;
    try {
      bedGainNode.gain.setTargetAtTime(target, ctx.currentTime, 0.4);
    } catch {}
  }

  function dispose() {
    enabled = false;
    try {
      ambientSource?.stop();
    } catch {}
    try {
      ctx?.close?.();
    } catch {}
    ctx = null;
    masterGain = null;
    bedGainNode = null;
    ambientSource = null;
  }

  return {
    isEnabled: () => enabled,
    setEnabled,
    toggle,
    setWeather,
    playBell,
    playChime,
    playFootstep,
    dispose,
  };
}
