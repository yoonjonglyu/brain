// apps/yongyeon/src/adapters/work-to-play-projector.js
// Sole one-way projection bridge translating Work domain events into Play domain visuals/rewards.

export const PROJECTION_META_KEY = 'work_to_play_projection_enabled';

export function createWorkToPlayProjector({
  eventBus,
  playDomain,
  store,
  broadcastScoped = () => {},
}) {
  const saved = store?.getMeta ? store.getMeta(PROJECTION_META_KEY) : null;
  let enabled = saved === 'false' ? false : true;
  let projectedCount = 0;
  let skippedCount = 0;
  let lastProjectedAt = null;

  const translate = (envelope) => {
    const payload = envelope?.payload || {};
    switch (envelope?.type) {
      case 'work.task.started':
        return { type: 'move_working', ...payload };
      case 'work.task.completed':
        return { type: 'celebrate_completion', ...payload };
      case 'work.room.message':
        return { type: 'collab_beam', ...payload };
      case 'work.dag.handoff':
        return {
          type: 'collab_beam',
          fromId: payload.fromTaskId || null,
          toId: payload.assigneeId || null,
          ...payload,
        };
      case 'work.handover.requested':
        return { type: 'handover_alert', ...payload };
      default:
        return null;
    }
  };

  const unsub = eventBus.on('work.*', (envelope) => {
    if (!enabled) {
      skippedCount += 1;
      return;
    }
    const command = translate(envelope);
    if (!command) return;
    playDomain.applyWorkProjection(command);
    projectedCount += 1;
    lastProjectedAt = envelope.at;
  });

  const getStatus = () => ({
    enabled,
    projectedCount,
    skippedCount,
    lastProjectedAt,
  });

  return {
    isEnabled: () => enabled,

    setEnabled(nextEnabled) {
      enabled = Boolean(nextEnabled);
      if (store?.setMeta) {
        store.setMeta(PROJECTION_META_KEY, enabled ? 'true' : 'false');
      }
      const status = getStatus();
      eventBus.publish('core.projection.toggled', { enabled });
      broadcastScoped('play', 'projection_settings', status);
      return status;
    },

    getStatus,

    dispose() {
      unsub();
    },
  };
}
