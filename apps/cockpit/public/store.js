// src/server/web/store.js — Zero-Build Central State Store, SSE Telemetry & Toast Broker
(function () {
  'use strict';

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function resolveInitialView() {
    const h = (window.location.hash || '').toLowerCase();
    if (h.startsWith('#/overview')) return 'overview';
    if (h.startsWith('#/rsi')) return 'rsi';
    if (h.startsWith('#/dolls')) return 'dolls';
    return 'chat';
  }

  const state = {
    activeView: resolveInitialView(),
    sseStatus: 'connecting',
    overview: null,
    rsi: null,
    doll: null,
    agentActivity: null,
    rsiFilter: 'all',
    selectedProposalId: null,
    sessions: [],
    currentSessionId: readBrowserPreference('brain_active_session') || 'default-session',
    currentLedger: null,
    currentTokens: 0,
    inspectorOpen: readBrowserPreference('brain_inspector_open') === '1',
    inspectorTab: 'trace',
    traceSteps: [],
    checkpoints: [],
    cmdPaletteOpen: false,
  };

  const subscribers = new Map();
  let eventSource = null;
  let reconnectTimer = null;
  let sseErrorCount = 0;

  function emit(slice) {
    const specific = subscribers.get(slice);
    if (specific) {
      specific.forEach((fn) => {
        try { fn(state[slice], state); } catch (_) {}
      });
    }
    const wildcard = subscribers.get('*');
    if (wildcard) {
      wildcard.forEach((fn) => {
        try { fn(state, slice); } catch (_) {}
      });
    }
  }

  function getState() {
    return state;
  }

  function setState(slice, value) {
    state[slice] = value;
    emit(slice);
  }

  function subscribe(slice, fn) {
    if (!subscribers.has(slice)) {
      subscribers.set(slice, new Set());
    }
    const set = subscribers.get(slice);
    set.add(fn);
    return function unsubscribe() {
      set.delete(fn);
    };
  }

  function renderSsePill(status) {
    const pill = document.getElementById('sse-status-pill');
    if (!pill) return;
    pill.classList.remove('sse-live', 'sse-reconnecting', 'sse-connecting');
    if (status === 'live') {
      pill.classList.add('sse-live');
      pill.textContent = typeof t === 'function' ? t('sseLive') : 'sseLive';
    } else if (status === 'reconnecting') {
      pill.classList.add('sse-reconnecting');
      pill.textContent = typeof t === 'function' ? t('sseReconnecting') : 'sseReconnecting';
    } else {
      pill.classList.add('sse-connecting');
      pill.textContent = typeof t === 'function' ? t('sseConnecting') : 'sseConnecting';
    }
  }

  function refreshDollSnapshot(doll) {
    const changed = window._brainDollSnapshot?.id !== doll?.id;
    if (!doll?.mounted || changed) setState('agentActivity', null);
    if (!doll?.mounted || changed || !state.agentActivity) window.BrainCompanion?.syncDollIdle?.(doll);
    else window._brainDollSnapshot = doll;
  }

  async function refreshOverview() {
    try {
      const res = await fetch('/v1/dashboard/overview');
      if (!res.ok) return null;
      const data = await res.json();
      setState('overview', data);
      refreshDollSnapshot(data.doll);
      if (Array.isArray(data.sessions)) {
        setState('sessions', data.sessions);
      }
      return data;
    } catch (_) {
      return null;
    }
  }

  async function refreshRsi() {
    try {
      const res = await fetch('/v1/rsi/status');
      if (!res.ok) return null;
      const data = await res.json();
      setState('rsi', data);
      if (!state.selectedProposalId && Array.isArray(data.proposals) && data.proposals.length > 0) {
        setState('selectedProposalId', data.proposals[0].id);
      }
      return data;
    } catch (_) {
      return null;
    }
  }

  async function refreshDoll() {
    try {
      const res = await fetch('/v1/dolls/status');
      if (!res.ok) return null;
      const data = await res.json();
      setState('doll', data);
      return data;
    } catch (_) {
      return null;
    }
  }

  async function refreshSessions() {
    try {
      const res = await fetch('/v1/sessions');
      if (!res.ok) return null;
      const data = await res.json();
      if (Array.isArray(data.sessions)) {
        setState('sessions', data.sessions);
      }
      return data;
    } catch (_) {
      return null;
    }
  }

  async function refreshCheckpoints() {
    try {
      const res = await fetch('/v1/checkpoints');
      if (!res.ok) return null;
      const data = await res.json();
      setState('checkpoints', Array.isArray(data.checkpoints) ? data.checkpoints : []);
      return data;
    } catch (_) {
      return null;
    }
  }

  function connectEvents() {
    if (eventSource) return;
    if (typeof EventSource !== 'function') {
      refreshOverview();
      return;
    }

    const streamUrl = window.withServerAuthToken
      ? window.withServerAuthToken('/v1/events/stream')
      : '/v1/events/stream';

    setState('sseStatus', 'connecting');
    renderSsePill('connecting');

    try {
      eventSource = new EventSource(streamUrl);
    } catch (_) {
      refreshOverview();
      return;
    }

    eventSource.onopen = function () {
      sseErrorCount = 0;
      setState('sseStatus', 'live');
      renderSsePill('live');
    };

    eventSource.addEventListener('snapshot', function (evt) {
      sseErrorCount = 0;
      setState('sseStatus', 'live');
      renderSsePill('live');
      try {
        const snap = JSON.parse(evt.data);
        setState('overview', snap);
        if (Array.isArray(snap.sessions)) {
          setState('sessions', snap.sessions);
        }
        refreshDollSnapshot(snap.doll);
      } catch (_) {}
    });

    eventSource.addEventListener('turn_completed', function (evt) {
      try {
        const payload = JSON.parse(evt.data);
        if (payload && payload.sessionId && payload.sessionId !== state.currentSessionId) {
          const prefix = payload.isSuccess ? '✓' : '!';
          const msg = typeof t === 'function'
            ? t('toastTurnCompleted', { prefix, session: payload.sessionId, profile: payload.profileId || t('toastDefaultAgent') })
            : `${prefix} ${payload.sessionId} (${payload.profileId || 'agent'})`;
          toast(msg, payload.isSuccess ? 'info' : 'warn');
        }
      } catch (_) {}
    });

    eventSource.addEventListener('doll_activity', function (evt) {
      try {
        const payload = JSON.parse(evt.data);
        if (payload && (payload.summary || payload.event)) {
          toast(`🐉 ${payload.summary || payload.event}`, 'info');
        }
        if (state.activeView === 'dolls' || state.doll !== null) {
          refreshDoll();
        }
      } catch (_) {}
    });

    eventSource.addEventListener('agent_activity', function (evt) {
      try {
        const payload = JSON.parse(evt.data);
        if (payload && payload.state && (!payload.sessionId || payload.sessionId === state.currentSessionId)) {
          setState('agentActivity', payload);
          if (window.BrainCompanion?.updateFromActivity) {
            window.BrainCompanion.updateFromActivity(payload);
          }
        }
      } catch (_) {}
    });

    eventSource.onerror = function () {
      sseErrorCount++;
      setState('sseStatus', 'reconnecting');
      renderSsePill('reconnecting');
      if (eventSource) {
        try { eventSource.close(); } catch (_) {}
        eventSource = null;
      }
      if (!reconnectTimer) {
        const delayMs = Math.min(15000, 3000 * Math.max(1, sseErrorCount));
        reconnectTimer = setTimeout(function () {
          reconnectTimer = null;
          connectEvents();
        }, delayMs);
      }
    };
  }

  function setActiveView(view) {
    const normalized =
      view === 'overview' || view === 'rsi' || view === 'dolls' || view === 'deck' ? view : 'chat';
    setState('activeView', normalized);
    const targetHash = `#/${normalized}`;
    if (window.location.hash !== targetHash) {
      try {
        window.history.replaceState(null, '', targetHash);
      } catch (_) {
        window.location.hash = targetHash;
      }
    }
    if (normalized === 'overview') {
      refreshOverview();
    } else if (normalized === 'rsi') {
      refreshRsi();
    } else if (normalized === 'dolls') {
      refreshDoll();
    } else if (normalized === 'deck') {
      window.BrainDeckView?.refreshDeck?.();
    }
  }

  function setInspectorOpen(open) {
    const val = Boolean(open);
    writeBrowserPreference('brain_inspector_open', val ? '1' : '0');
    setState('inspectorOpen', val);
    if (val && state.inspectorTab === 'checkpoints') {
      refreshCheckpoints();
    }
  }

  function pushTraceStep(step) {
    const entry = {
      id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: step.kind || 'progress',
      label: String(step.label || ''),
      detail: step.detail ? String(step.detail) : '',
      ts: step.ts || new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      status: step.status || 'info',
    };
    const next = state.traceSteps.concat([entry]).slice(-60);
    setState('traceSteps', next);
  }

  function clearTrace() {
    setState('traceSteps', []);
  }

  function toast(message, kind) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const tone = kind || 'info';
    while (container.children.length >= 4) {
      container.firstElementChild.remove();
    }
    const item = document.createElement('div');
    item.className = `toast-item toast-${tone}`;
    item.innerHTML = `<span class="toast-dot"></span><span class="toast-msg">${esc(message)}</span>`;
    container.appendChild(item);
    setTimeout(function () {
      item.classList.add('toast-leaving');
      setTimeout(function () {
        if (item.parentNode) item.parentNode.removeChild(item);
      }, 220);
    }, 4200);
  }

  window.addEventListener('hashchange', function () {
    const next = resolveInitialView();
    if (next !== state.activeView) {
      setState('activeView', next);
      if (next === 'overview') refreshOverview();
      if (next === 'rsi') refreshRsi();
      if (next === 'dolls') refreshDoll();
    }
  });

  window.BrainStore = {
    getState,
    setState,
    subscribe,
    connectEvents,
    refreshOverview,
    refreshRsi,
    refreshDoll,
    refreshSessions,
    refreshCheckpoints,
    setActiveView,
    setInspectorOpen,
    pushTraceStep,
    clearTrace,
    toast,
    renderSsePill,
  };
})();
