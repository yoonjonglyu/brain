// src/server/web/cockpit-inspector.js
// Live Agent Inspector, Sidebar Session Switcher, Checkpoint actions & Ctrl+K Command Palette (classic browser script).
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

  function tr(key, vars) {
    if (typeof t === 'function') return t(key, vars);
    return key;
  }

  function channelBadgeIcon(channel) {
    if (channel === 'telegram') return '✈️';
    if (channel === 'cron') return '⏰';
    if (channel === 'slack') return '💬';
    if (channel === 'discord') return '🎮';
    return '🕸️';
  }

  async function switchToSession(sessionId) {
    if (window.BrainApp?.switchSession) {
      await window.BrainApp.switchSession(sessionId);
    }
    window.BrainStore.setActiveView('chat');
  }

  function renderInspector() {
    const st = window.BrainStore.getState();
    const drawer = document.getElementById('agent-inspector');
    const topBtn = document.getElementById('btn-topbar-inspector');
    if (drawer) drawer.classList.toggle('is-open', Boolean(st.inspectorOpen));
    if (topBtn) topBtn.classList.toggle('is-active', Boolean(st.inspectorOpen));

    const tabs = ['trace', 'context', 'checkpoints'];
    tabs.forEach((tb) => {
      const tabBtn = document.getElementById(`inspector-tab-${tb}`);
      const pane = document.getElementById(`inspector-${tb}-pane`);
      if (tabBtn) tabBtn.classList.toggle('is-active', st.inspectorTab === tb);
      if (pane) pane.style.display = st.inspectorTab === tb ? 'flex' : 'none';
    });

    const traceList = document.getElementById('inspector-trace-list');
    if (traceList) {
      if (!st.traceSteps.length) {
        traceList.innerHTML = `<div class="empty-hint">${esc(tr('inspTraceEmpty'))}</div>`;
      } else {
        traceList.innerHTML = st.traceSteps.map((step) => `
          <div class="trace-step trace-${esc(step.status)}">
            <div class="trace-step-top tabular-nums">
              <span class="trace-kind">${esc(step.kind)}</span>
              <span class="trace-ts">${esc(step.ts)}</span>
            </div>
            <div class="trace-label">${esc(step.label)}</div>
            ${step.detail ? `<div class="trace-detail">${esc(step.detail)}</div>` : ''}
          </div>
        `).join('');
        traceList.scrollTop = traceList.scrollHeight;
      }
    }

    const ctxBody = document.getElementById('inspector-context-body');
    if (ctxBody) {
      const profileVal = document.getElementById('profile-select')?.value || 'developer';
      const modelVal = document.getElementById('model-select')?.value || 'default';
      const entities = st.currentLedger?.entities ? Object.values(st.currentLedger.entities) : [];
      ctxBody.innerHTML = `
        <div class="inspector-kv-list tabular-nums">
          <div class="inspector-kv"><span>${esc(tr('inspCtxSession'))}</span><code>${esc(st.currentSessionId)}</code></div>
          <div class="inspector-kv"><span>${esc(tr('inspCtxProfile'))}</span><span>${esc(profileVal)}</span></div>
          <div class="inspector-kv"><span>${esc(tr('inspCtxModel'))}</span><span>${esc(modelVal)}</span></div>
          <div class="inspector-kv"><span>${esc(tr('inspCtxTokens'))}</span><span>${Number(st.currentTokens || 0).toLocaleString()}</span></div>
        </div>
        <div class="mini-section-lbl" style="margin-top:14px;">${esc(tr('inspCtxLedger'))} (${entities.length})</div>
        <div class="ledger-entities-list">
          ${entities.length > 0 ? entities.map((e) => `
            <div class="ledger-chip">
              <span class="mini-badge">${esc(e.namespace)}</span>
              <strong>${esc(e.label || e.key)}</strong>
              <span class="ledger-meta">${esc(e.lastTool || '')} · T${esc(e.updatedTurn || 0)}</span>
            </div>
          `).join('') : `<div class="empty-hint">${esc(tr('inspCtxLedgerEmpty'))}</div>`}
        </div>
      `;
    }

    const cpBody = document.getElementById('inspector-checkpoints-body');
    if (cpBody) {
      const cps = Array.isArray(st.checkpoints) ? st.checkpoints : [];
      if (cps.length === 0) {
        cpBody.innerHTML = `<div class="empty-hint">${esc(tr('inspCpEmpty'))}</div>`;
      } else {
        cpBody.innerHTML = cps.slice(0, 15).map((cp) => {
          const cid = cp.id || cp.commit || cp.hash || cp.turn;
          return `
            <div class="cp-card">
              <div class="cp-top">
                <code class="cp-id">${esc(String(cid).slice(0, 10))}</code>
                <span class="tabular-nums">${esc(cp.createdAt ? String(cp.createdAt).slice(11, 19) : '')}</span>
              </div>
              <div class="cp-msg">${esc(cp.message || cp.label || tr('inspCpDefaultMsg'))}</div>
              <div class="cp-actions">
                <button type="button" class="btn-pill btn-xs" data-action="cp-diff" data-cp-id="${esc(cid)}">${esc(tr('inspCpDiff'))}</button>
                <button type="button" class="btn-pill btn-xs" data-action="cp-rollback" data-cp-id="${esc(cid)}">${esc(tr('inspCpRollback'))}</button>
              </div>
              <pre class="cp-diff-box" id="cp-diff-${esc(String(cid).replace(/[^a-zA-Z0-9_-]/g, '_'))}" style="display:none;"></pre>
            </div>
          `;
        }).join('');
      }
    }
  }

  function renderSessionList(sessions) {
    const listEl = document.getElementById('session-list');
    if (!listEl) return;
    const st = window.BrainStore.getState();
    const items = Array.isArray(sessions) && sessions.length > 0
      ? sessions
      : [{ sessionId: st.currentSessionId, channel: 'web', turnCount: 0 }];

    listEl.innerHTML = items.slice(0, 10).map((s) => {
      const active = s.sessionId === st.currentSessionId;
      return `
        <button type="button" class="session-item ${active ? 'is-active' : ''}" data-action="switch-session" data-session-id="${esc(s.sessionId)}" title="${esc(s.lastInput || s.sessionId)}">
          <span class="session-item-icon">${channelBadgeIcon(s.channel)}</span>
          <span class="session-item-name truncate">${esc(s.sessionId)}</span>
          <span class="session-item-turns tabular-nums">${esc(s.turnCount || 0)}</span>
        </button>
      `;
    }).join('');
  }

  // Ctrl+K Command Palette
  let cmdActiveIdx = 0;
  let filteredCommands = [];

  function buildCommandCatalog() {
    const st = window.BrainStore.getState();
    const cmds = [
      { id: 'v-overview', group: tr('cmdGroupViews'), label: tr('navOverview'), run: () => window.BrainStore.setActiveView('overview') },
      { id: 'v-chat', group: tr('cmdGroupViews'), label: tr('navChat'), run: () => window.BrainStore.setActiveView('chat') },
      { id: 'v-rsi', group: tr('cmdGroupViews'), label: tr('navRsi'), run: () => window.BrainStore.setActiveView('rsi') },
      { id: 'v-dolls', group: tr('cmdGroupViews'), label: tr('navDolls'), run: () => window.BrainStore.setActiveView('dolls') },
      { id: 'act-insp', group: tr('cmdGroupActions'), label: `${tr('btnInspectorLabel')} (Ctrl+I)`, run: () => window.BrainStore.setInspectorOpen(!st.inspectorOpen) },
      { id: 'act-new-sess', group: tr('cmdGroupActions'), label: tr('btnNewSession'), run: () => document.getElementById('btn-new-session')?.click() },
      { id: 'act-mem', group: tr('cmdGroupActions'), label: tr('btnHarness2'), run: () => document.getElementById('btn-open-harness2')?.click() },
      { id: 'act-tasks', group: tr('cmdGroupActions'), label: tr('btnTasks'), run: () => document.getElementById('btn-open-tasks')?.click() },
      { id: 'act-skills', group: tr('cmdGroupActions'), label: tr('btnSkills'), run: () => document.getElementById('btn-open-skills')?.click() },
      { id: 'act-desk', group: tr('cmdGroupActions'), label: tr('btnDesktop'), run: () => document.getElementById('btn-open-desktop')?.click() },
      { id: 'act-env', group: tr('cmdGroupActions'), label: tr('btnEnv'), run: () => document.getElementById('btn-open-env')?.click() },
    ];

    (st.sessions || []).slice(0, 8).forEach((s) => {
      cmds.push({
        id: `sess-${s.sessionId}`,
        group: tr('cmdGroupSessions'),
        label: `${channelBadgeIcon(s.channel)} ${s.sessionId} (${s.turnCount} ${tr('ovTurnsSuffix')})`,
        run: () => switchToSession(s.sessionId),
      });
    });

    const profSelect = document.getElementById('profile-select');
    if (profSelect) {
      Array.from(profSelect.options).forEach((opt) => {
        cmds.push({
          id: `prof-${opt.value}`,
          group: tr('cmdGroupProfiles'),
          label: opt.textContent || opt.value,
          run: () => {
            profSelect.value = opt.value;
            profSelect.dispatchEvent(new Event('change'));
            window.BrainStore.setActiveView('chat');
          },
        });
      });
    }

    const modSelect = document.getElementById('model-select');
    if (modSelect) {
      Array.from(modSelect.options).forEach((opt) => {
        if (!opt.value) return;
        cmds.push({
          id: `mod-${opt.value}`,
          group: tr('cmdGroupModels'),
          label: opt.value,
          run: () => {
            modSelect.value = opt.value;
            modSelect.dispatchEvent(new Event('change'));
          },
        });
      });
    }
    return cmds;
  }

  function renderCommandPaletteList() {
    const inputEl = document.getElementById('cmd-palette-input');
    const listEl = document.getElementById('cmd-palette-list');
    if (!listEl) return;
    const q = (inputEl?.value || '').trim().toLowerCase();
    const all = buildCommandCatalog();
    filteredCommands = q
      ? all.filter((c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q))
      : all;
    if (cmdActiveIdx >= filteredCommands.length) cmdActiveIdx = 0;

    if (filteredCommands.length === 0) {
      listEl.innerHTML = `<div class="empty-hint">${esc(tr('cmdEmpty'))}</div>`;
      return;
    }

    listEl.innerHTML = filteredCommands.map((c, idx) => `
      <button type="button" class="cmd-item ${idx === cmdActiveIdx ? 'is-selected' : ''}" data-cmd-idx="${idx}">
        <span class="cmd-group-tag">${esc(c.group)}</span>
        <span class="cmd-label">${esc(c.label)}</span>
      </button>
    `).join('');
  }

  function openCommandPalette() {
    const modal = document.getElementById('cmd-palette-modal');
    const inputEl = document.getElementById('cmd-palette-input');
    if (!modal) return;
    modal.style.display = 'flex';
    window.BrainStore.setState('cmdPaletteOpen', true);
    cmdActiveIdx = 0;
    if (inputEl) {
      inputEl.value = '';
      setTimeout(() => inputEl.focus(), 20);
    }
    renderCommandPaletteList();
  }

  function closeCommandPalette() {
    const modal = document.getElementById('cmd-palette-modal');
    if (modal) modal.style.display = 'none';
    window.BrainStore.setState('cmdPaletteOpen', false);
  }

  async function handleAction(btn) {
    const action = btn.getAttribute('data-action');
    if (action === 'cp-diff') {
      const cid = btn.getAttribute('data-cp-id');
      const safeId = `cp-diff-${String(cid).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      const pre = document.getElementById(safeId);
      if (!pre) return true;
      if (pre.style.display === 'block') {
        pre.style.display = 'none';
        return true;
      }
      pre.style.display = 'block';
      pre.textContent = tr('loadingDiff');
      const res = await fetch(`/v1/checkpoints/${encodeURIComponent(cid)}/diff`);
      const data = await res.json().catch(() => ({}));
      pre.textContent = data.diff || data.message || data.error || tr('emptyDiff');
      return true;
    }
    if (action === 'cp-rollback') {
      const cid = btn.getAttribute('data-cp-id');
      if (!confirm(tr('inspCpRollbackConfirm', { id: cid }))) return true;
      const res = await fetch('/v1/checkpoints/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkpointId: cid }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        window.BrainStore.toast(tr('inspCpRollbackDone', { id: cid }), 'info');
        window.BrainStore.refreshCheckpoints();
      } else {
        window.BrainStore.toast(data.message || data.error || tr('toastActionFailed'), 'error');
      }
      return true;
    }
    return false;
  }

  function initBindings(store) {
    document.getElementById('btn-topbar-inspector')?.addEventListener('click', () => {
      store.setInspectorOpen(!store.getState().inspectorOpen);
    });
    document.getElementById('btn-inspector-close')?.addEventListener('click', () => store.setInspectorOpen(false));
    document.getElementById('inspector-tab-trace')?.addEventListener('click', () => store.setState('inspectorTab', 'trace'));
    document.getElementById('inspector-tab-context')?.addEventListener('click', () => store.setState('inspectorTab', 'context'));
    document.getElementById('inspector-tab-checkpoints')?.addEventListener('click', () => {
      store.setState('inspectorTab', 'checkpoints');
      store.refreshCheckpoints();
    });
    document.getElementById('btn-inspector-clear-trace')?.addEventListener('click', () => store.clearTrace());

    document.getElementById('btn-new-session')?.addEventListener('click', async () => {
      const newId = `web-${Date.now().toString(36)}`;
      await switchToSession(newId);
      store.toast(tr('newSessionCreated', { id: newId }), 'info');
      store.refreshSessions();
    });

    document.getElementById('btn-topbar-cmd')?.addEventListener('click', openCommandPalette);
    document.getElementById('btn-close-cmd-palette')?.addEventListener('click', closeCommandPalette);
    const cmdInput = document.getElementById('cmd-palette-input');
    if (cmdInput) {
      cmdInput.addEventListener('input', () => {
        cmdActiveIdx = 0;
        renderCommandPaletteList();
      });
      cmdInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (filteredCommands.length > 0) {
            cmdActiveIdx = (cmdActiveIdx + 1) % filteredCommands.length;
            renderCommandPaletteList();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (filteredCommands.length > 0) {
            cmdActiveIdx = (cmdActiveIdx - 1 + filteredCommands.length) % filteredCommands.length;
            renderCommandPaletteList();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const chosen = filteredCommands[cmdActiveIdx];
          if (chosen) {
            closeCommandPalette();
            chosen.run();
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeCommandPalette();
        }
      });
    }
    document.getElementById('cmd-palette-list')?.addEventListener('click', (e) => {
      const item = e.target.closest('[data-cmd-idx]');
      if (!item) return;
      const idx = parseInt(item.getAttribute('data-cmd-idx'), 10);
      const chosen = filteredCommands[idx];
      if (chosen) {
        closeCommandPalette();
        chosen.run();
      }
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (store.getState().cmdPaletteOpen) closeCommandPalette();
        else openCommandPalette();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        store.setInspectorOpen(!store.getState().inspectorOpen);
      }
    });
  }

  window.BrainInspectorView = {
    renderInspector,
    renderSessionList,
    openCommandPalette,
    closeCommandPalette,
    switchToSession,
    handleAction,
    initBindings,
    refreshLabels: function () {
      renderInspector();
      if (window.BrainStore?.getState?.()?.cmdPaletteOpen) {
        renderCommandPaletteList();
      }
    },
  };
})();
