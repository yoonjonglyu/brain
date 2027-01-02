// apps/yongyeon/src/renderers/web-play/app.js
// 4-Shell orchestrator (Play / Work / Live / Lab & Mods) uniting Yongyeon UI controllers.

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
import { createProgressionHudController } from './play/progression-hud.js';
import { createFocusWhiteboardController } from './work/focus-whiteboard.js';
import { createShellRouter } from './shells/shell-router.js';
import { createProjectionToggleController } from './shells/projection-toggle.js';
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
let progressionHud = null;
let focusWhiteboard = null;
let shellRouter = null;
let projectionToggle = null;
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

function switchTab(tabId, opts) {
  shellRouter?.switchTab(tabId, opts);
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
  onToggleRendererShell: () => shellRouter?.switchTab(state.activeShell === 'play' ? 'work' : 'play'),
});
projectionToggle = createProjectionToggleController({
  api, t, showSpeech,
});
shellRouter = createShellRouter({
  state, stageCtrl, modsPanel,
  onProjectionRefresh: () => { void projectionToggle.refresh(); },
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
  getMetaverseHud: () => hudCompat,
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
progressionHud = createProgressionHudController({
  api, escapeHtml, t, getLang, soundscape,
  getWorld: () => state.world,
  getStage: () => state.stage,
  triggerEmote: (em, txt) => stageCtrl.triggerEmote(em, txt),
  renderSpiritsRail: () => hideoutPanel.renderSpiritsRail(),
  onOpenAuroraFilter: () => broadcastBooth?.openAuroraFilter(),
});
focusWhiteboard = createFocusWhiteboardController({
  api, escapeHtml, t, showSpeech, soundscape,
  getWorld: () => state.world,
  getStage: () => state.stage,
  triggerEmote: (em, txt) => stageCtrl.triggerEmote(em, txt),
  onFocusSessionComplete: ({ minutes, reward }) => progressionHud.recordFocusSession({ minutes, reward }),
});
const hudCompat = {
  ...progressionHud,
  closePopoversIfOpen: () => focusWhiteboard.closeIfOpen() || progressionHud.closeIfOpen(),
};
broadcastBooth = createBroadcastBoothController({
  api, escapeHtml, t, getLang, showSpeech, soundscape,
  metaverseHud: hudCompat,
  getWorld: () => state.world,
  getStage: () => state.stage,
  getActiveTab: () => state.activeTab,
  getChatTarget: () => state.selectedChatTargetId || '',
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
  stageCtrl.mount();
  feedPanel.mount();
  hideoutPanel.mount();
  chatVoice.mount();
  avatarCtrl.mount();
  progressionHud.mount();
  focusWhiteboard.mount();
  shellRouter.mount();
  projectionToggle.mount();
  broadcastBooth.mount();
  zoneDrawer.mount();
  officePopovers.mount();
  collabHub.mount();

  projectionToggle.refresh().catch(() => {});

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

  shellRouter.restoreInitialShell();

  connectWorldStream({
    state, soundscape, showSpeech, applyWorld, avatarCtrl, stageCtrl,
    hideoutPanel, chatVoice, modsPanel, modPlayHud, coopGameHud,
    progressionHud,
    focusWhiteboard,
    projectionToggle,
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
    void projectionToggle.refresh();
  });
  window.addEventListener('beforeunload', () => soundscape.dispose());
}

boot();
