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
import { createCollabHubController } from './ui/collab-hub.js';
import { connectWorldStream } from './ui/world-stream.js';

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
let collabHub = null;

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
    showSpeech(t('play.coopReward', { pts }));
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
    const titleObj = rewards?.[0]?.title;
    const title = (getLang() === 'en' ? titleObj?.en || titleObj?.ko : titleObj?.ko || titleObj?.en) || rewards?.[0]?.itemId || t('play.modRelicDefault');
    showSpeech(t('play.modRewardToast', { title }));
    soundscape.playChime?.('celebrate');
  },
  onAvatarEquip: (preset) => {
    const pName = (getLang() === 'en' ? preset?.name?.en || preset?.name?.ko : preset?.name?.ko || preset?.name?.en) || preset?.id;
    if (preset?.archetype) {
      stageCtrl?.syncAgentVrmsToStage();
      showSpeech(t('play.modAvatarBot', { archetype: preset.archetype, name: pName }));
    } else if (preset?.assetUrl) {
      lastEquippedAriaMod = true;
      state.stage?.loadCustomAvatar?.(preset.assetUrl, preset.format || 'glb');
      showSpeech(t('play.modAvatarWear', { name: pName }));
    } else if (preset) {
      showSpeech(t('play.modAvatarPreset', { name: pName }));
    } else {
      stageCtrl?.syncAgentVrmsToStage();
      if (lastEquippedAriaMod) {
        lastEquippedAriaMod = false;
        state.stage?.resetDefaultAvatar?.();
        showSpeech(t('play.modAvatarResetAria'));
      } else {
        showSpeech(t('play.modAvatarCleared'));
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
  state, api, t, soundscape, showSpeech, applyWorld,
  refreshBrief: () => feedPanel.refreshBrief(),
  renderTopHud: () => feedPanel.renderTopHud(),
  getApplyAvatarToStage: () => avatarCtrl?.applyAvatarToStage,
});
feedPanel = createFeedPanelController({
  state, api, escapeHtml, t, getLang, soundscape, showSpeech, applyWorld, switchTab,
  ensureStageInitialized: () => stageCtrl.ensureStageInitialized(),
  updateCameraHud: () => stageCtrl.updateCameraHud(),
});
hideoutPanel = createHideoutPanelController({
  state, api, escapeHtml, t, getLang, soundscape, showSpeech, applyWorld,
  refreshBrief: () => feedPanel.refreshBrief(),
  ensureStageInitialized: () => stageCtrl.ensureStageInitialized(),
  updateCameraHud: () => stageCtrl.updateCameraHud(),
  syncAgentVrmsToStage: () => stageCtrl.syncAgentVrmsToStage(),
  setChatTarget: (id) => chatVoice.setChatTarget(id),
  getMetaverseHud: () => metaverseHud,
});
chatVoice = createChatVoiceController({
  state, api, escapeHtml, getLang, showSpeech, applyWorld, switchTab,
  refreshBrief: () => feedPanel.refreshBrief(),
  renderHideoutPanel: () => hideoutPanel.renderHideoutPanel(),
  runRollout: (goal) => feedPanel.runRollout(goal),
});
avatarCtrl = createAvatarController({
  state, showSpeech, switchTab,
  renderOnboardingCard: () => feedPanel.renderOnboardingCard(),
  ensureStageInitialized: () => stageCtrl.ensureStageInitialized(),
});
metaverseHud = createMetaverseHudController({
  api, escapeHtml, t, getLang, showSpeech, soundscape,
  getWorld: () => state.world,
  getStage: () => state.stage,
  triggerEmote: (em, txt) => stageCtrl.triggerEmote(em, txt),
  renderSpiritsRail: () => hideoutPanel.renderSpiritsRail(),
  onOpenAuroraFilter: () => broadcastBooth?.openAuroraFilter(),
});
broadcastBooth = createBroadcastBoothController({
  api, escapeHtml, t, getLang, showSpeech, soundscape, metaverseHud,
  getWorld: () => state.world,
  getStage: () => state.stage,
  getActiveTab: () => state.activeTab,
  getPreferredRenderer: () => state.preferredRenderer,
  setPreferredRenderer: (v) => { state.preferredRenderer = v; },
  setActiveCamPreset: (v) => { state.activeCamPreset = v; },
  ensureStageInitialized: () => stageCtrl.ensureStageInitialized(),
  updateCameraHud: () => stageCtrl.updateCameraHud(),
  getVoiceReplyEnabled: () => state.voiceReplyEnabled,
  triggerEmote: (em, txt) => stageCtrl.triggerEmote(em, txt),
  gameSettings: state.gameSettings,
  saveGameSettings: () => state.saveGameSettings(),
  applyGameSettingsToStage: () => stageCtrl.applyGameSettingsToStage(),
  syncAgentVrmsToStage: () => stageCtrl.syncAgentVrmsToStage(),
  renderSpiritsRail: () => hideoutPanel.renderSpiritsRail(),
});
zoneDrawer = createZoneDrawerController({
  api, escapeHtml, applyWorld, showSpeech, soundscape,
  getWorld: () => state.world,
  getSelectedZoneId: () => state.selectedZoneId,
});
officePopovers = createOfficePopoversController({
  api, escapeHtml, applyWorld, showSpeech, soundscape, zoneDrawer,
  getWorld: () => state.world,
  getStage: () => state.stage,
});
collabHub = createCollabHubController({
  api, escapeHtml, applyWorld, showSpeech, soundscape,
  getWorld: () => state.world,
  getStage: () => state.stage,
});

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
  collabHub.mount();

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

  connectWorldStream({
    state, soundscape, applyWorld, avatarCtrl, stageCtrl,
    hideoutPanel, chatVoice, modsPanel, modPlayHud, coopGameHud,
    getCollabHub: () => collabHub,
  });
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
      if (collabHub.isOpen()) collabHub.close();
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
