// apps/yongyeon/src/renderers/web-play/live-app.js
// Controller for Aria Live Studio (1인 방송 · 미연시) with real-time 5-viseme audio lip-sync.

import { createLiveStudioStage } from './live-stage.js';
import { createLipSyncController } from './lipsync-engine.js';
import { resolveVoiceParams } from './voice-preferences.js';
import { createSpeechInputController, cancelActiveSpeechInput } from './speech-input.js';
import { getLang, t, applyI18n, toggleLang, onLangChange } from './i18n.js';

function emotionLabel(emotion) {
  const key = `live.emotion.${emotion}`;
  const label = t(key);
  return label === key ? (emotion || '') : label;
}

const params = new URLSearchParams(window.location.search);
const isEmbed = params.get('embed') === '1';
const isObsQuery = params.get('obs') === '1';
const shell = document.getElementById('live-shell');
if (isEmbed) shell?.classList.add('embed-mode');

let liveState = null;
let stage = null;
let voiceEnabled = false;
let voiceName = 'browser:local';
let lastEmotion = 'happy';

let idleMonologue = false;
let busy = false;
let requestRevision = 0;
let configRevision = 0;
let pendingConfig = Promise.resolve();
let activeFullText = '';
let lastSpokenText = '';
let lastIdleAt = Date.now();
let idleTimer = null;

const elDialogue = document.getElementById('live-dialogue-text');
const elEmotion = document.getElementById('live-emotion-chip');
const elChoices = document.getElementById('live-choices');
const elChatLog = document.getElementById('live-chat-log');
const elAffinityVal = document.getElementById('live-affinity-val');
const elAffinityFill = document.getElementById('live-affinity-fill');
const elTtsBadge = document.getElementById('live-tts-badge');
const elSessionTag = document.getElementById('live-session-tag');
const elWaveBars = Array.from(document.querySelectorAll('#live-wave-bars span'));

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  return await res.json();
}

function updateWaveBars(weights) {
  const v = weights?.volume || 0;
  const shape = [
    v * 0.6 + (weights?.ou || 0) * 0.4,
    weights?.oh || v * 0.8,
    weights?.aa || v,
    v * 0.9 + (weights?.ee || 0) * 0.4,
    weights?.ee || v * 0.75,
    weights?.ih || v * 0.65,
    (weights?.aa || 0) * 0.5 + v * 0.4,
    (weights?.ou || 0) * 0.4 + v * 0.35,
  ];
  elWaveBars.forEach((bar, idx) => {
    const px = 4 + Math.round(Math.min(1, Math.max(0, shape[idx] || 0)) * 14);
    bar.style.height = `${px}px`;
  });
}

const lipSync = createLipSyncController({
  onWeights: (w) => {
    stage?.setVisemeWeights?.(w);
    updateWaveBars(w);
  },
  onStateChange: ({ provider, speaking }) => {
    if (elTtsBadge && provider === 'unavailable') {
      elTtsBadge.textContent = t('chat.ttsUnavailable');
    } else if (elTtsBadge && speaking && provider) {
      elTtsBadge.textContent = t('live.ttsSpeaking', { provider });
    } else if (elTtsBadge && !speaking) {
      elTtsBadge.textContent = voiceName;
    }
  },
});

// Drive lip-sync EMA smoothing every animation frame
let lastTick = performance.now();
let rafId = 0;
function tickLipSync(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000));
  lastTick = now;
  lipSync.step(dt);
  rafId = requestAnimationFrame(tickLipSync);
}
rafId = requestAnimationFrame(tickLipSync);

function setTypewriterProgress(progress) {
  if (!elDialogue || !activeFullText) return;
  const count = Math.max(1, Math.ceil(activeFullText.length * Math.min(1, Math.max(0, progress))));
  elDialogue.textContent = activeFullText.slice(0, count);
}

function renderChoices(choices = []) {
  if (!elChoices) return;
  elChoices.innerHTML = '';
  for (const label of choices.slice(0, 3)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'choice-btn';
    btn.textContent = label;
    btn.addEventListener('click', () => sendLiveMessage(label));
    elChoices.appendChild(btn);
  }
}

