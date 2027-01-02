// apps/cockpit/public/doll-bots-panel.js
// Zero-build Cockpit panel for Dolls R3–R7: Bot Roles, Connections Health, Dual Budgets,
// Proactive Outbox Reconciliation, and Verified Experience Candidates.

(function () {
  function tt(key, params) {
    return window.BrainI18n && typeof window.BrainI18n.t === 'function'
      ? window.BrainI18n.t(key, params)
      : key;
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function fetchJson(url) {
    try {
      const res = await fetch(url);
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok && data.success !== false, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, data: { error: String(err && err.message || err) } };
    }
  }

  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data.success !== false, status: res.status, data };
  }

  let _lastState = {
    dollId: null,
    roles: [],
    connections: [],
    budgets: null,
    outbox: [],
    candidates: [],
  };

  function getMountedDollId() {
    const st = window.BrainStore && window.BrainStore.getState();
    return st && st.doll && st.doll.genome ? st.doll.genome.id : null;
  }

  function badgeColor(status) {
    if (status === 'active' || status === 'healthy' || status === 'confirmed' || status === 'approved' || status === 'supported') {
      return '#16a34a';
    }
    if (status === 'uncertain' || status === 'rate_limited' || status === 'degraded' || status === 'conflicting') {
      return '#d97706';
    }
    if (status === 'circuit_open' || status === 'failed' || status === 'revoked' || status === 'reconciled_rejected') {
      return '#dc2626';
    }
    return '#64748b';
  }

  function renderPanel() {
    const root = document.getElementById('doll-bots-panel-root');
    if (!root) return;

    const dollId = getMountedDollId() || _lastState.dollId;
    if (!dollId) {
      root.innerHTML =
        '<div class="doll-card" style="margin-top:16px;">' +
        '<h3>' + esc(tt('dollBotSectionTitle')) + '</h3>' +
        '<p class="muted">' + esc(tt('dollBotNeedMounted')) + '</p>' +
        '</div>';
      return;
    }

    const rolesHtml = _lastState.roles.length
      ? _lastState.roles.map(function (r) {
          const nextStatus = r.status === 'active' ? 'paused' : 'active';
          const toggleLabel = r.status === 'active' ? tt('dollBotRolePause') : tt('dollBotRoleActivate');
          return (
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid rgba(148,163,184,.2);">' +
              '<div>' +
                '<strong>' + esc(r.publicAlias) + '</strong> ' +
                '<code>' + esc(r.botId) + '</code> ' +
                '<span style="font-size:11px;padding:2px 6px;border-radius:999px;background:' + badgeColor(r.status) + ';color:#fff;">' + esc(r.status) + '</span> ' +
                '<span style="font-size:11px;opacity:.8;">(' + esc(r.audienceKind) + ')</span>' +
              '</div>' +
              '<div style="display:flex;gap:6px;">' +
                '<button type="button" class="btn btn-sm" data-bot-preview="' + esc(r.botId) + '">' + esc(tt('dollBotRolePreview')) + '</button>' +
                '<button type="button" class="btn btn-sm" data-bot-status-id="' + esc(r.botId) + '" data-bot-next-status="' + esc(nextStatus) + '">' + esc(toggleLabel) + '</button>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<p class="muted">' + esc(tt('dollBotRolesEmpty')) + '</p>';

    const connsHtml = _lastState.connections.length
      ? _lastState.connections.map(function (c) {
          return (
            '<div style="display:flex;justify-content:space-between;padding:4px 0;">' +
              '<span><code>' + esc(c.connectionId) + '</code> (' + esc(c.platform) + ') → ' + esc(c.botId) + '</span>' +
              '<span style="font-size:11px;padding:2px 6px;border-radius:999px;background:' + badgeColor(c.status) + ';color:#fff;">' + esc(c.status) + '</span>' +
            '</div>'
          );
        }).join('')
      : '<p class="muted">' + esc(tt('dollBotConnectionsEmpty')) + '</p>';

    const b = _lastState.budgets;
    let budgetsHtml = '<p class="muted">' + esc(tt('dollBotBudgetsEmpty')) + '</p>';
    if (b && b.globalUsage && b.globalLimit) {
      const globalLine = tt('dollBotBudgetGlobal', {
        runs: b.globalUsage.runsUsed,
        maxRuns: b.globalLimit.dailyMaxRuns,
        tokens: b.globalUsage.tokensUsed,
        maxTokens: b.globalLimit.dailyMaxTokens,
        usd: Number(b.globalUsage.costUsdUsed || 0).toFixed(4),
        maxUsd: Number(b.globalLimit.dailyMaxCostUsd || 0).toFixed(2),
        unobs: b.globalUsage.unobservedCostCount || 0,
      });
      const roleLines = (b.roles || []).map(function (r) {
        return (
          '<div style="font-size:12px;opacity:.9;padding:2px 0;">' +
            '<code>' + esc(r.botId) + '</code>: ' +
            esc(r.usage.runsUsed) + '/' + esc(r.limit.dailyMaxRuns) + ' runs · ' +
            esc(r.usage.tokensUsed) + '/' + esc(r.limit.dailyMaxTokens) + ' tok · $' +
            esc(Number(r.usage.costUsdUsed || 0).toFixed(4)) + '/$' + esc(Number(r.limit.dailyMaxCostUsd || 0).toFixed(2)) +
          '</div>'
        );
      }).join('');
      budgetsHtml = '<div style="font-size:13px;font-weight:600;margin-bottom:6px;">' + esc(globalLine) + '</div>' + roleLines;
    }

    const outboxHtml = _lastState.outbox.length
      ? _lastState.outbox.slice(0, 12).map(function (e) {
          const actions = e.status === 'uncertain'
            ? '<div style="display:flex;gap:4px;">' +
                '<button type="button" class="btn btn-sm" data-outbox-key="' + esc(e.operationKey) + '" data-outbox-status="confirmed">' + esc(tt('dollBotReconcileConfirm')) + '</button>' +
                '<button type="button" class="btn btn-sm" data-outbox-key="' + esc(e.operationKey) + '" data-outbox-status="reconciled_rejected">' + esc(tt('dollBotReconcileReject')) + '</button>' +
              '</div>'
            : '';
          return (
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid rgba(148,163,184,.2);">' +
              '<div>' +
                '<span style="font-size:11px;padding:2px 6px;border-radius:999px;background:' + badgeColor(e.status) + ';color:#fff;">' + esc(e.status) + '</span> ' +
                '<code>' + esc(e.operationKey) + '</code> ' +
                '<span style="font-size:12px;opacity:.8;">(' + esc(e.botId) + ' → ' + esc(e.connectionId) + ')</span>' +
              '</div>' +
              actions +
            '</div>'
          );
        }).join('')
      : '<p class="muted">' + esc(tt('dollBotOutboxEmpty')) + '</p>';

    const expHtml = _lastState.candidates.length
      ? _lastState.candidates.slice(0, 15).map(function (c) {
          const canApprove = c.approvalStatus === 'candidate' && c.supportStatus === 'supported';
          const canRevoke = c.approvalStatus === 'approved';
          return (
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid rgba(148,163,184,.2);">' +
              '<div>' +
                '<span style="font-size:11px;padding:2px 6px;border-radius:999px;background:' + badgeColor(c.supportStatus) + ';color:#fff;">' + esc(c.supportStatus) + '</span> ' +
                '<span style="font-size:11px;opacity:.75;">[' + esc(c.approvalStatus) + ' · ' + esc(c.independentSupportCount) + '/' + esc(c.independentConflictCount) + ']</span> ' +
                '<span>' + esc(c.statement) + '</span>' +
              '</div>' +
              '<div style="display:flex;gap:4px;">' +
                (canApprove ? '<button type="button" class="btn btn-sm" data-exp-approve="' + esc(c.candidateId) + '">' + esc(tt('dollBotExpApprove')) + '</button>' : '') +
                (canRevoke ? '<button type="button" class="btn btn-sm" data-exp-revoke="' + esc(c.candidateId) + '">' + esc(tt('dollBotExpRevoke')) + '</button>' : '') +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<p class="muted">' + esc(tt('dollBotExpEmpty')) + '</p>';

    root.innerHTML =
      '<div class="doll-card" style="margin-top:16px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">' +
          '<h3 style="margin:0;">' + esc(tt('dollBotSectionTitle')) + '</h3>' +
          '<button type="button" class="btn btn-sm" id="btn-doll-bots-refresh">' + esc(tt('dollBotRefreshBtn')) + '</button>' +
        '</div>' +
        '<div style="margin-bottom:14px;">' +
          '<h4>' + esc(tt('dollBotRolesTitle')) + '</h4>' +
          rolesHtml +
          '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;">' +
            '<input id="doll-bot-new-id" type="text" placeholder="' + esc(tt('dollBotRoleIdPlaceholder')) + '" style="flex:1;min-width:130px;" />' +
            '<select id="doll-bot-new-audience">' +
              '<option value="public_community">public_community</option>' +
              '<option value="team">team</option>' +
              '<option value="private_dm">private_dm</option>' +
              '<option value="owner">owner</option>' +
            '</select>' +
            '<input id="doll-bot-new-alias" type="text" placeholder="' + esc(tt('dollBotRoleAliasPlaceholder')) + '" style="flex:1;min-width:120px;" />' +
            '<input id="doll-bot-new-purpose" type="text" placeholder="' + esc(tt('dollBotRolePurposePlaceholder')) + '" style="flex:2;min-width:160px;" />' +
            '<button type="button" class="btn btn-sm" id="btn-doll-bot-create">' + esc(tt('dollBotRoleCreateBtn')) + '</button>' +
          '</div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-bottom:14px;">' +
          '<div><h4>' + esc(tt('dollBotConnectionsTitle')) + '</h4>' + connsHtml + '</div>' +
          '<div><h4>' + esc(tt('dollBotBudgetsTitle')) + '</h4>' + budgetsHtml + '</div>' +
        '</div>' +
        '<div style="margin-bottom:14px;"><h4>' + esc(tt('dollBotOutboxTitle')) + '</h4>' + outboxHtml + '</div>' +
        '<div><h4>' + esc(tt('dollBotExpTitle')) + '</h4>' + expHtml + '</div>' +
      '</div>';
  }

  async function refreshBotPanel() {
    const dollId = getMountedDollId();
    _lastState.dollId = dollId;
    if (!dollId) {
      renderPanel();
      return;
    }
    const q = '?dollId=' + encodeURIComponent(dollId);
    const [rolesR, connsR, budR, outR, expR] = await Promise.all([
      fetchJson('/v1/dolls/roles' + q),
      fetchJson('/v1/dolls/connections/health'),
      fetchJson('/v1/dolls/budgets' + q),
      fetchJson('/v1/dolls/proactive/outbox' + q),
      fetchJson('/v1/dolls/experience/candidates' + q),
    ]);
    if (rolesR.ok) _lastState.roles = rolesR.data.roles || [];
    if (connsR.ok) _lastState.connections = connsR.data.connections || [];
    if (budR.ok) _lastState.budgets = budR.data.snapshot || budR.data.budgets || budR.data;
    if (outR.ok) _lastState.outbox = outR.data.entries || [];
    if (expR.ok) _lastState.candidates = expR.data.candidates || [];
    renderPanel();
  }

  function toast(msg, kind) {
    if (window.BrainStore && typeof window.BrainStore.toast === 'function') {
      window.BrainStore.toast(msg, kind || 'info');
    }
  }

  function initBotPanel() {
    const root = document.getElementById('doll-bots-panel-root');
    if (!root) return;

    root.addEventListener('click', async function (e) {
      const target = e.target;
      if (!(target instanceof Element)) return;

      if (target.id === 'btn-doll-bots-refresh') {
        await refreshBotPanel();
        return;
      }

      if (target.id === 'btn-doll-bot-create') {
        const dollId = getMountedDollId();
        const botId = String((document.getElementById('doll-bot-new-id') || {}).value || '').trim();
        const audienceKind = String((document.getElementById('doll-bot-new-audience') || {}).value || 'public_community');
        const publicAlias = String((document.getElementById('doll-bot-new-alias') || {}).value || '').trim();
        const purpose = String((document.getElementById('doll-bot-new-purpose') || {}).value || '').trim() || publicAlias;
        if (!dollId || !botId || !publicAlias) return;
        const r = await postJson('/v1/dolls/roles', {
          botId,
          dollId,
          profileRef: audienceKind === 'team' ? 'developer' : 'chat',
          publicAlias,
          purpose,
          audienceKind,
          allowedTools: [],
        });
        toast(r.ok ? tt('dollBotUpdatedToast') : (r.data.error || tt('toastActionFailed')), r.ok ? 'info' : 'error');
        if (r.ok) await refreshBotPanel();
        return;
      }

      const statusId = target.getAttribute('data-bot-status-id');
      if (statusId) {
        const nextStatus = target.getAttribute('data-bot-next-status');
        const r = await postJson('/v1/dolls/roles/' + encodeURIComponent(statusId) + '/status', { status: nextStatus });
        toast(r.ok ? tt('dollBotUpdatedToast') : (r.data.error || tt('toastActionFailed')), r.ok ? 'info' : 'error');
        if (r.ok) await refreshBotPanel();
        return;
      }

      const previewId = target.getAttribute('data-bot-preview');
      if (previewId) {
        const r = await postJson('/v1/dolls/roles/' + encodeURIComponent(previewId) + '/preview', {});
        if (r.ok && r.data.projection) {
          const p = r.data.projection;
          toast(tt('dollBotRolePreviewTitle') + ': ' + p.publicAlias + ' (' + (p.effectivePolicy?.allowedTools?.length || 0) + ' tools)', 'info');
        } else {
          toast(r.data.error || tt('toastActionFailed'), 'error');
        }
        return;
      }

      const outboxKey = target.getAttribute('data-outbox-key');
      if (outboxKey) {
        const status = target.getAttribute('data-outbox-status');
        const r = await postJson('/v1/dolls/proactive/outbox/reconcile', { operationKey: outboxKey, status });
        toast(r.ok ? tt('dollBotUpdatedToast') : (r.data.error || tt('toastActionFailed')), r.ok ? 'info' : 'error');
        if (r.ok) await refreshBotPanel();
        return;
      }

      const expApprove = target.getAttribute('data-exp-approve');
      if (expApprove) {
        const r = await postJson('/v1/dolls/experience/candidates/' + encodeURIComponent(expApprove) + '/approve', { approvedBy: 'cockpit-owner' });
        toast(r.ok ? tt('dollBotUpdatedToast') : (r.data.error || tt('toastActionFailed')), r.ok ? 'info' : 'error');
        if (r.ok) await refreshBotPanel();
        return;
      }

      const expRevoke = target.getAttribute('data-exp-revoke');
      if (expRevoke) {
        const r = await postJson('/v1/dolls/experience/candidates/' + encodeURIComponent(expRevoke) + '/revoke', { revokedBy: 'cockpit-owner' });
        toast(r.ok ? tt('dollBotUpdatedToast') : (r.data.error || tt('toastActionFailed')), r.ok ? 'info' : 'error');
        if (r.ok) await refreshBotPanel();
      }
    });

    if (window.BrainStore && typeof window.BrainStore.subscribe === 'function') {
      let lastView = null;
      window.BrainStore.subscribe(function (st) {
        if (st && st.activeView === 'dolls' && lastView !== 'dolls') {
          void refreshBotPanel();
        }
        lastView = st ? st.activeView : null;
      });
    }

    renderPanel();
  }

  window.BrainDollBotsPanel = {
    refresh: refreshBotPanel,
    refreshLabels: renderPanel,
  };

  document.addEventListener('DOMContentLoaded', initBotPanel);
})();
