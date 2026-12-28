// apps/yongyeon/src/renderers/web-play/app.js
// Claude Duet-inspired 3-tab controller uniting the Proactive Feed, 3D Ink-Wash Sansa Stage, and Make/World-Model Lab.

import { createCanvasStage } from './canvas-stage.js';
import { createSanctuarySoundscape } from './soundscape.js';
import { createLipSyncController } from './lipsync-engine.js';
import { resolveVoiceParams, isVoiceAvailable } from './voice-preferences.js';
import { AGENT_ARCHETYPES, resolveAgentArchetype } from './agent-avatars.js';
import { t, getLang, applyI18n, toggleLang } from './i18n.js';
import { createModsPanelController } from './mods-panel.js';
import { createModPlayHudController, retainModOverlay } from './mod-play-hud.js';
import { createCoopGameHudController } from './coop-game-hud.js';

const soundscape = createSanctuarySoundscape();
const modsPanel = createModsPanelController({ getLang, onRegistryChange: () => modPlayHud.refresh() });
const coopGameHud = createCoopGameHudController({
  getLang,
  onBeaconPulse: (beaconId) => {
    stage?.pulseCoopBeacon?.(beaconId);
    soundscape.playChime?.('jade');
  },
  onJadeReward: (pts) => {
    soundscape.playChime?.('celebrate');
    showSpeech(`💎 협동 게임 보상 +${pts} 청옥!`);
  },
});
let lastEquippedAriaMod = false;
const modPlayHud = createModPlayHudController({
  getLang,
  onOverlayChange: (nextOverlay) => {
    if (world) {
      world = { ...world, modOverlay: nextOverlay };
      stage?.update?.(world);
      syncAgentVrmsToStage();
    }
  },
  onRewardToast: (rewards) => {
    const title = rewards?.[0]?.title?.ko || rewards?.[0]?.itemId || '모드 유물';
    showSpeech(`✨ 모드 보상 획득: ${title}`);
    soundscape.playChime?.('celebrate');
  },
  onAvatarEquip: (preset) => {
    if (preset?.archetype) {
      syncAgentVrmsToStage();
      showSpeech(`🤖 ${preset.archetype} 모드 아바타 적용: ${preset.name?.ko || preset.id}`);
    } else if (preset?.assetUrl) {
      lastEquippedAriaMod = true;
      stage?.loadCustomAvatar?.(preset.assetUrl, preset.format || 'glb');
      showSpeech(`👘 모드 아바타 착용: ${preset.name?.ko || preset.id}`);
    } else if (preset) {
      showSpeech(`👘 모드 아바타 프리셋 적용: ${preset.name?.ko || preset.id}`);
    } else {
      syncAgentVrmsToStage();
      if (lastEquippedAriaMod) {
        lastEquippedAriaMod = false;
        stage?.resetDefaultAvatar?.();
        showSpeech('👘 기본 아리아 아바타로 복귀했습니다.');
      } else {
        showSpeech('🤖 모드 아바타 선택을 해제했습니다.');
      }
    }
    soundscape.playChime?.('jade');
  },
});
const sanctuaryLipSync = createLipSyncController({
  onWeights: (w) => {
    stage?.setAriaVisemes?.(w);
    stage?.setSpeechLevel?.(w.volume || 0);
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

let world = null;
let bridge = null;
let lastAppliedKey = '';
let briefData = null;
let setupData = null;
let routines = [];
let selectedZoneId = 'pond';
let composerMode = 'chat';
let activeTab = 'sanctuary';
let lastSim = null;
let stage = null;
let stageInitPromise = null;
let preferredRenderer = '3d';
let activeCamPreset = 'walk';
let voiceReplyEnabled = localStorage.getItem('yongyeon_sanctuary_voice_enabled_v1') === 'true';
let sanctuaryVoice = localStorage.getItem('yongyeon_sanctuary_voice_v1') || 'browser:local';
let currentProximity = null;
let currentAvatarMeta = null;
let theme = localStorage.getItem('yongyeon-theme') === 'night' ? 'night' : 'light';

document.documentElement.dataset.theme = theme;

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  return await res.json();
}

function showSpeech(text) {
  const el = document.getElementById('aria-speech');
  if (!el || !text) return;
  el.textContent = text;
  el.hidden = false;
  clearTimeout(showSpeech._t);
  showSpeech._t = setTimeout(() => { el.hidden = true; }, 7500);
}

async function speakLocalIfEnabled(text, { test = false } = {}) {
  if (!text) return;
  const status = document.getElementById('sanctuary-voice-status');
  const muted = !test && !voiceReplyEnabled;
  if (status && !muted) status.textContent = 'TTS…';
  const result = await sanctuaryLipSync.speak(text, { muted, lang: getLang(), ...resolveVoiceParams(sanctuaryVoice) });
  if (status && !muted && result.provider !== 'cancelled') {
    status.textContent = result.ok ? result.provider : 'TTS unavailable';
  }
}

function syncSanctuaryVoiceUi() {
  for (const id of ['btn-voice', 'btn-stage-voice', 'btn-booth-voice']) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.textContent = voiceReplyEnabled ? '🔊' : '🔇';
    el.classList.toggle('active', voiceReplyEnabled);
    el.setAttribute('aria-pressed', String(voiceReplyEnabled));
  }
}
function toggleSanctuaryVoice() {
  voiceReplyEnabled = !voiceReplyEnabled;
  localStorage.setItem('yongyeon_sanctuary_voice_enabled_v1', String(voiceReplyEnabled));
  if (voiceReplyEnabled) void sanctuaryLipSync.unlockAudio();
  else sanctuaryLipSync.stop();
  syncSanctuaryVoiceUi();
}
syncSanctuaryVoiceUi();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sanctuaryLipSync.stop();
});
const sanctuaryVoiceSelect = document.getElementById('sanctuary-voice-select');
if (sanctuaryVoiceSelect) {
  if (![...sanctuaryVoiceSelect.options].some(o => o.value === sanctuaryVoice)) sanctuaryVoice = 'browser:local';
  sanctuaryVoiceSelect.value = sanctuaryVoice;
  sanctuaryVoiceSelect.addEventListener('change', () => {
    sanctuaryLipSync.stop();
    sanctuaryVoice = sanctuaryVoiceSelect.value;
    localStorage.setItem('yongyeon_sanctuary_voice_v1', sanctuaryVoice);
    void sanctuaryLipSync.unlockAudio();
  });
  api('/api/voice/status').then(result => {
    const providers = result?.tts?.providers || result?.providers || {};
    for (const option of sanctuaryVoiceSelect.options) {
      option.disabled = option.value !== sanctuaryVoice && !isVoiceAvailable(option.value, providers);
    }
  }).catch(() => {});
}
document.getElementById('btn-stage-voice')?.addEventListener('click', toggleSanctuaryVoice);
document.getElementById('btn-stage-voice-test')?.addEventListener('click', () => {
  void sanctuaryLipSync.unlockAudio();
  void speakLocalIfEnabled(getLang() === 'en' ? 'Hello. This is a voice test.' : '안녕하세요. 목소리 테스트입니다.', { test: true });
});

function replaceWorldCanvas() {
  const prev = document.getElementById('world-canvas');
  if (!prev) return null;
  const fresh = document.createElement('canvas');
  fresh.id = 'world-canvas';
  fresh.width = 1000;
  fresh.height = 640;
  prev.replaceWith(fresh);
  return fresh;
}

function switchTab(tabId) {
  activeTab = tabId;
  document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tabId}`));
  if (tabId === 'sanctuary') {
    ensureStageInitialized().then(() => {
      requestAnimationFrame(() => {
        stage?.resize();
        stage?.update(world);
      });
    });
  } else if (tabId === 'live') {
    const iframe = document.getElementById('live-studio-iframe');
    if (iframe && iframe.getAttribute('src') === 'about:blank' && iframe.dataset.src) {
      iframe.setAttribute('src', iframe.dataset.src);
    }
  } else if (tabId === 'mods') {
    modsPanel.init();
    modsPanel.refresh().catch(() => {});
  }
  if (tabId !== 'live') {
    const iframe = document.getElementById('live-studio-iframe');
    if (iframe && iframe.getAttribute('src') !== 'about:blank') iframe.setAttribute('src', 'about:blank');
  }
}

async function ensureStageInitialized() {
  if (stage && stage.mode === preferredRenderer) return stage;
  if (stageInitPromise) return stageInitPromise;

  stageInitPromise = (async () => {
    if (stage) {
      stage.destroy();
      stage = null;
    }
    const handleClick = async (zoneId) => {
      selectedZoneId = zoneId;
      const res = await api('/api/world/act', {
        method: 'POST',
        body: JSON.stringify({ type: 'move', actorId: 'aria', toZoneId: zoneId, direct: true }),
      });
      if (res.ok) {
        applyWorld(res.world);
        const z = world.zones.find((x) => x.id === zoneId);
        showSpeech(`'${z?.name || zoneId}'(으)로 이동했어요!`);
      }
    };
    const handleHover = (zoneId) => {
      const lbl = document.getElementById('hover-label');
      if (!zoneId || !world) {
        lbl.hidden = true;
        return;
      }
      const z = world.zones.find((x) => x.id === zoneId);
      lbl.textContent = z ? `${z.name} (${z.trustTier})` : zoneId;
      lbl.hidden = false;
    };
    const handleWalkZoneChange = (zoneId) => {
      const locEl = document.getElementById('walk-location');
      if (!locEl || !zoneId) return;
      const z = world?.zones?.find((x) => x.id === zoneId);
      locEl.textContent = z ? `산책 위치: ${z.name} (${z.trustTier})` : `산책 위치: ${zoneId}`;
    };
    const handleProximityPrompt = (prox) => {
      currentProximity = prox;
      const btn = document.getElementById('proximity-prompt');
      if (!btn) return;
      if (!prox) {
        btn.hidden = true;
        return;
      }
      btn.textContent = prox.label;
      btn.hidden = false;
    };

    if (preferredRenderer === '3d') {
      try {
        const probe = document.createElement('canvas');
        const gl = probe.getContext('webgl2') || probe.getContext('webgl') || probe.getContext('experimental-webgl');
        if (!gl) {
          throw new Error('WEBGL_UNAVAILABLE');
        }
        const mod = await import('./stage-3d.js');
        const canvas3d = replaceWorldCanvas();
        stage = await mod.createStage3D(canvas3d, {
          onZoneClick: handleClick,
          onZoneHover: handleHover,
          onWalkZoneChange: handleWalkZoneChange,
          onProximityPrompt: handleProximityPrompt,
          onAriaApproach: () => {
            const aria = world?.entities?.find((e) => e.id === 'aria');
            const zone = world?.zones?.find((z) => z.id === aria?.zoneId);
            stage?.playMotionClip?.('emote_greeting_bow', { once: true });
            soundscape.playChime('greet');
            showSpeech(`어서 오세요. 지금 '${zone?.name || '연못'}'에 머물고 있어요.`);
          },
          onFootstep: () => soundscape.playFootstep(),
          onBellRing: () => soundscape.playBell(),
          theme,
        });
      } catch (err) {
        const reason = err?.message || String(err);
        console.warn('[Yongyeon] 3D Three.js stage unavailable, falling back to 2D ink-wash canvas:', reason);
        const handleBotClick2D = async (bot) => {
          if (!bot?.id) return;
          stage?.triggerCollabBeam?.('aria', bot.id, bot.state?.accentColor || '#f59e0b', '대화');
          const res = await api('/api/world/hideout/chat', {
            method: 'POST',
            body: JSON.stringify({ botId: bot.id, message: '지금 어떤 작업을 진행 중인가요?' }),
          });
          if (res?.ok) {
            applyWorld(res.world);
            soundscape.playChime('greet');
            showSpeech(res.reply);
          }
        };
        const canvas2d = replaceWorldCanvas();
        stage = createCanvasStage(canvas2d, {
          onZoneClick: handleClick,
          onOrbClick: collectOrb,
          onBotClick: handleBotClick2D,
          onZoneHover: handleHover,
          theme,
        });
        preferredRenderer = '2d';
        if (reason === 'WEBGL_UNAVAILABLE') {
          showSpeech('이 브라우저에서는 WebGL이 비활성화되어 오피스 뷰로 표시됩니다.');
        } else {
          showSpeech(`신사 뷰를 불러오지 못해 오피스 뷰로 전환했습니다. (${reason.slice(0, 90)})`);
        }
      }
    } else {
      const handleBotClick2D = async (bot) => {
        if (!bot?.id) return;
        stage?.triggerCollabBeam?.('aria', bot.id, bot.state?.accentColor || '#f59e0b', '대화');
        const res = await api('/api/world/hideout/chat', {
          method: 'POST',
          body: JSON.stringify({ botId: bot.id, message: '지금 어떤 작업을 진행 중인가요?' }),
        });
        if (res?.ok) {
          applyWorld(res.world);
          soundscape.playChime('greet');
          showSpeech(res.reply);
        }
      };
      const canvas2d = replaceWorldCanvas();
      stage = createCanvasStage(canvas2d, {
        onZoneClick: handleClick,
        onOrbClick: collectOrb,
        onBotClick: handleBotClick2D,
        onZoneHover: handleHover,
        theme,
      });
    }

    document.getElementById('stage-mode-badge').textContent = stage.mode === '3d' ? t('stage.viewSanctuary') : t('stage.viewOffice');
    document.getElementById('btn-toggle-render').textContent = stage.mode === '3d' ? t('stage.viewOffice') : t('stage.viewSanctuary');
    stage.setCameraPreset(activeCamPreset);
    updateCameraHud();
    if (world) stage.update(world);
    if (stage.mode === '3d') {
      applyGameSettingsToStage();
    }
    return stage;
  })();

  try {
    return await stageInitPromise;
  } finally {
    stageInitPromise = null;
  }
}

let agentVrmMap = {};
let agentPresetVrmMap = {};
let renderedAgentVrmIds = new Set();
let pendingAgentVrmBotId = null;

const GAME_SETTINGS_KEY = 'yongyeon_game_settings_v1';
const DEFAULT_GAME_SETTINGS = {
  quality: 'balanced',
  shadows: true,
  particles: true,
  showFps: false,
  avatarPolicy: 'all_vrm',
};
let gameSettings = (() => {
  try {
    const parsed = JSON.parse(localStorage.getItem(GAME_SETTINGS_KEY) || 'null');
    if (parsed && typeof parsed === 'object') return { ...DEFAULT_GAME_SETTINGS, ...parsed };
  } catch {}
  return { ...DEFAULT_GAME_SETTINGS };
})();
let fpsTimerId = null;

function saveGameSettings() {
  try { localStorage.setItem(GAME_SETTINGS_KEY, JSON.stringify(gameSettings)); } catch {}
}

function getModAgentAvatarOverrides() {
  const map = {};
  for (const av of world?.modOverlay?.avatars || []) {
    if (!av?.archetype || !av?.assetUrl) continue;
    if (!map[av.archetype] || av.equipped) {
      map[av.archetype] = { url: av.assetUrl, format: av.format || 'vrm', source: 'mod', modId: av.modId, presetId: av.id };
    }
  }
  return map;
}

function syncAgentVrmsToStage() {
  if (stage?.mode !== '3d') return;
  try {
    const savedAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {};
    for (const [botId, av] of Object.entries(savedAv)) {
      if (av?.presetId) stage.setAgentPreset?.(botId, av.presetId);
    }
  } catch {}
  const nextIds = new Set();
  if (gameSettings.avatarPolicy === 'all_vrm' && typeof stage.loadAgentAvatar === 'function') {
    const modOverrides = getModAgentAvatarOverrides();
    let savedAv = {};
    try { savedAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}
    for (const bot of (world?.entities || []).filter((e) => e.kind === 'agent_bot')) {
      const archetype = resolveAgentArchetype(bot, savedAv[bot.id]?.presetId);
      const meta = agentVrmMap[bot.id] || modOverrides[archetype?.id] || agentPresetVrmMap[archetype?.id];
      if (!meta?.url) continue;
      nextIds.add(bot.id);
      stage.loadAgentAvatar(bot.id, meta.url, meta.format || 'vrm').catch(() => {});
    }
  }
  for (const botId of renderedAgentVrmIds) {
    if (!nextIds.has(botId)) stage.resetAgentAvatar?.(botId);
  }
  renderedAgentVrmIds = nextIds;
}

function applyGameSettingsToStage() {
  const fpsPill = document.getElementById('fps-hud-pill');
  if (fpsTimerId) {
    clearInterval(fpsTimerId);
    fpsTimerId = null;
  }
  if (fpsPill) {
    fpsPill.hidden = !(gameSettings.showFps && stage?.mode === '3d');
  }
  if (stage?.mode !== '3d') return;
  stage.applyGraphicsSettings?.({
    quality: gameSettings.quality,
    shadows: gameSettings.shadows,
    particles: gameSettings.particles,
  });
  if (gameSettings.avatarPolicy === 'chibi_only') {
    stage.resetDefaultAvatar?.();
  } else if (currentAvatarMeta?.url) {
    applyAvatarToStage(currentAvatarMeta).catch(() => {});
  }
  syncAgentVrmsToStage();
  if (gameSettings.showFps && fpsPill) {
    const tickFps = () => {
      const st = stage?.getRenderStats?.();
      if (st) fpsPill.textContent = `${st.fps} FPS · ${st.calls} draws`;
    };
    tickFps();
    fpsTimerId = setInterval(tickFps, 500);
  }
}

function updateCameraHud() {
  const hint = document.getElementById('stage-hint');
  const loc = document.getElementById('walk-location');
  const pad = document.getElementById('mobile-walk-pad');
  const camPills = document.getElementById('cam-pills');
  const officeBar = document.getElementById('office-2d-bar');
  const officePopover = document.getElementById('office-2d-popover');
  const stageContainer = document.getElementById('stage-container');
  const sanctuaryGrid = document.getElementById('sanctuary-grid');
  const stageChatInput = document.getElementById('stage-chat-input');
  const walkToAriaBtn = document.getElementById('btn-walk-to-aria');
  const mirrorBtn = document.getElementById('btn-mirror-mode');
  const broadcastBtn = document.getElementById('btn-inworld-broadcast');
  const modeBadge = document.getElementById('stage-mode-badge');
  const toggleBtn = document.getElementById('btn-toggle-render');
  const is3d = stage?.mode === '3d' || preferredRenderer === '3d';
  const isWalk = is3d && activeCamPreset === 'walk';
  if (stageContainer) stageContainer.dataset.stageMode = is3d ? '3d' : '2d';
  if (sanctuaryGrid) sanctuaryGrid.dataset.stageMode = is3d ? '3d' : '2d';
  if (modeBadge) modeBadge.textContent = is3d ? t('stage.viewSanctuary') : t('stage.viewOffice');
  if (toggleBtn) toggleBtn.textContent = is3d ? t('stage.viewOffice') : t('stage.viewSanctuary');
  if (loc) loc.hidden = !isWalk;
  if (pad) pad.classList.toggle('pad-hidden', !isWalk);
  if (camPills) camPills.hidden = !is3d;
  if (officeBar) officeBar.hidden = is3d;
  if (walkToAriaBtn) walkToAriaBtn.hidden = !is3d;
  if (mirrorBtn) mirrorBtn.hidden = !is3d;
  if (broadcastBtn) broadcastBtn.hidden = !is3d;
  if (is3d && officePopover) officePopover.hidden = true;
  if (stageChatInput) {
    stageChatInput.placeholder = is3d
      ? t('stage.chatPlaceholderSanctuary')
      : t('stage.chatPlaceholderOffice');
  }
  if (hint) {
    hint.textContent = !is3d
      ? t('stage.hintOffice')
      : isWalk
        ? t('stage.hintWalk')
        : t('stage.hintOrbit');
  }
}

function applyWorld(nextWorld, nextBridge, { force = false } = {}) {
  if (!nextWorld) return;
  const previousOverlay = world?.modOverlay;
  nextWorld = retainModOverlay(nextWorld, world);
  const overlayChanged = nextWorld.modOverlay !== previousOverlay;
  if (nextBridge) bridge = nextBridge;
  const nextKey = `${nextWorld.clock?.tickSeq ?? -1}|${bridge?.mode || ''}|${bridge?.lastSyncedAt || ''}|${(nextWorld.entities || []).length}|${(nextWorld.pendingApprovals || []).length}`;
  if (!force && nextKey === lastAppliedKey && !overlayChanged) {
    world = nextWorld;
    return;
  }
  lastAppliedKey = nextKey;
  world = nextWorld;
  const aria = world.entities.find((e) => e.id === 'aria');
  if (aria) {
    selectedZoneId = aria.zoneId;
    const expr = aria.state?.expression || 'idle';
    document.getElementById('brand-avatar').src = `/api/assets/aria/${expr}.png`;
    document.getElementById('brief-aria-img').src = `/api/assets/aria/${expr}.png`;
  }

  renderTopHud();
  renderOnboardingCard();
  renderFeed();
  renderSanctuaryDock();
  renderDollSoulPanel();
  renderSpiritsRail();
  renderDollMemoryCard();
  renderEventsAndObs();
  if (overlayChanged) modPlayHud.applyOverlay(world.modOverlay);
  stage?.update(world);
  syncAgentVrmsToStage();
}

function renderTopHud() {
  if (!world) return;
  const mode = bridge?.mode || 'standalone';
  const pb = document.getElementById('pill-bridge');
  pb.className = `pill ${mode === 'brain-api' ? 'live' : mode === 'local-db-mirror' ? 'mirror' : ''}`;
  pb.textContent = mode === 'brain-api' ? 'Brain API' : mode === 'local-db-mirror' ? '로컬 DB 미러' : '독립 성역';

  const pendingCount = (world.pendingApprovals || []).filter((g) => g.status === 'needs_input').length;
  const badge = document.getElementById('badge-pending');
  badge.textContent = String(pendingCount);
  badge.hidden = pendingCount === 0;

  const orbScore = document.getElementById('orb-hunt-score');
  if (orbScore) {
    const mg = world.miniGame;
    if (mg?.kind === 'orb_hunt' && (mg.active || mg.score > 0)) {
      orbScore.textContent = `${mg.score}/${mg.total}`;
      orbScore.hidden = false;
    } else {
      orbScore.hidden = true;
    }
  }
  soundscape.setWeather?.(world.atmosphere?.weather);

  const atmoMapKo = { clear: '맑음', mist: '물안개', rain: '비', dusk: '황혼', night: '밤빛', dawn: '새벽', day: '낮', moonlit: '달빛' };
  const weatherRaw = String(world.atmosphere?.weather || 'clear');
  const lightRaw = String(world.atmosphere?.lighting || 'day');
  const isEn = getLang() === 'en';
  const weatherLabel = isEn ? weatherRaw : (atmoMapKo[weatherRaw] || weatherRaw);
  const lightLabel = isEn ? lightRaw : (atmoMapKo[lightRaw] || lightRaw);
  document.getElementById('stage-tick-badge').textContent = `${weatherLabel} · ${lightLabel}`;
  document.getElementById('stage-weather-badge').textContent = weatherRaw;
  document.getElementById('btn-theme').textContent = theme === 'night' ? '☀️' : '🌙';
}

function renderBrief() {
  if (!briefData) return;
  document.getElementById('brief-greeting').textContent = briefData.greeting;
  document.getElementById('brief-headline').textContent = briefData.headline;
  document.getElementById('brief-eyebrow').textContent = `${t('feed.eyebrow')} · ${briefData.stats.lighting} / ${briefData.stats.weather}`;

  const metrics = document.getElementById('brief-metrics');
  metrics.innerHTML = [
    `에너지 ${briefData.stats.energy}%`,
    `연못 맑기 ${briefData.stats.clarity}%`,
    `정령 ${briefData.stats.spiritsCount}`,
    `유물 ${briefData.stats.relicsCount}`,
    `방문객 ${briefData.stats.visitorsCount}`,
  ].map((t) => `<span class="metric-chip">${escapeHtml(t)}</span>`).join('');

  const pri = document.getElementById('brief-priorities');
  pri.innerHTML = '';
  for (const p of briefData.priorities || []) {
    const btn = document.createElement('button');
    btn.className = `btn btn-sm ${p.level === 'needs_input' ? 'btn-amber' : ''}`;
    btn.textContent = p.label;
    btn.onclick = async () => {
      if (p.actionType === 'routine') await runRoutine(p.target);
      else if (p.actionType === 'act') {
        const res = await api('/api/world/act', { method: 'POST', body: JSON.stringify(p.payload) });
        if (res.ok) { applyWorld(res.world); refreshBrief(); }
      } else if (p.actionType === 'open_tab') switchTab(p.target);
    };
    pri.appendChild(btn);
  }
  const jumpBtn = document.createElement('button');
  jumpBtn.className = 'btn btn-sm btn-primary';
  jumpBtn.textContent = '용연에서 Aria 만나기 →';
  jumpBtn.onclick = async () => {
    switchTab('sanctuary');
    await ensureStageInitialized();
    activeCamPreset = 'walk';
    document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
    stage?.walkToAria?.();
    updateCameraHud();
  };
  pri.appendChild(jumpBtn);

  renderSetupCard();
  renderOnboardingCard();
}

function renderOnboardingCard() {
  const card = document.getElementById('onboarding-card');
  const list = document.getElementById('onboarding-steps');
  if (!card || !list) return;
  if (localStorage.getItem('yongyeon_onboarding_dismissed') === '1') {
    card.hidden = true;
    return;
  }
  card.hidden = false;

  const mode = bridge?.mode || setupData?.bridgeMode || 'standalone';
  const brainDone = mode !== 'standalone';
  const crewCount = (world?.entities || []).filter((e) => e.id !== 'aria' && (e.kind === 'bot' || e.kind === 'peer_bot' || e.kind === 'visitor')).length;
  const crewDone = crewCount > 0;
  const avatarDone = Boolean(currentAvatarMeta?.url);

  const steps = [
    {
      done: brainDone,
      title: t('onboard.stepBrain'),
      meta: mode === 'brain-api' ? 'Brain API' : mode === 'local-db-mirror' ? 'Local DB Mirror' : 'Standalone',
      btnLabel: t('onboard.syncBtn'),
      onClick: async () => {
        const res = await api('/api/world/sync', { method: 'POST' });
        if (res?.ok) {
          applyWorld(res.world, res.bridge);
          await refreshBrief();
          showSpeech(`동기화 완료 (${res.sync?.mode || mode})`);
        }
      },
    },
    {
      done: crewDone,
      title: t('onboard.stepCrew'),
      meta: crewDone ? `${crewCount}` : '0',
      btnLabel: crewDone ? t('onboard.officeBtn') : t('onboard.seedBtn'),
      onClick: async () => {
        if (!crewDone) {
          const res = await api('/api/world/hideout/seed', { method: 'POST', body: '{}' });
          if (res?.ok) {
            applyWorld(res.world);
            soundscape.playChime('greet');
            showSpeech(`아지트 팀 ${res.bots?.length || 0}명이 각 구역에 자리했어요!`);
          }
        } else {
          preferredRenderer = '2d';
          switchTab('sanctuary');
          await ensureStageInitialized();
        }
      },
    },
    {
      done: avatarDone,
      title: t('onboard.stepStudio'),
      meta: avatarDone ? (currentAvatarMeta.format || 'vrm').toUpperCase() : 'Aria',
      btnLabel: t('onboard.liveBtn'),
      onClick: () => switchTab('live'),
    },
  ];

  list.innerHTML = '';
  for (const s of steps) {
    const row = document.createElement('div');
    row.className = `onboard-step${s.done ? ' done' : ''}`;
    row.innerHTML = `<div class="onboard-step-info"><strong>${s.done ? '✓ ' : '○ '}${escapeHtml(s.title)}</strong><span>${escapeHtml(s.meta)}</span></div>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm';
    btn.textContent = s.btnLabel;
    btn.addEventListener('click', s.onClick);
    row.appendChild(btn);
    list.appendChild(row);
  }
}

