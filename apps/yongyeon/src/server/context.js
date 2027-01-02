// apps/yongyeon/src/server/context.js
// Layered ServerContext assembling Core, Play, Work, and one-way projection adapters.

import { YongyeonKernel } from '../kernel/world-kernel.js';
import { createDomainEventBus } from '../core/event-bus.js';
import { createAvatarPresetProvider } from '../core/avatar-preset-provider.js';
import { createPlayDomain } from '../domains/play/index.js';
import { createPlayProgressionService } from '../domains/play/progression/progression-service.js';
import { createWorkDomain } from '../domains/work/index.js';
import { createWorkToPlayProjector } from '../adapters/work-to-play-projector.js';
import { BrainBridgeClient } from '../bridge/brain-bridge.js';
import { createLiveStudioStore } from '../embodiment/live-studio.js';
import { createPeerGateway } from '../peers/peer-gateway.js';
import { createPeerRunner } from '../peers/peer-runner.js';
import { createCollabRoomService } from '../peers/collab-rooms.js';
import { createCollabDagService } from '../peers/collab-dag.js';
import { createPassportAuthority } from '../peers/passport.js';
import { createCompanyService } from '../company/company-service.js';
import { ModStore } from '../mods/store.js';
import { ModRegistry } from '../mods/registry.js';
import { ModGameplayRuntime } from '../mods/commands.js';
import { ModCatalogService } from '../mods/catalog.js';
import { CoopGamesEngine } from '../games/coop-games.js';
import { createOwnerAuth, deriveModCatalogSigningSecret } from '../mods/owner-auth.js';
import {
  VALID_AGENT_ARCHETYPES,
  createAvatarStore,
  createAgentAvatarStore,
} from './avatar-store.js';

const PLAY_ONLY_EVENTS = new Set([
  'choreography',
  'coop_game',
  'mod_registry',
  'mod_state',
  'avatar',
  'agent_avatar',
  'metaverse',
  'progression',
  'projection_settings',
  'play.event',
]);

const WORK_ONLY_EVENTS = new Set([
  'company',
  'dag_task',
  'artifact',
  'room_state',
  'room_message',
  'peer_state',
  'office',
  'work_item',
  'work_whiteboard',
  'work_focus',
  'work_deck',
  'work.event',
]);

const MOBILE_EVENTS = new Set([
  'mobile.briefing_event',
  'company',
  'handover',
  'companion',
  'voice_status',
  'office',
  'doll_activity',
]);

function inferBroadcastScope(event) {
  if (PLAY_ONLY_EVENTS.has(event)) return 'play';
  if (WORK_ONLY_EVENTS.has(event)) return 'work';
  return 'all';
}

