// apps/yongyeon/src/renderers/web-play/ui/state.js
// Shared client state store, HTML escaping, fetch helper, and speech toast for Yongyeon Web Play.

import { t } from '../i18n.js';

export const GAME_SETTINGS_KEY = 'yongyeon_game_settings_v1';
export const DEFAULT_GAME_SETTINGS = {
  quality: 'balanced',
  shadows: true,
  particles: true,
  showFps: false,
  avatarPolicy: 'all_vrm',
};

export function getMsgStatusLabel(status) {
  if (!status) return t('msg.status.sent');
  const key = `msg.status.${status}`;
  const val = t(key);
  return val === key ? String(status) : val;
}

export const MSG_STATUS_LABELS = new Proxy(
  {},
  {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined;
      const key = `msg.status.${prop}`;
      const val = t(key);
      return val === key ? undefined : val;
    },
  }
);

export const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  return await res.json();
}

export function showSpeech(text) {
  const el = document.getElementById('aria-speech');
  if (!el || !text) return;
  el.textContent = text;
  el.hidden = false;
  clearTimeout(showSpeech._t);
  showSpeech._t = setTimeout(() => { el.hidden = true; }, 7500);
}

export function createAppState() {
  let gameSettings = { ...DEFAULT_GAME_SETTINGS };
  try {
    const parsed = JSON.parse(localStorage.getItem(GAME_SETTINGS_KEY) || 'null');
    if (parsed && typeof parsed === 'object') {
      gameSettings = { ...DEFAULT_GAME_SETTINGS, ...parsed };
    }
  } catch {}

  let storedBrainTheme = null;
  let storedLegacyTheme = null;
  try {
    storedBrainTheme = localStorage.getItem('brain_theme');
    storedLegacyTheme = localStorage.getItem('yongyeon-theme');
  } catch {}
  const isDarkTheme = storedBrainTheme
    ? (storedBrainTheme === 'dark' || storedBrainTheme === 'yin')
    : (storedLegacyTheme === 'night' || storedLegacyTheme === 'dark');
  const theme = isDarkTheme ? 'night' : 'light';
  document.documentElement.dataset.theme = isDarkTheme ? 'dark' : 'light';

  const state = {
    world: null,
    bridge: null,
    lastAppliedKey: '',
    briefData: null,
    setupData: null,
    routines: [],
    selectedZoneId: 'pond',
    composerMode: 'chat',
    activeShell: 'play',
    activeTab: 'play',
    lastSim: null,
    stage: null,
    stageInitPromise: null,
    preferredRenderer: '3d',
    activeCamPreset: 'walk',
    voiceReplyEnabled: localStorage.getItem('yongyeon_sanctuary_voice_enabled_v1') === 'true',
    sanctuaryVoice: localStorage.getItem('yongyeon_sanctuary_voice_v1') || 'browser:local',
    currentProximity: null,
    currentAvatarMeta: null,
    theme,
    agentVrmMap: {},
    agentPresetVrmMap: {},
    renderedAgentVrmIds: new Set(),
    pendingAgentVrmBotId: null,
    gameSettings,
    unifiedAgents: [],
    selectedChatTargetId: '',
    selectedBotThread: [],
    saveGameSettings() {
      try { localStorage.setItem(GAME_SETTINGS_KEY, JSON.stringify(state.gameSettings)); } catch {}
    },
  };

  return state;
}