function renderSetupCard() {
  const s = setupData || briefData?.alreadyKnowsSetup;
  if (!s) return;
  const mb = document.getElementById('setup-mode-badge');
  mb.textContent = s.bridgeMode || s.mode || 'standalone';
  mb.className = `status-badge ${mb.textContent === 'standalone' ? 'badge-needs-input' : 'badge-ready'}`;

  const gw = s.gateway || {};
  const modelName = s.defaultModel || s.models?.defaultModel || '미연결';
  const stageText = s.stages?.planner || s.models?.stages?.planner || '-';
  const items = [
    ['게이트웨이 버전', gw.version || s.gatewayVersion ? `v${gw.version || s.gatewayVersion} (${gw.commit || s.gatewayCommit || ''})` : '미감지'],
    ['Telegram 연결', gw.telegram || s.telegramConnected ? '연결됨' : '오프라인'],
    ['기본 모델', modelName],
    ['Planner 모델', stageText],
    ['Dolls DB 미러', s.dollsDbPresent ? '읽기 전용 연결됨' : '없음'],
    ['Tasks DB 미러', s.tasksDbPresent ? '읽기 전용 연결됨' : '없음'],
  ];
  document.getElementById('setup-grid').innerHTML = items
    .map(([k, v]) => `<div class="setup-item"><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></div>`)
    .join('');
}

function renderFeed() {
  if (!world) return;
  const stream = document.getElementById('feed-stream');
  stream.innerHTML = '';

  // Combine cards & messages sorted newest-first for proactive Duet feed
  const items = [];
  for (const c of world.feedCards || []) {
    items.push({ kind: 'card', seq: c.seq || 0, at: c.at, data: c });
  }
  for (const m of (world.recentMessages || []).slice(-16)) {
    items.push({ kind: 'msg', seq: m.seq || 0, at: m.at, data: m });
  }
  items.sort((a, b) => (b.seq - a.seq) || String(b.at).localeCompare(String(a.at)));

  if (items.length === 0) {
    stream.innerHTML = `
      <div class="feed-card aria-msg">
        <div class="feed-card-head">
          <span class="feed-card-title">Aria가 용연에서 깨어났어요</span>
          <span class="status-badge badge-ready">준비됨</span>
        </div>
        <p class="feed-card-body">아래 입력창에서 말을 걸거나, "만들기 · 예측" 탭에서 신사 루틴을 실행해 보세요.</p>
      </div>`;
    return;
  }

  for (const item of items) {
    if (item.kind === 'card') {
      const c = item.data;
      const div = document.createElement('div');
      const isPending = c.status === 'needs_input' && c.meta?.gateId;
      div.className = `feed-card ${isPending ? 'approval' : ''}`;
      const badgeClass =
        c.status === 'working' ? 'badge-working' :
        c.status === 'needs_input' ? 'badge-needs-input' :
        c.status === 'rejected' ? 'badge-rejected' : 'badge-ready';
      const badgeLabel =
        c.status === 'working' ? '진행 중' :
        c.status === 'needs_input' ? '확인 필요' :
        c.status === 'rejected' ? '거절됨' : '완료';

      div.innerHTML = `
        <div class="feed-card-head">
          <span class="feed-card-title">${escapeHtml(c.title)}</span>
          <span class="status-badge ${badgeClass}">${badgeLabel}</span>
        </div>
        <p class="feed-card-body">${escapeHtml(c.body)}</p>
        <div class="feed-card-meta">${escapeHtml(c.kind)} · #${c.seq || 0}</div>
      `;

      if (isPending) {
        const actions = document.createElement('div');
        actions.className = 'approval-actions';
        const btnOk = document.createElement('button');
        btnOk.className = 'btn btn-primary btn-sm';
        btnOk.textContent = '승인 (객청 차 대접)';
        btnOk.onclick = () => resolveGate(c.meta.gateId, 'approve');
        const btnNo = document.createElement('button');
        btnNo.className = 'btn btn-danger btn-sm';
        btnNo.textContent = '거절 (배웅)';
        btnNo.onclick = () => resolveGate(c.meta.gateId, 'reject');
        actions.append(btnOk, btnNo);
        div.appendChild(actions);
      }
      stream.appendChild(div);
    } else {
      const m = item.data;
      const div = document.createElement('div');
      div.className = `feed-card ${m.actorId === 'user' ? 'user-msg' : 'aria-msg'}`;
      div.innerHTML = `
        <div class="feed-card-meta">${escapeHtml(m.name)} · #${m.seq}</div>
        <p class="feed-card-body">${escapeHtml(m.text)}</p>
      `;
      stream.appendChild(div);
    }
  }
}

function renderSanctuaryDock() {
  if (!world) return;
  const zone = world.zones.find((z) => z.id === selectedZoneId) || world.zones[0];
  document.getElementById('zone-title').textContent = `${zone.name} (${zone.enName})`;
  document.getElementById('zone-desc').textContent = zone.description;
  document.getElementById('zone-trust').textContent = zone.trustTier;

  const container = document.getElementById('zone-objects');
  container.innerHTML = '';
  for (const obj of world.objects.filter((o) => o.zoneId === zone.id)) {
    const chip = document.createElement('div');
    chip.className = 'obj-chip';
    chip.innerHTML = `<strong>${escapeHtml(obj.title)}</strong>`;
    for (const verb of obj.affordances) {
      const b = document.createElement('button');
      b.className = 'btn btn-sm';
      b.textContent = verb;
      b.onclick = async () => {
        const note = document.getElementById('custom-note').value.trim();
        const res = await api('/api/world/act', {
          method: 'POST',
          body: JSON.stringify({
            type: 'interact',
            actorId: 'aria',
            objectId: obj.id,
            verb,
            autoMove: true,
            title: note || undefined,
            note: note || undefined,
          }),
        });
        if (res.ok) {
          applyWorld(res.world);
          if (res.delta?.effects?.[0]) showSpeech(res.delta.effects[0]);
          refreshBrief();
        }
      };
      chip.appendChild(b);
    }
    container.appendChild(chip);
  }
}

function renderDollSoulPanel() {
  const dp = world?.dollProfile || null;
  const badge = document.getElementById('doll-mount-badge');
  const arch = document.getElementById('doll-archetype');
  const drivesBox = document.getElementById('doll-drives');
  const metaRow = document.getElementById('doll-meta-row');
  const intentPill = document.getElementById('doll-intention-pill');
  if (!badge || !arch || !drivesBox || !metaRow || !intentPill) return;

  if (!dp) {
    badge.textContent = '독립 모드';
    badge.className = 'status-badge badge-needs-input';
    arch.textContent = 'Brain dolls.db 미연결 — 독립 청룡 페르소나';
    drivesBox.innerHTML = '';
    metaRow.innerHTML = '';
    intentPill.hidden = true;
    return;
  }

  badge.textContent = dp.mounted ? `장착 v${dp.version || 1}` : '해제됨';
  badge.className = `status-badge ${dp.mounted ? 'badge-ready' : 'badge-rejected'}`;
  arch.textContent = dp.archetype || 'Azure Dragon guardian spirit';

  const driveLabels = { curiosity: '호기심', care: '돌봄', craft: '장인', order: '질서' };
  drivesBox.innerHTML = (dp.drives || [])
    .map((d) => {
      const pct = Math.round((d.weight || 0) * 100);
      return `<div class="drive-row"><span>${escapeHtml(driveLabels[d.id] || d.id)}</span><div class="drive-bar"><i style="width:${pct}%"></i></div><span>${pct}%</span></div>`;
    })
    .join('');

  const runsMax = dp.autonomy?.maxDailyAutonomousRuns ? `/${dp.autonomy.maxDailyAutonomousRuns}` : '';
  const tokMax = dp.autonomy?.dailyTokenBudget ? `/${Math.round(dp.autonomy.dailyTokenBudget / 1000)}k` : '';
  metaRow.innerHTML = [
    `에너지 ${dp.state?.energy ?? 0}%`,
    `애착 ${dp.state?.attachment ?? 0}%`,
    `자율 ${dp.state?.dailyRunsUsed ?? 0}${runsMax}`,
    `토큰 ${Math.round((dp.state?.dailyTokensUsed ?? 0) / 1000)}k${tokMax}`,
  ].map((t) => `<span class="mini-chip">${escapeHtml(t)}</span>`).join('');

  const openIntent = (dp.intentions || []).find((i) => i.status === 'active' || i.status === 'blocked');
  if (openIntent) {
    intentPill.textContent = `[${openIntent.status === 'blocked' ? '확인 대기' : '진행'}] ${openIntent.focus}`;
    intentPill.hidden = false;
  } else {
    intentPill.hidden = true;
  }
}

function renderDollMemoryCard() {
  const bBox = document.getElementById('doll-beliefs-list');
  const jBox = document.getElementById('doll-journal-list');
  if (!bBox || !jBox) return;
  const dp = world?.dollProfile || null;
  if (!dp) {
    bBox.innerHTML = '<p class="panel-note">연결된 Brain dolls.db가 없습니다.</p>';
    jBox.innerHTML = '<p class="panel-note">최근 저널이 없습니다.</p>';
    return;
  }
  const beliefs = dp.beliefs || [];
  bBox.innerHTML = beliefs.length
    ? beliefs.map((b) => `<div class="memory-item"><strong>${escapeHtml(b.category)} · ${Math.round((b.confidence || 0) * 100)}%</strong><p>${escapeHtml(b.statement)}</p></div>`).join('')
    : '<p class="panel-note">등록된 신념이 없습니다.</p>';

  const journal = dp.recentJournal || [];
  jBox.innerHTML = journal.length
    ? journal.map((j) => `<div class="memory-item"><strong>${escapeHtml(j.driveId || j.kind)}</strong><p>${escapeHtml(j.summary)}</p></div>`).join('')
    : '<p class="panel-note">최근 저널이 없습니다.</p>';
}

function renderSpiritsRail() {
  if (!world) return;
  const aria = world.entities.find((e) => e.id === 'aria');
  const others = world.entities.filter((e) => e.id !== 'aria');
  document.getElementById('spirits-count-badge').textContent = `${others.length + 2} 존재`;
  const list = document.getElementById('spirits-list');
  list.innerHTML = '';

  const rosterRows = [
    { name: '나 (산책자)', zoneId: 'pond', badge: '접속 중', badgeClass: 'badge-ready', desc: '1인칭 디딤돌 탐방', canWalk: false },
    ...(aria ? [{
      name: aria.name || 'Aria (청룡)',
      zoneId: aria.zoneId,
      badge: aria.state?.mood || '평온함',
      badgeClass: aria.state?.expression === 'awaiting' ? 'badge-needs-input' : 'badge-working',
      desc: aria.state?.currentFocus || aria.state?.activity || '',
      canWalk: true,
      isAria: true,
    }] : []),
    ...others.map((e) => {
      const isPending = Boolean(e.state?.pendingApproval);
      const isBot = e.kind === 'agent_bot';
      const provTag = e.provenance === 'brain-profile' ? 'brain' : e.provenance === 'brain-session' ? 'live' : e.provenance === 'external-peer' ? 'peer' : 'local';
      return {
        id: e.id,
        name: e.name,
        zoneId: e.zoneId,
        badge: isBot
          ? `${e.state?.role || 'bot'} · ${provTag}`
          : isPending ? '승인 대기' : e.kind === 'spirit' ? e.state?.role || '작업 중' : '방문 중',
        badgeClass: isBot ? 'badge-ready' : isPending ? 'badge-needs-input' : e.kind === 'spirit' ? 'badge-working' : 'badge-ready',
        desc: isBot ? (e.state?.currentTask || e.state?.bio || '') : (e.state?.summary || e.state?.mood || ''),
        canWalk: true,
        isBot,
        rawEntity: e,
      };
    }),
  ];

  let customAgentAvatars = {};
  try { customAgentAvatars = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}

  for (const r of rosterRows) {
    const customAv = r.isBot && r.id ? customAgentAvatars[r.id] : null;
    const activeArchetype = r.isBot ? resolveAgentArchetype(r.rawEntity, customAv?.presetId) : null;
    const avatarPrefix = r.isBot
      ? `${customAv?.icon || activeArchetype?.icon || '🤖'} `
      : '';
    const archetypeLabel = activeArchetype ? (getLang() === 'en' ? activeArchetype.en : activeArchetype.ko) : '';
    const card = document.createElement('div');
    card.className = 'spirit-card';
    card.innerHTML = `
      <div class="spirit-card-head">
        <strong>${escapeHtml(avatarPrefix + r.name)}</strong>
        <span class="status-badge ${r.badgeClass}">${escapeHtml(r.badge)}</span>
      </div>
      <div class="feed-card-meta">구역: ${escapeHtml(r.zoneId)}${archetypeLabel ? ` · ${escapeHtml(archetypeLabel)}` : ''}${r.desc ? ` · ${escapeHtml(r.desc.slice(0, 42))}` : ''}</div>
    `;
    if (r.canWalk) {
      const rowActions = document.createElement('div');
      rowActions.className = 'avatar-actions';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'btn btn-sm btn-ghost roster-go-btn';
      go.textContent = '다가가기';
      go.onclick = async () => {
        await ensureStageInitialized();
        activeCamPreset = 'walk';
        document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
        if (r.isAria) stage?.walkToAria?.();
        else if (r.isBot && r.id) stage?.walkToEntity?.(r.id);
        else stage?.walkToZone?.(r.zoneId);
        updateCameraHud();
      };
      rowActions.appendChild(go);
      if (r.isBot && r.id) {
        const cust = document.createElement('button');
        cust.type = 'button';
        cust.className = 'btn btn-sm btn-ghost';
        cust.textContent = t('agent.customize');
        cust.onclick = () => {
          const curIdx = AGENT_ARCHETYPES.findIndex((p) => p.id === activeArchetype?.id);
          const next = AGENT_ARCHETYPES[(curIdx + 1) % AGENT_ARCHETYPES.length];
          customAgentAvatars[r.id] = { icon: next.icon, color: next.color, presetId: next.id };
          try { localStorage.setItem('yongyeon_agent_avatars_v1', JSON.stringify(customAgentAvatars)); } catch {}
          api('/api/world/metaverse', { method: 'POST', body: JSON.stringify({ agentAvatars: customAgentAvatars }) }).catch(() => {});
          stage?.setAgentPreset?.(r.id, next.id);
          renderSpiritsRail();
          stage?.update?.(world);
          soundscape.playChime('jade');
          const nextName = getLang() === 'en' ? next.en : next.ko;
          showSpeech(getLang() === 'en'
            ? `${next.icon} Switched ${r.name} to ${nextName}!`
            : `${next.icon} ${r.name} 아바타를 ${nextName} 아키타입으로 바꿨어요!`);
        };
        rowActions.appendChild(cust);

        const forgeBtn = document.createElement('button');
        forgeBtn.type = 'button';
        forgeBtn.className = 'btn btn-sm btn-ghost';
        forgeBtn.textContent = t('agent.presetVrm');
        forgeBtn.title = getLang() === 'en'
          ? 'Apply CC0 VRM preset for this archetype (cached or forged via Python + Pillow)'
          : '현재 아키타입의 CC0 VRM 프리셋을 생성·적용합니다 (Python + Pillow)';
        forgeBtn.onclick = async () => {
          const archId = activeArchetype?.id || 'claude';
          forgeBtn.disabled = true;
          try {
            const res = await api(`/api/world/agents/${encodeURIComponent(r.id)}/avatar/preset`, {
              method: 'POST',
              body: JSON.stringify({ archetype: archId }),
            });
            if (res?.ok && res.avatar?.url) {
              agentVrmMap[r.id] = res.avatar;
              syncAgentVrmsToStage();
              renderSpiritsRail();
              soundscape.playChime('celebrate');
              showSpeech(getLang() === 'en'
                ? `Applied CC0 VRM preset (${archId}) to ${r.name}!`
                : `${r.name}에게 ${archId} CC0 VRM 프리셋을 적용했어요!`);
            } else {
              showSpeech(res?.error || 'VRM 프리셋 생성에 실패했어요.');
            }
          } finally {
            forgeBtn.disabled = false;
          }
        };
        rowActions.appendChild(forgeBtn);

        const vrmBtn = document.createElement('button');
        vrmBtn.type = 'button';
        vrmBtn.className = 'btn btn-sm btn-ghost';
        vrmBtn.textContent = t('agent.uploadVrm');
        vrmBtn.title = getLang() === 'en' ? 'Upload custom .vrm / .glb 3D avatar' : '커스텀 .vrm / .glb 3D 아바타 업로드';
        vrmBtn.onclick = () => {
          pendingAgentVrmBotId = r.id;
          const inp = document.getElementById('agent-avatar-file-input');
          if (inp) {
            inp.value = '';
            inp.click();
          }
        };
        rowActions.appendChild(vrmBtn);

        if (agentVrmMap[r.id]?.url) {
          const resetVrmBtn = document.createElement('button');
          resetVrmBtn.type = 'button';
          resetVrmBtn.className = 'btn btn-sm btn-ghost';
          resetVrmBtn.textContent = t('agent.resetVrm');
          resetVrmBtn.onclick = async () => {
            const res = await api(`/api/world/agents/${encodeURIComponent(r.id)}/avatar`, { method: 'DELETE' });
            if (res?.ok) {
              delete agentVrmMap[r.id];
              syncAgentVrmsToStage();
              renderSpiritsRail();
              soundscape.playChime('jade');
              showSpeech(getLang() === 'en' ? `Restored built-in chibi avatar for ${r.name}.` : `${r.name}의 기본 3D 치비 아바타로 되돌렸어요.`);
            }
          };
          rowActions.appendChild(resetVrmBtn);
        }
      }
      if (r.isBot && r.id) {
        const talk = document.createElement('button');
        talk.type = 'button';
        talk.className = 'btn btn-sm roster-go-btn';
        talk.textContent = '말 걸기';
        talk.onclick = () => {
          setChatTarget(r.id);
          const inp = document.getElementById('stage-chat-input') || document.getElementById('composer-input');
          if (inp) {
            inp.focus();
            inp.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          }
          showSpeech(`@${r.name}에게 직접 대화 모드로 전환했어요.`);
        };
        rowActions.appendChild(talk);
      }
      card.appendChild(rowActions);
    }
    list.appendChild(card);
  }
  renderHideoutPanel();
}

