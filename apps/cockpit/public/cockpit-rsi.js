// src/server/web/cockpit-rsi.js
// RSI Evolution Console view renderer & delegated actions (classic browser script).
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

  function formatColorDiff(diffText) {
    const raw = String(diffText || '').trim();
    if (!raw) return `<div class="empty-hint">${esc(tr('rsiNoDiffPreview'))}</div>`;
    return raw.split('\n').map((line) => {
      let cls = 'diff-ctx';
      if (line.startsWith('+') && !line.startsWith('+++')) cls = 'diff-add';
      else if (line.startsWith('-') && !line.startsWith('---')) cls = 'diff-del';
      else if (line.startsWith('@@') || line.startsWith('diff ') || line.startsWith('index ')) cls = 'diff-hunk';
      return `<div class="diff-line ${cls}">${esc(line)}</div>`;
    }).join('');
  }

  function renderRsiConsole(rsiData) {
    const st = window.BrainStore.getState();
    const boundaryBar = document.getElementById('rsi-boundary-bar');
    const tier0Drawer = document.getElementById('rsi-tier0-drawer');
    const filterBar = document.getElementById('rsi-filter-bar');
    const listEl = document.getElementById('rsi-proposal-list');
    const detailEl = document.getElementById('rsi-proposal-detail');

    if (!rsiData) return;
    const b = rsiData.boundary || {};

    if (boundaryBar) {
      boundaryBar.innerHTML = `
        <span class="tier-pill tier-0">Tier 0: ${esc(b.tier0Count ?? 0)}</span>
        <span class="tier-pill tier-1">Tier 1: ${esc(b.tier1Count ?? 0)}</span>
        <span class="tier-pill tier-2">Tier 2: ${esc(b.tier2Count ?? 0)}</span>
        <span class="tier-pill tier-3">Tier 3: ${esc(b.tier3Count ?? 0)}</span>
        <span class="bento-pill">${esc(tr('rsiInstallMode'))}: ${esc(rsiData.installMode || 'git')}</span>
        <button type="button" class="btn-pill btn-xs" data-action="toggle-tier0-drawer">${esc(tr('rsiTier0Toggle'))}</button>
      `;
    }

    if (tier0Drawer) {
      const rules = Array.isArray(b.tier0Rules) ? b.tier0Rules : [];
      tier0Drawer.innerHTML = rules.map((r) => `<code class="tier0-rule-chip">${esc(r)}</code>`).join('');
    }

    if (filterBar) {
      const c = rsiData.counts || {};
      const filters = [
        { key: 'all', label: `${tr('rsiFilterAll')} (${c.total || 0})` },
        { key: 'pending_review', label: `${tr('rsiFilterPending')} (${c.pending_review || 0})` },
        { key: 'promoted', label: `${tr('rsiFilterPromoted')} (${c.promoted || 0})` },
        { key: 'rejected', label: `${tr('rsiFilterRejected')} (${c.rejected || 0})` },
        { key: 'failed_gate', label: `${tr('rsiFilterFailed')} (${c.failed_gate || 0})` },
      ];
      filterBar.innerHTML = filters.map((f) => `
        <button type="button" class="btn-pill btn-xs ${st.rsiFilter === f.key ? 'is-active' : ''}" data-action="rsi-filter" data-filter="${esc(f.key)}">${esc(f.label)}</button>
      `).join('');
    }

    const allProposals = Array.isArray(rsiData.proposals) ? rsiData.proposals : [];
    const filtered = st.rsiFilter === 'all'
      ? allProposals
      : allProposals.filter((p) => p.status === st.rsiFilter);

    if (listEl) {
      if (filtered.length === 0) {
        listEl.innerHTML = `<div class="empty-hint">${esc(tr('rsiNoProposals'))}</div>`;
      } else {
        listEl.innerHTML = filtered.map((p) => `
          <button type="button" class="rsi-proposal-item ${p.id === st.selectedProposalId ? 'is-selected' : ''}" data-action="rsi-select" data-id="${esc(p.id)}">
            <div class="rsi-item-top">
              <span class="tier-pill tier-${esc(p.effectiveTier)}">T${esc(p.effectiveTier)}</span>
              <span class="rsi-status-pill status-${esc(p.status)}">${esc(uiEnumLabel('status', p.status))}</span>
            </div>
            <div class="rsi-item-title">${esc(p.title)}</div>
            <div class="rsi-item-meta tabular-nums">${esc(tr('rsiFilesMeta', { files: (p.changedFiles || []).length, loc: p.estimatedLoc || 0 }))}</div>
          </button>
        `).join('');
      }
    }

    if (detailEl) {
      const selected = allProposals.find((p) => p.id === st.selectedProposalId) || filtered[0] || null;
      if (!selected) {
        detailEl.innerHTML = `<div class="empty-hint">${esc(tr('rsiSelectProposal'))}</div>`;
        return;
      }
      const checks = selected.gateReport?.checks || [];
      const canAct = selected.status === 'pending_review';
      detailEl.innerHTML = `
        <div class="rsi-detail-head">
          <div>
            <div class="rsi-detail-badges">
              <span class="tier-pill tier-${esc(selected.effectiveTier)}">Tier ${esc(selected.effectiveTier)}</span>
              <span class="rsi-status-pill status-${esc(selected.status)}">${esc(uiEnumLabel('status', selected.status))}</span>
              ${selected.gateReport?.antiGamingSafe ? `<span class="gate-pass-pill">${esc(tr('rsiAntiGamingPass'))}</span>` : ''}
            </div>
            <h3>${esc(selected.title)}</h3>
            <div class="rsi-detail-sub">${esc(selected.id)} · ${esc(selected.diagnosisRef)}</div>
          </div>
          ${canAct ? `
            <div class="rsi-action-group">
              <button type="button" class="btn btn-primary btn-compact" data-action="rsi-promote" data-id="${esc(selected.id)}" data-tier="${esc(selected.effectiveTier)}">${esc(tr('rsiPromoteBtn'))}</button>
              <button type="button" class="btn btn-danger btn-compact" data-action="rsi-reject" data-id="${esc(selected.id)}">${esc(tr('rsiRejectBtn'))}</button>
            </div>
          ` : ''}
        </div>
        <div class="rsi-section">
          <div class="mini-section-lbl">${esc(tr('rsiChangedFiles'))} (${esc((selected.changedFiles || []).length)} · ${esc(selected.estimatedLoc || 0)} LOC)</div>
          <div class="file-chips-wrap">
            ${(selected.changedFiles || []).map((f) => `<code class="file-chip">${esc(f)}</code>`).join('')}
          </div>
        </div>
        <div class="rsi-section">
          <div class="mini-section-lbl">${esc(tr('rsiGateChecks'))}</div>
          <div class="gate-checks-grid">
            ${checks.length > 0 ? checks.map((chk) => `
              <div class="gate-check-row ${chk.passed ? 'chk-pass' : 'chk-fail'}">
                <span>${chk.passed ? '✅' : '❌'} <strong>${esc(chk.name)}</strong></span>
                <span class="tabular-nums">${esc(chk.durationMs || 0)}ms · ${esc(chk.summary)}</span>
              </div>
            `).join('') : '<div class="empty-hint">-</div>'}
          </div>
        </div>
        <div class="rsi-section">
          <div class="mini-section-lbl">${esc(tr('rsiDiffPreview'))}</div>
          <div class="diff-viewer">${formatColorDiff(selected.diffPreview || selected.diffStat)}</div>
        </div>
      `;
    }
  }

  async function handleAction(btn) {
    const action = btn.getAttribute('data-action');
    if (action === 'toggle-tier0-drawer') {
      const drawer = document.getElementById('rsi-tier0-drawer');
      if (drawer) drawer.style.display = drawer.style.display === 'none' ? 'flex' : 'none';
      return true;
    }
    if (action === 'rsi-filter') {
      window.BrainStore.setState('rsiFilter', btn.getAttribute('data-filter') || 'all');
      renderRsiConsole(window.BrainStore.getState().rsi);
      return true;
    }
    if (action === 'rsi-select') {
      window.BrainStore.setState('selectedProposalId', btn.getAttribute('data-id'));
      renderRsiConsole(window.BrainStore.getState().rsi);
      return true;
    }
    if (action === 'rsi-promote') {
      const pid = btn.getAttribute('data-id');
      const tier = Number(btn.getAttribute('data-tier') || 1);
      if (tier === 1 && !confirm(tr('rsiPromoteConfirm', { id: pid }))) return true;
      btn.disabled = true;
      try {
        const res = await fetch(`/v1/rsi/proposals/${encodeURIComponent(pid)}/promote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hitlApproved: true, skipRestart: true }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          window.BrainStore.toast(tr('rsiPromotedToast', { id: pid }), 'info');
        } else {
          window.BrainStore.toast(data.message || data.error || tr('rsiPromoteFailed'), 'error');
        }
        await window.BrainStore.refreshRsi();
        await window.BrainStore.refreshOverview();
      } finally {
        btn.disabled = false;
      }
      return true;
    }
    if (action === 'rsi-reject') {
      const pid = btn.getAttribute('data-id');
      const reason = prompt(tr('rsiRejectPrompt'), tr('rsiRejectDefaultReason'));
      if (reason === null) return true;
      const res = await fetch(`/v1/rsi/proposals/${encodeURIComponent(pid)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        window.BrainStore.toast(tr('rsiRejectedToast', { id: pid }), 'info');
        await window.BrainStore.refreshRsi();
        await window.BrainStore.refreshOverview();
      } else {
        window.BrainStore.toast(data.message || data.error || tr('rsiRejectFailed'), 'error');
      }
      return true;
    }
    return false;
  }

  function initBindings(store) {
    document.getElementById('btn-rsi-refresh')?.addEventListener('click', () => store.refreshRsi());
    document.getElementById('btn-rsi-reconcile')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-rsi-reconcile');
      if (btn) btn.disabled = true;
      try {
        const res = await fetch('/v1/rsi/reconcile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apply: false }),
        });
        const data = await res.json().catch(() => ({}));
        store.toast(data.result?.message || tr('rsiReconcileDone'), res.ok ? 'info' : 'error');
        await store.refreshRsi();
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  window.BrainRsiView = {
    formatColorDiff,
    renderRsiConsole,
    handleAction,
    initBindings,
  };
})();
