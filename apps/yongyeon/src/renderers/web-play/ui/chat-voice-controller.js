// apps/yongyeon/src/renderers/web-play/ui/chat-voice-controller.js
// Sanctuary chat routing (Aria / @bot / @all), composer form, TTS lip-sync voice, and speech dictation.

import { createLipSyncController } from '../lipsync-engine.js';
import { resolveVoiceParams, isVoiceAvailable } from '../voice-preferences.js';
import { MSG_STATUS_LABELS } from './state.js';

const LIFECYCLE_LABELS = {
  registered: '등록됨',
  connected: '연결됨',
  idle: '대기 중',
  working: '작업 중',
  disconnected: '연결 끊김',
};

const MODE_LABELS = {
  builtin: '내장',
  persistent: '상주',
  on_demand: '호출형',
};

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
      status.textContent = result.ok ? result.provider : 'TTS unavailable';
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
      '<option value="">💬 일반 (Aria)</option>',
      '<option value="__all__">📢 전체 (@all)</option>',
    ];
    for (const a of state.unifiedAgents) {
      const st = LIFECYCLE_LABELS[a.lifecycleState] || a.lifecycleState || '등록됨';
      const mode = MODE_LABELS[a.connectionMode] || a.connectionMode || '';
      const unread = a.unreadCount > 0 ? ` · 미읽음 ${a.unreadCount}` : '';
      opts.push(`<option value="${escapeHtml(a.id)}">@${escapeHtml(a.name)} [${escapeHtml(mode)}·${escapeHtml(st)}${unread}]</option>`);
    }
    const html = opts.join('');
    for (const sel of selects) {
      const prev = state.selectedChatTargetId || sel.value || '';
      sel.innerHTML = html;
      if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
    }
    state.selectedChatTargetId = selects[0].value;
    const target = state.unifiedAgents.find((a) => a.id === state.selectedChatTargetId);
    const ph = state.selectedChatTargetId === '__all__'
      ? '전체 캐릭터에게 동시에 메시지 보내기 (@all)...'
      : target
      ? `@${target.name}에게 직접 메시지 보내기 (${target.canReceiveRealtime ? '실시간 가능' : '수신함 보관'})...`
      : 'Aria에게 바로 말을 걸어보세요...';
    for (const inp of [document.getElementById('stage-chat-input'), document.getElementById('composer-input')]) {
      if (inp) inp.placeholder = ph;
    }
  }

  function setChatTarget(botId) {
    state.selectedChatTargetId = String(botId || '');
    renderChatTargetSelect();
    void refreshSelectedBotThread(state.selectedChatTargetId);
  }

  async function refreshSelectedBotThread(botId) {
    if (!botId || botId === '__all__') {
      state.selectedBotThread = [];
      renderHideoutPanel();
      return;
    }
    try {
      const res = await api(`/api/world/hideout/threads/${encodeURIComponent(botId)}?limit=12`);
      if (res?.ok && Array.isArray(res.messages)) {
        state.selectedBotThread = res.messages;
        renderHideoutPanel();
      }
    } catch {}
  }

  async function sendSanctuaryChat(text) {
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
        showSpeech(`⚠️ 전체 메시지 전송 실패: ${res?.error || 'unknown error'}`);
        return;
      }
      if (res.world) applyWorld(res.world);
      showSpeech(`📢 ${res.reply}`);
      await refreshUnifiedAgents();
      return;
    }
    if (targetId) {
      const clientMessageId = `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await api('/api/world/hideout/chat', {
        method: 'POST',
        body: JSON.stringify({ botId: targetId, message: text, clientMessageId }),
      });
      if (!res?.ok) {
        showSpeech(`⚠️ 메시지 전송 실패: ${res?.error || 'unknown error'}`);
        return;
      }
      if (res.world) applyWorld(res.world);
      const stLabel = MSG_STATUS_LABELS[res.message?.status] || '발신';
      showSpeech(`[@${res.botName} · ${stLabel}] ${res.reply}`);
      if (state.stage?.mode === '3d') {
        state.stage.reactBot?.(targetId, {
          reaction: res.pendingPeerReply ? 'thinking' : 'speak',
          bubbleText: res.pendingPeerReply ? '확인 중...' : res.reply,
          lookAtId: 'user',
        });
      }
      await Promise.all([refreshUnifiedAgents(), refreshSelectedBotThread(targetId)]);
      return;
    }
    const revision = ++sanctuaryChatRevision;
    const res = await api('/api/world/chat', { method: 'POST', body: JSON.stringify({ message: text }) });
    if (!res?.ok) return;
    applyWorld(res.world, res.bridge);
    // Speech is attached to the actual response, independent of ancillary refreshes.
    if (revision === sanctuaryChatRevision && !document.hidden) {
      showSpeech(res.reply);
      void speakLocalIfEnabled(res.reply);
    }
    void refreshBrief().catch(() => {});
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
      void speakLocalIfEnabled(
        getLang() === 'en' ? 'Hello. This is a voice test.' : '안녕하세요. 목소리 테스트입니다.',
        { test: true }
      );
    });
    document.getElementById('btn-voice')?.addEventListener('click', toggleSanctuaryVoice);

    document.querySelectorAll('.mode-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.composerMode = btn.dataset.mode;
        document.querySelectorAll('.mode-pill').forEach((b) => b.classList.toggle('active', b === btn));
        const input = document.getElementById('composer-input');
        if (input) {
          input.placeholder =
            state.composerMode === 'sim' ? 'What-if 예측 목표를 입력해 보세요...' :
            state.composerMode === 'action' ? '예: 공방, 둥지, 연못, 관측대, 객청' :
            'Aria에게 말을 걸거나 성역 행동을 부탁해 보세요...';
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
      if (state.voiceReplyEnabled) void sanctuaryLipSync.unlockAudio();
      const input = document.getElementById('stage-chat-input');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      await sendSanctuaryChat(text);
    });

    document.getElementById('composer-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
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
        const zoneMap = { 둥지: 'nest', 서고: 'archive', 공방: 'craft', 관측대: 'observatory', 연못: 'pond', 객청: 'courtyard' };
        const matched = Object.entries(zoneMap).find(([k]) => text.includes(k))?.[1];
        if (matched) {
          const res = await api('/api/world/act', {
            method: 'POST',
            body: JSON.stringify({ type: 'move', actorId: 'aria', toZoneId: matched, direct: true }),
          });
          if (res.ok) { applyWorld(res.world); refreshBrief(); }
          return;
        }
      }

      await sendSanctuaryChat(text);
    });

    // Opt-in local Web Speech dictation
    document.getElementById('btn-mic')?.addEventListener('click', (ev) => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        showSpeech('이 브라우저에서는 음성 인식을 지원하지 않습니다.');
        return;
      }
      const btn = ev.currentTarget;
      const rec = new SR();
      rec.lang = getLang() === 'en' ? 'en-US' : 'ko-KR';
      btn.classList.add('active');
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript || '';
        const inp = document.getElementById('composer-input');
        if (inp) inp.value = transcript;
      };
      rec.onend = () => btn.classList.remove('active');
      rec.onerror = () => btn.classList.remove('active');
      rec.start();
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
