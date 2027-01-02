// apps/yongyeon/src/renderers/web-play/ui/world-stream.js
// EventSource listener wiring real-time server events to Sanctuary UI controllers, 3D reactions, and Collab Hub.

export function connectWorldStream({
  state,
  soundscape,
  showSpeech,
  applyWorld,
  avatarCtrl,
  stageCtrl,
  hideoutPanel,
  chatVoice,
  modsPanel,
  modPlayHud,
  coopGameHud,
  progressionHud,
  focusWhiteboard,
  projectionToggle,
  getCollabHub,
}) {
  const es = new EventSource('/api/world/stream');

  es.addEventListener('open', () => {
    void chatVoice.refreshUnifiedAgents();
    if (state.selectedChatTargetId) void chatVoice.refreshSelectedBotThread(state.selectedChatTargetId);
  });
  es.addEventListener('peer_receipt', (ev) => {
    const { botId } = JSON.parse(ev.data);
    if (botId === state.selectedChatTargetId) void chatVoice.refreshSelectedBotThread(botId);
    void chatVoice.refreshUnifiedAgents();
  });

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
      if (data?.bubbleText) showSpeech?.(data.bubbleText);
    } catch {}
  });

  es.addEventListener('peer_state', (ev) => {
    void chatVoice.refreshUnifiedAgents();
    try {
      const data = JSON.parse(ev.data);
      if (typeof data?.runnerPaused === 'boolean') {
        getCollabHub?.()?.onRunnerState?.(data);
      }
    } catch {}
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

  es.addEventListener('room_state', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      getCollabHub?.()?.onRoomState?.(data);
    } catch {}
  });

  es.addEventListener('room_message', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      getCollabHub?.()?.onRoomMessage?.(data);
      const fromId = data?.message?.fromId;
      const nextSpeakerId = data?.message?.nextSpeakerId;
      if (fromId && nextSpeakerId && fromId !== nextSpeakerId) {
        state.stage?.triggerCollabBeam?.(fromId, nextSpeakerId, 0x38bdf8);
      }
    } catch {}
  });

  es.addEventListener('dag_task', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      getCollabHub?.()?.onDagTask?.(data);
    } catch {}
  });

  es.addEventListener('artifact', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      getCollabHub?.()?.onArtifact?.(data);
    } catch {}
  });

  es.addEventListener('work_item', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      getCollabHub?.()?.onWorkItem?.(data);
    } catch {}
  });

  es.addEventListener('work_whiteboard', () => {
    focusWhiteboard?.refreshFromServer?.().catch(() => {});
  });

  es.addEventListener('work_focus', () => {
    focusWhiteboard?.refreshFromServer?.().catch(() => {});
  });

  es.addEventListener('mod_registry', () => {
    if (state.activeTab === 'mods' || state.activeShell === 'lab') modsPanel.refresh().catch(() => {});
    modPlayHud.refresh().catch(() => {});
  });

  es.addEventListener('projection_settings', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      projectionToggle?.applyStatus?.(data);
    } catch {}
  });

  es.addEventListener('progression', (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data?.progression) progressionHud?.applySnapshot?.(data.progression);
    } catch {}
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

  return es;
}
