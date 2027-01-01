// apps/cockpit/public/cockpit-deck.js
// Action Deck Cockpit View — zero-LLM direct action grid, registration form,
// approval/reject/cancel/reconcile controls, and invocation history.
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

  async function deckFetch(path, options) {
    const opts = Object.assign({ headers: {} }, options || {});
    if (opts.body && !opts.headers['Content-Type']) {
      opts.headers['Content-Type'] = 'application/json';
    }
    const token = window.BrainStore?.getState?.()?.authToken || '';
    if (token && !opts.headers.Authorization) {
      opts.headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(path, opts);
    const data = await res.json().catch(() => ({ ok: false, message: `HTTP ${res.status}` }));
    return { status: res.status, data };
  }

  function showDeckNotice(msg, isError) {
    const banner = document.getElementById('deck-status-banner');
    if (banner) {
      banner.style.display = 'block';
      banner.className = `bento-card ${isError ? 'deck-banner-err' : 'deck-banner-ok'}`;
      banner.textContent = msg;
    }
  }

  let cachedHandlers = [];
  let cachedActions = [];
  let cachedInvocations = [];
  let filterQuery = '';

  function renderDeckTiles() {
    const grid = document.getElementById('deck-tiles-grid');
    if (!grid) return;

    const q = filterQuery.trim().toLowerCase();
    const visible = cachedActions.filter((a) => {
      if (!q) return true;
      return (
        String(a.slug || '').toLowerCase().includes(q) ||
        String(a.display?.label || '').toLowerCase().includes(q) ||
        String(a.handlerId || '').toLowerCase().includes(q)
      );
    });

    if (visible.length === 0) {
      grid.innerHTML = `<div class="bento-card empty-hint">No Action Deck tiles yet. Register one below to run deterministic zero-LLM actions.</div>`;
      return;
    }

    grid.innerHTML = visible
      .map((a) => {
        const isEnabled = a.state === 'enabled';
        const isRevoked = a.state === 'revoked';
        const stateColor = isEnabled ? '✅' : a.state === 'draft' ? '📝' : a.state === 'disabled' ? '⏸️' : '🚫';
        const approvalBadge = a.approvalMode === 'always_confirm' ? '<span class="bento-pill">HITL</span>' : '';
        return `
          <div class="bento-card deck-tile-card" data-action-id="${esc(a.id)}">
            <div class="field-label-row" style="margin-bottom: 6px;">
              <strong>${stateColor} ${esc(a.display?.label || a.slug)}</strong>
              <span class="bento-pill">r${esc(a.revision)} · ${esc(a.executionKind)}</span>
            </div>
            <div class="cockpit-view-sub" style="margin-bottom: 8px; font-size: 12px;">
              <code>${esc(a.slug)}</code> → <code>${esc(a.handlerId)}</code> ${approvalBadge}
            </div>
            <div class="inline-controls" style="flex-wrap: wrap; gap: 6px;">
              <button type="button" class="btn-pill btn-xs" data-deck-op="run" data-id="${esc(a.id)}" data-rev="${esc(a.revision)}" ${isEnabled ? '' : 'disabled'}>
                ▶ Run
              </button>
              ${
                !isRevoked
                  ? `<button type="button" class="btn-pill btn-xs" data-deck-op="toggle" data-id="${esc(a.id)}" data-next="${isEnabled ? 'disabled' : 'enabled'}">
                      ${isEnabled ? '⏸ Disable' : '✅ Enable'}
                    </button>
                    <button type="button" class="btn-pill btn-xs" data-deck-op="revoke" data-id="${esc(a.id)}">
                      🚫 Revoke
                    </button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderDeckHistory() {
    const el = document.getElementById('deck-history-list');
    if (!el) return;
    if (cachedInvocations.length === 0) {
      el.innerHTML = `<div class="empty-hint">No invocations recorded yet.</div>`;
      return;
    }

    el.innerHTML = cachedInvocations
      .map((inv) => {
        const icon =
          inv.status === 'succeeded'
            ? '✅'
            : inv.status === 'awaiting_approval'
              ? '⏳'
              : inv.status === 'uncertain'
                ? '⚠️'
                : inv.status === 'executing' || inv.status === 'cancelling'
                  ? '⚡'
                  : '❌';
        let controls = '';
        if (inv.status === 'awaiting_approval') {
          controls = `
            <button type="button" class="btn-pill btn-xs" data-deck-inv="approve" data-inv-id="${esc(inv.invocationId)}">✅ Approve</button>
            <button type="button" class="btn-pill btn-xs" data-deck-inv="reject" data-inv-id="${esc(inv.invocationId)}">🚫 Reject</button>
          `;
        } else if (inv.status === 'executing') {
          controls = `
            <button type="button" class="btn-pill btn-xs" data-deck-inv="cancel" data-inv-id="${esc(inv.invocationId)}">🛑 Cancel</button>
          `;
        } else if (inv.status === 'uncertain') {
          controls = `
            <button type="button" class="btn-pill btn-xs" data-deck-inv="reconcile" data-status="succeeded" data-inv-id="${esc(inv.invocationId)}">Mark Succeeded</button>
            <button type="button" class="btn-pill btn-xs" data-deck-inv="reconcile" data-status="failed" data-inv-id="${esc(inv.invocationId)}">Mark Failed</button>
          `;
        }
        return `
          <div class="bento-card" style="padding: 10px 12px; margin-bottom: 8px;">
            <div class="field-label-row">
              <span>${icon} <strong>${esc(inv.actionSlug)}@r${esc(inv.actionRevision)}</strong> · <code>${esc(inv.status)}</code>${inv.errorCode ? ` [${esc(inv.errorCode)}]` : ''}</span>
              <span style="font-size: 11px; opacity: 0.75;">${esc(inv.invocationId)} · ${inv.durationMs != null ? `${esc(inv.durationMs)}ms` : '-'}</span>
            </div>
            ${inv.summary ? `<div style="font-size: 12px; margin-top: 4px; white-space: pre-wrap;">${esc(inv.summary)}</div>` : ''}
            ${controls ? `<div class="inline-controls" style="margin-top: 6px; gap: 6px;">${controls}</div>` : ''}
          </div>
        `;
      })
      .join('');
  }

  function renderHandlerSelect() {
    const sel = document.getElementById('deck-reg-handler');
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = cachedHandlers
      .map(
        (h) =>
          `<option value="${esc(h.id)}">${esc(h.id)} (${esc(h.category)}, tier ${esc(h.riskTier)})</option>`
      )
      .join('');
    if (prev) sel.value = prev;
  }

  async function refreshDeck() {
    try {
      const [hRes, aRes, iRes] = await Promise.all([
        deckFetch('/v1/deck/handlers'),
        deckFetch('/v1/deck/actions'),
        deckFetch('/v1/deck/invocations?limit=25'),
      ]);
      if (hRes.data?.ok) cachedHandlers = hRes.data.handlers || [];
      if (aRes.data?.ok) cachedActions = aRes.data.actions || [];
      if (iRes.data?.ok) cachedInvocations = iRes.data.invocations || [];
      renderHandlerSelect();
      renderDeckTiles();
      renderDeckHistory();
    } catch (err) {
      showDeckNotice(`Failed to load Action Deck: ${err?.message || err}`, true);
    }
  }

  async function handleTileOp(btn) {
    const op = btn.getAttribute('data-deck-op');
    const id = btn.getAttribute('data-id');
    if (!op || !id) return;

    if (op === 'run') {
      const rev = Number(btn.getAttribute('data-rev'));
      const res = await deckFetch(`/v1/deck/actions/${encodeURIComponent(id)}/invocations`, {
        method: 'POST',
        body: JSON.stringify({ revision: Number.isFinite(rev) ? rev : undefined }),
      });
      if (!res.data?.ok) {
        showDeckNotice(`❌ [${res.data?.errorCode || res.status}] ${res.data?.message || 'Invoke failed'}`, true);
      } else {
        const inv = res.data.invocation;
        showDeckNotice(`🎛️ ${inv.actionSlug}@r${inv.actionRevision} → ${inv.status}: ${inv.summary || ''}`, inv.status === 'failed');
      }
      await refreshDeck();
      return;
    }

    if (op === 'toggle') {
      const next = btn.getAttribute('data-next');
      const res = await deckFetch(`/v1/deck/actions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ state: next }),
      });
      if (!res.data?.ok) {
        showDeckNotice(`❌ [${res.data?.errorCode || res.status}] ${res.data?.message || 'Update failed'}`, true);
      } else {
        showDeckNotice(`✅ Updated '${res.data.action.slug}' → ${res.data.action.state}`, false);
      }
      await refreshDeck();
      return;
    }

    if (op === 'revoke') {
      if (!window.confirm('Permanently revoke this Action Deck action? Its ID/slug cannot be reused.')) return;
      const res = await deckFetch(`/v1/deck/actions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.data?.ok) {
        showDeckNotice(`❌ [${res.data?.errorCode || res.status}] ${res.data?.message || 'Revoke failed'}`, true);
      } else {
        showDeckNotice(`🚫 Revoked '${res.data.action.slug}'.`, false);
      }
      await refreshDeck();
    }
  }

  async function handleInvocationOp(btn) {
    const op = btn.getAttribute('data-deck-inv');
    const invId = btn.getAttribute('data-inv-id');
    if (!op || !invId) return;

    let body = {};
    if (op === 'reconcile') {
      body = { finalStatus: btn.getAttribute('data-status') || 'failed', note: 'Reconciled from Cockpit UI' };
    }
    const res = await deckFetch(`/v1/deck/invocations/${encodeURIComponent(invId)}/${op}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (!res.data?.ok) {
      showDeckNotice(`❌ [${res.data?.errorCode || res.status}] ${res.data?.message || 'Operation failed'}`, true);
    } else {
      const inv = res.data.invocation;
      showDeckNotice(`✅ Invocation ${inv.invocationId} → ${inv.status}`, false);
    }
    await refreshDeck();
  }

  function initBindings() {
    document.getElementById('btn-deck-refresh')?.addEventListener('click', () => {
      void refreshDeck();
    });

    document.getElementById('deck-search-input')?.addEventListener('input', (e) => {
      filterQuery = String(e.target.value || '');
      renderDeckTiles();
    });

    document.getElementById('deck-register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const slug = String(document.getElementById('deck-reg-slug')?.value || '').trim();
      const label = String(document.getElementById('deck-reg-label')?.value || '').trim();
      const handlerId = String(document.getElementById('deck-reg-handler')?.value || '').trim();
      const approvalMode = String(document.getElementById('deck-reg-approval')?.value || 'policy');
      const rawInput = String(document.getElementById('deck-reg-input')?.value || '').trim();
      const enableImmediately = Boolean(document.getElementById('deck-reg-enable')?.checked);

      let input;
      if (rawInput) {
        try {
          input = JSON.parse(rawInput);
        } catch {
          showDeckNotice('❌ Input must be valid JSON.', true);
          return;
        }
      }

      const res = await deckFetch('/v1/deck/actions', {
        method: 'POST',
        body: JSON.stringify({
          slug,
          handlerId,
          display: { label: label || slug },
          input,
          approvalMode,
          enableImmediately,
        }),
      });
      if (!res.data?.ok) {
        showDeckNotice(`❌ [${res.data?.errorCode || res.status}] ${res.data?.message || 'Registration failed'}`, true);
        return;
      }
      showDeckNotice(`✅ Registered '${res.data.action.slug}' (${res.data.action.state}).`, false);
      e.target.reset();
      await refreshDeck();
    });

    document.getElementById('view-deck')?.addEventListener('click', (e) => {
      const tileBtn = e.target.closest('[data-deck-op]');
      if (tileBtn) {
        void handleTileOp(tileBtn);
        return;
      }
      const invBtn = e.target.closest('[data-deck-inv]');
      if (invBtn) {
        void handleInvocationOp(invBtn);
      }
    });
  }

  window.BrainDeckView = {
    refreshDeck,
    initBindings,
  };
})();
