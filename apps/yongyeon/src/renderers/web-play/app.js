// apps/yongyeon/src/renderers/web-play/app.js
// Slim 3-tab orchestrator uniting the Proactive Feed, 3D Ink-Wash Sansa Stage, Make/World-Model Lab, and UI controllers.

import { createSanctuarySoundscape } from './soundscape.js';
import { t, getLang, applyI18n, toggleLang } from './i18n.js';
import { createModsPanelController } from './mods-panel.js';
import { createModPlayHudController, retainModOverlay } from './mod-play-hud.js';
import { createCoopGameHudController } from './coop-game-hud.js';
import { createAppState, api, escapeHtml, showSpeech } from './ui/state.js';
import { createStageController } from './ui/stage-controller.js';
import { createFeedPanelController } from './ui/feed-panel.js';
import { createHideoutPanelController } from './ui/hideout-panel.js';
import { createChatVoiceController } from './ui/chat-voice-controller.js';
import { createAvatarController } from './ui/avatar-controller.js';
import { createMetaverseHudController } from './ui/metaverse-hud.js';
import { createBroadcastBoothController } from './ui/broadcast-booth.js';
import { createZoneDrawerController } from './ui/zone-drawer.js';
import { createOfficePopoversController } from './ui/office-popovers.js';

const state = createAppState();
const soundscape = createSanctuarySoundscape();

let stageCtrl = null;
let feedPanel = null;
let hideoutPanel = null;
let chatVoice = null;
let avatarCtrl = null;
let metaverseHud = null;
let broadcastBooth = null;
let zoneDrawer = null;
let officePopovers = null;

const modsPanel = createModsPanelController({
  getLang,
  onRegistryChange: () => modPlayHud.refresh(),
});

