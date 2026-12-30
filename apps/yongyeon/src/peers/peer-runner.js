// apps/yongyeon/src/peers/peer-runner.js
// Opt-in On-Demand Peer Runner / Dispatcher for Yongyeon.
// Safely wakes invocation-based agents (e.g. Mary / CLI / API adapters) when a message
// or gather event arrives — without pretending they are resident when idle.
// Enforces: explicit opt-in, per-bot concurrency=1, AbortController timeout, retry limit,
// and a global Kill Switch (pauseAll / resumeAll). Never runs arbitrary shell commands.

export function createPeerRunner({
  peerGateway,
  defaultTimeoutMs = 15_000,
  defaultMaxRetries = 1,
  onStateChange = null,
} = {}) {
  if (!peerGateway) {
    throw new Error('createPeerRunner requires a peerGateway instance');
  }

  const handlers = new Map(); // botId -> { invoke, timeoutMs, maxRetries, enabled }
  const active = new Map();   // botId -> { controller, startedAt, messageId }
  const queues = new Map();   // botId -> Array<event>
  const stats = new Map();    // botId -> { dispatched, succeeded, failed, timedOut, lastError, lastRunAt }
  let paused = false;

  function getOrInitStats(botId) {
    if (!stats.has(botId)) {
      stats.set(botId, {
        dispatched: 0,
        succeeded: 0,
        failed: 0,
        timedOut: 0,
        lastError: null,
        lastRunAt: null,
      });
    }
    return stats.get(botId);
  }

  function registerHandler(botId, { invoke, timeoutMs = defaultTimeoutMs, maxRetries = defaultMaxRetries, enabled = true } = {}) {
    const cleanId = String(botId || '').trim();
    if (!cleanId) throw new Error('botId is required');
    if (typeof invoke !== 'function') throw new Error('invoke must be a function');
    handlers.set(cleanId, {
      invoke,
      timeoutMs: Math.max(500, Math.min(120_000, Number(timeoutMs) || defaultTimeoutMs)),
      maxRetries: Math.max(0, Math.min(3, Math.floor(Number(maxRetries) || 0))),
      enabled: Boolean(enabled),
    });
    getOrInitStats(cleanId);
    return true;
  }

  function unregisterHandler(botId) {
    const cleanId = String(botId || '').trim();
    cancelBot(cleanId);
    queues.delete(cleanId);
    return handlers.delete(cleanId);
  }

  function cancelBot(botId) {
    const cur = active.get(botId);
    if (cur) {
      try { cur.controller.abort(); } catch {}
    }
  }

  function pauseAll(reason = 'manual_kill_switch') {
    paused = true;
    for (const [botId] of active.entries()) {
      cancelBot(botId);
      const st = getOrInitStats(botId);
      st.lastError = reason;
      peerGateway.setPeerState?.(botId, 'idle');
      onStateChange?.({ botId, state: 'idle', reason });
    }
    return getStatus();
  }

  function resumeAll() {
    paused = false;
    for (const botId of queues.keys()) {
      void drainBot(botId);
    }
    return getStatus();
  }

  async function runOne(botId, event, cfg) {
    const st = getOrInitStats(botId);
    let attempt = 0;
    let lastErr = null;
    st.dispatched += 1;
    st.lastRunAt = new Date().toISOString();

    peerGateway.setPeerState?.(botId, 'working');
    onStateChange?.({ botId, state: 'working', event });

    while (attempt <= cfg.maxRetries && !paused) {
      attempt += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('runner_timeout')), cfg.timeoutMs);
      active.set(botId, { controller, startedAt: Date.now(), messageId: event?.message?.id || null });
      try {
        const peer = peerGateway.getPeer(botId);
        const result = await cfg.invoke({ botId, peer, event, attempt, signal: controller.signal });
        controller.signal.throwIfAborted();
        if (result?.ok === false || result?.success === false) {
          lastErr = new Error('runner_declined');
          break;
        }
        st.succeeded += 1;
        st.lastError = null;
        return { ok: true, result, attempt };
      } catch (err) {
        lastErr = err;
        if (controller.signal.aborted) {
          if (controller.signal.reason?.message === 'runner_timeout') st.timedOut += 1;
          break;
        }
        if (attempt > cfg.maxRetries || paused) break;
      } finally {
        clearTimeout(timer);
        active.delete(botId);
      }
    }

    st.failed += 1;
    st.lastError = lastErr?.message || String(lastErr || 'dispatch_failed');
    return { ok: false, error: st.lastError, attempt };
  }

  async function drainBot(botId) {
    if (paused || active.has(botId)) return;
    const cfg = handlers.get(botId);
    if (!cfg || !cfg.enabled) return;
    const q = queues.get(botId);
    if (!q || q.length === 0) return;

    while (!paused && q.length > 0 && !active.has(botId)) {
      const next = q.shift();
      const res = await runOne(botId, next, cfg);
      const nextState = peerGateway.hasActiveSubscribers?.(botId) ? 'connected' : 'idle';
      peerGateway.setPeerState?.(botId, nextState);
      onStateChange?.({ botId, state: nextState, result: res, event: next });
    }
  }

  function dispatch(botId, event) {
    const cleanId = String(botId || '').trim();
    const cfg = handlers.get(cleanId);
    if (!cfg || !cfg.enabled || paused) {
      return { ok: false, queued: false, reason: paused ? 'paused' : 'no_enabled_handler' };
    }
    if (!queues.has(cleanId)) queues.set(cleanId, []);
    const q = queues.get(cleanId);
    if (q.length >= 20) {
      return { ok: false, queued: false, reason: 'queue_full' };
    }
    q.push(event);
    void drainBot(cleanId);
    return { ok: true, queued: true, depth: q.length };
  }

  function getStatus() {
    const bots = [];
    for (const [botId, cfg] of handlers.entries()) {
      const st = getOrInitStats(botId);
      bots.push({
        botId,
        enabled: cfg.enabled,
        timeoutMs: cfg.timeoutMs,
        maxRetries: cfg.maxRetries,
        running: active.has(botId),
        queued: queues.get(botId)?.length || 0,
        ...st,
      });
    }
    return { paused, bots };
  }

  return {
    registerHandler,
    unregisterHandler,
    dispatch,
    pauseAll,
    resumeAll,
    getStatus,
    isPaused: () => paused,
  };
}