function renderChatLog(turns = []) {
  if (!elChatLog) return;
  elChatLog.innerHTML = '';
  for (const turn of turns) {
    const div = document.createElement('div');
    div.className = `chat-bubble role-${turn.role}`;
    const meta = document.createElement('div');
    meta.className = 'chat-meta';
    const who = document.createElement('span');
    who.textContent = turn.role === 'aria' ? t('live.speakerAria') : t('live.speakerUser');
    const extra = document.createElement('span');
    extra.textContent = turn.role === 'aria' ? (emotionLabel(turn.emotion) || turn.emotion || '') : '';
    meta.append(who, extra);
    const body = document.createElement('div');
    body.textContent = turn.text;
    div.append(meta, body);
    elChatLog.appendChild(div);
  }
  elChatLog.scrollTop = elChatLog.scrollHeight;
}

function applyLiveState(next, { speakLatest = false } = {}) {
  if (!next) return;
  if (liveState?.sessionRevision > next.sessionRevision) return;
  if (liveState?.sessionId !== next.sessionId || liveState?.config?.mode !== next.config?.mode) cancelActiveSpeechInput();
  liveState = next;
  voiceEnabled = next.config?.voiceEnabled === true;
  voiceName = next.config?.voice || 'browser:local';
  idleMonologue = Boolean(next.config?.idleMonologue);

  if (elSessionTag) {
    elSessionTag.textContent = next.sessionId || 'aria-live-studio';
  }
  if (elAffinityVal) elAffinityVal.textContent = `${next.affinity ?? 68}%`;
  if (elAffinityFill) elAffinityFill.style.width = `${Math.max(0, Math.min(100, next.affinity ?? 68))}%`;

  const topicInput = document.getElementById('live-topic-input');
  if (topicInput && document.activeElement !== topicInput) {
    topicInput.value = next.config?.topic || '';
  }
  const obsTicker = document.getElementById('obs-ticker-text');
  if (obsTicker) {
    const modeLabel = next.config?.mode === 'study_with_me' ? 'Co-Work' : 'Live';
    const base = next.config?.topic ? `${modeLabel} · ${next.config.topic}` : `Yongyeon · Aria ${modeLabel}`;
    const mvSuffix = window.__yongyeonObsMeta ? ` · 💎 ${window.__yongyeonObsMeta.jade}` : '';
    obsTicker.textContent = `${base}${mvSuffix}`;
  }

  document.querySelectorAll('.live-pill[data-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === next.config?.mode);
  });
  const backdropSel = document.getElementById('live-backdrop');
  if (backdropSel && next.config?.backdrop) {
    backdropSel.value = next.config.backdrop;
    stage?.setBackdrop?.(next.config.backdrop);
  }
  const voiceSel = document.getElementById('live-voice-select');
  if (voiceSel && voiceName) {
    voiceSel.value = voiceName;
  }

  const voiceBtn = document.getElementById('btn-live-voice');
  if (voiceBtn) {
    voiceBtn.setAttribute('aria-pressed', String(voiceEnabled));
    voiceBtn.textContent = voiceEnabled ? t('live.voiceOn') : t('live.voiceOff');
  }
  const idleBtn = document.getElementById('btn-live-idle');
  if (idleBtn) {
    idleBtn.setAttribute('aria-pressed', String(idleMonologue));
    idleBtn.textContent = idleMonologue ? t('live.idleOn') : t('live.idleOff');
  }

  renderChatLog(next.turns || []);
  renderChoices(next.lastChoices || []);

  const latestAria = [...(next.turns || [])].reverse().find((turn) => turn.role === 'aria');
  if (latestAria) {
    activeFullText = latestAria.text;
    lastSpokenText = latestAria.text;
    lastEmotion = latestAria.emotion || 'idle';
    if (elEmotion) {
      elEmotion.textContent = emotionLabel(latestAria.emotion) || t('live.emotion.idle');
    }
    stage?.setExpression?.(latestAria.expression || 'idle');
    if (speakLatest && !document.hidden) {
      if (latestAria.motionClip) {
        stage?.playMotionClip?.(latestAria.motionClip, { once: true });
      }
      elDialogue.textContent = '';
      lipSync.speak(latestAria.text, {
        muted: !voiceEnabled,
        emotion: lastEmotion,
        lang: getLang(),
        ...resolveVoiceParams(voiceName),
        onCharProgress: setTypewriterProgress,
      });
    } else if (elDialogue) {
      elDialogue.textContent = latestAria.text;
    }
  }
}