const coopGameHud = createCoopGameHudController({
  getLang,
  onBeaconPulse: (beaconId) => {
    state.stage?.pulseCoopBeacon?.(beaconId);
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
    if (state.world) {
      state.world = { ...state.world, modOverlay: nextOverlay };
      state.stage?.update?.(state.world);
      stageCtrl?.syncAgentVrmsToStage();
    }
  },
  onRewardToast: (rewards) => {
    const title = rewards?.[0]?.title?.ko || rewards?.[0]?.itemId || '모드 유물';
    showSpeech(`✨ 모드 보상 획득: ${title}`);
    soundscape.playChime?.('celebrate');
  },
  onAvatarEquip: (preset) => {
    if (preset?.archetype) {
      stageCtrl?.syncAgentVrmsToStage();
      showSpeech(`🤖 ${preset.archetype} 모드 아바타 적용: ${preset.name?.ko || preset.id}`);
    } else if (preset?.assetUrl) {
      lastEquippedAriaMod = true;
      state.stage?.loadCustomAvatar?.(preset.assetUrl, preset.format || 'glb');
      showSpeech(`👘 모드 아바타 착용: ${preset.name?.ko || preset.id}`);
    } else if (preset) {
      showSpeech(`👘 모드 아바타 프리셋 적용: ${preset.name?.ko || preset.id}`);
    } else {
      stageCtrl?.syncAgentVrmsToStage();
      if (lastEquippedAriaMod) {
        lastEquippedAriaMod = false;
        state.stage?.resetDefaultAvatar?.();
        showSpeech('👘 기본 아리아 아바타로 복귀했습니다.');
      } else {
        showSpeech('🤖 모드 아바타 선택을 해제했습니다.');
      }
    }
    soundscape.playChime?.('jade');
  },
});

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tabId}`));
  if (tabId === 'sanctuary') {
    stageCtrl.ensureStageInitialized().then(() => {
      requestAnimationFrame(() => {
        state.stage?.resize();
        state.stage?.update(state.world);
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

function applyWorld(nextWorld, nextBridge, { force = false } = {}) {
  if (!nextWorld) return;
  const previousOverlay = state.world?.modOverlay;
  nextWorld = retainModOverlay(nextWorld, state.world);
  const overlayChanged = nextWorld.modOverlay !== previousOverlay;
  if (nextBridge) state.bridge = nextBridge;
  const nextKey = `${nextWorld.clock?.tickSeq ?? -1}|${state.bridge?.mode || ''}|${state.bridge?.lastSyncedAt || ''}|${(nextWorld.entities || []).length}|${(nextWorld.pendingApprovals || []).length}`;
  if (!force && nextKey === state.lastAppliedKey && !overlayChanged) {
    state.world = nextWorld;
    return;
  }
  state.lastAppliedKey = nextKey;
  state.world = nextWorld;
  const aria = state.world.entities.find((e) => e.id === 'aria');
  if (aria) {
    state.selectedZoneId = aria.zoneId;
    const expr = aria.state?.expression || 'idle';
    const brandImg = document.getElementById('brand-avatar');
    const briefImg = document.getElementById('brief-aria-img');
    if (brandImg) brandImg.src = `/api/assets/aria/${expr}.png`;
    if (briefImg) briefImg.src = `/api/assets/aria/${expr}.png`;
  }

  feedPanel.renderTopHud();
  feedPanel.renderOnboardingCard();
  feedPanel.renderFeed();
  hideoutPanel.renderSanctuaryDock();
  hideoutPanel.renderDollSoulPanel();
  hideoutPanel.renderSpiritsRail();
  hideoutPanel.renderDollMemoryCard();
  feedPanel.renderEventsAndObs();
  if (overlayChanged) modPlayHud.applyOverlay(state.world.modOverlay);
  state.stage?.update(state.world);
  stageCtrl.syncAgentVrmsToStage();
}

// Instantiate UI controllers
stageCtrl = createStageController({
  state,
  api,
  t,
  soundscape,
  showSpeech,
  applyWorld,
  refreshBrief: () => feedPanel.refreshBrief(),
  renderTopHud: () => feedPanel.renderTopHud(),
  getApplyAvatarToStage: () => avatarCtrl?.applyAvatarToStage,
});

feedPanel = createFeedPanelController({
  state,
  api,
  escapeHtml,
  t,
  getLang,
  soundscape,
  showSpeech,
  applyWorld,
  switchTab,
  ensureStageInitialized: () => stageCtrl.ensureStageInitialized(),
  updateCameraHud: () => stageCtrl.updateCameraHud(),
});

hideoutPanel = createHideoutPanelController({
  state,
  api,
  escapeHtml,
  t,
  getLang,
  soundscape,
  showSpeech,
  applyWorld,
  refreshBrief: () => feedPanel.refreshBrief(),
  ensureStageInitialized: () => stageCtrl.ensureStageInitialized(),
  updateCameraHud: () => stageCtrl.updateCameraHud(),
  syncAgentVrmsToStage: () => stageCtrl.syncAgentVrmsToStage(),
  setChatTarget: (id) => chatVoice.setChatTarget(id),
  getMetaverseHud: () => metaverseHud,
});

chatVoice = createChatVoiceController({
  state,
  api,
  escapeHtml,
  getLang,
  showSpeech,
  applyWorld,
  refreshBrief: () => feedPanel.refreshBrief(),
  renderHideoutPanel: () => hideoutPanel.renderHideoutPanel(),
  runRollout: (goal) => feedPanel.runRollout(goal),
  switchTab,
});

avatarCtrl = createAvatarController({
  state,
  showSpeech,
  renderOnboardingCard: () => feedPanel.renderOnboardingCard(),
  switchTab,
  ensureStageInitialized: () => stageCtrl.ensureStageInitialized(),
});

metaverseHud = createMetaverseHudController({
  api,
  escapeHtml,
  t,
  getLang,
  getWorld: () => state.world,
  getStage: () => state.stage,
  showSpeech,
  soundscape,
  triggerEmote: (em, txt) => stageCtrl.triggerEmote(em, txt),
  renderSpiritsRail: () => hideoutPanel.renderSpiritsRail(),
  onOpenAuroraFilter: () => broadcastBooth?.openAuroraFilter(),
});

broadcastBooth = createBroadcastBoothController({
  api,
  escapeHtml,
  t,
  getLang,
  getWorld: () => state.world,
  getStage: () => state.stage,
  getActiveTab: () => state.activeTab,
  getPreferredRenderer: () => state.preferredRenderer,
  setPreferredRenderer: (v) => { state.preferredRenderer = v; },
  setActiveCamPreset: (v) => { state.activeCamPreset = v; },
  ensureStageInitialized: () => stageCtrl.ensureStageInitialized(),
  updateCameraHud: () => stageCtrl.updateCameraHud(),
  getVoiceReplyEnabled: () => state.voiceReplyEnabled,
  showSpeech,
  soundscape,
  triggerEmote: (em, txt) => stageCtrl.triggerEmote(em, txt),
  metaverseHud,
  gameSettings: state.gameSettings,
  saveGameSettings: () => state.saveGameSettings(),
  applyGameSettingsToStage: () => stageCtrl.applyGameSettingsToStage(),
  syncAgentVrmsToStage: () => stageCtrl.syncAgentVrmsToStage(),
  renderSpiritsRail: () => hideoutPanel.renderSpiritsRail(),
});

zoneDrawer = createZoneDrawerController({
  api,
  escapeHtml,
  getWorld: () => state.world,
  getSelectedZoneId: () => state.selectedZoneId,
  applyWorld,
  showSpeech,
  soundscape,
});

officePopovers = createOfficePopoversController({
  api,
  escapeHtml,
  getWorld: () => state.world,
  getStage: () => state.stage,
  applyWorld,
  showSpeech,
  soundscape,
  zoneDrawer,
});

function connectWorldStream() {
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
      avatarCtrl.renderAvatarStatus(data.avatar || null);
      if (state.stage?.mode === '3d') avatarCtrl.applyAvatarToStage(data.avatar || null).catch(() => {});
    } catch {}
  });
  es.addEventListener('agent_avatar', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (!data?.botId) return;
      if (data.avatar?.url) state.agentVrmMap[data.botId] = data.avatar;
      else delete state.agentVrmMap[data.botId];
      stageCtrl.syncAgentVrmsToStage();
      hideoutPanel.renderSpiritsRail();
    } catch {}
  });
  es.addEventListener('choreography', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.motionClip && state.stage?.mode === '3d') {
        state.stage.playMotionClip?.(data.motionClip, { once: data.motionClip.startsWith('emote_') });
      }
      if (data?.emote === 'celebrate' || data?.emote === 'sparkle') soundscape.playChime('celebrate');
      else if (data?.emote === 'wave' || data?.emote === 'tea') soundscape.playChime('greet');
    } catch {}
  });
  es.addEventListener('peer_state', () => {
    void chatVoice.refreshUnifiedAgents();
  });
  es.addEventListener('character_react', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (!data?.botId) return;
      if (state.stage?.mode === '3d') {
        state.stage.reactBot?.(data.botId, {
          reaction: data.reaction || 'speak',
          bubbleText: data.bubbleText || '',
          lookAtId: data.lookAtId || 'user',
          durationMs: data.durationMs || 6000,
        });
      }
      if (data.reaction === 'speak' || data.reaction === 'celebrate') {
        soundscape.playChime?.(data.reaction === 'celebrate' ? 'celebrate' : 'greet');
      }
      if (state.selectedChatTargetId && state.selectedChatTargetId === data.botId) {
        void chatVoice.refreshSelectedBotThread(state.selectedChatTargetId);
      }
      void chatVoice.refreshUnifiedAgents();
    } catch {}
  });
  es.addEventListener('collab', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.fromId && data?.toId) {
        state.stage?.triggerCollabBeam?.(data.fromId, data.toId, data.kind === 'task_assigned' ? 0xfbbf24 : 0x62d8b4);
        if (state.stage?.mode === '3d' && data.fromId !== 'user' && data.fromId !== 'aria') {
          state.stage.reactBot?.(data.fromId, {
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
    if (state.activeTab === 'mods') modsPanel.refresh().catch(() => {});
    modPlayHud.refresh().catch(() => {});
  });
  es.addEventListener('mod_runtime', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.modOverlay) {
        modPlayHud.applyOverlay(data.modOverlay);
        if (state.world) {
          state.world = { ...state.world, modOverlay: data.modOverlay };
          state.stage?.update?.(state.world);
          stageCtrl.syncAgentVrmsToStage();
        }
      }
    } catch {}
  });
  es.addEventListener('coop_game', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.state) coopGameHud.applyState(data.state);
      if (data?.beaconId) state.stage?.pulseCoopBeacon?.(data.beaconId);
    } catch {}
  });
}

async function boot() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  stageCtrl.mount();
  feedPanel.mount();
  hideoutPanel.mount();
  chatVoice.mount();
  avatarCtrl.mount();
  metaverseHud.mount();
  broadcastBooth.mount();
  zoneDrawer.mount();
  officePopovers.mount();

  const [st, br, rt, av] = await Promise.all([
    api('/api/world/state'),
    api('/api/world/brief'),
    api('/api/world/routines'),
    api('/api/world/avatar').catch(() => null),
  ]);
  if (av?.ok) avatarCtrl.renderAvatarStatus(av.avatar);
  if (rt?.ok) { state.routines = rt.routines; feedPanel.renderRoutines(); }
  if (br?.ok) { state.briefData = br.brief; state.setupData = br.setup; }
  if (st?.ok) applyWorld(st.world, st.bridge);
  if (state.briefData) feedPanel.renderBrief();
  if (state.activeTab === 'sanctuary') {
    stageCtrl.ensureStageInitialized().then(() => {
      requestAnimationFrame(() => {
        state.stage?.resize?.();
        state.stage?.update?.(state.world);
      });
    });
  }

  connectWorldStream();
  void chatVoice.refreshUnifiedAgents();
  modPlayHud.refresh().catch(() => {});

  window.addEventListener('yongyeon:mod-interact', (ev) => {
    const d = ev?.detail || {};
    if (d.targetId) modPlayHud.interactTarget(d.targetId, d.verb || 'interact').catch(() => {});
    else if (d.zoneId) modPlayHud.visitZone(d.zoneId).catch(() => {});
  });
  document.getElementById('btn-coop-games')?.addEventListener('click', () => {
    coopGameHud.toggle().catch(() => {});
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (officePopovers.isOpen()) officePopovers.close();
      if (zoneDrawer.isOpen()) zoneDrawer.close();
    }
  });

  applyI18n(document);
  stageCtrl.updateCameraHud();
  feedPanel.renderOnboardingCard();
  document.getElementById('btn-lang')?.addEventListener('click', () => {
    toggleLang();
    stageCtrl.updateCameraHud();
    feedPanel.renderBrief();
    feedPanel.renderOnboardingCard();
  });
  window.addEventListener('beforeunload', () => soundscape.dispose());
}

boot();
