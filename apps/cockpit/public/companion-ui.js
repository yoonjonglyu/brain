// src/server/web/companion-ui.js
// Companion Mood/Tier Strip, Avatar Resolver, and Web Speech Voice Mode (TTS + STT)
'use strict';

(function initBrainCompanionUi() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const MOOD_META = {
    warm: { icon: '☀️', label: 'Warm', cls: 'mood-warm' },
    playful: { icon: '✨', label: 'Playful', cls: 'mood-playful' },
    concerned: { icon: '💙', label: 'Concerned', cls: 'mood-concerned' },
    touched: { icon: '🌸', label: 'Touched', cls: 'mood-touched' },
    excited: { icon: '🔥', label: 'Excited', cls: 'mood-excited' },
    calm: { icon: '🌿', label: 'Calm', cls: 'mood-calm' },
    neutral: { icon: '💬', label: 'Neutral', cls: 'mood-neutral' },
  };

  const STATES = new Set(['idle', 'working', 'observing', 'awaiting', 'sweating', 'success', 'resting']);
  const VOICE_PROSODY = {
    idle: [1.0, 1.0], working: [1.03, 1.0], observing: [0.98, 1.0],
    awaiting: [0.94, 0.98], sweating: [0.93, 0.96],
    success: [1.06, 1.06], resting: [0.90, 0.96],
  };
  let voiceEnabled = readBrowserPreference('brain_voice_enabled') === 'true';
  let motionEnabled = readBrowserPreference('brain_doll_motion') === 'true';
  let expression = 'idle';
  let spokenUtterance = null;
  let recognition = null;
  let isRecording = false;
  let activeResetTimer = null;
  window._brainCompanionState = null;
  window._brainDollSnapshot = null;
  window._brainProfileAvatars = window._brainProfileAvatars || {};

  const stripEl = document.getElementById('companion-strip');
  const avatarWrap = document.getElementById('comp-avatar-wrap');
  const nameEl = document.getElementById('comp-name');
  const moodBadgeEl = document.getElementById('comp-mood-badge');
  const tierTextEl = document.getElementById('comp-tier-text');
  const affinityFillEl = document.getElementById('comp-affinity-fill');
  const sceneTextEl = document.getElementById('comp-scene-text');
  const btnVoiceToggle = document.getElementById('btn-voice-toggle');
  const btnVoiceMic = document.getElementById('btn-voice-mic');
  const btnMotion = document.getElementById('btn-doll-motion');

  function setExpression(state) {
    expression = STATES.has(state) ? state : 'idle';
    if (avatarWrap) avatarWrap.dataset.expression = expression;
  }

  function syncMotionButton() {
    if (avatarWrap) avatarWrap.dataset.motion = motionEnabled ? 'true' : 'false';
    if (!btnMotion) return;
    btnMotion.style.display = window._brainDollSnapshot?.mounted && !window._brainCompanionState?.isPersona ? '' : 'none';
    btnMotion.setAttribute('aria-pressed', String(motionEnabled));
    const key = motionEnabled ? 'dollMotionOn' : 'dollMotionOff';
    btnMotion.textContent = typeof t === 'function' ? t(key) : (motionEnabled ? 'Motion On' : 'Motion');
  }
  if (btnMotion) btnMotion.addEventListener('click', () => {
    motionEnabled = !motionEnabled;
    writeBrowserPreference('brain_doll_motion', String(motionEnabled));
    syncMotionButton();
  });
  syncMotionButton();

  let pendingVoiceTurn = null;
  function beginVoiceTurn(sessionId) {
    stopVoice();
    if (!voiceEnabled || !sessionId || !isForegroundChat(sessionId)) return null;
    pendingVoiceTurn = { sessionId };
    return pendingVoiceTurn;
  }

  function finishVoiceTurn(turn, result) {
    if (!turn || turn !== pendingVoiceTurn) return;
    pendingVoiceTurn = null;
    if (result?.success !== true || result.speechEligible !== true || result.interrupted ||
        result.error || result.isAborted || result.isLoopBreaker || result.isSafetyRefusal ||
        result.limitReached || result.isCommand || typeof result.output !== 'string') return;
    speakResponse(result.output, turn.sessionId);
  }

  function stopVoice() {
    pendingVoiceTurn = null;
    if (!spokenUtterance) return;
    spokenUtterance = null;
    if (avatarWrap) avatarWrap.dataset.speaking = 'false';
    try { window.speechSynthesis.cancel(); } catch (_) {}
  }

  function localVoices() {
    try { return (window.speechSynthesis?.getVoices() || []).filter(v => v.localService === true); }
    catch (_) { return []; }
  }

  function isForegroundChat(sessionId) {
    if (document.hidden) return false;
    const state = window.BrainStore?.getState?.();
    return (!state?.activeView || state.activeView === 'chat') &&
      (!sessionId || !state?.currentSessionId || sessionId === state.currentSessionId);
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) stopVoice(); });
  const userInputEl = document.getElementById('user-input');

  function syncVoiceButton() {
    if (!btnVoiceToggle) return;
    btnVoiceToggle.classList.toggle('active', voiceEnabled);
    btnVoiceToggle.setAttribute('aria-pressed', String(voiceEnabled));
    const supported = Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);
    btnVoiceToggle.disabled = !supported;
    btnVoiceToggle.title = typeof t === 'function' ? t(!supported || !localVoices().length ? 'voiceLocalUnavailable' : 'voiceLocalOnly') : 'Local device speech';
    syncMotionButton();
    const icon = btnVoiceToggle.querySelector('.voice-icon');
    const lbl = btnVoiceToggle.querySelector('.voice-label');
    if (icon) icon.textContent = voiceEnabled ? '🔊' : '🔇';
    if (lbl) lbl.textContent = typeof t === 'function' ? t(voiceEnabled ? 'voiceOn' : 'voiceOff') : (voiceEnabled ? 'Voice On' : 'Voice');
  }

  function stripTextForSpeech(rawText) {
    if (!rawText) return '';
    return String(rawText)
      .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
      .replace(/<tool_call[\s\S]*?<\/tool_call>/gi, '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\*[^*\n]{1,120}\*/g, ' ')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
      .replace(/[#_`~|>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 600);
  }

  // Only direct, foreground chat responses are eligible; activity/SSE never calls this.
  function speakResponse(rawText, sessionId) {
    if (!voiceEnabled || !isForegroundChat(sessionId) || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
    const clean = stripTextForSpeech(rawText);
    if (!clean) return;
    // Use OS-local voices only. Never send response text to a remote speech service.
    const lang = /[\uac00-\ud7a3]/.test(clean) ? 'ko-KR' : 'en-US';
    const voices = localVoices().filter(v => String(v.lang || '').toLowerCase().startsWith(lang.slice(0, 2)));
    const voice = voices.find(v => v.default) || voices[0];
    if (!voice) return;
    try {
      stopVoice();
      const playNext = (remaining) => {
        if (!remaining || !voiceEnabled || !isForegroundChat(sessionId)) return;
        let end = Math.min(remaining.length, 180);
        if (end < remaining.length) {
          const prefix = remaining.slice(0, end);
          const pause = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('? '), prefix.lastIndexOf('! '));
          const cut = pause > 40 ? pause : prefix.lastIndexOf(' ');
          if (cut > 40) end = cut + 1;
          if (/[\uD800-\uDBFF]/.test(remaining[end - 1])) end--;
        }
        const utter = new window.SpeechSynthesisUtterance(remaining.slice(0, end));
        utter.voice = voice;
        utter.lang = voice.lang;
        [utter.rate, utter.pitch] = VOICE_PROSODY[expression] || VOICE_PROSODY.idle;
        spokenUtterance = utter;
        const finish = (advance) => {
          if (spokenUtterance !== utter) return;
          spokenUtterance = null;
          if (avatarWrap) avatarWrap.dataset.speaking = 'false';
          if (advance) playNext(remaining.slice(end));
        };
        utter.onstart = () => {
          if (spokenUtterance === utter && avatarWrap) avatarWrap.dataset.speaking = 'true';
        };
        utter.onend = () => finish(true);
        utter.onerror = () => finish(false);
        try { window.speechSynthesis.speak(utter); } catch { finish(false); }
      };
      playNext(clean);
    } catch (_) { stopVoice(); }
  }

  function updateFromState(state) {
    if (!state || typeof state !== 'object') return;
    window._brainCompanionState = state;
    syncMotionButton();
    if (state.isPersona) { setExpression('idle'); if (activeResetTimer) clearTimeout(activeResetTimer); activeResetTimer = null; }
    if (state.profileId && state.avatar) {
      window._brainProfileAvatars[state.profileId] = state.avatar;
    }

    if (!stripEl) return;
    const showStrip = Boolean(state.isPersona || state.avatar || (typeof state.affinity === 'number' && state.affinity > 0));
    stripEl.style.display = showStrip ? 'flex' : 'none';
    if (!showStrip) { syncDollIdle(window._brainDollSnapshot); return; }

    const moodKey = String(state.mood || 'neutral').toLowerCase();
    const meta = MOOD_META[moodKey] || MOOD_META.neutral;

    if (avatarWrap) {
      if (state.avatar) {
        const img = document.createElement('img');
        img.src = window.withServerAuthToken ? window.withServerAuthToken(state.avatar) : state.avatar;
        img.alt = state.name || state.profileId || 'Avatar';
        img.className = 'companion-avatar-img';
        avatarWrap.replaceChildren(img);
      } else {
        avatarWrap.textContent = meta.icon;
      }
    }

    if (nameEl) nameEl.textContent = state.name || state.profileId || (typeof t === 'function' ? t('compDefaultName') : 'Companion');

    if (moodBadgeEl) {
      moodBadgeEl.className = `mood-pill ${meta.cls}`;
      moodBadgeEl.textContent = `${meta.icon} ${uiEnumLabel('mood', MOOD_META[moodKey] ? moodKey : 'neutral')}`;
    }

    const aff = Math.max(0, Math.min(100, Number(state.affinity || 0)));
    const lvl = state.tier?.level || 1;
    const title = state.tier?.title || (typeof t === 'function' ? t('compDefaultTier') : 'Distant Acquaintance');
    if (tierTextEl) tierTextEl.textContent = `Lv.${lvl} ${title} · ${aff}/100`;
    if (affinityFillEl) affinityFillEl.style.width = `${aff}%`;

    if (sceneTextEl) {
      const scene = String(state.currentScene || '').trim();
      sceneTextEl.textContent = scene ? `📍 ${scene}` : '';
      sceneTextEl.style.display = scene ? 'inline-flex' : 'none';
    }
  }

  if (btnVoiceToggle) {
    window.speechSynthesis?.addEventListener?.('voiceschanged', syncVoiceButton);
    syncVoiceButton();
    btnVoiceToggle.addEventListener('click', () => {
      voiceEnabled = !voiceEnabled;
      writeBrowserPreference('brain_voice_enabled', String(voiceEnabled));
      syncVoiceButton();
      if (!voiceEnabled) stopVoice();
    });
  }

  // Optional Speech-to-Text Dictation Button
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (btnVoiceMic) {
    if (!SpeechRec) {
      btnVoiceMic.style.display = 'none';
    } else {
      btnVoiceMic.style.display = 'inline-flex';
      btnVoiceMic.addEventListener('click', () => {
        if (isRecording && recognition) {
          recognition.stop();
          return;
        }
        try {
          recognition = new SpeechRec();
          recognition.lang = (typeof currentLocale !== 'undefined' && currentLocale === 'ko') ? 'ko-KR' : 'en-US';
          recognition.interimResults = false;
          recognition.maxAlternatives = 1;
          isRecording = true;
          btnVoiceMic.classList.add('recording');
          recognition.onresult = (event) => {
            const transcript = event?.results?.[0]?.[0]?.transcript || '';
            if (transcript && userInputEl) {
              userInputEl.value = (userInputEl.value ? `${userInputEl.value.trim()} ` : '') + transcript;
              userInputEl.dispatchEvent(new Event('input'));
              userInputEl.focus();
            }
          };
          recognition.onerror = () => {
            isRecording = false;
            btnVoiceMic.classList.remove('recording');
          };
          recognition.onend = () => {
            isRecording = false;
            btnVoiceMic.classList.remove('recording');
          };
          recognition.start();
        } catch (_) {
          isRecording = false;
          btnVoiceMic.classList.remove('recording');
        }
      });
    }
  }

  function resetForSession() {
    stopVoice();
    if (activeResetTimer) clearTimeout(activeResetTimer);
    activeResetTimer = null;
    window._brainCompanionState = null;
    window.BrainStore?.setState?.('agentActivity', null);
    syncDollIdle(window._brainDollSnapshot);
  }

  function resolveDollStickerUrl(stateKey) {
    const manifest = window._brainDollSnapshot?.stickerManifest;
    const entry = manifest?.stickers?.[stateKey] || manifest?.stickers?.idle;
    const base = String(manifest?.webBasePath || './stickers').replace(/\/+$/, '');
    const file = entry?.png || `${stateKey || 'idle'}.png`;
    return `${base}/${file}`;
  }

  function applyStickerAvatar(imgUrl, altText, isLive, state) {
    if (!avatarWrap) return;
    setExpression(state);
    const imgSrc = window.withServerAuthToken ? window.withServerAuthToken(imgUrl) : imgUrl;
    const existing = avatarWrap.querySelector('img.is-sticker');
    // Preserve the animation timeline on repeated identical activity updates.
    if (existing?.getAttribute('src') === imgSrc) {
      existing.alt = altText || 'Aria';
      existing.classList.toggle('is-live', Boolean(isLive));
      return;
    }
    const img = document.createElement('img');
    img.src = imgSrc;
    img.alt = altText || 'Aria';
    img.className = isLive ? 'companion-avatar-img is-sticker is-live' : 'companion-avatar-img is-sticker';
    avatarWrap.replaceChildren(img);
  }

  function syncDollIdle(dollSnap) {
    const changed = window._brainDollSnapshot?.id !== dollSnap?.id;
    window._brainDollSnapshot = dollSnap || null;
    if (changed && activeResetTimer) { clearTimeout(activeResetTimer); activeResetTimer = null; }
    syncMotionButton();
    if (!dollSnap?.mounted) {
      if (activeResetTimer) clearTimeout(activeResetTimer);
      activeResetTimer = null;
      const profile = window._brainCompanionState;
      if (profile?.isPersona || profile?.avatar || (typeof profile?.affinity === 'number' && profile.affinity > 0)) {
        if (isForegroundChat()) updateFromState(profile);
      } else if (stripEl) stripEl.style.display = 'none';
      return;
    }
    const curState = window._brainCompanionState;
    if (curState && curState.isPersona) return;
    if (!stripEl) return;

    const chatEl = document.getElementById('chat-workspace');
    if (chatEl && chatEl.style.display === 'none') return;

    stripEl.style.display = 'flex';
    applyStickerAvatar(resolveDollStickerUrl('idle'), dollSnap.name || 'Aria', false, 'idle');
    if (nameEl) nameEl.textContent = dollSnap.name || 'Aria';
    if (moodBadgeEl) {
      moodBadgeEl.className = 'mood-pill mood-calm';
      const moodLabel = typeof uiEnumLabel === 'function' ? uiEnumLabel('mood', dollSnap.mood || 'calm') : (dollSnap.mood || 'calm');
      moodBadgeEl.textContent = `🐉 ${moodLabel}`;
    }
    if (tierTextEl) {
      const energyPct = Math.round(Number(dollSnap.energy ?? 0.85) * 100);
      const densityKey = dollSnap.interactionDensity || 'expressive';
      const densityLabel = typeof uiEnumLabel === 'function' ? uiEnumLabel('density', densityKey) : densityKey;
      tierTextEl.textContent = typeof t === 'function'
        ? t('compDollMeta', { energy: energyPct, density: densityLabel })
        : `Doll · Energy ${energyPct}% · ${densityLabel}`;
    }
    if (affinityFillEl) {
      affinityFillEl.style.width = `${Math.round(Number(dollSnap.energy ?? 0.85) * 100)}%`;
    }
  }

  function updateFromActivity(activity) {
    if (!activity || !STATES.has(activity.state) || !window._brainDollSnapshot?.mounted ||
        window._brainCompanionState?.isPersona) return;
    const activeSessionId = window.BrainStore?.getState?.().currentSessionId;
    if (activity.sessionId && activeSessionId && activity.sessionId !== activeSessionId) return;
    if (activity.dollId && window._brainDollSnapshot.id && activity.dollId !== window._brainDollSnapshot.id) return;

    if (activeResetTimer) {
      clearTimeout(activeResetTimer);
      activeResetTimer = null;
    }

    if (!stripEl) return;
    const chatEl = document.getElementById('chat-workspace');
    if (!chatEl || chatEl.style.display !== 'none') {
      stripEl.style.display = 'flex';
    }

    const avatarSrc = activity.avatarUrl || resolveDollStickerUrl(activity.state);
    applyStickerAvatar(avatarSrc, window._brainDollSnapshot?.name || 'Aria', true, activity.state);

    if (nameEl && window._brainDollSnapshot?.name) {
      nameEl.textContent = window._brainDollSnapshot.name;
    }
    if (moodBadgeEl) {
      const tone = activity.state === 'sweating' || activity.state === 'awaiting'
        ? 'mood-concerned'
        : activity.state === 'success'
          ? 'mood-excited'
          : 'mood-playful';
      moodBadgeEl.className = `mood-pill ${tone}`;
      moodBadgeEl.textContent = `${activity.badgeEmoji || '⚡'} ${activity.moodLabel || activity.state}`;
    }
    if (sceneTextEl) {
      const txt = String(activity.statusText || '').trim();
      sceneTextEl.textContent = txt;
      sceneTextEl.style.display = txt ? 'inline-flex' : 'none';
    }

    if (activity.state === 'success') {
      activeResetTimer = setTimeout(() => {
        activeResetTimer = null;
        if (window.BrainStore?.getState?.().overview?.doll?.mounted) {
          window.BrainStore.setState('agentActivity', null);
          syncDollIdle(window.BrainStore.getState().overview.doll);
          if (sceneTextEl) {
            sceneTextEl.textContent = '';
            sceneTextEl.style.display = 'none';
          }
        }
      }, 4500);
    }
  }

  window.BrainCompanion = {
    updateFromState,
    updateFromActivity,
    syncDollIdle,
    speakResponse,
    beginVoiceTurn,
    finishVoiceTurn,
    syncVoiceButton,
    stopVoice,
    syncMotionButton,
    resetForSession,
    refreshLabels: function () {
      syncVoiceButton();
      syncMotionButton();
      if (window._brainCompanionState && (window._brainCompanionState.isPersona || window._brainCompanionState.avatar)) {
        updateFromState(window._brainCompanionState);
      } else if (window._brainDollSnapshot) {
        syncDollIdle(window._brainDollSnapshot);
      }
    },
    getAvatarUrl: function getAvatarUrl(profileId) {
      const id = profileId || window._brainCompanionState?.profileId || '';
      return window._brainProfileAvatars[id] || (window._brainCompanionState?.profileId === id ? window._brainCompanionState?.avatar : null) || null;
    },
  };
})();