async function sendLiveMessage(text, { isIdleMonologue = false } = {}) {
  if (!isIdleMonologue) cancelActiveSpeechInput();
  if (busy || document.hidden || !liveState?.sessionId) return;
  if (!isIdleMonologue) {
    lipSync.stop();
    if (voiceEnabled) void lipSync.unlockAudio();
  }
  const revision = requestRevision;
  const sessionId = liveState.sessionId;
  const clean = String(text || '').trim();
  if (!isIdleMonologue && !clean) return;
  busy = true;
  lastIdleAt = Date.now();
  const sendBtn = document.getElementById('btn-live-send');
  if (sendBtn) sendBtn.disabled = true;

  try {
    await pendingConfig;
    if (document.hidden || revision !== requestRevision || sessionId !== liveState?.sessionId) return;
    const res = await api('/api/live/chat', {
      method: 'POST',
      body: JSON.stringify(isIdleMonologue ? { isIdleMonologue: true, sessionId } : { message: clean, sessionId }),
    });
    if (revision === requestRevision && res?.live) {
      applyLiveState(res.live, { speakLatest: Boolean(res.ok) });
    }
  } finally {
    if (revision === requestRevision) {
      busy = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }
}

function updateLiveConfig(patch) {
  if ('mode' in patch || 'topic' in patch) cancelActiveSpeechInput();
  const revision = ++configRevision;
  // Serialize changes so an in-flight voice/toggle update cannot select a stale provider for the next reply.
  pendingConfig = pendingConfig.catch(() => {}).then(async () => {
    const res = await api('/api/live/config', {
      method: 'POST',
      body: JSON.stringify(patch),
    });
    if (!res?.ok || !res.live) throw new Error('Live voice configuration was not saved');
    if (revision === configRevision) applyLiveState(res.live, { speakLatest: false });
  });
  pendingConfig.catch(() => {
    if (revision === configRevision && elTtsBadge) elTtsBadge.textContent = t('live.ttsSaveFailed');
  });
  return pendingConfig;
}

let cachedTtsInfo = null;
function updateVoiceOptionLabels() {
  if (elTtsBadge && cachedTtsInfo) {
    elTtsBadge.textContent = t('live.ttsEngine', { provider: cachedTtsInfo.provider, voice: cachedTtsInfo.voice });
  }
  const voiceSelInit = document.getElementById('live-voice-select');
  const prov = cachedTtsInfo?.providers || null;
  if (!voiceSelInit || !prov) return;
  const activeVoice = liveState?.config?.voice || voiceName || 'browser:local';
  Array.from(voiceSelInit.options).forEach((opt) => {
    const val = opt.value;
    let ok = true;
    let suffix = t('live.voiceAvailOk');
    if (val === 'browser:local') {
      ok = true;
    } else if (val === 'windows-sapi') {
      ok = Boolean(prov.windowsSapi);
      if (!ok) suffix = t('live.voiceAvailWinOnly');
    } else if (val === 'custom-url') {
      ok = Boolean(prov.customUrl);
      if (!ok) suffix = t('live.voiceAvailNoUrl');
    } else if (val === 'custom-cmd') {
      ok = Boolean(prov.customCmd);
      if (!ok) suffix = t('live.voiceAvailNoCmd');
    } else if (val.startsWith('gemini:')) {
      ok = Boolean(prov.geminiTts);
      if (!ok) suffix = t('live.voiceAvailApiKey');
    } else if (val.startsWith('edge:')) {
      ok = Boolean(prov.edgeTts);
      if (!ok) suffix = t('live.voiceAvailEdge');
    }
    const baseKey = opt.getAttribute('data-i18n');
    const baseLabel = baseKey ? t(baseKey) : (opt.dataset.baseLabel || opt.textContent);
    opt.dataset.baseLabel = baseLabel;
    opt.textContent = `${baseLabel} · ${suffix}`;
    opt.disabled = !ok && val !== activeVoice;
  });
}

async function init() {
  applyI18n(document, { titleKey: 'live.pageTitle' });
  document.getElementById('btn-live-lang')?.addEventListener('click', () => toggleLang());
  onLangChange(() => {
    cancelActiveSpeechInput();
    applyI18n(document, { titleKey: 'live.pageTitle' });
    updateVoiceOptionLabels();
    if (liveState) applyLiveState(liveState, { speakLatest: false });
  });

  const [initial, mvRes] = await Promise.all([
    api('/api/live/state').catch(() => null),
    api('/api/world/metaverse').catch(() => null),
  ]);
  if (mvRes?.ok && mvRes.metaverse?.progress) {
    window.__yongyeonObsMeta = mvRes.metaverse.progress;
  }
  const avatarMeta = initial?.avatar?.avatar || null;
  const avatarUrl = avatarMeta?.url || initial?.avatar?.url || null;
  const avatarFormat = avatarMeta?.format || 'vrm';
  const initialBackdrop = initial?.live?.config?.backdrop || 'sanctuary_night';

  if (initial?.tts) {
    cachedTtsInfo = initial.tts;
    updateVoiceOptionLabels();
  }

  const canvas = document.getElementById('live-canvas');
  stage = await createLiveStudioStage(canvas, {
    backdrop: initialBackdrop,
    shot: 'bust',
    avatarUrl,
    avatarFormat,
  });

  if (initial?.ok && initial.live) {
    applyLiveState(initial.live, { speakLatest: false });
  }

  // Controls wiring
  document.querySelectorAll('.live-pill[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => updateLiveConfig({ mode: btn.dataset.mode }));
  });

  document.getElementById('live-backdrop')?.addEventListener('change', (ev) => {
    const val = ev.target.value;
    stage?.setBackdrop?.(val);
    updateLiveConfig({ backdrop: val });
  });

  document.getElementById('live-voice-select')?.addEventListener('change', (ev) => {
    voiceName = ev.target.value;
    lipSync.stop();
    void lipSync.unlockAudio();
    updateLiveConfig({ voice: voiceName });
  });

  document.querySelectorAll('.live-chip[data-shot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.live-chip[data-shot]').forEach((b) => b.classList.toggle('active', b === btn));
      stage?.setCameraShot?.(btn.dataset.shot);
    });
  });

  document.getElementById('btn-live-voice')?.addEventListener('click', () => {
    voiceEnabled = !voiceEnabled;
    if (!voiceEnabled) lipSync.stop();
    else void lipSync.unlockAudio();
    updateLiveConfig({ voiceEnabled });
  });

  document.getElementById('btn-live-idle')?.addEventListener('click', () => {
    idleMonologue = !idleMonologue;
    lastIdleAt = Date.now();
    updateLiveConfig({ idleMonologue });
  });

  const drawer = document.getElementById('live-drawer');
  const drawerBtn = document.getElementById('btn-live-drawer');
  const toggleDrawer = (open) => {
    if (!drawer) return;
    const next = open ?? drawer.hidden;
    drawer.hidden = !next;
    drawerBtn?.setAttribute('aria-expanded', String(next));
  };
  drawerBtn?.addEventListener('click', () => toggleDrawer());
  document.getElementById('btn-drawer-close')?.addEventListener('click', () => toggleDrawer(false));

  document.getElementById('btn-live-reset')?.addEventListener('click', async () => {
    cancelActiveSpeechInput();
    lipSync.stop();
    requestRevision++;
    busy = true;
    const revision = requestRevision;
    try {
      const res = await api('/api/live/reset', { method: 'POST', body: JSON.stringify({}) });
      if (revision === requestRevision && res?.ok && res.live) applyLiveState(res.live, { speakLatest: true });
    } finally {
      if (revision === requestRevision) {
        busy = false;
        const sendBtn = document.getElementById('btn-live-send');
        if (sendBtn) sendBtn.disabled = false;
      }
    }
  });

  const obsLowerThird = document.getElementById('obs-lower-third');
  const btnObs = document.getElementById('btn-live-obs');
  let prevBackdropBeforeObs = initialBackdrop;
  const setObsOverlay = (enabled) => {
    const on = Boolean(enabled);
    shell?.classList.toggle('obs-overlay', on);
    if (obsLowerThird) obsLowerThird.hidden = !on;
    if (btnObs) btnObs.setAttribute('aria-pressed', String(on));
    const restoreBtn = document.getElementById('btn-hud-restore');
    if (restoreBtn) restoreBtn.hidden = !on && !shell?.classList.contains('hud-hidden');
    if (on) {
      const sel = document.getElementById('live-backdrop');
      if (sel && sel.value !== 'chroma_green') prevBackdropBeforeObs = sel.value;
      stage?.setBackdrop?.('chroma_green');
      if (sel) sel.value = 'chroma_green';
    } else if (prevBackdropBeforeObs && prevBackdropBeforeObs !== 'chroma_green') {
      stage?.setBackdrop?.(prevBackdropBeforeObs);
      const sel = document.getElementById('live-backdrop');
      if (sel) sel.value = prevBackdropBeforeObs;
    }
  };
  btnObs?.addEventListener('click', () => setObsOverlay(!shell?.classList.contains('obs-overlay')));
  document.getElementById('btn-live-obs-url')?.addEventListener('click', async (ev) => {
    const url = `${window.location.origin}/live?obs=1`;
    const btn = ev.currentTarget;
    const orig = btn.textContent;
    try {
      await navigator.clipboard.writeText(url);
      btn.textContent = t('live.copied');
    } catch {
      btn.textContent = url;
    }
    setTimeout(() => { btn.textContent = orig; }, 2000);
  });
  if (isObsQuery) setObsOverlay(true);

  const toggleHud = () => {
    if (shell?.classList.contains('obs-overlay')) {
      setObsOverlay(false);
      return;
    }
    const hidden = shell?.classList.toggle('hud-hidden');
    const restoreBtn = document.getElementById('btn-hud-restore');
    if (restoreBtn) restoreBtn.hidden = !hidden;
  };
  document.getElementById('btn-live-hud')?.addEventListener('click', toggleHud);
  document.getElementById('btn-hud-restore')?.addEventListener('click', toggleHud);
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && shell?.classList.contains('obs-overlay')) {
      setObsOverlay(false);
      return;
    }
    if (ev.key.toLowerCase() === 'h' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      toggleHud();
    }
  });

  elDialogue?.addEventListener('click', () => {
    if (activeFullText) elDialogue.textContent = activeFullText;
  });

  document.getElementById('btn-live-voice-test')?.addEventListener('click', () => {
    void lipSync.unlockAudio();
    void lipSync.speak(t('live.voiceTestSample'), { ...resolveVoiceParams(voiceName), lang: getLang() });
  });
  document.getElementById('btn-live-replay')?.addEventListener('click', () => {
    if (!lastSpokenText) return;
    void lipSync.unlockAudio();
    elDialogue.textContent = '';
    lipSync.speak(lastSpokenText, {
      muted: !voiceEnabled,
      emotion: lastEmotion,
      lang: getLang(),
      ...resolveVoiceParams(voiceName),
      onCharProgress: setTypewriterProgress,
    });
  });

  document.querySelectorAll('.react-btn[data-react-key]').forEach((btn) => {
    btn.addEventListener('click', () => sendLiveMessage(t(btn.dataset.reactKey)));
  });

  document.getElementById('live-chat-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = document.getElementById('live-chat-input');
    const val = input?.value?.trim();
    if (!val) return;
    input.value = '';
    sendLiveMessage(val);
  });

  document.getElementById('live-topic-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = document.getElementById('live-topic-input');
    const topic = input?.value?.trim();
    if (topic) updateLiveConfig({ topic });
  });

  // One foreground capture; never auto-send after reset, navigation, cancellation or a new turn.
  const micBtn = document.getElementById('btn-live-mic');
  const liveSpeechInput = createSpeechInputController({
    getContext: () => busy || !liveState?.sessionId ? null : JSON.stringify([
      liveState.sessionId, requestRevision, liveState.config?.mode, getLang(),
      document.getElementById('live-chat-input')?.value || '',
    ]),
    onTranscript: (transcript) => {
      const input = document.getElementById('live-chat-input');
      if (input) input.value = transcript;
      void sendLiveMessage(transcript).catch(() => {});
    },
    onStateChange: (active) => {
      micBtn?.classList.toggle('recording', active);
      micBtn?.setAttribute('aria-pressed', String(active));
    },
  });
  if (micBtn && (window.SpeechRecognition || window.webkitSpeechRecognition)) {
    micBtn.addEventListener('click', () => liveSpeechInput.toggle(getLang() === 'en' ? 'en-US' : 'ko-KR'));
  } else if (micBtn) {
    micBtn.disabled = true;
    micBtn.title = t('live.micUnsupported');
  }

  document.addEventListener('click', (ev) => {
    document.querySelectorAll('details[data-auto-close][open]').forEach((d) => {
      if (!d.contains(ev.target)) d.removeAttribute('open');
    });
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      document.querySelectorAll('details[data-auto-close][open]').forEach((d) => d.removeAttribute('open'));
    }
  });

  // Optional Idle Monologue (strictly OFF by default!)
  idleTimer = setInterval(() => {
    if (document.hidden || !idleMonologue || busy || liveSpeechInput.isRecording() || lipSync.isSpeaking()) return;
    if (Date.now() - lastIdleAt >= 42_000) {
      sendLiveMessage('', { isIdleMonologue: true });
    }
  }, 5000);

  document.addEventListener('visibilitychange', () => {
    lastIdleAt = Date.now();
    if (document.hidden) lipSync.stop();
  });
  window.addEventListener('beforeunload', () => {
    clearInterval(idleTimer);
    cancelAnimationFrame(rafId);
    lipSync.destroy();
    stage?.destroy();
  });
}

init();
