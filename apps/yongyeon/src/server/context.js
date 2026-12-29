// apps/yongyeon/src/server/context.js
// Shared ServerContext wiring all domain services, SSE broadcaster, and activity state.

import { YongyeonKernel } from '../kernel/world-kernel.js';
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
import { createAvatarStore, createAgentAvatarStore } from './avatar-store.js';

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

  const kernel = new YongyeonKernel({ dbPath });
  const sseClients = new Set();

  const broadcast = (event, data) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of Array.from(sseClients)) {
      if (res.writableEnded || res.destroyed) {
        sseClients.delete(res);
        continue;
      }
      try {
        res.write(msg);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const peerGateway = createPeerGateway({
    store: kernel.store,
    maxMutationsPerMin: peerRateLimitPerMin,
    maxHops: peerMaxHops,
  });

  const peerRunner = createPeerRunner({
    peerGateway,
    onStateChange: ({ botId, state, result }) => {
      const peer = peerGateway.getPeer(botId);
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
  const modRegistry = new ModRegistry({ modStore, getWorldContext: getModWorldCtx });
  const modRuntime = new ModGameplayRuntime({ modRegistry, modStore, getWorldContext: getModWorldCtx });
  // The local mock catalog ticket key must survive server restarts.
  // Derive a domain-separated key from the existing persisted owner credential.
  const modCatalogSigningSecret = deriveModCatalogSigningSecret(ownerAuth);
  const modCatalog = new ModCatalogService({
    db: kernel.store.db,
    modRegistry,
    modStore,
    signingSecret: modCatalogSigningSecret,
  });
  const coopGames = new CoopGamesEngine({ db: kernel.store.db });
  const avatarStore = createAvatarStore(dbPath);
  const agentAvatarStore = createAgentAvatarStore(dbPath);
  const liveStudio = createLiveStudioStore({ dbPath });
  const bridge = new BrainBridgeClient({
    ...bridgeOptions,
    enableLocalMirror: enableBrainBridge,
    enableApi: enableBrainBridge,
  });

  const unsubKernel = kernel.onDelta((payload) => {
    broadcast('delta', {
      ...payload,
      bridge: bridge.getStatus(),
    });
  });

  return {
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
    getCompanyBotIds,
    unsubKernel,
    touchUserActivity() {
      lastUserActivityAt = Date.now();
    },
    getLastUserActivityAt() {
      return lastUserActivityAt;
    },
    nextAmbientStepIndex() {
      return ambientStepIndex++;
    },
  };
}
