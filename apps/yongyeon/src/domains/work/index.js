// apps/yongyeon/src/domains/work/index.js
// Work Domain facade: unified agent roster, WorkItem service, quests/tasks/DAG, collab rooms, company ops, and office projection.
// Architectural invariant: MUST NOT import domains/play, mods, or games.

import { buildOfficeProjection } from '../../embodiment/office-projection.js';
import { createWorkItemService } from './tasks/work-item-service.js';
import { createWorkFocusWhiteboardService } from './focus/focus-whiteboard-service.js';
import { buildAgentCapabilityMatrix, queryAuditTimeline } from './roster/ops-analytics.js';

export function createWorkDomain({
  core,
  peerGateway,
  peerRunner,
  companyService,
  collabRooms,
  collabDag,
  getCompanyBotIds,
}) {
  const { kernel, bridge, eventBus, avatarPresetProvider } = core;

  const workItems = createWorkItemService({
    db: core.store.db,
    kernel,
    eventBus,
    collabDag,
    companyService,
    getCompanyBotIds,
  });

  const focusWhiteboard = createWorkFocusWhiteboardService({
    db: core.store.db,
    eventBus,
  });

  const getAgentVisualsMap = () => {
    const visuals = {};
    const entities = kernel.getState().entities || [];
    for (const b of entities) {
      if (b.kind !== 'agent_bot') continue;
      visuals[b.id] = avatarPresetProvider.getCardVisual(b.id, {
        name: b.name,
        role: b.state?.role || 'assistant',
        accentColor: b.state?.accentColor || '#7dd3fc',
      });
    }
    for (const p of peerGateway.listPeers()) {
      if (!p?.botId || visuals[p.botId]) continue;
      visuals[p.botId] = avatarPresetProvider.getCardVisual(p.botId, {
        name: p.name,
        role: p.role || 'peer',
        accentColor: p.accentColor || '#7dd3fc',
      });
    }
    return visuals;
  };

  const getOfficeProjection = () => {
    const st = kernel.getState();
    const company = companyService.getSnapshot({ botIds: getCompanyBotIds() });
    const botOps = bridge.getBotOperationsSnapshot?.() || {};
    return buildOfficeProjection({
      worldState: st,
      overview: bridge.getLastOverview?.() || null,
      bridgeStatus: bridge.getStatus(),
      peers: peerGateway.listPeers(),
      company,
      agentVisuals: getAgentVisualsMap(),
      botRoles: botOps.botRoles || [],
      botBindings: botOps.botBindings || [],
      connectionsHealth: botOps.connectionsHealth || [],
      botBudgets: botOps.botBudgets || null,
      proactiveOutbox: botOps.proactiveOutbox || [],
      companion: botOps.companion || null,
    });
  };

  const listUnifiedAgents = () => {
    const bots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
    const peerMap = new Map(peerGateway.listPeers().map((p) => [p.botId, p]));
    const nowIso = new Date().toISOString();
    return bots.map((b) => {
      const peer = peerMap.get(b.id);
      if (peer) {
        return {
          id: b.id,
          name: b.name,
          role: peer.role,
          adapter: peer.adapter,
          connectionMode: peer.connectionMode,
          lifecycleState: peer.lifecycleState,
          canReceiveRealtime: peer.canReceiveRealtime,
          online: peer.online,
          unreadCount: peer.unreadCount,
          lastSeenAt: peer.lastSeenAt,
          lastHeartbeatAt: peer.lastHeartbeatAt,
          trustScope: peer.trustScope,
          zoneId: b.zoneId,
          currentTask: b.state?.currentTask || null,
          capabilities: peer.capabilities,
          webhookConfigured: peer.webhookConfigured,
          provenance: 'external-peer',
          visual: avatarPresetProvider.getCardVisual(b.id, {
            name: b.name,
            role: peer.role,
            accentColor: peer.accentColor || b.state?.accentColor || '#7dd3fc',
          }),
        };
      }
      const isWorking = b.state?.status === 'working';
      const isBotRole = b.provenance === 'brain-bot-role';
      const bridgeLive = bridge.getStatus().mode === 'brain-api';
      const role = b.state?.role || 'assistant';
      return {
        id: b.id,
        name: b.name,
        role,
        adapter: isBotRole ? 'brain-bot-role' : b.provenance === 'brain-session' ? 'brain-session' : 'builtin',
        connectionMode: 'builtin',
        lifecycleState: isBotRole
          ? (!bridgeLive ? 'offline' : (b.state?.status || 'idle'))
          : (isWorking ? 'working' : 'idle'),
        canReceiveRealtime: true,
        online: isBotRole ? (bridgeLive && b.state?.connectionHealthy !== false) : true,
        unreadCount: 0,
        lastSeenAt: nowIso,
        lastHeartbeatAt: null,
        trustScope: 'hideout',
        zoneId: b.zoneId,
        currentTask: b.state?.currentTask || null,
        capabilities: ['chat', 'emote', 'move', 'quests'],
        webhookConfigured: false,
        provenance: b.provenance || 'world-local',
        visual: avatarPresetProvider.getCardVisual(b.id, {
          name: b.name,
          role,
          accentColor: b.state?.accentColor || '#7dd3fc',
        }),
      };
    });
  };

  const getCapabilityMatrix = ({ capability = null, permissionTier = null, scope = null } = {}) => {
    const companySnapshot = companyService.getSnapshot({ botIds: getCompanyBotIds() });
    return buildAgentCapabilityMatrix({
      agents: listUnifiedAgents(),
      companySnapshot,
      workItems: workItems.listItems(),
      capabilityFilter: capability,
      permissionTierFilter: permissionTier,
      scopeFilter: scope,
    });
  };

  const getAuditTimeline = (filters = {}) => queryAuditTimeline({ db: core.store.db, ...filters });

  return {
    listUnifiedAgents,
    getAgentVisualsMap,
    getOfficeProjection,
    getCapabilityMatrix,
    getAuditTimeline,
    items: workItems,
    focusWhiteboard,

    getViewModel() {
      const st = kernel.getState();
      const company = companyService.getSnapshot({ botIds: getCompanyBotIds() });
      const bridgeStatus = bridge.getStatus();
      const items = workItems.listItems();
      return {
        schemaVersion: st.schemaVersion,
        worldId: st.worldId,
        clock: st.clock,
        agents: listUnifiedAgents(),
        quests: st.quests || [],
        collabLog: st.collabLog || [],
        whiteboard: st.whiteboard || [],
        whiteboardNotes: focusWhiteboard.listNotes({ limit: 30 }),
        focusReport: focusWhiteboard.getFocusReport({ days: 14, limit: 10 }),
        pendingApprovals: st.pendingApprovals || [],
        rooms: collabRooms.listRooms(30),
        dagTasks: collabDag.listTasks({}),
        artifacts: collabDag.listArtifacts({}),
        workItems: items,
        workBoard: workItems.getBoardSummary(),
        capabilityMatrix: buildAgentCapabilityMatrix({
          agents: listUnifiedAgents(),
          companySnapshot: company,
          workItems: items,
        }),
        company,
        office: getOfficeProjection(),
        runner: peerRunner.getStatus(),
        bridge: bridgeStatus,
      };
    },

    publishTaskStarted({ taskId = null, botId = null, title = '', zoneId = 'craft', source = 'task' } = {}) {
      return eventBus.publish('work.task.started', { taskId, botId, title, zoneId, source });
    },

    publishTaskCompleted({ taskId = null, botId = null, reviewerId = null, title = '', summary = '', source = 'task' } = {}) {
      return eventBus.publish('work.task.completed', { taskId, botId, reviewerId, title, summary, source });
    },

    publishTaskFailed({ taskId = null, botId = null, title = '', reason = '', source = 'task' } = {}) {
      return eventBus.publish('work.task.failed', { taskId, botId, title, reason, source });
    },

    publishRoomMessage({ roomId = null, fromId = null, nextSpeakerId = null, body = '', autoClosed = false } = {}) {
      return eventBus.publish('work.room.message', { roomId, fromId, nextSpeakerId, body, autoClosed });
    },

    publishDagHandoff({ fromTaskId = null, nextTaskId = null, assigneeId = null, title = '' } = {}) {
      return eventBus.publish('work.dag.handoff', { fromTaskId, nextTaskId, assigneeId, title });
    },

    publishHandoverRequested({ handoverId = null, botId = null, taskId = null, reason = 'login', summary = '' } = {}) {
      return eventBus.publish('work.handover.requested', { handoverId, botId, taskId, reason, summary });
    },

    publishHandoverReleased({ handoverId = null, botId = null, taskId = null, actorId = 'user', note = '' } = {}) {
      return eventBus.publish('work.handover.released', { handoverId, botId, taskId, actorId, note });
    },

    roster: {
      peerGateway,
      peerRunner,
      getCompanyBotIds,
    },
    collab: {
      rooms: collabRooms,
      dag: collabDag,
    },
    company: companyService,
  };
}