export function createServerContext({
  dbPath,
  enableBrainBridge = true,
  peerRateLimitPerMin = 20,
  peerMaxHops = 3,
  bridgeOptions = {},
  agentVrmCacheDir,
}) {
  let lastUserActivityAt = Date.now();
  let ambientStepIndex = 0;

  const eventBus = createDomainEventBus();
  const kernel = new YongyeonKernel({ dbPath });
  const sseClients = new Set();
  const sseClientScopes = new WeakMap();

  const mobileBriefingLog = [];
  const activeMobileDispatches = new Map();

  const registerSseClient = (res, scope = 'all') => {
    const normalized = scope === 'play' || scope === 'work' || scope === 'mobile' ? scope : 'all';
    sseClientScopes.set(res, normalized);
    sseClients.add(res);
  };

  const unregisterSseClient = (res) => {
    sseClients.delete(res);
    sseClientScopes.delete(res);
  };

  const broadcastScoped = (scope, event, data) => {
    const targetScope = scope === 'play' || scope === 'work' || scope === 'mobile' ? scope : 'all';
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of Array.from(sseClients)) {
      if (res.writableEnded || res.destroyed) {
        unregisterSseClient(res);
        continue;
      }
      // Peer streams share shutdown bookkeeping only. Their bot-scoped subscriptions deliver events.
      if (!sseClientScopes.has(res)) continue;
      const clientScope = sseClientScopes.get(res);
      if (clientScope === 'mobile') {
        if (!MOBILE_EVENTS.has(event) && event !== 'state') continue;
      } else if (targetScope === 'mobile') {
        if (clientScope !== 'all') continue;
      } else if (targetScope !== 'all' && clientScope !== 'all' && clientScope !== targetScope) {
        continue;
      }
      try {
        res.write(msg);
      } catch {
        unregisterSseClient(res);
      }
    }
  };

  const recordMobileBriefingEvent = (evt = {}) => {
    if (!evt || evt.incognito === true) return null;
    const entry = {
      id: String(evt.id || `mbe_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).slice(0, 96),
      botId: String(evt.botId || 'aria').slice(0, 48),
      kind: String(evt.kind || 'activity').slice(0, 32),
      status: String(evt.status || 'info').slice(0, 32),
      summary: String(evt.summary || '').slice(0, 260),
      source: String(evt.source || 'brain-api').slice(0, 32),
      provenance: String(evt.provenance || evt.source || 'brain-api').slice(0, 32),
      createdAt: evt.createdAt || new Date().toISOString(),
    };
    mobileBriefingLog.push(entry);
    while (mobileBriefingLog.length > 100) {
      mobileBriefingLog.shift();
    }
    broadcastScoped('mobile', 'mobile.briefing_event', entry);
    return entry;
  };

  const listMobileBriefingEvents = ({ limit = 40, botId = null, source = null } = {}) => {
    const safeLimit = Math.max(1, Math.min(100, Math.round(Number(limit) || 40)));
    const out = [];
    for (let i = mobileBriefingLog.length - 1; i >= 0 && out.length < safeLimit; i--) {
      const e = mobileBriefingLog[i];
      if (botId && e.botId !== botId) continue;
      if (source && e.source !== source && e.provenance !== source) continue;
      out.push(e);
    }
    return out;
  };

  const broadcast = (event, data) => {
    broadcastScoped(inferBroadcastScope(event), event, data);
  };

  const peerGateway = createPeerGateway({
    store: kernel.store,
    maxMutationsPerMin: peerRateLimitPerMin,
    maxHops: peerMaxHops,
    onReceipt: (botId) => broadcast('peer_receipt', { botId }),
  });

  let disposed = false;
  const peerRunner = createPeerRunner({
    peerGateway,
    onStateChange: ({ botId, state, result, event }) => {
      if (disposed) return;
      const peer = peerGateway.getPeer(botId);
      if (peer && result && event?.type === 'inbox' && event.message?.id) {
        const msg = kernel.store.getPeerMessageById(event.message.id);
        if (msg?.botId === botId && msg.direction === 'inbound_to_peer') {
          kernel.store.updatePeerMessageStatus(msg.id, result.ok
            ? { status: 'delivered', deliveredAt: msg.deliveredAt || new Date().toISOString() }
            : { status: 'failed', errorReason: 'runner_failed' });
          broadcast('peer_receipt', { botId });
        }
      }
      broadcast('peer_state', { botId, peer });
      if (state === 'working') {
        broadcast('character_react', {
          botId,
          lookAtId: 'user',
          reaction: 'working',
          bubbleText: '호출형 에이전트 실행 중...',
          lifecycleState: 'working',
        });
      } else if (result && !result.ok) {
        broadcast('character_react', {
          botId,
          lookAtId: 'user',
          reaction: 'error',
          bubbleText: '실행 중 오류가 발생했어요.',
          lifecycleState: state,
        });
      }
    },
  });

  const companyService = createCompanyService({ store: kernel.store });
  const collabRooms = createCollabRoomService({ store: kernel.store });
  const collabDag = createCollabDagService({ store: kernel.store });
  const canNotifyAssignee = (task) => {
    if (!task?.assigneeId || !peerGateway.hasPeer(task.assigneeId)) return false;
    return !task.roomId || Boolean(collabRooms.getRoom(task.roomId, { includeMessages: false })?.participants.includes(task.assigneeId));
  };
  function notifyReady(task) {
    if (task?.status !== 'ready' || !canNotifyAssignee(task)) return;
    const botId = task.assigneeId;
    peerGateway.emitEvent(botId, 'yongyeon.task_ready', { botId, task });
    peerRunner.dispatch(botId, { type: 'task_ready', botId, task });
  }

  const getCompanyBotIds = () => {
    const ids = new Set();
    for (const e of kernel.getState().entities || []) {
      if (e.kind === 'agent_bot') ids.add(e.id);
    }
    for (const p of peerGateway.listPeers()) {
      if (p?.botId) ids.add(p.botId);
    }
    return Array.from(ids);
  };

  const passportAuthority = createPassportAuthority({ store: kernel.store });
  const ownerAuth = createOwnerAuth({ dbPath });
  const modStore = new ModStore({ db: kernel.store.db, dbPath });
  const getModWorldCtx = () => {
    const st = kernel.getState();
    return { worldId: st.worldId || 'default', worldSeq: st.clock?.tickSeq || 0 };
  };
  const playProgression = createPlayProgressionService({
    db: kernel.store.db,
    eventBus,
    broadcastScoped,
  });
  const modRegistry = new ModRegistry({ modStore, getWorldContext: getModWorldCtx });
  const modRuntime = new ModGameplayRuntime({
    modRegistry,
    modStore,
    getWorldContext: getModWorldCtx,
    onRewardGranted: ({ modId, reward }) => {
      if (!reward?.itemId) return;
      playProgression.creditReward({
        sourceRef: `mod:${modId}:item:${reward.itemId}`,
        sourceKind: 'mod_quest',
        jadeDelta: Number(reward.jadePoints) > 0 ? Number(reward.jadePoints) : 15,
        item: {
          itemId: `mod:${reward.itemId}`,
          kind: 'mod_relic',
          title: reward.title || reward.itemId,
          meta: { modId, originalItemId: reward.itemId },
        },
        codexEntry: {
          entryId: `mod_reward:${reward.itemId}`,
          category: 'mod_relic',
          title: reward.title || reward.itemId,
          rarity: 'rare',
          meta: { modId },
        },
      });
    },
  });
  // The local mock catalog ticket key must survive server restarts.
  // Derive a domain-separated key from the existing persisted owner credential.
  const modCatalogSigningSecret = deriveModCatalogSigningSecret(ownerAuth);
  const modCatalog = new ModCatalogService({
    db: kernel.store.db,
    modRegistry,
    modStore,
    signingSecret: modCatalogSigningSecret,
  });
  const coopGames = new CoopGamesEngine({
    db: kernel.store.db,
    onGameReward: (info) => {
      playProgression.creditReward({
        sourceRef: info.sourceRef,
        sourceKind: 'coop_game',
        jadeDelta: info.jadeDelta,
        codexEntry: info.codexEntry,
        detail: { gameId: info.gameId },
      });
    },
  });
  const avatarStore = createAvatarStore(dbPath);
  const agentAvatarStore = createAgentAvatarStore(dbPath);
  const liveStudio = createLiveStudioStore({ dbPath });
  const bridge = new BrainBridgeClient({
    ...bridgeOptions,
    enableLocalMirror: enableBrainBridge,
    enableApi: enableBrainBridge,
  });

  const avatarPresetProvider = createAvatarPresetProvider({
    listAgentAvatars: () => agentAvatarStore.list(),
    getMetaverseAvatars: () => {
      try {
        const raw = kernel.store.getMeta('metaverse_state_v1');
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed?.agentAvatars && typeof parsed.agentAvatars === 'object' ? parsed.agentAvatars : {};
      } catch {
        return {};
      }
    },
    listModAvatarPresets: () => {
      try {
        return modRuntime.getGameplayProjection()?.avatarPresets || [];
      } catch {
        return [];
      }
    },
    listBuiltinArchetypes: () => Array.from(VALID_AGENT_ARCHETYPES),
  });

  const touchUserActivity = () => {
    lastUserActivityAt = Date.now();
  };
  const getLastUserActivityAt = () => lastUserActivityAt;
  const nextAmbientStepIndex = () => ambientStepIndex++;

  const core = {
    eventBus,
    kernel,
    store: kernel.store,
    bridge,
    ownerAuth,
    passportAuthority,
    avatarPresetProvider,
    sseClients,
    registerSseClient,
    unregisterSseClient,
    broadcast,
    broadcastScoped,
    touchUserActivity,
    getLastUserActivityAt,
    nextAmbientStepIndex,
  };

  const play = createPlayDomain({
    core,
    dbPath,
    progression: playProgression,
    modStore,
    modRegistry,
    modRuntime,
    modCatalog,
    coopGames,
    avatarStore,
    agentAvatarStore,
    liveStudio,
    agentVrmCacheDir,
  });

  const work = createWorkDomain({
    core,
    peerGateway,
    peerRunner,
    companyService,
    collabRooms,
    collabDag,
    getCompanyBotIds,
  });

  const workToPlayProjector = createWorkToPlayProjector({
    eventBus,
    playDomain: play,
    store: kernel.store,
    broadcastScoped,
  });

  const adapters = {
    workToPlayProjector,
  };

  const unsubBusSse = eventBus.on('*', (envelope) => {
    broadcastScoped(envelope.domain, `${envelope.domain}.event`, envelope);
  });

  const unsubKernel = kernel.onDelta((payload) => {
    broadcast('delta', {
      ...payload,
      bridge: bridge.getStatus(),
    });
  });

  const dispose = () => {
    disposed = true;
    workToPlayProjector.dispose();
    unsubBusSse();
    unsubKernel();
    eventBus.clear();
  };

  return {
    core,
    play,
    work,
    adapters,
    dispose,
    notifyReady,
    canNotifyAssignee,
    // Legacy flat aliases preserved for existing route modules
    kernel,
    bridge,
    peerGateway,
    peerRunner,
    companyService,
    collabRooms,
    collabDag,
    passportAuthority,
    ownerAuth,
    modStore,
    modRegistry,
    modRuntime,
    modCatalog,
    coopGames,
    avatarStore,
    agentAvatarStore,
    liveStudio,
    agentVrmCacheDir,
    sseClients,
    broadcast,
    broadcastScoped,
    activeMobileDispatches,
    recordMobileBriefingEvent,
    listMobileBriefingEvents,
    getCompanyBotIds,
    unsubKernel,
    touchUserActivity,
    getLastUserActivityAt,
    nextAmbientStepIndex,
  };
}