function renderHideoutPanel() {
  if (!world) return;
  const bots = world.entities.filter((e) => e.kind === 'agent_bot');
  const countBadge = document.getElementById('hideout-count-badge');
  if (countBadge) countBadge.textContent = `${bots.length} 봇`;
  const questPill = document.getElementById('hideout-quest-pill');
  if (questPill) {
    const activeQuests = (world.quests || []).filter((q) => q.status !== 'done').length;
    questPill.textContent = `퀘스트 ${activeQuests}`;
  }
  const collabList = document.getElementById('hideout-collab-list');
  if (!collabList) return;
  if (selectedChatTargetId && selectedBotThread.length > 0) {
    collabList.innerHTML = selectedBotThread
      .slice(-8)
      .reverse()
      .map((m) => {
        const stLabel = MSG_STATUS_LABELS[m.status] || m.status || '발신';
        const corr = m.correlationId && m.direction === 'outbound_from_peer' ? ' · ↩' : '';
        return `
          <div class="collab-item">
            <div class="collab-head">
              <span>${escapeHtml(m.fromName || m.fromId)} → ${escapeHtml(m.toId === 'user' ? '나' : m.toId)}</span>
              <span class="mini-chip">${escapeHtml(stLabel)}${corr}</span>
            </div>
            <p>${escapeHtml(m.summary)}</p>
          </div>
        `;
      })
      .join('');
    return;
  }
  const logs = Array.isArray(world.collabLog) ? world.collabLog.slice(0, 6) : [];
  if (logs.length === 0) {
    collabList.innerHTML = '<div class="collab-empty">봇을 소환하고 광장 모임·협업을 시작해 보세요.</div>';
    return;
  }
  const nameOf = (id) => {
    if (id === 'user') return '나';
    if (id === 'all') return '전체';
    return world.entities.find((e) => e.id === id)?.name || id;
  };
  collabList.innerHTML = logs
    .map((c) => `
      <div class="collab-item">
        <div class="collab-head">
          <span>${escapeHtml(nameOf(c.fromId))} → ${escapeHtml(nameOf(c.toId))}</span>
          <span class="mini-chip">${escapeHtml(c.kind)}${c.worldLocal ? ' · local' : ''}</span>
        </div>
        <p>${escapeHtml(c.summary)}</p>
      </div>
    `)
    .join('');
}

function renderRoutines() {
  const list = document.getElementById('routine-list');
  list.innerHTML = '';
  for (const r of routines) {
    const card = document.createElement('div');
    card.className = 'routine-card';
    card.innerHTML = `
      <div>
        <h4>${escapeHtml(r.title)} ${r.requiresApproval ? '<span class="status-badge badge-needs-input">승인 포함</span>' : ''}</h4>
        <p>${escapeHtml(r.desc)}</p>
      </div>
    `;
    const btn = document.createElement('button');
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = '실행';
    btn.onclick = () => runRoutine(r.id);
    card.appendChild(btn);
    list.appendChild(card);
  }
}

function renderEventsAndObs() {
  if (!world) return;
  const list = document.getElementById('event-list');
  list.innerHTML = '';
  for (const ev of (world.recentEvents || []).slice(0, 18)) {
    const item = document.createElement('div');
    item.className = 'event-item';
    item.innerHTML = `<strong>#${ev.seq} [${escapeHtml(ev.actionType)}]</strong> ${escapeHtml(ev.summary)}`;
    list.appendChild(item);
  }
  const obsDetails = document.querySelector('.obs-details');
  if (obsDetails?.open) {
    fetchObservationDigest();
  }
}

function fetchObservationDigest() {
  api('/api/world/observation').then((d) => {
    if (!d?.ok) return;
    document.getElementById('obs-digest').textContent = d.digest;
    document.getElementById('obs-tokens').textContent = `~${d.approxTokens} tokens`;
  }).catch(() => {});
}

async function refreshBrief() {
  const res = await api('/api/world/brief').catch(() => null);
  if (res?.ok) {
    briefData = res.brief;
    setupData = res.setup;
    renderBrief();
  }
}

async function runRoutine(routineId) {
  const res = await api(`/api/world/routines/${encodeURIComponent(routineId)}/run`, { method: 'POST' });
  if (res?.ok) {
    applyWorld(res.world);
    await refreshBrief();
    if (res.card) showSpeech(res.card.title);
    switchTab('feed');
  }
}

async function resolveGate(gateId, decision) {
  const res = await api(`/api/world/approvals/${encodeURIComponent(gateId)}`, {
    method: 'POST',
    body: JSON.stringify({ decision }),
  });
  if (res?.ok) {
    applyWorld(res.world);
    await refreshBrief();
  }
}

async function runRollout(goalText) {
  const res = await api('/api/world/simulate', {
    method: 'POST',
    body: JSON.stringify({ goal: goalText || '다음 최적 행동 탐색' }),
  });
  if (!res?.ok) return;
  lastSim = res.simulation;
  const box = document.getElementById('sim-results');
  box.innerHTML = '';
  lastSim.evaluations.forEach((ev, idx) => {
    const energyPct = Math.max(0, Math.min(100, 50 + ev.energyDelta * 2.5));
    const clarityPct = Math.max(0, Math.min(100, 50 + ev.pondClarityDelta * 250));
    const confPct = typeof ev.confidence === 'number' ? Math.round(ev.confidence * 100) : null;
    const gateLabel =
      ev.gateDecision === 'execute' ? '자동 실행 가능' :
      ev.gateDecision === 'escalate' ? '검증 권장' :
      ev.gateDecision === 'hitl' ? '승인 필요' : null;
    const gateClass =
      ev.gateDecision === 'execute' ? 'badge-ready' :
      ev.gateDecision === 'escalate' ? 'badge-working' : 'badge-needs-input';
    const card = document.createElement('div');
    card.className = `sim-card ${idx === 0 ? 'best' : ''}`;
    card.innerHTML = `
      <div class="sim-card-head">
        <span>${idx === 0 ? '★ ' : ''}${escapeHtml(ev.label)}</span>
        <span class="status-badge ${ev.valid ? 'badge-ready' : 'badge-rejected'}">점수 ${ev.driveUtilityScore}</span>
      </div>
      <div>${escapeHtml(ev.predictedSummary)} · 리스크 ${ev.riskScore}${confPct !== null ? ` · 신뢰도 ${confPct}%` : ''}</div>
      ${gateLabel ? `<div><span class="status-badge ${gateClass}">${gateLabel}</span></div>` : ''}
      <div class="delta-bar-wrap">
        <span>에너지 변화 (${ev.energyDelta >= 0 ? '+' : ''}${ev.energyDelta})</span>
        <div class="delta-bar"><i style="width:${energyPct}%"></i></div>
        <span>연못 맑기 변화 (${ev.pondClarityDelta >= 0 ? '+' : ''}${ev.pondClarityDelta})</span>
        <div class="delta-bar"><i style="width:${clarityPct}%"></i></div>
      </div>
    `;
    const btn = document.createElement('button');
    btn.className = idx === 0 ? 'btn btn-primary btn-sm' : 'btn btn-sm';
    btn.textContent = '이 계획 실행 (Commit)';
    btn.disabled = !ev.traceId;
    btn.onclick = async () => {
      btn.disabled = true;
      const c = await api('/api/world/commit-plan', {
        method: 'POST',
        body: JSON.stringify({ traceId: ev.traceId }),
      });
      if (c.ok) {
        applyWorld(c.world);
        await refreshBrief();
        showSpeech(`계획 실행 완료 (예측 오차 ${c.errorCheck?.predictionError ?? 0})`);
      } else {
        if (c.world) applyWorld(c.world);
        showSpeech(c.error || "Plan is no longer executable. Simulate again.");
      }
    };
    card.appendChild(btn);
    box.appendChild(card);
  });
}

// Event Wiring
document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('.mode-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    composerMode = btn.dataset.mode;
    document.querySelectorAll('.mode-pill').forEach((b) => b.classList.toggle('active', b === btn));
    const input = document.getElementById('composer-input');
    input.placeholder =
      composerMode === 'sim' ? 'What-if 예측 목표를 입력해 보세요...' :
      composerMode === 'action' ? '예: 공방, 둥지, 연못, 관측대, 객청' :
      'Aria에게 말을 걸거나 성역 행동을 부탁해 보세요...';
  });
});

document.querySelectorAll('.cam-btn[data-cam]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeCamPreset = btn.dataset.cam;
    document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b === btn));
    stage?.setCameraPreset(activeCamPreset);
    updateCameraHud();
  });
});

document.getElementById('btn-toggle-render').addEventListener('click', async () => {
  preferredRenderer = preferredRenderer === '3d' ? '2d' : '3d';
  await ensureStageInitialized();
});

document.getElementById('btn-sound-toggle')?.addEventListener('click', (ev) => {
  const on = soundscape.toggle();
  const btn = ev.currentTarget;
  btn.textContent = on ? '🔊' : '🔇';
  btn.setAttribute('aria-pressed', String(on));
  showSpeech(on ? '신사 환경음과 효과음이 켜졌어요.' : '성역 사운드를 껐어요.');
});

document.getElementById('btn-theme').addEventListener('click', () => {
  theme = theme === 'night' ? 'light' : 'night';
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('yongyeon-theme', theme);
  stage?.setTheme(theme);
  renderTopHud();
});

document.getElementById('btn-sync').addEventListener('click', async () => {
  const res = await api('/api/world/sync', { method: 'POST' });
  if (res.ok) {
    applyWorld(res.world, res.bridge);
    await refreshBrief();
    showSpeech(`동기화 완료 (${res.sync.mode})`);
  }
});

document.getElementById('btn-brief-refresh').addEventListener('click', refreshBrief);
document.getElementById('btn-tick').addEventListener('click', async () => {
  const res = await api('/api/world/act', { method: 'POST', body: JSON.stringify({ type: 'tick' }) });
  if (res.ok) { applyWorld(res.world); refreshBrief(); }
});
document.getElementById('btn-spawn-spirit').addEventListener('click', async () => {
  const seq = (world?.clock?.tickSeq || 0) + 1;
  const res = await api('/api/world/act', {
    method: 'POST',
    body: JSON.stringify({
      type: 'spawn_spirit',
      spiritId: `spirit_demo_${seq}`,
      name: `연못 등불 정령 #${seq}`,
      role: 'task',
      zoneId: selectedZoneId === 'courtyard' ? 'pond' : selectedZoneId,
    }),
  });
  if (res.ok) applyWorld(res.world);
});
document.getElementById('btn-orb-hunt')?.addEventListener('click', async () => {
  const res = await api('/api/world/minigame/orb-hunt/start', { method: 'POST', body: '{}' });
  if (res?.ok) {
    applyWorld(res.world);
    soundscape.playChime('greet');
    showSpeech('✨ 여의주 빛 모으기 시작! 5개 구역의 빛을 모아보세요 ([E] 또는 2D 클릭).');
  }
});
document.getElementById('btn-invite-visitor').addEventListener('click', () => runRoutine('visitor_tea'));
document.getElementById('btn-run-sim').addEventListener('click', () => runRollout(document.getElementById('sim-goal').value));

async function triggerEmote(emote, text) {
  const res = await api('/api/world/emote', { method: 'POST', body: JSON.stringify({ emote, text }) });
  if (res?.ok) {
    applyWorld(res.world);
    const labelMap = { wave: '반갑게 손을 흔들어요!', focus: '청옥빛으로 마음을 모았어요.', tea: '따뜻한 차를 권해 드려요.', rest: '잠시 숨을 고르며 쉬어요.', celebrate: '축하하며 반짝여요!' };
    showSpeech(text || labelMap[emote] || 'Aria가 반응했어요.');
  }
}

async function collectOrb(orbId) {
  const res = await api('/api/world/minigame/orb-hunt/collect', {
    method: 'POST',
    body: JSON.stringify({ orbId }),
  });
  if (res?.ok) {
    applyWorld(res.world);
    soundscape.playChime(res.completed ? 'celebrate' : 'jade');
    showSpeech(res.completed
      ? '🎉 여의주 빛 5/5를 모두 모았어요! 에너지 +10 & 결정 유물 획득!'
      : `✨ 여의주 조각 수집! (${res.miniGame.score}/${res.miniGame.total})`);
  }
}

async function triggerProximityInteraction() {
  if (!currentProximity) return;
  if (currentProximity.kind === 'orb' && currentProximity.orbId) {
    await collectOrb(currentProximity.orbId);
    return;
  }
  if (currentProximity.kind === 'mod' && (currentProximity.targetId || currentProximity.zoneId)) {
    soundscape.playChime('greet');
    window.dispatchEvent(
      new CustomEvent('yongyeon:mod-interact', {
        detail: { zoneId: currentProximity.zoneId || null, targetId: currentProximity.targetId || null },
      })
    );
    return;
  }
  if (currentProximity.kind === 'aria') {
    await triggerEmote(currentProximity.emote || 'wave', '반가워요, 잠시 이야기 나눠요.');
    return;
  }
  if (currentProximity.kind === 'bot' && currentProximity.botId) {
    const res = await api('/api/world/hideout/chat', {
      method: 'POST',
      body: JSON.stringify({ botId: currentProximity.botId, message: '지금 어떤 작업을 진행 중인가요?' }),
    });
    if (res?.ok) {
      applyWorld(res.world);
      soundscape.playChime('greet');
      showSpeech(res.reply);
    }
    return;
  }
  if (currentProximity.kind === 'object' && currentProximity.objectId) {
    const res = await api('/api/world/act', {
      method: 'POST',
      body: JSON.stringify({
        type: 'interact',
        actorId: 'aria',
        objectId: currentProximity.objectId,
        verb: currentProximity.verb,
        autoMove: true,
      }),
    });
    if (res?.ok) {
      applyWorld(res.world);
      if (res.delta?.effects?.[0]) showSpeech(res.delta.effects[0]);
      refreshBrief();
    }
  }
}

document.querySelectorAll('.emote-btn').forEach((btn) => {
  btn.addEventListener('click', () => triggerEmote(btn.dataset.emote));
});

document.getElementById('proximity-prompt')?.addEventListener('click', triggerProximityInteraction);
window.addEventListener('keydown', (ev) => {
  if (ev.code !== 'KeyE' || activeTab !== 'sanctuary') return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
  if (currentProximity) {
    ev.preventDefault();
    triggerProximityInteraction();
  }
});

document.getElementById('btn-walk-to-aria')?.addEventListener('click', async () => {
  await ensureStageInitialized();
  activeCamPreset = 'walk';
  document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
  stage?.walkToAria?.();
  updateCameraHud();
});

document.getElementById('btn-doll-heartbeat')?.addEventListener('click', async () => {
  const res = await api('/api/world/doll/heartbeat', { method: 'POST', body: JSON.stringify({}) });
  if (res?.ok) {
    applyWorld(res.world);
    await refreshBrief();
    showSpeech(res.source === 'brain-api' ? 'Brain DOLL 하트비트 완료!' : '로컬 미러 동기화 및 성역 돌봄 완료!');
  }
});

let sanctuaryChatRevision = 0;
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
const MSG_STATUS_LABELS = {
  sent: '발신',
  delivered: '전달됨',
  read: '읽음',
  awaiting_reply: '응답 대기',
  replied: '답변 완료',
  failed: '실패',
};
let unifiedAgents = [];
let selectedChatTargetId = '';
let selectedBotThread = [];

