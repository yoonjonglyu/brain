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

  let voiceEnabled = localStorage.getItem('brain_voice_enabled') === 'true';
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
  const userInputEl = document.getElementById('user-input');

  function syncVoiceButton() {
    if (!btnVoiceToggle) return;
    btnVoiceToggle.classList.toggle('active', voiceEnabled);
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

  function speakResponse(rawText) {
    if (!voiceEnabled || !('speechSynthesis' in window)) return;
    const clean = stripTextForSpeech(rawText);
    if (!clean) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = /[가-힣]/.test(clean) ? 'ko-KR' : 'en-US';
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch (_) {}
  }

  function updateFromState(state) {
    if (!state || typeof state !== 'object') return;
    window._brainCompanionState = state;
    if (state.profileId && state.avatar) {
      window._brainProfileAvatars[state.profileId] = state.avatar;
    }

    if (!stripEl) return;
    const showStrip = Boolean(state.isPersona || state.avatar || (typeof state.affinity === 'number' && state.affinity > 0));
    stripEl.style.display = showStrip ? 'flex' : 'none';
    if (!showStrip) return;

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

    if (nameEl) nameEl.textContent = state.name || state.profileId || 'Companion';

    if (moodBadgeEl) {
      moodBadgeEl.className = `mood-pill ${meta.cls}`;
      moodBadgeEl.textContent = `${meta.icon} ${meta.label}`;
    }

    const aff = Math.max(0, Math.min(100, Number(state.affinity || 0)));
    const lvl = state.tier?.level || 1;
    const title = state.tier?.title || 'Distant Acquaintance';
    if (tierTextEl) tierTextEl.textContent = `Lv.${lvl} ${title} · ${aff}/100`;
    if (affinityFillEl) affinityFillEl.style.width = `${aff}%`;

    if (sceneTextEl) {
      const scene = String(state.currentScene || '').trim();
      sceneTextEl.textContent = scene ? `📍 ${scene}` : '';
      sceneTextEl.style.display = scene ? 'inline-flex' : 'none';
    }
  }

  if (btnVoiceToggle) {
    syncVoiceButton();
    btnVoiceToggle.addEventListener('click', () => {
      voiceEnabled = !voiceEnabled;
      localStorage.setItem('brain_voice_enabled', String(voiceEnabled));
      syncVoiceButton();
      if (!voiceEnabled && 'speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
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

  function resolveDollStickerUrl(stateKey) {
    const manifest = window._brainDollSnapshot?.stickerManifest;
    const entry = manifest?.stickers?.[stateKey] || manifest?.stickers?.idle;
    const base = String(manifest?.webBasePath || './stickers').replace(/\/+$/, '');
    const file = entry?.png || `${stateKey || 'idle'}.png`;
    return `${base}/${file}`;
  }

  function applyStickerAvatar(imgUrl, altText, isLive) {
    if (!avatarWrap) return;
    const img = document.createElement('img');
    img.src = window.withServerAuthToken ? window.withServerAuthToken(imgUrl) : imgUrl;
    img.alt = altText || 'Aria';
    img.className = isLive ? 'companion-avatar-img is-sticker is-live' : 'companion-avatar-img is-sticker';
    avatarWrap.replaceChildren(img);
  }

  function syncDollIdle(dollSnap) {
    if (!dollSnap || !dollSnap.mounted) return;
    window._brainDollSnapshot = dollSnap;
    const curState = window._brainCompanionState;
    if (curState && curState.isPersona) return;
    if (!stripEl) return;

    const chatEl = document.getElementById('chat-workspace');
    if (chatEl && chatEl.style.display === 'none') return;

    stripEl.style.display = 'flex';
    applyStickerAvatar(resolveDollStickerUrl('idle'), dollSnap.name || 'Aria', false);
    if (nameEl) nameEl.textContent = dollSnap.name || 'Aria';
    if (moodBadgeEl) {
      moodBadgeEl.className = 'mood-pill mood-calm';
      moodBadgeEl.textContent = `🐉 ${dollSnap.mood || '대기 중'}`;
    }
    if (tierTextEl) {
      const energyPct = Math.round(Number(dollSnap.energy ?? 0.85) * 100);
      tierTextEl.textContent = `Doll · Energy ${energyPct}% · ${dollSnap.interactionDensity || 'expressive'}`;
    }
    if (affinityFillEl) {
      affinityFillEl.style.width = `${Math.round(Number(dollSnap.energy ?? 0.85) * 100)}%`;
    }
  }

  function updateFromActivity(activity) {
    if (!activity || !activity.state) return;
    const activeSessionId = window.BrainStore?.getState?.().currentSessionId;
    if (activity.sessionId && activeSessionId && activity.sessionId !== activeSessionId && activity.sessionId.startsWith('telegram:')) {
      // Still reflect Gateway background companion activity softly if user is watching dashboard
    }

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
    applyStickerAvatar(avatarSrc, window._brainDollSnapshot?.name || 'Aria', true);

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
    syncVoiceButton,
    getAvatarUrl: function getAvatarUrl(profileId) {
      const id = profileId || window._brainCompanionState?.profileId || '';
      return window._brainProfileAvatars[id] || (window._brainCompanionState?.profileId === id ? window._brainCompanionState?.avatar : null) || null;
    },
  };
})();
