// apps/yongyeon/src/renderers/web-play/ui/chat-voice-controller.js
// Sanctuary chat routing (Aria / @bot / @all), composer form, TTS lip-sync voice, and speech dictation.

import { t, onLangChange } from '../i18n.js';
import { createLipSyncController } from '../lipsync-engine.js';
import { resolveVoiceParams, isVoiceAvailable } from '../voice-preferences.js';
import { getMsgStatusLabel } from './state.js';
import { createSpeechInputController, cancelActiveSpeechInput } from '../speech-input.js';

function lifecycleLabel(st) {
  const key = `chat.lifecycle.${st}`;
  const val = t(key);
  return val === key ? (st || t('chat.lifecycle.registered')) : val;
}

function modeLabel(mode) {
  const key = `chat.mode.${mode}`;
  const val = t(key);
  return val === key ? (mode || '') : val;
}

export function createChatVoiceController({
  state,
  api,
  escapeHtml,
  getLang,
  showSpeech,
  applyWorld,
  refreshBrief,
  renderHideoutPanel,
  runRollout,
  switchTab,
}) {
  let sanctuaryChatRevision = 0;
  let threadRevision = 0;
  const retries = new Map();

  const sanctuaryLipSync = createLipSyncController({
    onWeights: (w) => {
      state.stage?.setAriaVisemes?.(w);
      state.stage?.setSpeechLevel?.(w.volume || 0);
    },
  });

  let _lsLastTs = performance.now();
  function _stepSanctuaryLipSync(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - _lsLastTs) / 1000));
    _lsLastTs = now;
    sanctuaryLipSync.step(dt);
    requestAnimationFrame(_stepSanctuaryLipSync);
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(_stepSanctuaryLipSync);
  }

  async function speakLocalIfEnabled(text, { test = false } = {}) {
    if (!text) return;
    const status = document.getElementById('sanctuary-voice-status');
    const muted = !test && !state.voiceReplyEnabled;
    if (status && !muted) status.textContent = 'TTS…';
    const result = await sanctuaryLipSync.speak(text, {
      muted,
      lang: getLang(),
      ...resolveVoiceParams(state.sanctuaryVoice),
    });
    if (status && !muted && result.provider !== 'cancelled') {
      status.textContent = result.ok ? result.provider : t('chat.ttsUnavailable');
    }
  }

  function syncSanctuaryVoiceUi() {
    for (const id of ['btn-voice', 'btn-stage-voice', 'btn-booth-voice']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.textContent = state.voiceReplyEnabled ? '🔊' : '🔇';
      el.classList.toggle('active', state.voiceReplyEnabled);
      el.setAttribute('aria-pressed', String(state.voiceReplyEnabled));
    }
  }

  function toggleSanctuaryVoice() {
    state.voiceReplyEnabled = !state.voiceReplyEnabled;
    localStorage.setItem('yongyeon_sanctuary_voice_enabled_v1', String(state.voiceReplyEnabled));
    if (state.voiceReplyEnabled) void sanctuaryLipSync.unlockAudio();
    else sanctuaryLipSync.stop();
    syncSanctuaryVoiceUi();
  }

  async function refreshUnifiedAgents() {
    try {
      const res = await api('/api/world/agents/unified');
      if (res?.ok && Array.isArray(res.agents)) {
        state.unifiedAgents = res.agents;
        if (typeof window !== 'undefined') {
          const visuals = {};
          for (const a of res.agents) {
            if (a?.id && a?.visual) visuals[a.id] = a.visual;
          }
          window.__yongyeonAgentVisuals = visuals;
        }
        renderChatTargetSelect();
      }
    } catch {}
  }

  function renderChatTargetSelect() {
    const selects = [
      document.getElementById('stage-chat-target'),
      document.getElementById('composer-chat-target'),
    ].filter(Boolean);
    if (selects.length === 0) return;
    const opts = [
      `<option value="">${escapeHtml(t('chat.targetDefault'))}</option>`,
      `<option value="__all__">${escapeHtml(t('chat.targetAll'))}</option>`,
    ];
    for (const a of state.unifiedAgents) {
      const st = lifecycleLabel(a.lifecycleState);
      const mode = modeLabel(a.connectionMode);
      const unread = a.unreadCount > 0 ? t('chat.unreadBadge', { count: a.unreadCount }) : '';
      opts.push(`<option value="${escapeHtml(a.id)}">@${escapeHtml(a.name)} [${escapeHtml(mode)}·${escapeHtml(st)}${unread}]</option>`);
    }
    const html = opts.join('');
    for (const sel of selects) {
      const prev = state.selectedChatTargetId || sel.value || '';
      sel.innerHTML = html;
      if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
    }
    if ((state.selectedChatTargetId || '') !== selects[0].value) cancelActiveSpeechInput();
    state.selectedChatTargetId = selects[0].value;
    const target = state.unifiedAgents.find((a) => a.id === state.selectedChatTargetId);
    const ph = state.selectedChatTargetId === '__all__'
      ? t('chat.placeholderAll')
      : target
      ? t('chat.placeholderDirect', { name: target.name, delivery: target.canReceiveRealtime ? t('chat.realtimeOk') : t('chat.inboxQueue') })
      : t('chat.placeholderAria');
    for (const inp of [document.getElementById('stage-chat-input'), document.getElementById('composer-input')]) {
      if (inp) inp.placeholder = ph;
    }
  }

  function setChatTarget(botId) {
    cancelActiveSpeechInput();
    sanctuaryChatRevision++;
    sanctuaryLipSync.stop();
    state.selectedChatTargetId = String(botId || '');
    state.selectedBotThread = [];
    renderHideoutPanel();
    renderChatTargetSelect();
    void refreshSelectedBotThread(state.selectedChatTargetId);
  }

  async function refreshSelectedBotThread(botId) {
    if ((botId || '') !== (state.selectedChatTargetId || '')) return;
    const revision = ++threadRevision;
    if (!botId || botId === '__all__') {
      state.selectedBotThread = [];
      renderHideoutPanel();
      return;
    }
    try {
      const res = await api(`/api/world/hideout/threads/${encodeURIComponent(botId)}?limit=12`);
      if (revision !== threadRevision || state.selectedChatTargetId !== botId) return;
      if (res?.ok && Array.isArray(res.messages)) {
        state.selectedBotThread = res.messages;
        renderHideoutPanel();
      }
    } catch {}
  }

  async function sendSanctuaryChat(text) {
    cancelActiveSpeechInput();
    const revision = ++sanctuaryChatRevision;
    sanctuaryLipSync.stop();
    const targetId =
      state.selectedChatTargetId ||
      document.getElementById('stage-chat-target')?.value ||
      document.getElementById('composer-chat-target')?.value ||
      '';
    if (targetId === '__all__') {
      const clientMessageId = `all_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await api('/api/world/hideout/broadcast', {
        method: 'POST',
        body: JSON.stringify({ message: text, clientMessageId }),
      });
      if (!res?.ok) {
        showSpeech(t('chat.broadcastFail', { error: res?.error || 'unknown error' }));
        return;
      }
      if (res.world) applyWorld(res.world);
      showSpeech(`📢 ${res.reply}`);
      await refreshUnifiedAgents();
      return;
    }
    if (targetId) {
      const previous = retries.get(targetId);
      const clientMessageId = previous?.text === text ? previous.clientMessageId
        : `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      let res;
      try {
        res = await api('/api/world/hideout/chat', {
          method: 'POST',
          body: JSON.stringify({ botId: targetId, message: text, clientMessageId }),
        });
      } catch {
        retries.set(targetId, { text, clientMessageId });
        showSpeech(t('chat.directFail', { error: t('chat.lifecycle.disconnected') }));
        return false;
      }
      if (!res?.ok) {
        showSpeech(t('chat.directFail', { error: res?.error || 'unknown error' }));
        return false;
      }
      retries.delete(targetId);
      if (res.world) applyWorld(res.world);
      const stLabel = getMsgStatusLabel(res.message?.status);
      showSpeech(`[@${res.botName} · ${stLabel}] ${res.reply}`);
      if (state.stage?.mode === '3d') {
        state.stage.reactBot?.(targetId, {
          reaction: res.pendingPeerReply ? 'thinking' : 'speak',
          bubbleText: res.pendingPeerReply ? t('chat.pendingCheck') : res.reply,
          lookAtId: 'user',
        });
      }
      await Promise.all([refreshUnifiedAgents(), refreshSelectedBotThread(targetId)]);
      return;
    }
    const res = await api('/api/world/chat', { method: 'POST', body: JSON.stringify({ message: text }) });
    if (!res?.ok || revision !== sanctuaryChatRevision) return;
    applyWorld(res.world, res.bridge);
    // Speech is attached to the actual response, independent of ancillary refreshes.
    if (revision === sanctuaryChatRevision && !document.hidden) {
      showSpeech(res.brainUnavailable ? `[Brain · ${t('chat.lifecycle.disconnected')} / ${res.source}] ${res.reply}` : res.reply);
      void speakLocalIfEnabled(res.reply);
    }
    void refreshBrief().catch(() => {});
  }

  async function submitChat(input, text) {
    const target = state.selectedChatTargetId;
    if (await sendSanctuaryChat(text) === false && !input.value && target === state.selectedChatTargetId) {
      input.value = text;
    }
  }

  function mount() {
    syncSanctuaryVoiceUi();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) sanctuaryLipSync.stop();
    });

    const sanctuaryVoiceSelect = document.getElementById('sanctuary-voice-select');
    if (sanctuaryVoiceSelect) {
      if (![...sanctuaryVoiceSelect.options].some((o) => o.value === state.sanctuaryVoice)) {
        state.sanctuaryVoice = 'browser:local';
      }
      sanctuaryVoiceSelect.value = state.sanctuaryVoice;
      sanctuaryVoiceSelect.addEventListener('change', () => {
        sanctuaryLipSync.stop();
        state.sanctuaryVoice = sanctuaryVoiceSelect.value;
        localStorage.setItem('yongyeon_sanctuary_voice_v1', state.sanctuaryVoice);
        void sanctuaryLipSync.unlockAudio();
      });
      api('/api/voice/status')
        .then((result) => {
          const providers = result?.tts?.providers || result?.providers || {};
          for (const option of sanctuaryVoiceSelect.options) {
            option.disabled = option.value !== state.sanctuaryVoice && !isVoiceAvailable(option.value, providers);
          }
        })
        .catch(() => {});
    }

    document.getElementById('btn-stage-voice')?.addEventListener('click', toggleSanctuaryVoice);
    document.getElementById('btn-stage-voice-test')?.addEventListener('click', () => {
      void sanctuaryLipSync.unlockAudio();
      void speakLocalIfEnabled(t('chat.voiceTestSample'), { test: true });
    });
    document.getElementById('btn-voice')?.addEventListener('click', toggleSanctuaryVoice);

    document.querySelectorAll('.mode-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        cancelActiveSpeechInput();
        state.composerMode = btn.dataset.mode;
        document.querySelectorAll('.mode-pill').forEach((b) => b.classList.toggle('active', b === btn));
        const input = document.getElementById('composer-input');
        if (input) {
          input.placeholder =
            state.composerMode === 'sim' ? t('chat.composerSimPlaceholder') :
            state.composerMode === 'action' ? t('chat.composerActionPlaceholder') :
            t('composer.placeholder');
        }
      });
    });

    document.getElementById('stage-chat-target')?.addEventListener('change', (ev) => {
      setChatTarget(ev.target.value);
    });
    document.getElementById('composer-chat-target')?.addEventListener('change', (ev) => {
      setChatTarget(ev.target.value);
    });

    document.getElementById('stage-chat-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      cancelActiveSpeechInput();
      if (state.voiceReplyEnabled) void sanctuaryLipSync.unlockAudio();
      const input = document.getElementById('stage-chat-input');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      await submitChat(input, text);
    });

    document.getElementById('composer-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      cancelActiveSpeechInput();
      if (state.voiceReplyEnabled) void sanctuaryLipSync.unlockAudio();
      const input = document.getElementById('composer-input');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';

      if (state.composerMode === 'sim') {
        const simGoal = document.getElementById('sim-goal');
        if (simGoal) simGoal.value = text;
        await runRollout(text);
        switchTab('make');
        return;
      }
      if (state.composerMode === 'action') {
        const lower = text.toLowerCase();
        const zoneKeywords = [
          ['둥지', 'nest'], ['nest', 'nest'],
          ['서고', 'archive'], ['archive', 'archive'],
          ['공방', 'craft'], ['craft', 'craft'],
          ['관측대', 'observatory'], ['observatory', 'observatory'],
          ['연못', 'pond'], ['pond', 'pond'],
          ['객청', 'courtyard'], ['courtyard', 'courtyard'],
        ];
        const matched = zoneKeywords.find(([k]) => lower.includes(k))?.[1];
        if (matched) {
          const res = await api('/api/world/act', {
            method: 'POST',
            body: JSON.stringify({ type: 'move', actorId: 'aria', toZoneId: matched, direct: true }),
          });
          if (res.ok) { applyWorld(res.world); refreshBrief(); }
          return;
        }
      }

      await submitChat(input, text);
    });

    // Opt-in browser dictation. Capture belongs to the selected recipient, mode and draft.
    const mic = document.getElementById('btn-mic');
    const dictation = createSpeechInputController({
      getContext: () => JSON.stringify([state.selectedChatTargetId || '', state.activeTab,
        state.composerMode, getLang(), document.getElementById('composer-input')?.value || '']),
      onTranscript: (transcript) => {
        const inp = document.getElementById('composer-input');
        if (inp) inp.value = transcript;
      },
      onStateChange: (active) => {
        mic?.classList.toggle('active', active);
        mic?.setAttribute('aria-pressed', String(active));
      },
      onUnsupported: () => showSpeech(t('chat.micUnsupported')),
    });
    mic?.addEventListener('click', () => dictation.toggle(getLang() === 'en' ? 'en-US' : 'ko-KR'));

    onLangChange(() => {
      cancelActiveSpeechInput();
      renderChatTargetSelect();
    });
  }

  return {
    mount,
    refreshUnifiedAgents,
    renderChatTargetSelect,
    setChatTarget,
    refreshSelectedBotThread,
    sendSanctuaryChat,
    speakLocalIfEnabled,
  };
}