async function refreshUnifiedAgents() {
  try {
    const res = await api('/api/world/agents/unified');
    if (res?.ok && Array.isArray(res.agents)) {
      unifiedAgents = res.agents;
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
  for (const a of unifiedAgents) {
    const st = LIFECYCLE_LABELS[a.lifecycleState] || a.lifecycleState || '등록됨';
    const mode = MODE_LABELS[a.connectionMode] || a.connectionMode || '';
    const unread = a.unreadCount > 0 ? ` · 미읽음 ${a.unreadCount}` : '';
    opts.push(`<option value="${escapeHtml(a.id)}">@${escapeHtml(a.name)} [${escapeHtml(mode)}·${escapeHtml(st)}${unread}]</option>`);
  }
  const html = opts.join('');
  for (const sel of selects) {
    const prev = selectedChatTargetId || sel.value || '';
    sel.innerHTML = html;
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }
  selectedChatTargetId = selects[0].value;
  const target = unifiedAgents.find((a) => a.id === selectedChatTargetId);
  const ph = selectedChatTargetId === '__all__'
    ? '전체 캐릭터에게 동시에 메시지 보내기 (@all)...'
    : target
    ? `@${target.name}에게 직접 메시지 보내기 (${target.canReceiveRealtime ? '실시간 가능' : '수신함 보관'})...`
    : 'Aria에게 바로 말을 걸어보세요...';
  for (const inp of [document.getElementById('stage-chat-input'), document.getElementById('composer-input')]) {
    if (inp) inp.placeholder = ph;
  }
}

function setChatTarget(botId) {
  selectedChatTargetId = String(botId || '');
  renderChatTargetSelect();
  void refreshSelectedBotThread(selectedChatTargetId);
}

async function refreshSelectedBotThread(botId) {
  if (!botId || botId === '__all__') {
    selectedBotThread = [];
    renderHideoutPanel();
    return;
  }
  try {
    const res = await api(`/api/world/hideout/threads/${encodeURIComponent(botId)}?limit=12`);
    if (res?.ok && Array.isArray(res.messages)) {
      selectedBotThread = res.messages;
      renderHideoutPanel();
    }
  } catch {}
}

async function sendSanctuaryChat(text) {
  const targetId = selectedChatTargetId || document.getElementById('stage-chat-target')?.value || document.getElementById('composer-chat-target')?.value || '';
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
    if (stage?.mode === '3d') {
      stage.reactBot?.(targetId, {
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
document.getElementById('stage-chat-target')?.addEventListener('change', (ev) => {
  setChatTarget(ev.target.value);
});
document.getElementById('composer-chat-target')?.addEventListener('change', (ev) => {
  setChatTarget(ev.target.value);
});
document.getElementById('stage-chat-form')?.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (voiceReplyEnabled) void sanctuaryLipSync.unlockAudio();
  const input = document.getElementById('stage-chat-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  await sendSanctuaryChat(text);
});

document.getElementById('composer-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (voiceReplyEnabled) void sanctuaryLipSync.unlockAudio();
  const input = document.getElementById('composer-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';

  if (composerMode === 'sim') {
    document.getElementById('sim-goal').value = text;
    await runRollout(text);
    switchTab('make');
    return;
  }
  if (composerMode === 'action') {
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

// Opt-in local Voice reply toggle (default OFF)
document.getElementById('btn-voice').addEventListener('click', toggleSanctuaryVoice);

// Opt-in local Web Speech dictation
document.getElementById('btn-mic').addEventListener('click', (ev) => {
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
    document.getElementById('composer-input').value = transcript;
  };
  rec.onend = () => btn.classList.remove('active');
  rec.onerror = () => btn.classList.remove('active');
  rec.start();
});

// Mobile analog touch thumbstick (pointer-capture multi-touch safe)
(function initMobileWalkPad() {
  const pad = document.getElementById('mobile-walk-pad');
  const knob = document.getElementById('mobile-walk-knob');
  if (!pad || !knob) return;
  let padPointerId = null;
  const maxRadius = 26;

  const updateKnob = (clientX, clientY) => {
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    stage?.setVirtualMove?.(dx / maxRadius, -dy / maxRadius);
  };

  const resetKnob = () => {
    padPointerId = null;
    knob.style.transform = 'translate(0px, 0px)';
    stage?.setVirtualMove?.(0, 0);
  };

  pad.addEventListener('pointerdown', (ev) => {
    if (padPointerId !== null) return;
    ev.preventDefault();
    ev.stopPropagation();
    padPointerId = ev.pointerId;
    try { pad.setPointerCapture(ev.pointerId); } catch {}
    updateKnob(ev.clientX, ev.clientY);
  });
  pad.addEventListener('pointermove', (ev) => {
    if (padPointerId !== ev.pointerId) return;
    ev.preventDefault();
    ev.stopPropagation();
    updateKnob(ev.clientX, ev.clientY);
  });
  pad.addEventListener('pointerup', (ev) => {
    if (padPointerId !== ev.pointerId) return;
    ev.stopPropagation();
    resetKnob();
  });
  pad.addEventListener('pointercancel', (ev) => {
    if (padPointerId !== ev.pointerId) return;
    resetKnob();
  });
  window.addEventListener('blur', resetKnob);
})();

function renderAvatarStatus(meta) {
  currentAvatarMeta = meta || null;
  const badge = document.getElementById('avatar-status-badge');
  const resetBtn = document.getElementById('btn-avatar-reset');
  const presetBtn = document.getElementById('btn-avatar-preset');
  if (!badge || !resetBtn) return;
  if (meta?.url) {
    badge.textContent = `${(meta.format || 'vrm').toUpperCase()} 적용됨`;
    badge.className = 'status-badge badge-working';
    resetBtn.hidden = false;
    if (presetBtn) {
      presetBtn.hidden = meta.filename === 'aria-yongyeon-vrm.vrm';
    }
  } else {
    badge.textContent = '기본 아리아';
    badge.className = 'status-badge badge-ready';
    resetBtn.hidden = true;
    if (presetBtn) presetBtn.hidden = false;
  }
  renderOnboardingCard();
}

async function applyAvatarToStage(meta) {
  if (!stage || stage.mode !== '3d') return;
  if (!meta?.url) {
    stage.resetDefaultAvatar?.();
    return;
  }
  const stats = await stage.loadCustomAvatar(meta.url, meta.format || 'vrm');
  showSpeech(`${stats.kind.toUpperCase()} 아바타 로드 완료! (${Math.round((stats.triangles || 0) / 1000)}k tris${stats.hasSpringBones ? ' · 물리 활성' : ''})`);
}

async function uploadAvatarFile(file) {
  if (!file) return;
  const lower = String(file.name || '').toLowerCase();
  if (!lower.endsWith('.vrm') && !lower.endsWith('.glb')) {
    showSpeech('.vrm 또는 .glb 파일만 업로드할 수 있어요.');
    return;
  }
  showSpeech(`'${file.name}' 업로드 중...`);
  const res = await fetch('/api/world/avatar', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Avatar-Filename': encodeURIComponent(file.name),
    },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!data?.ok) {
    showSpeech(`아바타 업로드 실패: ${data?.error || res.status}`);
    return;
  }
  renderAvatarStatus(data.avatar);
  if (activeTab !== 'sanctuary') switchTab('sanctuary');
  await ensureStageInitialized();
  try {
    await applyAvatarToStage(data.avatar);
    stage?.walkToAria?.();
  } catch (err) {
    showSpeech(`아바타 로드 오류: ${err?.message || err}`);
  }
}

(function initAvatarControls() {
  const btnUpload = document.getElementById('btn-avatar-upload');
  const btnPreset = document.getElementById('btn-avatar-preset');
  const fileInput = document.getElementById('avatar-file-input');
  const btnReset = document.getElementById('btn-avatar-reset');
  const dropzone = document.getElementById('avatar-dropzone');
  const stageBox = document.getElementById('stage-container');

  btnPreset?.addEventListener('click', async () => {
    const origText = btnPreset.textContent;
    btnPreset.disabled = true;
    btnPreset.textContent = '⏳ VRM 적용 중...';
    showSpeech('아리아 VRM 아바타를 준비하고 있습니다...');
    try {
      const res = await fetch('/api/world/avatar/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const data = await res.json().catch(() => ({}));
      if (!data?.ok) {
        showSpeech(`아리아 VRM 적용 실패: ${data?.error || res.status}`);
        return;
      }
      renderAvatarStatus(data.avatar);
      if (activeTab !== 'sanctuary') switchTab('sanctuary');
      await ensureStageInitialized();
      await applyAvatarToStage(data.avatar);
      stage?.walkToAria?.();
    } catch (err) {
      showSpeech(`아리아 VRM 적용 오류: ${err?.message || err}`);
    } finally {
      btnPreset.disabled = false;
      btnPreset.textContent = origText;
    }
  });

  btnUpload?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', (ev) => {
    const f = ev.target?.files?.[0];
    if (f) uploadAvatarFile(f);
    ev.target.value = '';
  });
  btnReset?.addEventListener('click', async () => {
    const res = await fetch('/api/world/avatar', { method: 'DELETE', headers: { 'Content-Type': 'application/json' } });
    const data = await res.json().catch(() => ({}));
    if (data?.ok) {
      renderAvatarStatus(null);
      stage?.resetDefaultAvatar?.();
      showSpeech('기본 아리아 아바타로 복원했습니다.');
    }
  });

  const bindDropTarget = (el) => {
    if (!el) return;
    el.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      dropzone?.classList.add('drag-over');
    });
    el.addEventListener('dragleave', () => dropzone?.classList.remove('drag-over'));
    el.addEventListener('drop', (ev) => {
      ev.preventDefault();
      dropzone?.classList.remove('drag-over');
      const f = ev.dataTransfer?.files?.[0];
      if (f) uploadAvatarFile(f);
    });
  };
  bindDropTarget(dropzone);
  bindDropTarget(stageBox);

  // Opt-in local-only GNM Perception face mirror (OFF by default, 127.0.0.1:3399)
  const btnMirror = document.getElementById('btn-face-mirror');
  const GNM_ORIGIN = 'http://127.0.0.1:3399';
  let mirrorEs = null;

  const stopMirror = (notify = false) => {
    if (mirrorEs) {
      mirrorEs.close();
      mirrorEs = null;
    }
    stage?.setFaceTrackingFrame?.(null);
    if (btnMirror) {
      btnMirror.textContent = '🎭 표정 미러 OFF';
      btnMirror.classList.remove('btn-primary');
      btnMirror.classList.add('btn-ghost');
    }
    if (notify) {
      fetch(`${GNM_ORIGIN}/api/capture/stop`, { method: 'POST', body: '{}' }).catch(() => {});
    }
  };

  btnMirror?.addEventListener('click', async () => {
    if (mirrorEs) {
      stopMirror(true);
      showSpeech('표정 미러링을 종료하고 카메라를 해제했어요.');
      return;
    }
    btnMirror.disabled = true;
    try {
      const healthRes = await fetch(`${GNM_ORIGIN}/health`, { signal: AbortSignal.timeout(2000) });
      if (!healthRes.ok) throw new Error('sidecar unavailable');
      await fetch(`${GNM_ORIGIN}/api/capture/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'auto', fps: 12 }),
      });
      if (activeTab !== 'sanctuary') switchTab('sanctuary');
      await ensureStageInitialized();

      mirrorEs = new EventSource(`${GNM_ORIGIN}/api/stream`);
      mirrorEs.addEventListener('frame', (ev) => {
        try {
          stage?.setFaceTrackingFrame?.(JSON.parse(ev.data));
        } catch {}
      });
      mirrorEs.onerror = () => {
        stopMirror(false);
        showSpeech('GNM 사이드카 연결이 끊겨 표정 미러링을 껐어요.');
      };
      btnMirror.textContent = '🎭 표정 미러 ON';
      btnMirror.classList.remove('btn-ghost');
      btnMirror.classList.add('btn-primary');
      showSpeech('로컬 표정 미러링이 켜졌어요! (원본 영상 미저장)');
    } catch {
      stopMirror(false);
      showSpeech('로컬 GNM 사이드카(127.0.0.1:3399)가 꺼져 있어요. plugins/gnm-perception/sidecar/server.py를 실행해 주세요.');
    } finally {
      btnMirror.disabled = false;
    }
  });
  window.addEventListener('beforeunload', () => stopMirror(true));

  // VRM motion clip preview selector (loads curated /motions/manifest.json)
  const motionSelect = document.getElementById('motion-clip-select');
  const btnMotionPlay = document.getElementById('btn-motion-play');
  const motionMeta = new Map();

  if (motionSelect) {
    fetch('/motions/manifest.json')
      .then((res) => (res.ok ? res.json() : null))
      .then((manifest) => {
        const list = Array.isArray(manifest?.clips) ? manifest.clips : [];
        for (const clip of list) {
          motionMeta.set(clip.id, clip);
          const opt = document.createElement('option');
          opt.value = clip.id;
          const badge = clip.category === 'idle' ? '대기' : '감정';
          opt.textContent = `[${badge}] ${clip.name || clip.id}`;
          motionSelect.appendChild(opt);
        }
      })
      .catch(() => {});

    const triggerSelectedMotion = () => {
      const clipId = motionSelect.value;
      if (!clipId) return;
      const meta = motionMeta.get(clipId);
      const ok = stage?.playMotionClip?.(clipId, { once: meta?.category === 'emote' });
      if (ok) {
        showSpeech(`'${meta?.name || clipId}' 모션을 재생할게요.`);
      } else {
        showSpeech('아리아 VRM을 적용하면 리타게팅 모션 클립을 재생할 수 있어요.');
      }
    };

    motionSelect.addEventListener('change', triggerSelectedMotion);
    btnMotionPlay?.addEventListener('click', triggerSelectedMotion);
  }
})();

// Boot
async function boot() {
  const [st, br, rt, av] = await Promise.all([
    api('/api/world/state'),
    api('/api/world/brief'),
    api('/api/world/routines'),
    api('/api/world/avatar').catch(() => null),
  ]);
  if (av?.ok) renderAvatarStatus(av.avatar);
  if (rt?.ok) { routines = rt.routines; renderRoutines(); }
  if (br?.ok) { briefData = br.brief; setupData = br.setup; }
  if (st?.ok) applyWorld(st.world, st.bridge);
  if (briefData) renderBrief();
  if (activeTab === 'sanctuary') {
    ensureStageInitialized().then(() => {
      requestAnimationFrame(() => {
        stage?.resize?.();
        stage?.update?.(world);
      });
    });
  }

  const es = new EventSource('/api/world/stream');
  es.addEventListener('delta', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data.state) applyWorld(data.state, data.bridge);
    } catch {}
  });
  es.addEventListener('company', () => {
    if (typeof window.__yongyeonRefreshCompany === 'function') {
      window.__yongyeonRefreshCompany().catch(() => {});
    }
  });
  es.addEventListener('avatar', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      renderAvatarStatus(data.avatar || null);
      if (stage?.mode === '3d') applyAvatarToStage(data.avatar || null).catch(() => {});
    } catch {}
  });
  es.addEventListener('agent_avatar', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (!data?.botId) return;
      if (data.avatar?.url) {
        agentVrmMap[data.botId] = data.avatar;
        syncAgentVrmsToStage();
      } else {
        delete agentVrmMap[data.botId];
        syncAgentVrmsToStage();
      }
      renderSpiritsRail();
    } catch {}
  });
  es.addEventListener('choreography', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.motionClip && stage?.mode === '3d') {
        stage.playMotionClip?.(data.motionClip, { once: data.motionClip.startsWith('emote_') });
      }
      if (data?.emote === 'celebrate' || data?.emote === 'sparkle') {
        soundscape.playChime('celebrate');
      } else if (data?.emote === 'wave' || data?.emote === 'tea') {
        soundscape.playChime('greet');
      }
    } catch {}
  });
  es.addEventListener('peer_state', () => {
    void refreshUnifiedAgents();
  });
  es.addEventListener('character_react', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (!data?.botId) return;
      if (stage?.mode === '3d') {
        stage.reactBot?.(data.botId, {
          reaction: data.reaction || 'speak',
          bubbleText: data.bubbleText || '',
          lookAtId: data.lookAtId || 'user',
          durationMs: data.durationMs || 6000,
        });
      }
      if (data.reaction === 'speak' || data.reaction === 'celebrate') {
        soundscape.playChime?.(data.reaction === 'celebrate' ? 'celebrate' : 'greet');
      }
      if (selectedChatTargetId && selectedChatTargetId === data.botId) {
        void refreshSelectedBotThread(selectedChatTargetId);
      }
      void refreshUnifiedAgents();
    } catch {}
  });
  void refreshUnifiedAgents();
  es.addEventListener('collab', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.fromId && data?.toId) {
        stage?.triggerCollabBeam?.(data.fromId, data.toId, data.kind === 'task_assigned' ? 0xfbbf24 : 0x62d8b4);
        if (stage?.mode === '3d' && data.fromId !== 'user' && data.fromId !== 'aria') {
          stage.reactBot?.(data.fromId, {
            reaction: data.kind === 'result_reported' ? 'celebrate' : data.kind === 'task_assigned' ? 'working' : 'speak',
            bubbleText: data.summary || '',
            lookAtId: data.toId,
            durationMs: 5500,
          });
        }
      }
      soundscape.playChime('jade');
    } catch {}
  });
  es.addEventListener('mod_registry', () => {
    if (activeTab === 'mods') modsPanel.refresh().catch(() => {});
    modPlayHud.refresh().catch(() => {});
  });
  es.addEventListener('mod_runtime', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.modOverlay) {
        modPlayHud.applyOverlay(data.modOverlay);
        if (world) {
          world = { ...world, modOverlay: data.modOverlay };
          stage?.update?.(world);
          syncAgentVrmsToStage();
        }
      }
    } catch {}
  });
  window.addEventListener('yongyeon:mod-interact', (ev) => {
    const d = ev?.detail || {};
    if (d.targetId) modPlayHud.interactTarget(d.targetId, d.verb || 'interact').catch(() => {});
    else if (d.zoneId) modPlayHud.visitZone(d.zoneId).catch(() => {});
  });
  es.addEventListener('coop_game', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.state) coopGameHud.applyState(data.state);
      if (data?.beaconId) stage?.pulseCoopBeacon?.(data.beaconId);
    } catch {}
  });
  document.getElementById('btn-coop-games')?.addEventListener('click', () => {
    coopGameHud.toggle().catch(() => {});
  });
  const ATMOSPHERE_CYCLE = [
    { mode: 'day', weather: 'clear', lightingOverride: 'day', label: '☀️', toast: '맑은 낮 분위기' },
    { mode: 'dusk', weather: 'mist', lightingOverride: 'dusk', label: '🌇', toast: '노을 황혼 분위기' },
    { mode: 'night', weather: 'clear', lightingOverride: 'night', label: '🌙', toast: '청옥 달밤 분위기' },
    { mode: 'rain', weather: 'rain', lightingOverride: 'night', label: '🌧️', toast: '안개비 신사 분위기' },
  ];
  let atmosphereIdx = 0;
  document.getElementById('btn-atmosphere-cycle')?.addEventListener('click', async () => {
    atmosphereIdx = (atmosphereIdx + 1) % ATMOSPHERE_CYCLE.length;
    const preset = ATMOSPHERE_CYCLE[atmosphereIdx];
    const btn = document.getElementById('btn-atmosphere-cycle');
    if (btn) btn.textContent = preset.label;
    stage?.setAtmospherePreset?.(preset.mode);
    soundscape.playChime?.('jade');
    showSpeech(`${preset.label} ${preset.toast}`);
    const res = await api('/api/world/atmosphere', {
      method: 'POST',
      body: JSON.stringify({ weather: preset.weather, lightingOverride: preset.lightingOverride }),
    }).catch(() => null);
    if (res?.ok && res.world) applyWorld(res.world);
  });
  modPlayHud.refresh().catch(() => {});
  document.querySelector('.obs-details')?.addEventListener('toggle', (ev) => {
    if (ev.currentTarget?.open) fetchObservationDigest();
  });

  // ── Cycle 5: Time-Machine Replay, Rollout Analytics SVG & Portable Backup ──
  const replaySlider = document.getElementById('replay-slider');
  const replaySeqLabel = document.getElementById('replay-seq-label');
  const replayPreview = document.getElementById('replay-preview');
  const analyticsKpis = document.getElementById('analytics-kpis');
  const analyticsSpark = document.getElementById('analytics-sparkline');

  async function refreshRolloutAnalytics() {
    const maxSeq = world?.clock?.tickSeq || 0;
    if (replaySlider) {
      replaySlider.max = String(maxSeq);
      replaySlider.value = String(maxSeq);
    }
    if (replaySeqLabel) replaySeqLabel.textContent = `#${maxSeq}`;

    const res = await api('/api/world/rollouts/analytics').catch(() => null);
    if (!res?.ok) return;
    if (analyticsKpis) {
      analyticsKpis.innerHTML = [
        `총 트레이스 ${res.totalTraces}`,
        `실행 커밋 ${res.committedCount}`,
        `평균 예측 오차 ${res.avgPredictionError !== null ? res.avgPredictionError : '-'}`,
        `최고 예상 점수 ${res.bestPredictedScore !== null ? res.bestPredictedScore : '-'}`,
      ].map((t) => `<span class="mini-chip">${escapeHtml(t)}</span>`).join('');
    }
    if (analyticsSpark) {
      const pts = res.trend || [];
      if (pts.length === 0) {
        analyticsSpark.innerHTML = '<p class="panel-note">롤아웃 계획을 실행하면 예측 오차 추이가 여기에 그려져요.</p>';
      } else {
        const w = 360;
        const h = 48;
        const maxE = Math.max(0.1, ...pts.map((p) => Number(p.predictionError || 0)));
        const poly = pts.map((p, i) => {
          const x = pts.length === 1 ? w / 2 : (i / (pts.length - 1)) * (w - 12) + 6;
          const y = h - 6 - (Number(p.predictionError || 0) / maxE) * (h - 14);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        }).join(' ');
        analyticsSpark.innerHTML = `<svg width="100%" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="예측 오차 추이"><polyline fill="none" stroke="var(--celadon)" stroke-width="2.2" points="${poly}" /></svg>`;
      }
    }
  }

  replaySlider?.addEventListener('input', async (ev) => {
    const seq = Number(ev.target.value) || 0;
    if (replaySeqLabel) replaySeqLabel.textContent = `#${seq}`;
    const res = await api(`/api/world/replay?seq=${seq}`).catch(() => null);
    if (res?.ok && replayPreview) {
      const s = res.snapshot;
      replayPreview.textContent = `tick #${s.tickSeq} (${s.lighting}/${s.weather}) · Aria: ${s.ariaZoneId} (에너지 ${s.ariaEnergy ?? '-'}%) · 연못 맑기 ${Math.round((s.pondClarity ?? 0) * 100)}% · 존재 ${s.entitiesCount} · 유물 ${s.relicsCount} · 퀘스트 ${s.questsCount}`;
    }
  });
  document.getElementById('btn-refresh-analytics')?.addEventListener('click', refreshRolloutAnalytics);
  document.getElementById('btn-export-backup')?.addEventListener('click', async () => {
    const res = await api('/api/world/backup').catch(() => null);
    if (!res?.ok) return;
    const blob = new Blob([JSON.stringify(res.backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yongyeon-backup-${res.backup.tickSeq}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showSpeech('성역 백업 JSON을 저장했어요! (비밀/토큰/개인키 제외)');
  });
  refreshRolloutAnalytics();
  document.getElementById('btn-hideout-seed')?.addEventListener('click', async () => {
    const res = await api('/api/world/hideout/seed', { method: 'POST', body: '{}' });
    if (res?.ok) {
      applyWorld(res.world);
      soundscape.playChime('greet');
      showSpeech(`아지트 팀 ${res.bots?.length || 0}명이 각 구역에 자리했어요!`);
    }
  });
  document.getElementById('btn-hideout-huddle')?.addEventListener('click', async () => {
    const res = await api('/api/world/hideout/huddle', {
      method: 'POST',
      body: JSON.stringify({ zoneId: 'pond', topic: '용연 광장 스탠드업 모임' }),
    });
    if (res?.ok) {
      applyWorld(res.world);
      soundscape.playChime('celebrate');
      showSpeech('전원 용연 중앙 광장에 모였어요!');
    }
  });
  document.getElementById('btn-hideout-tea')?.addEventListener('click', async () => {
    const res = await api('/api/world/hideout/tea-round', {
      method: 'POST',
      body: JSON.stringify({ zoneId: 'pond', topic: '용연 청옥 차 나누기' }),
    });
    if (res?.ok) {
      applyWorld(res.world);
      soundscape.playChime('greet');
      showSpeech('모두 용연 연못가에 모여 따뜻한 차를 나눴어요! (에너지 +8)');
    }
  });

  // ── VRChat Radial Action Wheel (R), In-World Mirror Mode & Photo Booth (P) ──
  const stageBoxEl = document.getElementById('stage-container');
  const radialWheelEl = document.getElementById('radial-wheel');
  const mirrorBannerEl = document.getElementById('mirror-banner');
  const photoBoothEl = document.getElementById('photo-booth-bar');
  const shutterFlashEl = document.getElementById('shutter-flash');
  const btnPhoto = document.getElementById('btn-photo-mode');
  const btnMirrorHud = document.getElementById('btn-mirror-mode');
  let activePhotoFilter = 'clean';
  let mirrorActive = false;

  const PHOTO_FILTER_CSS = {
    clean: 'none',
    ink: 'grayscale(0.55) contrast(1.16) sepia(0.18)',
    dreamy: 'brightness(1.08) contrast(0.95) saturate(1.24) hue-rotate(-6deg)',
    film: 'sepia(0.28) contrast(1.06) saturate(1.12) brightness(0.98)',
    neon: 'contrast(1.22) saturate(1.42) hue-rotate(12deg) brightness(0.94)',
    aurora: 'saturate(1.38) contrast(1.1) hue-rotate(-22deg) brightness(1.06)',
  };

  const RADIAL_MOTION_MAP = {
    wave: 'emote_warm_wave',
    focus: 'emote_keyboard_craft',
    tea: 'emote_tea_ceremony',
    celebrate: 'emote_celebrate_twirl',
    rest: 'idle_pond_sit',
  };

  const setRadialWheel = (open) => {
    if (!radialWheelEl) return;
    radialWheelEl.hidden = !open;
  };

  const setMirrorMode = async (enabled) => {
    mirrorActive = Boolean(enabled);
    if (stageBoxEl) {
      if (mirrorActive) stageBoxEl.dataset.mirrorMode = 'true';
      else delete stageBoxEl.dataset.mirrorMode;
    }
    if (mirrorBannerEl) mirrorBannerEl.hidden = !mirrorActive;
    if (btnMirrorHud) btnMirrorHud.classList.toggle('active', mirrorActive);
    if (mirrorActive) {
      if (preferredRenderer !== '3d') {
        preferredRenderer = '3d';
        await ensureStageInitialized();
      }
      activeCamPreset = 'walk';
      document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
      stage?.walkToAria?.();
      updateCameraHud();
      soundscape.playChime('jade');
      showSpeech(getLang() === 'en' ? 'Mirror Mode on — try expressions or poses face-to-face!' : '거울 모드가 켜졌어요 — 아리아와 마주 보고 표정·모션을 맞춰보세요!');
    }
  };

  const applyPhotoFilter = (name) => {
    activePhotoFilter = PHOTO_FILTER_CSS[name] ? name : 'clean';
    if (stageBoxEl) {
      if (activePhotoFilter === 'clean') delete stageBoxEl.dataset.photoFilter;
      else stageBoxEl.dataset.photoFilter = activePhotoFilter;
    }
    document.querySelectorAll('[data-photo-filter]').forEach((b) => {
      b.classList.toggle('active', b.dataset.photoFilter === activePhotoFilter);
    });
  };

  const captureFilteredPhoto = () => {
    const rawUrl = stage?.captureScreenshot?.() || document.getElementById('world-canvas')?.toDataURL?.('image/png');
    if (!rawUrl || !rawUrl.startsWith('data:image/png')) return;
    if (shutterFlashEl) {
      shutterFlashEl.classList.add('flash');
      requestAnimationFrame(() => setTimeout(() => shutterFlashEl.classList.remove('flash'), 60));
    }
    soundscape.playChime('celebrate');
    const filterCss = PHOTO_FILTER_CSS[activePhotoFilter] || 'none';
    const downloadUrl = (href) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = `yongyeon-${activePhotoFilter}-${Date.now()}.png`;
      a.click();
      awardJade(5, getLang() === 'en' ? 'Photo Booth snap' : '포토부스 촬영');
      showSpeech(getLang() === 'en' ? 'Snapshot saved from Photo Booth! (+5 Jade)' : '포토부스 스냅샷을 저장했어요! (+5 청옥)');
    };
    if (filterCss === 'none') {
      downloadUrl(rawUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.filter = filterCss;
        ctx.drawImage(img, 0, 0);
        downloadUrl(c.toDataURL('image/png'));
      } else {
        downloadUrl(rawUrl);
      }
    };
    img.onerror = () => downloadUrl(rawUrl);
    img.src = rawUrl;
  };

  const setPhotoMode = (enabled) => {
    if (enabled) {
      setRadialWheel(false);
      document.body.dataset.photoMode = 'true';
      if (photoBoothEl) photoBoothEl.hidden = false;
      if (btnPhoto) btnPhoto.textContent = '📸';
      showSpeech(getLang() === 'en' ? 'Photo Booth ready — pick a filter & pose, then Snap!' : '포토부스 열림 — 필터와 포즈를 고르고 촬영해 보세요!');
    } else {
      delete document.body.dataset.photoMode;
      if (photoBoothEl) photoBoothEl.hidden = true;
      if (btnPhoto) btnPhoto.textContent = '📷';
      applyPhotoFilter('clean');
    }
    setTimeout(() => stage?.resize?.(), 60);
  };

  document.getElementById('btn-radial-wheel')?.addEventListener('click', () => {
    setRadialWheel(radialWheelEl?.hidden !== false);
  });
  document.getElementById('btn-radial-close')?.addEventListener('click', () => setRadialWheel(false));
  radialWheelEl?.addEventListener('click', (ev) => {
    if (ev.target === radialWheelEl) setRadialWheel(false);
  });
  document.querySelectorAll('.radial-slice[data-radial]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.radial;
      setRadialWheel(false);
      if (act === 'mirror') {
        await setMirrorMode(!mirrorActive);
      } else if (act === 'photo') {
        setPhotoMode(true);
      } else if (act === 'live') {
        await setInworldBroadcastBooth(!broadcastBoothActive);
      } else if (act) {
        const clip = RADIAL_MOTION_MAP[act];
        if (clip && stage?.mode === '3d') stage.playMotionClip?.(clip, { once: true });
        await triggerEmote(act);
      }
    });
  });

  btnMirrorHud?.addEventListener('click', () => setMirrorMode(!mirrorActive));
  document.getElementById('btn-mirror-exit')?.addEventListener('click', () => setMirrorMode(false));
  document.getElementById('btn-mirror-face')?.addEventListener('click', () => {
    document.getElementById('btn-face-mirror')?.click();
  });

  btnPhoto?.addEventListener('click', () => {
    setPhotoMode(document.body.dataset.photoMode !== 'true');
  });
  document.getElementById('btn-photo-shutter')?.addEventListener('click', captureFilteredPhoto);
  document.getElementById('btn-photo-close')?.addEventListener('click', () => setPhotoMode(false));
  document.querySelectorAll('[data-photo-filter]').forEach((btn) => {
    btn.addEventListener('click', () => applyPhotoFilter(btn.dataset.photoFilter));
  });
  document.querySelectorAll('[data-booth-emote]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const em = btn.dataset.boothEmote;
      const clip = RADIAL_MOTION_MAP[em];
      if (clip && stage?.mode === '3d') stage.playMotionClip?.(clip, { once: true });
      triggerEmote(em);
    });
  });

  // ── Phase 2: Co-Work Pomodoro Loop, Jade Points/Unlocks & VTuber Cheer Particles ──
  const PROG_KEY = 'yongyeon_metaverse_progress_v1';
  const DEFAULT_PROG = { jade: 35, totalJade: 35, sessions: 0, streak: 0, unlocked: [] };
  const loadProgress = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(PROG_KEY) || 'null');
      if (parsed && typeof parsed.jade === 'number') {
        return { ...DEFAULT_PROG, ...parsed, unlocked: Array.isArray(parsed.unlocked) ? parsed.unlocked : [] };
      }
    } catch {}
    return { ...DEFAULT_PROG };
  };
  let progress = loadProgress();
  const pushMetaversePatch = (patch) => {
    api('/api/world/metaverse', { method: 'POST', body: JSON.stringify(patch) }).catch(() => {});
  };
  const saveProgress = () => {
    try { localStorage.setItem(PROG_KEY, JSON.stringify(progress)); } catch {}
    pushMetaversePatch({ progress });
  };

  const REWARD_CATALOG = [
    { id: 'petals', cost: 30, icon: '🌸', ko: '벚꽃 꽃잎 이펙트', en: 'Sakura Petals Cheer', descKo: '월드 위로 벚꽃잎 리액션 흩뿌리기', descEn: 'Shower sakura petals across the world', particles: ['🌸', '🌺', '✨'], emote: 'celebrate' },
    { id: 'lanterns', cost: 45, icon: '🏮', ko: '별빛 등불 띄우기', en: 'Starlight Lanterns', descKo: '청옥·금빛 등불을 하늘로 띄우기', descEn: 'Release warm lanterns into the sky', particles: ['🏮', '✨', '🌟'], emote: 'tea' },
    { id: 'matcha', cost: 60, icon: '🍵', ko: '황금 말차 선물', en: 'Golden Matcha Gift', descKo: '아리아에게 특별한 차 선물 + 감사 모션', descEn: 'Gift premium matcha with special Aria reaction', particles: ['🍵', '💚', '✨'], emote: 'tea', clip: 'emote_tea_ceremony' },
    { id: 'aurora_filter', cost: 80, icon: '✨', ko: '오로라 포토 필터', en: 'Aurora Photo Filter', descKo: '포토부스 특수 오로라 필터 해금', descEn: 'Unlock special Aurora filter in Photo Booth', particles: ['✨', '🌌', '💎'], emote: 'celebrate' },
    { id: 'starburst', cost: 100, icon: '🎆', ko: '축포 스타버스트', en: 'Superchat Starburst', descKo: '대형 버튜버 응원 축포 이펙트', descEn: 'Grand VTuber celebration burst', particles: ['🎆', '🎉', '⭐', '💎'], emote: 'celebrate', clip: 'emote_celebrate_twirl' },
    { id: 'guardian_title', cost: 150, icon: '👑', ko: '용연 수호자 칭호', en: 'Yongyeon Guardian Title', descKo: '스페셜 수호자 배지 활성화', descEn: 'Activate special Guardian badge', particles: ['👑', '🐉', '✨'], emote: 'wave', clip: 'emote_warm_wave' },
  ];

  const reactionLayer = document.getElementById('reaction-layer');
  const spawnCheerParticles = (icons = ['✨', '💖'], count = 14) => {
    if (!reactionLayer) return;
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span');
      el.className = 'reaction-particle';
      el.textContent = icons[i % icons.length];
      el.style.left = `${12 + Math.random() * 76}%`;
      el.style.setProperty('--drift', `${Math.round((Math.random() - 0.5) * 140)}px`);
      el.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 42)}deg`);
      el.style.setProperty('--dur', `${(1.7 + Math.random() * 1.1).toFixed(2)}s`);
      el.style.animationDelay = `${(i * 0.06).toFixed(2)}s`;
      reactionLayer.appendChild(el);
      setTimeout(() => el.remove(), 3200);
    }
  };

  const syncProgressUi = () => {
    const badge = document.getElementById('jade-points-badge');
    if (badge) badge.textContent = String(progress.jade);
    const boothJade = document.getElementById('booth-jade-count');
    if (boothJade) boothJade.textContent = String(progress.jade);
    const auroraBtn = document.getElementById('btn-filter-aurora');
    if (auroraBtn) auroraBtn.hidden = !progress.unlocked.includes('aurora_filter');
  };

  const awardJade = (amount, reason = '') => {
    if (!amount || amount <= 0) return;
    progress.jade += amount;
    progress.totalJade += amount;
    saveProgress();
    syncProgressUi();
    if (!document.getElementById('rewards-popover')?.hidden) renderRewardsPopover();
    if (reason) spawnCheerParticles(['💎', '✨'], 8);
  };

  const rewardsPopover = document.getElementById('rewards-popover');
  const getPlayerTitle = () => {
    const isEn = getLang() === 'en';
    if (progress.unlocked.includes('guardian_title')) return isEn ? '👑 Yongyeon Guardian' : '👑 용연의 수호자';
    if (progress.totalJade >= 200) return isEn ? '🐉 Sanctuary Master' : '🐉 신사의 장인';
    if (progress.totalJade >= 80) return isEn ? '💎 Jade Companion' : '💎 청옥의 동행자';
    return isEn ? '🌿 Shrine Traveler' : '🌿 용연의 여행자';
  };

  const renderRewardsPopover = () => {
    if (!rewardsPopover) return;
    const isEn = getLang() === 'en';
    const baseCheers = [
      { label: isEn ? '👏 Clap' : '👏 박수', icons: ['👏', '✨'], emote: 'celebrate', msgKo: '짝짝짝! 응원에 힘이 나요!', msgEn: 'Thank you for the applause!' },
      { label: isEn ? '🍵 Tea' : '🍵 차 건네기', icons: ['🍵', '🌿', '✨'], emote: 'tea', msgKo: '따뜻한 차 고마워요. 같이 쉬어가요.', msgEn: 'Thanks for the warm tea!' },
      { label: isEn ? '💖 Cheer' : '💖 응원', icons: ['💖', '⭐', '✨'], emote: 'wave', msgKo: '응원 덕분에 신사가 더 환해졌어요!', msgEn: 'Your cheer brightens the shrine!' },
    ];
    rewardsPopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('rewards.title'))}</h4>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-rewards-close">✕</button>
      </div>
      <div class="rewards-stats">
        <span class="mini-chip">💎 ${progress.jade}</span>
        <span class="mini-chip">${escapeHtml(getPlayerTitle())}</span>
        <span class="mini-chip">${escapeHtml(t('rewards.sessions'))} ${progress.sessions}</span>
        <span class="mini-chip">${escapeHtml(t('rewards.streak'))} ${progress.streak}</span>
      </div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);">${escapeHtml(t('rewards.cheers'))}</div>
      <div class="rewards-cheers" id="rewards-cheers-row"></div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);">${escapeHtml(t('rewards.shop'))}</div>
      <div class="rewards-list" id="rewards-shop-list"></div>
    `;
    rewardsPopover.querySelector('#btn-rewards-close')?.addEventListener('click', () => { rewardsPopover.hidden = true; });
    const cheersRow = rewardsPopover.querySelector('#rewards-cheers-row');
    for (const ch of baseCheers) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-sm';
      b.textContent = ch.label;
      b.addEventListener('click', () => {
        spawnCheerParticles(ch.icons, 14);
        soundscape.playChime('greet');
        triggerEmote(ch.emote, isEn ? ch.msgEn : ch.msgKo);
      });
      cheersRow?.appendChild(b);
    }
    const shopList = rewardsPopover.querySelector('#rewards-shop-list');
    for (const item of REWARD_CATALOG) {
      const owned = progress.unlocked.includes(item.id);
      const row = document.createElement('div');
      row.className = `reward-row${owned ? ' unlocked' : ''}`;
      row.innerHTML = `<div class="reward-meta"><strong>${item.icon} ${escapeHtml(isEn ? item.en : item.ko)}</strong><small>${escapeHtml(isEn ? item.descEn : item.descKo)}</small></div>`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn btn-sm ${owned ? 'btn-primary' : ''}`;
      btn.textContent = owned ? t('rewards.unlocked') : `💎 ${item.cost} ${t('rewards.unlock')}`;
      btn.disabled = !owned && progress.jade < item.cost;
      btn.addEventListener('click', () => {
        if (!owned) {
          if (progress.jade < item.cost) return;
          progress.jade -= item.cost;
          progress.unlocked.push(item.id);
          saveProgress();
          syncProgressUi();
          renderRewardsPopover();
        }
        spawnCheerParticles(item.particles, item.id === 'starburst' ? 24 : 16);
        soundscape.playChime('celebrate');
        if (item.clip && stage?.mode === '3d') stage.playMotionClip?.(item.clip, { once: true });
        if (item.id === 'aurora_filter') {
          setPhotoMode(true);
          applyPhotoFilter('aurora');
        } else {
          triggerEmote(item.emote || 'celebrate', isEn ? `${item.en} activated!` : `${item.ko} 발동!`);
        }
      });
      row.appendChild(btn);
      shopList?.appendChild(row);
    }
  };

  document.getElementById('btn-rewards-toggle')?.addEventListener('click', () => {
    if (!rewardsPopover) return;
    const willOpen = rewardsPopover.hidden;
    rewardsPopover.hidden = !willOpen;
    if (willOpen) renderRewardsPopover();
  });

  // Co-Work Pomodoro Timer
  const coworkBar = document.getElementById('cowork-bar');
  const coworkTimerEl = document.getElementById('cowork-timer');
  const coworkStatusEl = document.getElementById('cowork-status-label');
  const btnCoworkStart = document.getElementById('btn-cowork-start');
  let coworkMinutes = 25;
  let coworkRemainingSec = 25 * 60;
  let coworkInterval = null;

  const formatTimer = (sec) => {
    const m = Math.floor(Math.max(0, sec) / 60);
    const s = Math.max(0, sec) % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };
  const updateCoworkUi = () => {
    if (coworkTimerEl) coworkTimerEl.textContent = formatTimer(coworkRemainingSec);
    if (btnCoworkStart) btnCoworkStart.textContent = coworkInterval ? t('cowork.pause') : t('cowork.start');
    if (coworkStatusEl) {
      coworkStatusEl.textContent = coworkInterval
        ? t('cowork.running')
        : (coworkRemainingSec < coworkMinutes * 60 ? t('cowork.paused') : t('cowork.ready'));
    }
    if (stageBoxEl) {
      if (coworkInterval) stageBoxEl.dataset.focusSession = 'true';
      else delete stageBoxEl.dataset.focusSession;
    }
  };
  const stopCoworkInterval = () => {
    if (coworkInterval) {
      clearInterval(coworkInterval);
      coworkInterval = null;
    }
    updateCoworkUi();
  };
  const completeCoworkSession = () => {
    stopCoworkInterval();
    const reward = coworkMinutes >= 50 ? 130 : coworkMinutes >= 25 ? 60 : 15;
    progress.sessions += 1;
    progress.streak += 1;
    awardJade(reward, 'cowork');
    spawnCheerParticles(['🎉', '💎', '✨', '🌸'], 22);
    soundscape.playChime('celebrate');
    if (stage?.mode === '3d') stage.playMotionClip?.('emote_celebrate_twirl', { once: true });
    triggerEmote('celebrate', getLang() === 'en'
      ? `Focus session complete! +${reward} Jade earned!`
      : `공동작업 집중 완료! 청옥 +${reward} 획득했어요!`);
    coworkRemainingSec = coworkMinutes * 60;
    updateCoworkUi();
  };

  document.getElementById('btn-cowork-toggle')?.addEventListener('click', () => {
    if (!coworkBar) return;
    coworkBar.hidden = !coworkBar.hidden;
    updateCoworkUi();
  });
  document.getElementById('btn-cowork-close')?.addEventListener('click', () => {
    if (coworkBar) coworkBar.hidden = true;
  });
  document.querySelectorAll('[data-cowork-min]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopCoworkInterval();
      coworkMinutes = Number(btn.dataset.coworkMin) || 25;
      coworkRemainingSec = coworkMinutes * 60;
      document.querySelectorAll('[data-cowork-min]').forEach((b) => b.classList.toggle('active', b === btn));
      updateCoworkUi();
    });
  });
  btnCoworkStart?.addEventListener('click', () => {
    if (coworkInterval) {
      stopCoworkInterval();
      return;
    }
    if (coworkRemainingSec <= 0) coworkRemainingSec = coworkMinutes * 60;
    soundscape.playChime('jade');
    if (stage?.mode === '3d') stage.playMotionClip?.('emote_keyboard_craft', { once: true });
    triggerEmote('focus', getLang() === 'en' ? 'Starting co-work focus together!' : '아리아와 함께 공동작업 집중을 시작해요!');
    coworkInterval = setInterval(() => {
      coworkRemainingSec -= 1;
      if (coworkRemainingSec <= 0) {
        completeCoworkSession();
      } else {
        updateCoworkUi();
      }
    }, 1000);
    updateCoworkUi();
  });
  document.getElementById('btn-cowork-reset')?.addEventListener('click', () => {
    stopCoworkInterval();
    coworkRemainingSec = coworkMinutes * 60;
    updateCoworkUi();
  });
  syncProgressUi();

  // ── Phase 3: In-World Spatial Whiteboard (3D & 2D) ──
  const WB_KEY = 'yongyeon_whiteboard_notes_v1';
  const loadWbNotes = () => {
    try {
      const arr = JSON.parse(localStorage.getItem(WB_KEY) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 12) : [];
    } catch { return []; }
  };
  let wbNotes = loadWbNotes();
  const saveWbNotes = () => {
    try { localStorage.setItem(WB_KEY, JSON.stringify(wbNotes.slice(0, 12))); } catch {}
    pushMetaversePatch({ whiteboardNotes: wbNotes.slice(0, 12) });
  };
  api('/api/world/metaverse').then((mv) => {
    const serverMv = mv?.ok ? mv.metaverse : null;
    if (!serverMv) return;
    if (serverMv.progress && (serverMv.progress.totalJade || 0) > (progress.totalJade || 0)) {
      progress = { ...DEFAULT_PROG, ...serverMv.progress };
      try { localStorage.setItem(PROG_KEY, JSON.stringify(progress)); } catch {}
      syncProgressUi();
    } else if ((progress.totalJade || 0) > (serverMv.progress?.totalJade || 0)) {
      pushMetaversePatch({ progress });
    }
    if (Array.isArray(serverMv.whiteboardNotes) && serverMv.whiteboardNotes.length > 0 && wbNotes.length === 0) {
      wbNotes = serverMv.whiteboardNotes.slice(0, 12);
      try { localStorage.setItem(WB_KEY, JSON.stringify(wbNotes)); } catch {}
    } else if (wbNotes.length > 0 && (!serverMv.whiteboardNotes || serverMv.whiteboardNotes.length === 0)) {
      pushMetaversePatch({ whiteboardNotes: wbNotes });
    }
    if (serverMv.agentAvatars && Object.keys(serverMv.agentAvatars).length > 0) {
      let localAv = {};
      try { localAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}
      const merged = { ...serverMv.agentAvatars, ...localAv };
      try { localStorage.setItem('yongyeon_agent_avatars_v1', JSON.stringify(merged)); } catch {}
      renderSpiritsRail();
      stage?.update?.(world);
    }
  }).catch(() => {});
  const wbPanel = document.getElementById('whiteboard-panel');
  let wbRoutineCards = [];
  const refreshWhiteboardHarnessData = async () => {
    const [rutRes] = await Promise.all([
      api('/api/world/company/routines').catch(() => null),
      typeof window.__yongyeonRefreshCompany === 'function' ? window.__yongyeonRefreshCompany().catch(() => null) : Promise.resolve(null),
    ]);
    if (rutRes?.ok && Array.isArray(rutRes.routineCards)) {
      wbRoutineCards = rutRes.routineCards;
    }
  };
  const renderWhiteboard = () => {
    if (!wbPanel) return;
    const activeCards = (world?.feedCards || []).slice(-4).reverse();
    const bots = (world?.entities || []).filter((e) => e.kind === 'agent_bot');
    const liveItemsHtml = [
      ...bots.slice(0, 4).map((b) => `<div class="reward-row"><div class="reward-meta"><strong>${escapeHtml(b.name)}</strong><small>${escapeHtml(b.state?.currentTask || b.state?.role || '대기 중')}</small></div><span class="mini-chip">${escapeHtml(b.zoneId)}</span></div>`),
      ...activeCards.map((c) => `<div class="reward-row"><div class="reward-meta"><strong>${escapeHtml(c.title || '활동')}</strong><small>${escapeHtml((c.summary || c.body || '').slice(0, 64))}</small></div></div>`),
    ].slice(0, 5).join('') || `<p class="office-2d-note">${escapeHtml(t('board.empty'))}</p>`;

    const routineCardsHtml = wbRoutineCards.length
      ? wbRoutineCards.slice(0, 5).map((rc) => {
          const statusText = rc.status === 'failing' ? `오류(${rc.failureStreak})` : rc.status;
          return `<div class="reward-row"><div class="reward-meta"><strong>⏰ ${escapeHtml(rc.title)}</strong><small>${escapeHtml(rc.schedule || '예약')} · ${escapeHtml(rc.provenance)}</small></div><span class="mini-chip">${escapeHtml(statusText)}</span></div>`;
        }).join('')
      : '<p class="office-2d-note">연결된 Brain 스케줄/크론 루틴이 없어요.</p>';

    const savedSkills = Array.isArray(window.__yongyeonLastCompany?.skills) ? window.__yongyeonLastCompany.skills : [];
    const skillsHtml = savedSkills.length
      ? savedSkills.slice(0, 4).map((sk) => `<div class="reward-row"><div class="reward-meta"><strong>🧩 ${escapeHtml(sk.name)}</strong><small>${escapeHtml(sk.outputFormat)} · 실행 ${sk.runCount}회</small></div><button type="button" class="cam-btn" data-wb-run-skill="${escapeHtml(sk.id)}">재실행</button></div>`).join('')
      : '<p class="office-2d-note">저장된 Aside Skill이 아직 없어요.</p>';

    wbPanel.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('board.title'))}</h4>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-wb-close">✕</button>
      </div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);">${escapeHtml(t('board.tasks'))}</div>
      <div class="rewards-list">${liveItemsHtml}</div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);margin-top:6px;">⏰ Brain Routine 카드 (읽기 전용)</div>
      <div class="rewards-list">${routineCardsHtml}</div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);margin-top:6px;">🧩 저장된 Skill (Aside)</div>
      <div class="rewards-list">${skillsHtml}</div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);margin-top:6px;">${escapeHtml(t('board.notes'))}</div>
      <div class="whiteboard-notes" id="wb-notes-grid"></div>
      <form class="wb-form" id="wb-add-form">
        <input id="wb-note-input" type="text" maxlength="80" placeholder="${escapeHtml(t('board.addPlaceholder'))}" />
        <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('board.addBtn'))}</button>
      </form>
    `;
    wbPanel.querySelector('#btn-wb-close')?.addEventListener('click', () => { wbPanel.hidden = true; });
    wbPanel.querySelectorAll('[data-wb-run-skill]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const skillId = btn.dataset.wbRunSkill;
        const fallbackBot = bots[0]?.id || null;
        const r = await api(`/api/world/company/skills/${encodeURIComponent(skillId)}/run`, {
          method: 'POST',
          body: JSON.stringify(fallbackBot ? { botId: fallbackBot } : {}),
        });
        if (r?.ok) {
          if (typeof window.__yongyeonRefreshCompany === 'function') await window.__yongyeonRefreshCompany();
          renderWhiteboard();
          showSpeech(r.needsApproval ? 'Skill을 승인 대기 큐에 등록했어요.' : 'Skill을 작업 큐로 재실행했어요!');
        } else {
          showSpeech(r?.error || 'Skill 재실행에 실패했어요.');
        }
      });
    });
    const grid = wbPanel.querySelector('#wb-notes-grid');
    if (wbNotes.length === 0) {
      grid.innerHTML = `<p class="office-2d-note">${escapeHtml(t('board.empty'))}</p>`;
    } else {
      wbNotes.forEach((txt, idx) => {
        const div = document.createElement('div');
        div.className = 'wb-sticky';
        div.innerHTML = `<span>${escapeHtml(txt)}</span>`;
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '✕';
        del.addEventListener('click', () => {
          wbNotes.splice(idx, 1);
          saveWbNotes();
          renderWhiteboard();
        });
        div.appendChild(del);
        grid.appendChild(div);
      });
    }
    wbPanel.querySelector('#wb-add-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const inp = wbPanel.querySelector('#wb-note-input');
      const val = inp?.value?.trim();
      if (!val) return;
      wbNotes.unshift(val);
      wbNotes = wbNotes.slice(0, 12);
      saveWbNotes();
      soundscape.playChime('jade');
      renderWhiteboard();
    });
  };
  document.getElementById('btn-whiteboard-toggle')?.addEventListener('click', async () => {
    if (!wbPanel) return;
    const willOpen = wbPanel.hidden;
    wbPanel.hidden = !willOpen;
    if (willOpen) {
      renderWhiteboard();
      await refreshWhiteboardHarnessData();
      renderWhiteboard();
    }
  });

  // ── Phase 4: In-World 3D Broadcast Booth & Per-Agent VRM/GLB Slots ──
  const boothHudEl = document.getElementById('inworld-booth-hud');
  const btnBroadcastHud = document.getElementById('btn-inworld-broadcast');
  const btnBoothVoice = document.getElementById('btn-booth-voice');
  const btnBoothMic = document.getElementById('btn-booth-mic');
  let broadcastBoothActive = false;

  const syncBoothVoiceUi = () => {
    if (!btnBoothVoice) return;
    btnBoothVoice.textContent = voiceReplyEnabled ? '🔊' : '🔇';
    btnBoothVoice.classList.toggle('active', voiceReplyEnabled);
  };
  syncBoothVoiceUi();

  async function setInworldBroadcastBooth(enabled) {
    broadcastBoothActive = Boolean(enabled);
    if (broadcastBoothActive) {
      setRadialWheel(false);
      if (document.body.dataset.photoMode === 'true') setPhotoMode(false);
      if (mirrorActive) await setMirrorMode(false);
      if (preferredRenderer !== '3d') {
        preferredRenderer = '3d';
        await ensureStageInitialized();
      }
      activeCamPreset = 'walk';
      document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
      stage?.walkToAria?.();
      updateCameraHud();
      if (stageBoxEl) stageBoxEl.dataset.broadcastBooth = 'true';
      if (boothHudEl) boothHudEl.hidden = false;
      if (btnBroadcastHud) btnBroadcastHud.classList.add('active');
      syncProgressUi();
      syncBoothVoiceUi();
      soundscape.playChime('jade');
      showSpeech(getLang() === 'en'
        ? 'Broadcast Booth ON AIR — Aria is framed close-up with live lip-sync & cheers!'
        : '신사 내 방송 부스 ON AIR — 아리아 클로즈업과 실시간 립싱크·응원이 준비됐어요!');
    } else {
      if (stageBoxEl) delete stageBoxEl.dataset.broadcastBooth;
      if (boothHudEl) boothHudEl.hidden = true;
      if (btnBroadcastHud) btnBroadcastHud.classList.remove('active');
    }
    setTimeout(() => stage?.resize?.(), 60);
  }

  btnBroadcastHud?.addEventListener('click', () => setInworldBroadcastBooth(!broadcastBoothActive));
  document.getElementById('btn-booth-exit')?.addEventListener('click', () => setInworldBroadcastBooth(false));
  btnBoothVoice?.addEventListener('click', () => {
    document.getElementById('btn-voice')?.click();
    syncBoothVoiceUi();
  });
  document.getElementById('btn-voice')?.addEventListener('click', () => {
    setTimeout(syncBoothVoiceUi, 0);
  });

  btnBoothMic?.addEventListener('click', () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showSpeech(getLang() === 'en' ? 'Speech recognition is not supported in this browser.' : '이 브라우저에서는 음성 인식을 지원하지 않습니다.');
      return;
    }
    const rec = new SR();
    rec.lang = getLang() === 'en' ? 'en-US' : 'ko-KR';
    btnBoothMic.classList.add('listening');
    btnBoothMic.textContent = t('booth.micListening');
    rec.onresult = (e) => {
      const transcript = (e.results?.[0]?.[0]?.transcript || '').trim();
      if (!transcript) return;
      const inp = document.getElementById('stage-chat-input');
      const form = document.getElementById('stage-chat-form');
      if (inp && form) {
        inp.value = transcript;
        form.requestSubmit();
      }
    };
    const restoreMic = () => {
      btnBoothMic.classList.remove('listening');
      btnBoothMic.textContent = t('booth.mic');
    };
    rec.onend = restoreMic;
    rec.onerror = restoreMic;
    rec.start();
  });

  const BOOTH_CHEER_MAP = {
    sparkle: { icons: ['✨', '💖', '⭐'], emote: 'wave', msgKo: '방송 부스 응원 고마워요! 반짝반짝 빛나요!', msgEn: 'Thanks for the stream cheer!' },
    tea: { icons: ['🍵', '🌿', '✨'], emote: 'tea', msgKo: '따뜻한 차 선물 고마워요. 방송 중에도 여유롭게!', msgEn: 'Thanks for the tea gift!' },
    celebrate: { icons: ['🎉', '🎆', '💎'], emote: 'celebrate', msgKo: '와아! 방송 부스 축포가 터졌어요!', msgEn: 'Stream celebration burst!' },
  };
  document.querySelectorAll('[data-booth-cheer]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cfg = BOOTH_CHEER_MAP[btn.dataset.boothCheer];
      if (!cfg) return;
      spawnCheerParticles(cfg.icons, 16);
      soundscape.playChime(cfg.emote === 'celebrate' ? 'celebrate' : 'greet');
      const clip = RADIAL_MOTION_MAP[cfg.emote];
      if (clip && stage?.mode === '3d') stage.playMotionClip?.(clip, { once: true });
      await triggerEmote(cfg.emote);
      awardJade(5, 'booth_cheer');
      showSpeech(getLang() === 'en' ? cfg.msgEn : cfg.msgKo);
    });
  });

  // Per-agent VRM / GLB upload handler & boot hydration
  document.getElementById('agent-avatar-file-input')?.addEventListener('change', async (ev) => {
    const file = ev.target?.files?.[0];
    const botId = pendingAgentVrmBotId;
    pendingAgentVrmBotId = null;
    if (!file || !botId) return;
    try {
      const buf = await file.arrayBuffer();
      const resp = await fetch(`/api/world/agents/${encodeURIComponent(botId)}/avatar`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Avatar-Filename': encodeURIComponent(file.name),
        },
        body: buf,
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) throw new Error(data?.error || 'Upload failed');
      agentVrmMap[botId] = data.avatar;
      renderSpiritsRail();
      syncAgentVrmsToStage();
      soundscape.playChime('celebrate');
      showSpeech(getLang() === 'en'
        ? `Applied custom 3D avatar (${file.name})!`
        : `커스텀 3D 아바타(${file.name})를 적용했어요!`);
    } catch (err) {
      showSpeech(getLang() === 'en'
        ? `Avatar upload failed: ${err?.message || 'invalid file'}`
        : `아바타 업로드 실패: ${err?.message || '유효한 VRM/GLB 파일이 아닙니다'}`);
    }
  });

  api('/api/world/agents/avatars').then((res) => {
    if (res?.ok && res.avatars && typeof res.avatars === 'object') {
      agentVrmMap = res.avatars;
      agentPresetVrmMap = res.presets || {};
      renderSpiritsRail();
      syncAgentVrmsToStage();
    }
  }).catch(() => {});

  // ── In-Game Graphics, Avatar Display Policy & 1-Click Crew Wardrobe ──
  const gameSettingsPanel = document.getElementById('game-settings-panel');
  const renderGameSettingsPanel = () => {
    if (!gameSettingsPanel) return;
    const isEn = getLang() === 'en';
    const bots = (world?.entities || []).filter((e) => e.kind === 'agent_bot');
    let savedAv = {};
    try { savedAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}

    const qualityBtns = [
      ['low', t('settings.low')],
      ['balanced', t('settings.balanced')],
      ['high', t('settings.high')],
      ['ultra', t('settings.ultra')],
    ]
      .map(([id, label]) => `<button type="button" class="cam-btn${gameSettings.quality === id ? ' active' : ''}" data-gs-quality="${id}">${escapeHtml(label)}</button>`)
      .join('');

    const policyBtns = [
      ['all_vrm', t('settings.policyAllVrm')],
      ['aria_vrm_only', t('settings.policyAriaOnly')],
      ['chibi_only', t('settings.policyChibi')],
    ]
      .map(([id, label]) => `<button type="button" class="cam-btn${gameSettings.avatarPolicy === id ? ' active' : ''}" data-gs-policy="${id}">${escapeHtml(label)}</button>`)
      .join('');

    const wardrobeHtml = bots.length
      ? bots.map((b) => {
          const curArch = resolveAgentArchetype(b, savedAv[b.id]?.presetId);
          const chips = AGENT_ARCHETYPES.map((a) => {
            const label = `${a.icon} ${isEn ? a.en.split(' ')[0] : a.ko.split(' ')[0]}`;
            return `<button type="button" class="wardrobe-chip${curArch.id === a.id ? ' active' : ''}" data-wardrobe-bot="${escapeHtml(b.id)}" data-wardrobe-arch="${a.id}">${escapeHtml(label)}</button>`;
          }).join('');
          return `
            <div class="wardrobe-bot-block">
              <div class="wardrobe-bot-head">
                <strong>${escapeHtml(b.name)}</strong>
                <span class="mini-chip">${escapeHtml(isEn ? curArch.en : curArch.ko)}</span>
              </div>
              <div class="wardrobe-chip-grid">${chips}</div>
            </div>
          `;
        }).join('')
      : `<p class="office-2d-note">${isEn ? 'No crew bots in sanctuary yet.' : '아직 소환된 팀원이 없어요. 우측에서 팀원을 소환해 보세요.'}</p>`;

    gameSettingsPanel.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('settings.title'))}</h4>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-gs-close">✕</button>
      </div>
      <div>
        <div class="settings-section-label">${escapeHtml(t('settings.graphics'))}</div>
        <div class="settings-pill-row">${qualityBtns}</div>
      </div>
      <div class="settings-toggle-list">
        <label class="settings-toggle-row">
          <span>${escapeHtml(t('settings.shadows'))}</span>
          <input type="checkbox" id="gs-toggle-shadows"${gameSettings.shadows ? ' checked' : ''} />
        </label>
        <label class="settings-toggle-row">
          <span>${escapeHtml(t('settings.particles'))}</span>
          <input type="checkbox" id="gs-toggle-particles"${gameSettings.particles ? ' checked' : ''} />
        </label>
        <label class="settings-toggle-row">
          <span>${escapeHtml(t('settings.fps'))}</span>
          <input type="checkbox" id="gs-toggle-fps"${gameSettings.showFps ? ' checked' : ''} />
        </label>
      </div>
      <div>
        <div class="settings-section-label">${escapeHtml(t('settings.avatarPolicy'))}</div>
        <div class="settings-pill-row">${policyBtns}</div>
      </div>
      <div>
        <div class="settings-section-label">${escapeHtml(t('settings.wardrobe'))}</div>
        <div class="settings-toggle-list">${wardrobeHtml}</div>
      </div>
    `;

    gameSettingsPanel.querySelector('#btn-gs-close')?.addEventListener('click', () => {
      gameSettingsPanel.hidden = true;
    });
    gameSettingsPanel.querySelectorAll('[data-gs-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        gameSettings.quality = btn.dataset.gsQuality;
        saveGameSettings();
        applyGameSettingsToStage();
        renderGameSettingsPanel();
      });
    });
    gameSettingsPanel.querySelectorAll('[data-gs-policy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        gameSettings.avatarPolicy = btn.dataset.gsPolicy;
        saveGameSettings();
        applyGameSettingsToStage();
        renderGameSettingsPanel();
        soundscape.playChime('jade');
      });
    });
    gameSettingsPanel.querySelector('#gs-toggle-shadows')?.addEventListener('change', (ev) => {
      gameSettings.shadows = Boolean(ev.currentTarget.checked);
      saveGameSettings();
      applyGameSettingsToStage();
    });
    gameSettingsPanel.querySelector('#gs-toggle-particles')?.addEventListener('change', (ev) => {
      gameSettings.particles = Boolean(ev.currentTarget.checked);
      saveGameSettings();
      applyGameSettingsToStage();
    });
    gameSettingsPanel.querySelector('#gs-toggle-fps')?.addEventListener('change', (ev) => {
      gameSettings.showFps = Boolean(ev.currentTarget.checked);
      saveGameSettings();
      applyGameSettingsToStage();
    });
    gameSettingsPanel.querySelectorAll('[data-wardrobe-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const botId = btn.dataset.wardrobeBot;
        const archId = btn.dataset.wardrobeArch;
        const arch = AGENT_ARCHETYPES.find((a) => a.id === archId);
        if (!botId || !arch) return;
        let curAv = {};
        try { curAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}
        curAv[botId] = { icon: arch.icon, color: arch.color, presetId: arch.id };
        try { localStorage.setItem('yongyeon_agent_avatars_v1', JSON.stringify(curAv)); } catch {}
        api('/api/world/metaverse', { method: 'POST', body: JSON.stringify({ agentAvatars: curAv }) }).catch(() => {});
        stage?.setAgentPreset?.(botId, arch.id);
        syncAgentVrmsToStage();
        renderSpiritsRail();
        stage?.update?.(world);
        renderGameSettingsPanel();
        soundscape.playChime('jade');
      });
    });
  };

  document.getElementById('btn-game-settings')?.addEventListener('click', () => {
    if (!gameSettingsPanel) return;
    const willOpen = gameSettingsPanel.hidden;
    gameSettingsPanel.hidden = !willOpen;
    if (willOpen) renderGameSettingsPanel();
  });

  const CAM_SHORTCUTS = ['walk', 'overview', 'follow', 'pond', 'courtyard'];
  window.addEventListener('keydown', (ev) => {
    const el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
    if (ev.key === 'Escape') {
      if (radialWheelEl && !radialWheelEl.hidden) { setRadialWheel(false); return; }
      if (gameSettingsPanel && !gameSettingsPanel.hidden) { gameSettingsPanel.hidden = true; return; }
      if (wbPanel && !wbPanel.hidden) { wbPanel.hidden = true; return; }
      if (rewardsPopover && !rewardsPopover.hidden) { rewardsPopover.hidden = true; return; }
      if (document.body.dataset.photoMode === 'true') { setPhotoMode(false); return; }
      if (broadcastBoothActive) { setInworldBroadcastBooth(false); return; }
      if (mirrorActive) { setMirrorMode(false); return; }
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key >= '1' && ev.key <= '5' && activeTab === 'sanctuary') {
      const preset = CAM_SHORTCUTS[Number(ev.key) - 1];
      activeCamPreset = preset;
      document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === preset));
      stage?.setCameraPreset?.(preset);
      updateCameraHud();
    } else if ((ev.key === 'r' || ev.key === 'R') && activeTab === 'sanctuary') {
      if (document.body.dataset.photoMode !== 'true') setRadialWheel(radialWheelEl?.hidden !== false);
    } else if (ev.key === 'p' || ev.key === 'P') {
      if (activeTab === 'sanctuary') setPhotoMode(document.body.dataset.photoMode !== 'true');
    } else if (ev.key === 'h' || ev.key === 'H') {
      document.getElementById('btn-hideout-huddle')?.click();
    } else if (ev.key === 'm' || ev.key === 'M') {
      document.getElementById('btn-sound-toggle')?.click();
    }
  });
  document.getElementById('btn-hideout-collab')?.addEventListener('click', async () => {
    const res = await api('/api/world/hideout/collab', { method: 'POST', body: '{}' });
    if (res?.ok) {
      applyWorld(res.world);
      awardJade(10, 'collab');
      if (res.collab?.summary) showSpeech(res.collab.summary);
    } else if (res?.error) {
      showSpeech(res.error);
    }
  });

  // ── Zone Inspector Drawer (Hideout Phase 2) ──
  const drawerBackdrop = document.getElementById('zone-drawer-backdrop');
  const drawerBody = document.getElementById('zone-drawer-body');
  const drawerTitle = document.getElementById('drawer-title');
  const drawerEyebrow = document.getElementById('drawer-eyebrow');
  let drawerZoneId = 'pond';
  let lastOffice = null;
  let lastCreatedPeerInfo = null;
  let lastIssuedPassport = null;
  let lastPassports = [];

  const ZONE_LABELS = {
    pond: ['용연 연못', 'System 1 · 드라이브 · 상태'],
    nest: ['청룡의 둥지', '에너지 · 휴식 · 차 나누기'],
    archive: ['기억의 서고', '신념 · 저널 검색'],
    craft: ['장인의 공방', '유물 · 실시간 Brain 작업'],
    observatory: ['별빛 관측대', '크론 · Dry-Run 안전 미리보기'],
    courtyard: ['방문객 객청', '외부 봇 피어 · MCP 연결'],
  };

  async function openZoneDrawer(zoneId) {
    drawerZoneId = zoneId || selectedZoneId || 'pond';
    if (!drawerBackdrop) return;
    drawerBackdrop.hidden = false;
    await refreshZoneDrawer();
  }

  function closeZoneDrawer() {
    if (!drawerBackdrop) return;
    drawerBackdrop.hidden = true;
    lastCreatedPeerInfo = null; // never keep newly minted token in memory after closing
  }

  async function refreshZoneDrawer() {
    const [title, sub] = ZONE_LABELS[drawerZoneId] || ['용연 공간', '아지트'];
    if (drawerTitle) drawerTitle.textContent = title;
    if (drawerEyebrow) drawerEyebrow.textContent = sub;
    document.querySelectorAll('#drawer-zone-tabs [data-dzone]').forEach((b) => {
      b.classList.toggle('active', b.dataset.dzone === drawerZoneId);
    });
    const res = await api('/api/world/office').catch(() => null);
    if (res?.ok) lastOffice = res.office;
    if (drawerZoneId === 'courtyard') {
      const pr = await api('/api/world/passports').catch(() => null);
      if (pr?.ok) lastPassports = pr.passports || [];
    }
    renderZoneDrawerBody();
  }

  function renderZoneDrawerBody() {
    if (!drawerBody) return;
    const o = lastOffice;
    if (!o) {
      drawerBody.innerHTML = '<div class="drawer-section"><p>상태를 불러오는 중...</p></div>';
      return;
    }
    const staleTag = o.stale ? '<span class="status-badge badge-needs-input">오래됨/독립</span>' : '<span class="status-badge badge-ready">연결됨</span>';
    if (drawerZoneId === 'pond') {
      const dec = o.decision;
      const aria = world?.entities?.find((e) => e.id === 'aria');
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <div class="drawer-item-head"><h4>성역 & 브리지 상태</h4>${staleTag}</div>
          <div class="drawer-kv">
            <div><span>모드</span><strong>${escapeHtml(o.bridgeMode)}</strong></div>
            <div><span>Aria 에너지</span><strong>${aria?.state?.energy ?? o.dollState?.energy ?? '-'}%</strong></div>
            <div><span>연못 맑기</span><strong>${Math.round((world?.atmosphere?.pondClarity ?? 0.9) * 100)}%</strong></div>
            <div><span>대기 승인</span><strong>${o.pendingApprovalsCount}건</strong></div>
          </div>
        </div>
        <div class="drawer-section">
          <h4>날씨 · 조명 분위기</h4>
          <div class="avatar-actions">
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="clear">☀️ 맑음</button>
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="mist">🌫️ 안개</button>
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="rain">🌧️ 비</button>
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="starlight">✨ 별빛</button>
          </div>
        </div>
        <div class="drawer-section">
          <h4>System 1 판단 모델 지표</h4>
          ${dec ? `
            <div class="drawer-kv">
              <div><span>총 판정</span><strong>${dec.totalDecisions}</strong></div>
              <div><span>절감 추정 토큰</span><strong>${dec.estimatedTokensSaved}</strong></div>
              <div><span>Brier 점수</span><strong>${dec.brierScore !== null ? dec.brierScore.toFixed(3) : '측정 전'}</strong></div>
              <div><span>ECE 오차</span><strong>${dec.ece !== null ? dec.ece.toFixed(3) : '측정 전'}</strong></div>
            </div>
          ` : '<p class="panel-note">실시간 Brain API 연결 시 System 1 보정 지표가 표시돼요.</p>'}
        </div>
        <div class="drawer-section">
          <h4>드라이브 균형</h4>
          ${(o.drives || []).length
            ? o.drives.map((d) => `<div class="drive-row"><span>${escapeHtml(d.id)}</span><div class="drive-bar"><i style="width:${Math.round((d.weight || 0) * 100)}%"></i></div><span>${Math.round((d.weight || 0) * 100)}%</span></div>`).join('')
            : '<p class="panel-note">연결된 DOLL 드라이브 정보가 없어요.</p>'}
        </div>`;
      drawerBody.querySelectorAll('.drawer-wx-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const w = btn.dataset.wx;
          const r = await api('/api/world/atmosphere', {
            method: 'POST',
            body: JSON.stringify({ weather: w }),
          });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(`용연 날씨를 '${w}'(으)로 바꿨어요.`); }
        });
      });
    } else if (drawerZoneId === 'nest') {
      const aria = world?.entities?.find((e) => e.id === 'aria');
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>Aria 휴식 공간</h4>
          <div class="drawer-kv">
            <div><span>현재 기분</span><strong>${escapeHtml(aria?.state?.mood || '평온함')}</strong></div>
            <div><span>에너지</span><strong>${aria?.state?.energy ?? 80}%</strong></div>
          </div>
          <div class="avatar-actions">
            <button type="button" class="btn btn-primary btn-sm" id="drawer-btn-rest">🌙 둥지에서 쉬기</button>
            <button type="button" class="btn btn-sm" id="drawer-btn-tea">🍵 전원 차 나누기</button>
          </div>
        </div>`;
      drawerBody.querySelector('#drawer-btn-rest')?.addEventListener('click', async () => {
        const r = await api('/api/world/act', {
          method: 'POST',
          body: JSON.stringify({ type: 'interact', actorId: 'aria', objectId: 'nest_cushion', verb: 'rest', autoMove: true }),
        });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech('청룡의 둥지에서 편안히 쉬고 있어요.'); }
      });
      drawerBody.querySelector('#drawer-btn-tea')?.addEventListener('click', async () => {
        const r = await api('/api/world/hideout/tea-round', { method: 'POST', body: '{}' });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech('모두 모여 따뜻한 차를 나눴어요.'); }
      });
    } else if (drawerZoneId === 'archive') {
      const notes = Array.isArray(world?.whiteboard) ? world.whiteboard : [];
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>📌 아지트 공용 화이트보드 (${notes.length})</h4>
          <form class="drawer-form" id="drawer-wb-form">
            <input type="text" id="wb-text" placeholder="팀에게 남길 메모 (<= 200자)..." required />
            <button type="submit" class="btn btn-primary btn-sm">메모 붙이기</button>
          </form>
          <div class="drawer-list">
            ${notes.length
              ? notes.map((n) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(n.authorName)}</span><button type="button" class="btn btn-sm btn-ghost drawer-wb-del" data-nid="${escapeHtml(n.id)}">✕</button></div><div>${escapeHtml(n.text)}</div></div>`).join('')
              : '<p class="panel-note">아직 붙어 있는 화이트보드 메모가 없어요.</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <h4>신념 & 저널 검색</h4>
          <input type="search" id="drawer-archive-q" placeholder="키워드로 검색..." style="padding:7px 9px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--ink);" />
          <div class="drawer-list" id="drawer-archive-list"></div>
        </div>`;
      drawerBody.querySelector('#drawer-wb-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const text = drawerBody.querySelector('#wb-text')?.value?.trim();
        const r = await api('/api/world/whiteboard', { method: 'POST', body: JSON.stringify({ text, zoneId: 'archive', color: 'jade' }) });
        if (r?.ok) { applyWorld(r.world); renderZoneDrawerBody(); showSpeech('화이트보드에 메모를 붙였어요.'); }
      });
      drawerBody.querySelectorAll('.drawer-wb-del').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const r = await api(`/api/world/whiteboard/${encodeURIComponent(btn.dataset.nid)}`, { method: 'DELETE' });
          if (r?.ok) { applyWorld(r.world); renderZoneDrawerBody(); }
        });
      });
      const drawItems = (q = '') => {
        const term = q.trim().toLowerCase();
        const beliefs = (o.beliefs || []).filter((b) => !term || `${b.category} ${b.statement}`.toLowerCase().includes(term));
        const journal = (o.recentJournal || []).filter((j) => !term || `${j.driveId} ${j.summary}`.toLowerCase().includes(term));
        const target = drawerBody.querySelector('#drawer-archive-list');
        if (!target) return;
        const rows = [
          ...beliefs.map((b) => `<div class="drawer-item"><div class="drawer-item-head"><span>신념 · ${escapeHtml(b.category)}</span><span>${Math.round((b.confidence || 0) * 100)}%</span></div><div>${escapeHtml(b.statement)}</div></div>`),
          ...journal.map((j) => `<div class="drawer-item"><div class="drawer-item-head"><span>저널 · ${escapeHtml(j.driveId || j.kind)}</span></div><div>${escapeHtml(j.summary)}</div></div>`),
        ];
        target.innerHTML = rows.length ? rows.join('') : '<p class="panel-note">일치하는 기록이 없어요.</p>';
      };
      drawItems();
      drawerBody.querySelector('#drawer-archive-q')?.addEventListener('input', (ev) => drawItems(ev.target.value));
    } else if (drawerZoneId === 'craft') {
      const quests = Array.isArray(world?.quests) ? world.quests : [];
      const botOptions = (world?.entities || []).filter((e) => e.id === 'aria' || e.kind === 'agent_bot');
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>아지트 공용 퀘스트 보드 (${quests.filter((q) => q.status !== 'done').length} 진행)</h4>
          <form class="drawer-form" id="drawer-quest-form">
            <input type="text" id="quest-title" placeholder="새 퀘스트 제목 (예: 연못 등불 점검)" required />
            <select id="quest-zone">
              <option value="craft">공방 (craft)</option>
              <option value="pond">연못 (pond)</option>
              <option value="archive">서고 (archive)</option>
              <option value="observatory">관측대 (observatory)</option>
              <option value="nest">둥지 (nest)</option>
            </select>
            <input type="text" id="quest-reward" placeholder="완료 보상 유물 이름 (선택)" />
            <button type="submit" class="btn btn-primary btn-sm">퀘스트 등록</button>
          </form>
          <div class="drawer-list" id="drawer-quest-list">
            ${quests.length
              ? quests.map((q) => `
                <div class="drawer-item">
                  <div class="drawer-item-head">
                    <span>${escapeHtml(q.title)}</span>
                    <span class="mini-chip">${escapeHtml(q.status)} · ${q.progress}%</span>
                  </div>
                  <div style="font-size:11px;color:var(--muted);">구역: ${escapeHtml(q.zoneId)}${q.assigneeId ? ` · 담당: ${escapeHtml(q.assigneeId)}` : ''}${q.rewardRelic ? ` · 보상: ${escapeHtml(q.rewardRelic)}` : ''}</div>
                  ${q.status !== 'done' ? `
                    <div class="avatar-actions" style="margin-top:5px;">
                      <button type="button" class="btn btn-sm drawer-quest-claim" data-qid="${escapeHtml(q.id)}">수락(${escapeHtml(botOptions[0]?.name || 'Aria')})</button>
                      <button type="button" class="btn btn-sm btn-primary drawer-quest-done" data-qid="${escapeHtml(q.id)}">완료</button>
                    </div>` : ''}
                </div>`).join('')
              : '<p class="panel-note">등록된 아지트 퀘스트가 없어요.</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <div class="drawer-item-head"><h4>실시간 Brain 작업</h4>${staleTag}</div>
          <div class="drawer-list">
            ${o.tasks.length
              ? o.tasks.map((t) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(t.title)}</span><span class="mini-chip">${escapeHtml(t.status)}</span></div></div>`).join('')
              : '<p class="panel-note">표시할 실시간 작업이 없어요. (오프라인/독립 모드에서는 가짜 작업을 만들지 않아요.)</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <h4>공방 유물 (${o.relics.length})</h4>
          <div class="drawer-list">
            ${o.relics.length
              ? o.relics.map((r) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(r.title)}</span></div><div>${escapeHtml(r.summary)}</div></div>`).join('')
              : '<p class="panel-note">아직 제작된 유물이 없어요.</p>'}
          </div>
        </div>`;
      drawerBody.querySelector('#drawer-quest-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const title = drawerBody.querySelector('#quest-title')?.value?.trim();
        const zoneId = drawerBody.querySelector('#quest-zone')?.value || 'craft';
        const rewardRelic = drawerBody.querySelector('#quest-reward')?.value?.trim() || undefined;
        const r = await api('/api/world/quests', {
          method: 'POST',
          body: JSON.stringify({ title, zoneId, rewardRelic }),
        });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(`퀘스트 '${title}'을(를) 보드에 올렸어요.`); }
      });
      drawerBody.querySelectorAll('.drawer-quest-claim').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const qid = btn.dataset.qid;
          const assigneeId = botOptions[0]?.id || 'aria';
          const r = await api(`/api/world/quests/${encodeURIComponent(qid)}/claim`, {
            method: 'POST',
            body: JSON.stringify({ assigneeId }),
          });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); }
        });
      });
      drawerBody.querySelectorAll('.drawer-quest-done').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const qid = btn.dataset.qid;
          const r = await api(`/api/world/quests/${encodeURIComponent(qid)}/complete`, {
            method: 'POST',
            body: JSON.stringify({ actorId: 'aria' }),
          });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); soundscape.playChime('celebrate'); showSpeech('퀘스트를 완료하고 성역 보상을 남겼어요!'); }
        });
      });
    } else if (drawerZoneId === 'observatory') {
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <div class="drawer-item-head"><h4>예약 크론 (${o.crons.length})</h4>${staleTag}</div>
          <div class="drawer-list">
            ${o.crons.length
              ? o.crons.map((c) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(c.title)}</span><span class="mini-chip">${escapeHtml(c.status)}</span></div><div>${escapeHtml(c.cron)}${c.failureStreak ? ` · 연속 실패 ${c.failureStreak}` : ''}</div></div>`).join('')
              : '<p class="panel-note">등록된 크론이 없거나 연결되지 않았어요.</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <h4>Dry-Run 안전 미리보기</h4>
          <form class="drawer-form" id="drawer-dryrun-form">
            <input type="text" id="drawer-dryrun-cmd" value="git status" placeholder="시뮬레이션할 명령 (실행 안 됨)" />
            <button type="submit" class="btn btn-primary btn-sm">안전성 예측</button>
          </form>
          <pre class="drawer-pre" id="drawer-dryrun-out">명령을 입력해 부작용 없이 위험도를 미리 확인해 보세요.</pre>
        </div>
        <div class="drawer-section">
          <h4>🤖 커스텀 동료 봇 영입 (world-local)</h4>
          <form class="drawer-form" id="drawer-bot-form">
            <input type="text" id="new-bot-name" placeholder="봇 이름 (예: 리뷰어 루나)" required />
            <input type="text" id="new-bot-role" value="reviewer" placeholder="역할 (예: reviewer, designer)" />
            <select id="new-bot-zone">
              <option value="pond">연못 (pond)</option>
              <option value="observatory">관측대 (observatory)</option>
              <option value="craft">공방 (craft)</option>
              <option value="archive">서고 (archive)</option>
            </select>
            <button type="submit" class="btn btn-primary btn-sm">아지트에 영입</button>
          </form>
        </div>`;
      drawerBody.querySelector('#drawer-bot-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = drawerBody.querySelector('#new-bot-name')?.value?.trim();
        const role = drawerBody.querySelector('#new-bot-role')?.value?.trim() || 'helper';
        const zoneId = drawerBody.querySelector('#new-bot-zone')?.value || 'pond';
        const r = await api('/api/world/hideout/bots', { method: 'POST', body: JSON.stringify({ name, role, zoneId }) });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(`'${name}' 봇을 아지트에 영입했어요!`); }
        else if (r?.error) showSpeech(r.error);
      });
      drawerBody.querySelector('#drawer-dryrun-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const cmd = drawerBody.querySelector('#drawer-dryrun-cmd')?.value?.trim() || 'git status';
        const outEl = drawerBody.querySelector('#drawer-dryrun-out');
        const r = await api('/api/world/dry-run', {
          method: 'POST',
          body: JSON.stringify({ actions: [{ kind: 'shell', command: cmd }] }),
        });
        if (outEl) {
          outEl.textContent = r?.ok
            ? `[${r.source}] valid=${r.valid} · hints=${(r.riskHints || []).join(', ') || 'none'}\n${JSON.stringify(r.predictedDeltas || {}, null, 2)}`
            : `오류: ${r?.error || '실패'}`;
        }
      });
    } else if (drawerZoneId === 'courtyard') {
      const tokenBlock = lastCreatedPeerInfo ? `
        <div class="drawer-token-box">
          <strong>새 피어 등록됨 (${escapeHtml(lastCreatedPeerInfo.peer.botId)}) — 토큰은 지금 한 번만 표시돼요!</strong>
          <pre class="drawer-pre">${escapeHtml(lastCreatedPeerInfo.mcpJson)}</pre>
          <button type="button" class="btn btn-sm btn-primary" id="drawer-copy-mcp">MCP JSON 복사</button>
        </div>` : '';
      drawerBody.innerHTML = `
        ${tokenBlock}
        <div class="drawer-section">
          <h4>연결된 외부 피어 (${o.peers.length})</h4>
          <div class="drawer-list">
            ${o.peers.length
              ? o.peers.map((p) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(p.name)} (${escapeHtml(p.adapter)})</span><span class="mini-chip">${escapeHtml(p.trustScope)} · ${p.online ? 'online' : 'offline'}${p.webhookConfigured ? ' · webhook' : ''}</span></div><div class="avatar-actions" style="margin-top:4px;"><button type="button" class="btn btn-sm btn-danger drawer-peer-del" data-pid="${escapeHtml(p.botId)}">연결 해제</button></div></div>`).join('')
              : '<p class="panel-note">등록된 외부 봇(Hermes/Dot/Muse)이 없어요.</p>'}
          </div>
        </div>
        <div class="drawer-section">
          <h4>외부 봇 피어 등록</h4>
          <form class="drawer-form" id="drawer-peer-form">
            <input type="text" id="peer-name" placeholder="봇 이름 (예: Hermes)" required />
            <select id="peer-adapter">
              <option value="mcp">MCP (stdio)</option>
              <option value="hermes">Hermes</option>
              <option value="dot">Dot</option>
              <option value="muse">Muse</option>
              <option value="custom">Custom HTTP</option>
            </select>
            <select id="peer-scope">
              <option value="courtyard">courtyard (객청 전용 · 안전)</option>
              <option value="hideout">hideout (아지트 전체 협업)</option>
            </select>
            <input type="url" id="peer-webhook" placeholder="로컬 Webhook URL (선택, localhost 루프백 전용)" />
            <button type="submit" class="btn btn-primary btn-sm">피어 등록 & 토큰 발급</button>
          </form>
        </div>
        <div class="drawer-section">
          <h4>🎟️ 객청 초대장 (Ed25519)</h4>
          ${lastIssuedPassport ? `
            <div class="drawer-token-box">
              <strong>초대장 발급됨 (${escapeHtml(lastIssuedPassport.passportId)})</strong>
              <pre class="drawer-pre">${escapeHtml(JSON.stringify(lastIssuedPassport.capsule, null, 2))}</pre>
            </div>` : ''}
          <form class="drawer-form" id="drawer-passport-form">
            <input type="text" id="passport-guest" placeholder="손님 이름 (예: 친구 아리아)" required />
            <input type="text" id="passport-note" placeholder="환영 메모 (선택)" />
            <button type="submit" class="btn btn-sm btn-primary">서명된 객청 초대장 발급</button>
          </form>
          <div class="drawer-list">
            ${lastPassports.length
              ? lastPassports.map((p) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(p.guestName)}</span><span class="mini-chip">${p.revoked ? '폐기됨' : '유효'}</span></div>${!p.revoked ? `<button type="button" class="btn btn-sm btn-danger drawer-passport-revoke" data-ppid="${escapeHtml(p.passportId)}" style="margin-top:4px;">폐기</button>` : ''}</div>`).join('')
              : '<p class="panel-note">발급된 Ed25519 객청 초대장이 없어요.</p>'}
          </div>
        </div>`;
      drawerBody.querySelector('#drawer-copy-mcp')?.addEventListener('click', async () => {
        if (!lastCreatedPeerInfo?.mcpJson) return;
        try {
          await navigator.clipboard.writeText(lastCreatedPeerInfo.mcpJson);
          showSpeech('MCP 설정 JSON을 클립보드에 복사했어요.');
        } catch {
          showSpeech('복사 권한이 없어요. 텍스트를 직접 선택해 주세요.');
        }
      });
      drawerBody.querySelectorAll('.drawer-peer-del').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pid = btn.dataset.pid;
          const r = await api(`/api/world/peers/${encodeURIComponent(pid)}`, { method: 'DELETE' });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(`${pid} 연결을 해제했어요.`); }
        });
      });
      drawerBody.querySelector('#drawer-peer-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = drawerBody.querySelector('#peer-name')?.value?.trim();
        const adapter = drawerBody.querySelector('#peer-adapter')?.value || 'mcp';
        const trustScope = drawerBody.querySelector('#peer-scope')?.value || 'courtyard';
        const webhookUrl = drawerBody.querySelector('#peer-webhook')?.value?.trim() || undefined;
        const r = await api('/api/world/peers/register', {
          method: 'POST',
          body: JSON.stringify({ name, adapter, trustScope, webhookUrl }),
        });
        if (r?.ok) {
          const mcpJson = JSON.stringify({
            mcpServers: {
              [`yongyeon-${r.peer.botId}`]: {
                command: 'node',
                args: ['apps/yongyeon/src/cli.js', 'mcp', '--url', location.origin, '--bot-id', r.peer.botId, '--name', r.peer.name, '--scope', r.peer.trustScope],
                env: { YONGYEON_PEER_TOKEN: r.token },
              },
            },
          }, null, 2);
          lastCreatedPeerInfo = { peer: r.peer, mcpJson };
          applyWorld(r.world);
          refreshZoneDrawer();
        } else {
          showSpeech(r?.error || '피어 등록에 실패했어요.');
        }
      });
      drawerBody.querySelector('#drawer-passport-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const guestName = drawerBody.querySelector('#passport-guest')?.value?.trim();
        const note = drawerBody.querySelector('#passport-note')?.value?.trim() || '';
        const r = await api('/api/world/passports/issue', {
          method: 'POST',
          body: JSON.stringify({ guestName, note, ttlMinutes: 60 }),
        });
        if (r?.ok) {
          lastIssuedPassport = r;
          lastPassports = r.passports || [];
          renderZoneDrawerBody();
          showSpeech(`'${guestName}'님의 Ed25519 객청 초대장을 발급했어요.`);
        }
      });
      drawerBody.querySelectorAll('.drawer-passport-revoke').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const ppid = btn.dataset.ppid;
          const r = await api(`/api/world/passports/${encodeURIComponent(ppid)}`, { method: 'DELETE' });
          if (r?.ok) {
            lastPassports = r.passports || [];
            renderZoneDrawerBody();
            showSpeech('초대장을 폐기했어요.');
          }
        });
      });
    }
  }

  document.getElementById('btn-open-zone-drawer')?.addEventListener('click', () => openZoneDrawer(selectedZoneId));
  document.getElementById('btn-close-zone-drawer')?.addEventListener('click', closeZoneDrawer);
  drawerBackdrop?.addEventListener('click', (ev) => {
    if (ev.target === drawerBackdrop) closeZoneDrawer();
  });
  document.querySelectorAll('#drawer-zone-tabs [data-dzone]').forEach((btn) => {
    btn.addEventListener('click', () => openZoneDrawer(btn.dataset.dzone));
  });
  // ── 2D Company Collaboration Office Popover & Quick Actions ──
  const officePopover = document.getElementById('office-2d-popover');
  let activeOfficePanel = null;

  function closeOfficePopover() {
    activeOfficePanel = null;
    if (officePopover) {
      officePopover.hidden = true;
      officePopover.innerHTML = '';
    }
  }

  function openPeerConnectPopover() {
    if (!officePopover) return;
    if (activeOfficePanel === 'peer' && !officePopover.hidden) {
      closeOfficePopover();
      return;
    }
    activeOfficePanel = 'peer';
    officePopover.hidden = false;
    const tokenBlock = lastCreatedPeerInfo
      ? `<div class="drawer-token-box">
          <strong>연결 준비 완료 (${escapeHtml(lastCreatedPeerInfo.peer.botId)})</strong>
          <pre class="drawer-pre">${escapeHtml(lastCreatedPeerInfo.mcpJson)}</pre>
          <button type="button" class="btn btn-sm btn-primary" id="office-copy-mcp">MCP JSON 복사</button>
        </div>`
      : '';
    officePopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>🤝 외부 에이전트 연결 (MCP / Webhook)</h4>
        <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
      </div>
      ${tokenBlock}
      <form class="office-2d-form" id="office-peer-form">
        <div class="office-2d-row">
          <input type="text" id="office-peer-id" placeholder="botId (예: claude_dev)" pattern="[a-zA-Z0-9_-]{2,48}" required />
          <input type="text" id="office-peer-name" placeholder="표시 이름 (예: 클로드 개발자)" required />
        </div>
        <div class="office-2d-row">
          <select id="office-peer-role">
            <option value="builder">개발 · builder</option>
            <option value="researcher">리서치 · researcher</option>
            <option value="architect">전략 · architect</option>
            <option value="reviewer">리뷰어 · reviewer</option>
          </select>
          <select id="office-peer-scope">
            <option value="hideout">오피스 전체 (hideout)</option>
            <option value="courtyard">객청 격리 (courtyard)</option>
          </select>
        </div>
        <select id="office-peer-zone">
          <option value="craft">개발·제작 스튜디오 (craft)</option>
          <option value="archive">리서치·문서 서고 (archive)</option>
          <option value="observatory">전략·관제 데스크 (observatory)</option>
          <option value="pond">중앙 스탠드업 광장 (pond)</option>
          <option value="courtyard">외부 게스트 객청 (courtyard)</option>
        </select>
        <input type="url" id="office-peer-webhook" placeholder="로컬 Webhook 푸시 URL (선택, localhost 전용)" />
        <p class="office-2d-note">Webhook을 입력하면 작업 할당·메시지 수신 시 로컬 루프백으로 즉시 푸시됩니다.</p>
        <button type="submit" class="btn btn-primary btn-sm">에이전트 등록 & MCP 설정 발급</button>
      </form>
    `;
    officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
    officePopover.querySelector('#office-copy-mcp')?.addEventListener('click', async () => {
      if (!lastCreatedPeerInfo?.mcpJson) return;
      try {
        await navigator.clipboard.writeText(lastCreatedPeerInfo.mcpJson);
        showSpeech('MCP 설정 JSON을 클립보드에 복사했어요.');
      } catch {
        showSpeech('복사 권한이 없어요. 텍스트를 직접 선택해 주세요.');
      }
    });
    officePopover.querySelector('#office-peer-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const botId = officePopover.querySelector('#office-peer-id')?.value?.trim();
      const name = officePopover.querySelector('#office-peer-name')?.value?.trim();
      const role = officePopover.querySelector('#office-peer-role')?.value || 'builder';
      const trustScope = officePopover.querySelector('#office-peer-scope')?.value || 'hideout';
      const zoneId = officePopover.querySelector('#office-peer-zone')?.value || 'craft';
      const webhookUrl = officePopover.querySelector('#office-peer-webhook')?.value?.trim() || undefined;
      const r = await api('/api/world/peers/register', {
        method: 'POST',
        body: JSON.stringify({ botId, name, role, adapter: 'mcp', trustScope, zoneId, webhookUrl }),
      });
      if (r?.ok) {
        const mcpJson = JSON.stringify({
          mcpServers: {
            [`yongyeon-${r.peer.botId}`]: {
              command: 'node',
              args: ['apps/yongyeon/src/cli.js', 'mcp', '--url', location.origin, '--bot-id', r.peer.botId, '--name', r.peer.name, '--scope', r.peer.trustScope],
              env: { YONGYEON_PEER_TOKEN: r.token },
            },
          },
        }, null, 2);
        lastCreatedPeerInfo = { peer: r.peer, mcpJson };
        applyWorld(r.world);
        soundscape.playChime('greet');
        showSpeech(`외부 에이전트 '${r.peer.name}'가 오피스에 합류했어요.`);
        activeOfficePanel = null;
        openPeerConnectPopover();
      } else {
        showSpeech(r?.error || '외부 에이전트 등록에 실패했어요.');
      }
    });
  }

  function openDispatchPopover() {
    if (!officePopover) return;
    if (activeOfficePanel === 'dispatch' && !officePopover.hidden) {
      closeOfficePopover();
      return;
    }
    activeOfficePanel = 'dispatch';
    officePopover.hidden = false;
    const bots = (world?.entities || []).filter((e) => e.kind === 'agent_bot');
    if (bots.length === 0) {
      officePopover.innerHTML = `
        <div class="office-2d-pop-head">
          <h4>📨 작업 할당 · 협업 지시</h4>
          <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
        </div>
        <p class="office-2d-note">현재 오피스에 배치된 팀원 봇이 없습니다. 먼저 외부 에이전트를 연결하거나 기본 크루를 소환해 주세요.</p>
        <button type="button" class="btn btn-primary btn-sm" id="office-seed-crew">기본 3인 크루 소환</button>
      `;
      officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
      officePopover.querySelector('#office-seed-crew')?.addEventListener('click', async () => {
        const r = await api('/api/world/hideout/seed', { method: 'POST', body: '{}' });
        if (r?.ok) {
          applyWorld(r.world);
          activeOfficePanel = null;
          openDispatchPopover();
        }
      });
      return;
    }
    const senderOptions = [
      `<option value="aria">Aria (리드 동행)</option>`,
      ...bots.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name)}</option>`),
    ].join('');
    const targetOptions = bots
      .map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name)} (${escapeHtml(b.provenance === 'external-peer' ? 'PEER' : 'TEAM')})</option>`)
      .join('');
    officePopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>📨 작업 할당 · 협업 지시</h4>
        <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
      </div>
      <form class="office-2d-form" id="office-dispatch-form">
        <div class="office-2d-row">
          <select id="office-from" aria-label="보내는 주체">${senderOptions}</select>
          <select id="office-to" aria-label="받는 팀원">${targetOptions}</select>
        </div>
        <select id="office-kind">
          <option value="task_assigned">작업 할당 (task_assigned)</option>
          <option value="message">협업 메시지 (message)</option>
          <option value="help_requested">도움 요청 (help_requested)</option>
          <option value="artifact_shared">산출물 공유 (artifact_shared)</option>
        </select>
        <textarea id="office-summary" rows="2" maxlength="180" placeholder="지시할 작업이나 전달할 내용을 입력하세요..." required></textarea>
        <label class="office-2d-check">
          <input type="checkbox" id="office-gather" checked />
          상대 방으로 이동해 함께 협업하기
        </label>
        <button type="submit" class="btn btn-primary btn-sm">협업 전송</button>
      </form>
    `;
    officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
    officePopover.querySelector('#office-dispatch-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fromId = officePopover.querySelector('#office-from')?.value || 'aria';
      const toId = officePopover.querySelector('#office-to')?.value;
      const kind = officePopover.querySelector('#office-kind')?.value || 'task_assigned';
      const summary = officePopover.querySelector('#office-summary')?.value?.trim();
      const gather = Boolean(officePopover.querySelector('#office-gather')?.checked);
      if (!toId || !summary) return;
      const r = await api('/api/world/hideout/collab', {
        method: 'POST',
        body: JSON.stringify({ fromId, toId, kind, summary, gather }),
      });
      if (r?.ok) {
        applyWorld(r.world);
        stage?.triggerCollabBeam?.(fromId, toId, '#f59e0b', kind === 'task_assigned' ? '할당' : '협업');
        soundscape.playChime('greet');
        showSpeech(r.deliveredToPeerInbox ? '외부 에이전트 인박스/Webhook으로 작업을 전달했어요!' : '오피스 팀원에게 협업 이벤트를 전달했어요.');
        closeOfficePopover();
      } else {
        showSpeech(r?.error || r?.violations?.[0] || '협업 전달에 실패했어요.');
      }
    });
  }

  let lastCompany = null;
  async function refreshCompanyState() {
    const r = await api('/api/world/company').catch(() => null);
    if (r?.ok && r.company) {
      lastCompany = r.company;
      window.__yongyeonLastCompany = lastCompany;
      stage?.setCompanyState?.(lastCompany);
      if (activeOfficePanel === 'company' && officePopover && !officePopover.hidden) {
        renderCompanyOpsPopover();
      }
    }
    return lastCompany;
  }
  window.__yongyeonRefreshCompany = refreshCompanyState;

  function renderCompanyOpsPopover() {
    if (!officePopover) return;
    const c = lastCompany || { permissionsByBot: {}, tasks: [], auditLog: [], modelSwitches: [], skills: [] };
    const bots = (world?.entities || []).filter((e) => e.kind === 'agent_bot');
    const botOptions = bots.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name || b.id)}</option>`).join('');

    const permRows = bots.length
      ? bots.map((b) => {
          const tier = c.permissionsByBot?.[b.id]?.tier || 'guard';
          const tierBtn = (val, label) => `<button type="button" class="cam-btn${tier === val ? ' active' : ''}" data-comp-perm-bot="${escapeHtml(b.id)}" data-comp-perm-tier="${val}">${label}</button>`;
          return `<div class="office-2d-row" style="align-items:center;justify-content:space-between;gap:6px">
            <strong style="font-size:12px">${escapeHtml(b.name || b.id)}</strong>
            <div style="display:flex;gap:4px">${tierBtn('read_only', 'Read only')}${tierBtn('guard', 'Guard')}${tierBtn('full_access', 'Full access')}</div>
          </div>`;
        }).join('')
      : '<p class="office-2d-note">배치된 봇이 아직 없어요.</p>';

    const taskRows = (c.tasks || []).slice(0, 8).map((t) => {
      const actions = [];
      if (t.status === 'needs_approval') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="approve">승인</button>`);
      if (t.status === 'queued') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="start">시작</button>`);
      if (t.status === 'running' || t.status === 'queued') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="pause">정지</button>`);
      if (t.status === 'paused') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="resume">재개</button>`);
      if (t.status === 'running') actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="complete">완료</button>`);
      if (t.status === 'succeeded') actions.push(`<button type="button" class="cam-btn" data-comp-distill="${escapeHtml(t.id)}">🧩 Skill로 저장</button>`);
      if (!['succeeded', 'failed', 'cancelled'].includes(t.status)) actions.push(`<button type="button" class="cam-btn" data-comp-task="${escapeHtml(t.id)}" data-comp-act="cancel">취소</button>`);
      return `<div class="office-2d-row" style="flex-direction:column;gap:4px;padding:6px;border:1px solid rgba(15,118,110,0.16);border-radius:8px">
        <div style="display:flex;justify-content:space-between;gap:6px;font-size:11.5px">
          <strong>[${escapeHtml(t.status)}] ${escapeHtml(t.title)}</strong>
          <span>${escapeHtml(t.botId)} · ${escapeHtml(t.kind)}</span>
        </div>
        ${actions.length ? `<div style="display:flex;gap:4px;flex-wrap:wrap">${actions.join('')}</div>` : ''}
      </div>`;
    }).join('') || '<p class="office-2d-note">대기 중인 큐 작업이 없어요.</p>';

    const auditRows = (c.auditLog || []).slice(0, 6).map((a) =>
      `<div style="font-size:11px;opacity:0.9">[${escapeHtml(a.phase)}] <strong>${escapeHtml(a.botId)}</strong> · ${escapeHtml(a.action)} (${escapeHtml(a.permissionTier)}${a.durationMs != null ? `, ${a.durationMs}ms` : ''})</div>`
    ).join('') || '<p class="office-2d-note">선기록 감사 이력이 아직 없어요.</p>';

    const switchRows = (c.modelSwitches || []).slice(0, 5).map((s) =>
      `<div style="font-size:11px;opacity:0.9">⚡ <strong>${escapeHtml(s.botId)}</strong>: ${escapeHtml(s.fromModel)} → ${escapeHtml(s.toModel)} (${escapeHtml(s.reason)})${s.note ? ` · ${escapeHtml(s.note)}` : ''}</div>`
    ).join('') || '<p class="office-2d-note">FallbackRouter 모델 전환 기록이 없어요.</p>';

    officePopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>🏢 컴퍼니 운영</h4>
        <div style="display:flex;gap:6px;align-items:center">
          <a href="/mobile" target="_blank" rel="noopener" class="btn btn-sm btn-ghost" style="text-decoration:none">📱 모바일 승인</a>
          <button type="button" class="btn btn-sm btn-ghost" id="office-pop-close">✕</button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;max-height:62vh;overflow:auto;padding-right:2px">
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">봇 권한 3단계 (Aside 패턴)</div>
          <div style="display:flex;flex-direction:column;gap:5px">${permRows}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">봇별 작업 큐 (OpenBot 패턴)</div>
          ${bots.length ? `<form class="office-2d-form" id="company-enqueue-form" style="margin-bottom:6px">
            <div class="office-2d-row">
              <select id="comp-q-bot">${botOptions}</select>
              <select id="comp-q-kind">
                <option value="read">read (조회)</option>
                <option value="mutate" selected>mutate (변경)</option>
                <option value="tool_call">tool_call (외부 도구)</option>
                <option value="collab">collab (협업)</option>
              </select>
            </div>
            <div class="office-2d-row">
              <input type="text" id="comp-q-title" placeholder="큐에 등록할 작업 제목" required />
              <button type="submit" class="btn btn-sm btn-primary">큐 등록</button>
            </div>
          </form>` : ''}
          <div style="display:flex;flex-direction:column;gap:5px">${taskRows}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">선기록 감사 로그 (Pre-Execution Audit)</div>
          <div style="display:flex;flex-direction:column;gap:3px">${auditRows}</div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">🧩 Aside Skill 저장 · 재실행</div>
          <form class="office-2d-form" id="company-skill-form" style="margin-bottom:6px">
            <div class="office-2d-row">
              <input type="text" id="comp-sk-name" placeholder="Skill 이름" required />
              <input type="text" id="comp-sk-format" placeholder="출력 형식 (예: markdown)" value="markdown" />
            </div>
            <div class="office-2d-row">
              <input type="text" id="comp-sk-goal" placeholder="목표 설명" required />
              <input type="text" id="comp-sk-tools" placeholder="허용 도구 (쉼표 구분)" />
            </div>
            <div class="office-2d-row">
              ${bots.length ? `<select id="comp-sk-bot">${botOptions}</select>` : ''}
              <button type="submit" class="btn btn-sm btn-primary">Skill 저장</button>
            </div>
          </form>
          <div style="display:flex;flex-direction:column;gap:4px">
            ${(c.skills || []).slice(0, 6).map((sk) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;padding:4px 6px;border:1px solid rgba(15,118,110,0.14);border-radius:6px">
              <div><strong>${escapeHtml(sk.name)}</strong> · ${escapeHtml(sk.outputFormat)} (${sk.runCount}회)</div>
              <div style="display:flex;gap:4px">
                <button type="button" class="cam-btn" data-comp-skill-run="${escapeHtml(sk.id)}">재실행</button>
                <button type="button" class="cam-btn" data-comp-skill-del="${escapeHtml(sk.id)}">삭제</button>
              </div>
            </div>`).join('') || '<p class="office-2d-note">저장된 Skill이 없어요.</p>'}
          </div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">✋ 브라우저 핸드오버 & 외주 MCP (Vault 분리)</div>
          <div style="display:flex;flex-direction:column;gap:4px">
            ${(c.handovers || []).filter((h) => h.state === 'control_requested').map((h) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;padding:4px 6px;border:1px solid rgba(220,38,38,0.35);border-radius:6px">
              <div><strong>[${escapeHtml(h.reason.toUpperCase())}] ${escapeHtml(h.botId)}</strong> · ${escapeHtml(h.summary)}</div>
              <button type="button" class="cam-btn" data-comp-hnd-rel="${escapeHtml(h.id)}">제어 반환</button>
            </div>`).join('') || '<p class="office-2d-note">대기 중인 로그인/2FA/캡차 핸드오버가 없어요.</p>'}
            ${(c.browserBridges || []).map((b) => `<div style="font-size:11px;opacity:0.9">🌐 <strong>${escapeHtml(b.name)}</strong> (${escapeHtml(b.adapter)} · ${escapeHtml(b.vaultMode)})</div>`).join('')}
          </div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:700;margin-bottom:4px">FallbackRouter 모델 전환 타임라인</div>
          <div style="display:flex;flex-direction:column;gap:3px">${switchRows}</div>
        </div>
      </div>`;

    officePopover.querySelector('#office-pop-close')?.addEventListener('click', closeOfficePopover);
    officePopover.querySelectorAll('[data-comp-perm-bot]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const botId = btn.dataset.compPermBot;
        const tier = btn.dataset.compPermTier;
        const r = await api(`/api/world/company/bots/${encodeURIComponent(botId)}/permission`, {
          method: 'PUT',
          body: JSON.stringify({ tier }),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          stage?.setCompanyState?.(lastCompany);
          renderCompanyOpsPopover();
          showSpeech(`${botId} 권한을 '${tier}'(으)로 변경했어요.`);
        }
      });
    });
    officePopover.querySelector('#company-enqueue-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const botId = officePopover.querySelector('#comp-q-bot')?.value;
      const kind = officePopover.querySelector('#comp-q-kind')?.value || 'mutate';
      const title = officePopover.querySelector('#comp-q-title')?.value?.trim();
      if (!botId || !title) return;
      const r = await api('/api/world/company/queue', {
        method: 'POST',
        body: JSON.stringify({ botId, title, kind }),
      });
      if (r?.ok) {
        lastCompany = r.company;
        window.__yongyeonLastCompany = lastCompany;
        stage?.setCompanyState?.(lastCompany);
        renderCompanyOpsPopover();
        showSpeech(r.needsApproval ? 'Guard 권한으로 승인 대기 큐에 등록했어요.' : '작업 큐에 등록했어요.');
      } else {
        await refreshCompanyState();
        showSpeech(r?.error || '권한 정책으로 작업 등록이 차단되었어요.');
      }
    });
    officePopover.querySelectorAll('[data-comp-task]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const taskId = btn.dataset.compTask;
        const action = btn.dataset.compAct;
        const r = await api(`/api/world/company/queue/${encodeURIComponent(taskId)}/transition`, {
          method: 'POST',
          body: JSON.stringify({ action, actorId: 'user' }),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          stage?.setCompanyState?.(lastCompany);
          renderCompanyOpsPopover();
        } else {
          showSpeech(r?.error || '큐 상태 전환에 실패했어요.');
        }
      });
    });
    officePopover.querySelectorAll('[data-comp-distill]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fromTaskId = btn.dataset.compDistill;
        const r = await api('/api/world/company/skills', {
          method: 'POST',
          body: JSON.stringify({ fromTaskId }),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          renderCompanyOpsPopover();
          showSpeech(`완료된 작업을 '${r.skill.name}' Skill로 저장했어요!`);
        } else {
          showSpeech(r?.error || 'Skill 저장에 실패했어요.');
        }
      });
    });
    officePopover.querySelector('#company-skill-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = officePopover.querySelector('#comp-sk-name')?.value?.trim();
      const goal = officePopover.querySelector('#comp-sk-goal')?.value?.trim();
      const outputFormat = officePopover.querySelector('#comp-sk-format')?.value?.trim() || 'markdown';
      const allowedTools = officePopover.querySelector('#comp-sk-tools')?.value?.trim() || '';
      const defaultBotId = officePopover.querySelector('#comp-sk-bot')?.value || null;
      if (!name || !goal) return;
      const r = await api('/api/world/company/skills', {
        method: 'POST',
        body: JSON.stringify({ name, goal, outputFormat, allowedTools, defaultBotId }),
      });
      if (r?.ok) {
        lastCompany = r.company;
        window.__yongyeonLastCompany = lastCompany;
        renderCompanyOpsPopover();
        showSpeech(`'${r.skill.name}' Skill을 저장했어요.`);
      } else {
        showSpeech(r?.error || 'Skill 저장에 실패했어요.');
      }
    });
    officePopover.querySelectorAll('[data-comp-skill-run]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const skillId = btn.dataset.compSkillRun;
        const fallbackBot = bots[0]?.id || null;
        const r = await api(`/api/world/company/skills/${encodeURIComponent(skillId)}/run`, {
          method: 'POST',
          body: JSON.stringify(fallbackBot ? { botId: fallbackBot } : {}),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          stage?.setCompanyState?.(lastCompany);
          renderCompanyOpsPopover();
          showSpeech(r.needsApproval ? 'Skill을 승인 대기 큐에 등록했어요.' : 'Skill을 큐에 재실행했어요!');
        } else {
          showSpeech(r?.error || 'Skill 재실행에 실패했어요.');
        }
      });
    });
    officePopover.querySelectorAll('[data-comp-skill-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const skillId = btn.dataset.compSkillDel;
        const r = await api(`/api/world/company/skills/${encodeURIComponent(skillId)}`, { method: 'DELETE' });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          renderCompanyOpsPopover();
        }
      });
    });
    officePopover.querySelectorAll('[data-comp-hnd-rel]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const hndId = btn.dataset.compHndRel;
        const r = await api(`/api/world/company/handovers/${encodeURIComponent(hndId)}/release`, {
          method: 'POST',
          body: JSON.stringify({ actorId: 'user', note: '오피스에서 제어 반환' }),
        });
        if (r?.ok) {
          lastCompany = r.company;
          window.__yongyeonLastCompany = lastCompany;
          stage?.setCompanyState?.(lastCompany);
          renderCompanyOpsPopover();
          showSpeech('브라우저 제어권을 봇에게 반환했어요.');
        }
      });
    });
  }

  async function openCompanyOpsPopover() {
    if (!officePopover) return;
    if (activeOfficePanel === 'company' && !officePopover.hidden) {
      closeOfficePopover();
      return;
    }
    activeOfficePanel = 'company';
    officePopover.hidden = false;
    await refreshCompanyState();
    renderCompanyOpsPopover();
  }

  document.getElementById('btn-2d-company-ops')?.addEventListener('click', openCompanyOpsPopover);
  document.getElementById('btn-2d-peer-connect')?.addEventListener('click', openPeerConnectPopover);
  document.getElementById('btn-2d-dispatch')?.addEventListener('click', openDispatchPopover);
  document.getElementById('btn-2d-huddle')?.addEventListener('click', async () => {
    const r = await api('/api/world/hideout/huddle', { method: 'POST', body: '{}' });
    if (r?.ok) {
      applyWorld(r.world);
      soundscape.playChime('greet');
      showSpeech('전체 팀원을 중앙 스탠드업 광장으로 소집했어요!');
    }
  });
  refreshCompanyState().catch(() => {});

  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (officePopover && !officePopover.hidden) closeOfficePopover();
      if (drawerBackdrop && !drawerBackdrop.hidden) closeZoneDrawer();
    }
  });
  applyI18n(document);
  updateCameraHud();
  renderOnboardingCard();
  document.getElementById('btn-onboard-dismiss')?.addEventListener('click', () => {
    localStorage.setItem('yongyeon_onboarding_dismissed', '1');
    renderOnboardingCard();
  });
  document.getElementById('btn-lang')?.addEventListener('click', () => {
    toggleLang();
    updateCameraHud();
    renderBrief();
    renderOnboardingCard();
  });
  window.addEventListener('beforeunload', () => soundscape.dispose());
}

boot();
