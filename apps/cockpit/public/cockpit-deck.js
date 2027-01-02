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

  let lastNotice;
  function showDeckNotice(key, isError, params = {}) {
    lastNotice = { key, isError, params };
    const banner = document.getElementById('deck-status-banner');
    if (banner) {
      banner.style.display = 'block';
      banner.className = `bento-card ${isError ? 'deck-banner-err' : 'deck-banner-ok'}`;
      banner.textContent = t(key, params);
    }
  }

  let cachedHandlers = [];
  let cachedActions = [];
  let cachedProfiles = [];
  let cachedInvocations = [];
  let filterQuery = '';
  let selectedProfileId = '';
  let lastDraftProposal = null;
  let deckEventSource = null;
  let editingAction = null;
  let easyMode = 'app';
  let easyEditing = null;

  const EASY_PRESETS = {
    app: [
      { label: 'Chrome', value: 'chrome' },
      { label: 'ChatGPT', value: 'chatgpt' },
      { label: 'VS Code', value: 'vscode' },
      { label: 'Notepad', value: 'notepad' },
    ],
    url: [
      { label: 'ChatGPT', value: 'https://chatgpt.com' },
      { label: 'Claude', value: 'https://claude.ai' },
      { label: 'GitHub', value: 'https://github.com' },
      { label: 'YouTube', value: 'https://youtube.com' },
      { label: 'Yongyeon', value: 'http://127.0.0.1:3299' },
    ],
  };

  const HANDLER_INPUT_EXAMPLES = {
    'builtin.control.launch-app': '{"target":"chrome"}',
    'builtin.control.open-url': '{"url":"https://chatgpt.com"}',
    'builtin.control.voice-channel-policy': '{"platform":"telegram","outboundVoiceReply":"on-request"}',
    'builtin.control.session-kill-switch': '{"scope":"all"}',
  };

  function getActiveLocale() {
    const loc = window.BrainI18n?.getLocale?.() || window.BrainStore?.getState?.()?.locale || document.documentElement.lang || 'en';
    return String(loc).toLowerCase().startsWith('ko') ? 'ko' : 'en';
  }

  function buildEasySlug(mode, value) {
    let stem = String(value || '');
    if (mode === 'url') {
      try { stem = new URL(stem).hostname.replace(/^www\./i, ''); } catch {}
    }
    const clean = stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 38);
    const base = `${mode}-${clean || Date.now().toString(36).slice(-5)}`;
    const taken = new Set(cachedActions.map((a) => a.slug));
    if (!taken.has(base)) return base;
    for (let i = 2; i < 1000; i++) {
      if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
    }
    return `${base}-${Date.now().toString(36).slice(-4)}`;
  }

  function normalizeEasyUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    if (!trimmed.includes('://') && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:[/?#].*)?$/.test(trimmed)) {
      return `https://${trimmed}`;
    }
    return trimmed;
  }

  function renderEasyPresets() {
    const box = document.getElementById('deck-preset-chips');
    if (!box) return;
    const list = EASY_PRESETS[easyMode] || [];
    box.innerHTML = list
      .map(
        (p) =>
          `<button type="button" class="btn-pill btn-xs" data-deck-preset-label="${esc(p.label)}" data-deck-preset-val="${esc(p.value)}">${esc(p.label)}</button>`
      )
      .join('');
  }

  function syncEasyModeUi() {
    const appSec = document.getElementById('deck-easy-app-section');
    const urlSec = document.getElementById('deck-easy-url-section');
    const appBtn = document.getElementById('btn-deck-mode-app');
    const urlBtn = document.getElementById('btn-deck-mode-url');
    const titleEl = document.getElementById('deck-easy-title');
    const submitEl = document.getElementById('btn-deck-easy-submit');
    const cancelEl = document.getElementById('btn-deck-easy-cancel');
    const reenableRow = document.getElementById('deck-easy-reenable-row');
    const isApp = easyMode === 'app';
    const isEdit = Boolean(easyEditing);
    if (appSec) appSec.style.display = isApp ? 'flex' : 'none';
    if (urlSec) urlSec.style.display = isApp ? 'none' : 'block';
    if (appBtn) appBtn.setAttribute?.('aria-pressed', isApp ? 'true' : 'false');
    if (urlBtn) urlBtn.setAttribute?.('aria-pressed', isApp ? 'false' : 'true');
    if (titleEl) titleEl.textContent = isEdit ? t('deckEditTitle') : t('deckEasyTitle');
    if (submitEl) submitEl.textContent = isEdit ? t('deckSaveEdit') : t('deckEasyAdd');
    if (cancelEl) cancelEl.style.display = isEdit ? 'inline-flex' : 'none';
    if (reenableRow) reenableRow.style.display = isEdit ? 'flex' : 'none';
    renderEasyPresets();
  }

  function exitEasyEditMode(resetForm = true) {
    easyEditing = null;
    if (resetForm) {
      document.getElementById('deck-easy-form')?.reset?.();
    }
    const appResults = document.getElementById('deck-app-results');
    if (appResults) appResults.innerHTML = '';
    syncEasyModeUi();
  }

  function enterEasyEditMode(action) {
    exitEditMode(true);
    easyMode = action.handlerId === 'builtin.control.open-url' ? 'url' : 'app';
    easyEditing = {
      id: action.id,
      slug: action.slug,
      revision: action.revision,
      wasEnabled: action.state === 'enabled',
    };
    const labelEl = document.getElementById('deck-easy-label');
    const appEl = document.getElementById('deck-easy-app-target');
    const urlEl = document.getElementById('deck-easy-url');
    const reenableEl = document.getElementById('deck-easy-reenable');
    if (labelEl) labelEl.value = action.display?.label || action.slug || '';
    if (easyMode === 'app' && appEl) appEl.value = String(action.input?.target || '');
    if (easyMode === 'url' && urlEl) urlEl.value = String(action.input?.url || '');
    if (reenableEl) reenableEl.checked = action.state === 'enabled';
    syncEasyModeUi();
    labelEl?.focus?.();
  }

  async function searchInstalledApps() {
    const query = String(document.getElementById('deck-easy-app-target')?.value || '').trim();
    const box = document.getElementById('deck-app-results');
    if (!box) return;
    const res = await deckFetch(`/v1/deck/apps?q=${encodeURIComponent(query)}&limit=12`);
    const apps = res.data?.ok && Array.isArray(res.data.apps) ? res.data.apps : [];
    if (apps.length === 0) {
      box.innerHTML = `<span style="font-size: 11px; opacity: 0.75;">${esc(t('deckAppsEmpty'))}</span>`;
      return;
    }
    box.innerHTML = apps
      .map(
        (app) =>
          `<button type="button" class="btn-pill btn-xs" data-deck-pick-app="${esc(app.name)}">${esc(app.name)}</button>`
      )
      .join('');
  }

  function renderHandlerHint() {
    const sel = document.getElementById('deck-reg-handler');
    const hint = document.getElementById('deck-handler-hint');
    if (!sel || !hint) return;
    const handler = cachedHandlers.find((h) => h.id === sel.value);
    if (!handler) {
      hint.textContent = '';
      return;
    }
    const desc = getActiveLocale() === 'ko' && handler.descriptionKo ? handler.descriptionKo : (handler.description || '');
    const example = HANDLER_INPUT_EXAMPLES[handler.id];
    hint.textContent = example ? `${desc} · ${t('deckExampleInput', { json: example })}` : desc;
  }

  function syncFormModeUi() {
    const titleEl = document.getElementById('deck-form-title');
    const submitEl = document.getElementById('btn-deck-submit');
    const cancelEl = document.getElementById('btn-deck-cancel-edit');
    const slugEl = document.getElementById('deck-reg-slug');
    const enableRow = document.getElementById('deck-reg-enable-row');
    const isEdit = Boolean(editingAction);
    if (titleEl) titleEl.textContent = isEdit ? t('deckEditTitle') : t('deckRegisterTitle');
    if (submitEl) submitEl.textContent = isEdit ? t('deckSaveEdit') : t('deckRegister');
    if (cancelEl) cancelEl.style.display = isEdit ? 'inline-flex' : 'none';
    if (slugEl) slugEl.disabled = isEdit;
    if (enableRow) enableRow.style.display = isEdit ? 'none' : 'flex';
  }

  function exitEditMode(resetForm = true) {
    editingAction = null;
    if (resetForm) {
      document.getElementById('deck-register-form')?.reset();
    }
    syncFormModeUi();
    renderHandlerHint();
  }

  function enterEditMode(action) {
    editingAction = { id: action.id, slug: action.slug, revision: action.revision };
    const slugEl = document.getElementById('deck-reg-slug');
    const labelEl = document.getElementById('deck-reg-label');
    const handlerEl = document.getElementById('deck-reg-handler');
    const approvalEl = document.getElementById('deck-reg-approval');
    const inputEl = document.getElementById('deck-reg-input');
    if (slugEl) slugEl.value = action.slug || '';
    if (labelEl) labelEl.value = action.display?.label || action.slug || '';
    if (handlerEl) handlerEl.value = action.handlerId || '';
    if (approvalEl) approvalEl.value = action.approvalMode || 'policy';
    if (inputEl) {
      inputEl.value = action.input && Object.keys(action.input).length > 0 ? JSON.stringify(action.input, null, 2) : '';
    }
    syncFormModeUi();
    renderHandlerHint();
    document.getElementById('deck-reg-label')?.focus?.();
  }

  function renderProfileSelect() {
    const sel = document.getElementById('deck-profile-select');
    if (!sel) return;
    const options = [`<option value="">${esc(t('deckProfileAll'))}</option>`];
    for (const p of cachedProfiles) {
      options.push(`<option value="${esc(p.id)}">${esc(p.label)} (r${esc(p.revision)})</option>`);
    }
    sel.innerHTML = options.join('');
    if (selectedProfileId && cachedProfiles.some((p) => p.id === selectedProfileId)) {
      sel.value = selectedProfileId;
    } else {
      selectedProfileId = '';
      sel.value = '';
    }
  }

  function renderDeckTiles() {
    const grid = document.getElementById('deck-tiles-grid');
    if (!grid) return;

    let sourceActions = cachedActions;
    if (selectedProfileId) {
      const activeProfile = cachedProfiles.find((p) => p.id === selectedProfileId);
      if (activeProfile && Array.isArray(activeProfile.tiles)) {
        const byId = new Map(cachedActions.map((a) => [a.id, a]));
        sourceActions = activeProfile.tiles
          .map((tile) => byId.get(tile.actionId))
          .filter(Boolean);
      }
    }

    const q = filterQuery.trim().toLowerCase();
    const visible = sourceActions.filter((a) => {
      if (!q) return true;
      return (
        String(a.slug || '').toLowerCase().includes(q) ||
        String(a.display?.label || '').toLowerCase().includes(q) ||
        String(a.handlerId || '').toLowerCase().includes(q)
      );
    });

    if (visible.length === 0) {
      grid.innerHTML = `<div class="bento-card empty-hint">${esc(q ? t('deckNoMatch') : t('deckEmpty'))}</div>`;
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
                ▶ ${esc(t('deckRun'))}
              </button>
              ${
                !isRevoked
                  ? `<button type="button" class="btn-pill btn-xs" data-deck-op="edit" data-id="${esc(a.id)}">
                      ✏️ ${esc(t('deckEdit'))}
                    </button>
                    <button type="button" class="btn-pill btn-xs" data-deck-op="toggle" data-id="${esc(a.id)}" data-next="${isEnabled ? 'disabled' : 'enabled'}">
                      ${isEnabled ? '⏸ ' + esc(t('deckDisable')) : '✅ ' + esc(t('deckEnable'))}
                    </button>
                    <button type="button" class="btn-pill btn-xs" data-deck-op="revoke" data-id="${esc(a.id)}">
                      🚫 ${esc(t('deckRevoke'))}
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
      el.innerHTML = `<div class="empty-hint">${esc(t('deckHistoryEmpty'))}</div>`;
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
            <button type="button" class="btn-pill btn-xs" data-deck-inv="approve" data-inv-id="${esc(inv.invocationId)}">✅ ${esc(t('deckApprove'))}</button>
            <button type="button" class="btn-pill btn-xs" data-deck-inv="reject" data-inv-id="${esc(inv.invocationId)}">🚫 ${esc(t('deckReject'))}</button>
          `;
        } else if (inv.status === 'executing') {
          controls = `
            <button type="button" class="btn-pill btn-xs" data-deck-inv="cancel" data-inv-id="${esc(inv.invocationId)}">🛑 ${esc(t('deckCancel'))}</button>
          `;
        } else if (inv.status === 'uncertain') {
          controls = `
            <button type="button" class="btn-pill btn-xs" data-deck-inv="reconcile" data-status="succeeded" data-inv-id="${esc(inv.invocationId)}">${esc(t('deckMarkSucceeded'))}</button>
            <button type="button" class="btn-pill btn-xs" data-deck-inv="reconcile" data-status="failed" data-inv-id="${esc(inv.invocationId)}">${esc(t('deckMarkFailed'))}</button>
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
          `<option value="${esc(h.id)}">${esc(h.id)} (${esc(h.category)}, ${esc(t('deckTier', { tier: h.riskTier }))})</option>`
      )
      .join('');
    if (prev) sel.value = prev;
  }

  function upsertByKey(list, item, keyField, prepend = false) {
    if (!item || !item[keyField]) return list;
    const idx = list.findIndex((x) => x[keyField] === item[keyField]);
    if (idx >= 0) {
      const copy = list.slice();
      copy[idx] = item;
      return copy;
    }
    return prepend ? [item, ...list].slice(0, 50) : [...list, item];
  }

  function setLiveBadgeVisible(visible) {
    const badge = document.getElementById('deck-live-badge');
    if (badge) badge.style.display = visible ? 'inline-flex' : 'none';
  }

  function connectDeckEvents() {
    if (typeof EventSource === 'undefined' || deckEventSource) return;
    try {
      const es = new EventSource('/v1/deck/events');
      deckEventSource = es;
      es.addEventListener('open', () => setLiveBadgeVisible(true));
      es.addEventListener('snapshot', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (Array.isArray(data.actions)) cachedActions = data.actions;
          if (Array.isArray(data.profiles)) cachedProfiles = data.profiles;
          if (Array.isArray(data.invocations)) cachedInvocations = data.invocations;
          renderProfileSelect();
          renderDeckTiles();
          renderDeckHistory();
        } catch {}
      });
      es.addEventListener('action_updated', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.action) {
            cachedActions = upsertByKey(cachedActions, data.action, 'id', false);
            renderDeckTiles();
          }
        } catch {}
      });
      es.addEventListener('invocation_updated', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.invocation) {
            cachedInvocations = upsertByKey(cachedInvocations, data.invocation, 'invocationId', true);
            renderDeckHistory();
          }
        } catch {}
      });
      es.addEventListener('profile_updated', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.profile) {
            cachedProfiles = upsertByKey(cachedProfiles, data.profile, 'id', false);
            renderProfileSelect();
            renderDeckTiles();
          }
        } catch {}
      });
      es.addEventListener('profile_deleted', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.profileId) {
            cachedProfiles = cachedProfiles.filter((p) => p.id !== data.profileId);
            renderProfileSelect();
            renderDeckTiles();
          }
        } catch {}
      });
      es.addEventListener('error', () => {
        setLiveBadgeVisible(false);
      });
    } catch {
      setLiveBadgeVisible(false);
    }
  }

  function renderDraftPreview(data) {
    const box = document.getElementById('deck-draft-preview');
    if (!box) return;
    if (!data || !data.draft) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    const d = data.draft;
    const warningsHtml = Array.isArray(data.warnings) && data.warnings.length > 0
      ? `<div style="color: var(--accent-warn, #f59e0b); margin-top: 6px;">${data.warnings.map((w) => `⚠️ ${esc(w)}`).join('<br/>')}</div>`
      : '';
    const diffRows = Array.isArray(data.diff)
      ? data.diff.map((entry) => `<div><code>${esc(entry.field)}</code>: ${esc(JSON.stringify(entry.after))}</div>`).join('')
      : '';
    box.style.display = 'block';
    box.innerHTML = `
      <div class="field-label-row" style="margin-bottom: 6px;">
        <strong>${esc(d.display?.label || d.slug)}</strong>
        <span class="bento-pill">${esc(d.executionKind)} · ${esc(data.source || 'heuristic')}</span>
      </div>
      <div style="margin-bottom: 6px;"><code>${esc(d.slug)}</code> → <code>${esc(d.handlerId)}</code> (${esc(d.approvalMode)})</div>
      <div style="opacity: 0.85; font-size: 11px; margin-bottom: 8px;">${diffRows}</div>
      ${warningsHtml}
      <div class="inline-controls" style="margin-top: 8px;">
        <button type="button" id="btn-deck-draft-apply" class="btn-pill btn-xs">${esc(t('deckDraftApply'))}</button>
      </div>
    `;
  }

  function applyDraftToAdvancedForm() {
    if (!lastDraftProposal) return;
    const d = lastDraftProposal;
    exitEditMode(false);
    exitEasyEditMode(false);
    const adv = document.getElementById('deck-advanced-details');
    if (adv) adv.open = true;
    const slugEl = document.getElementById('deck-reg-slug');
    const labelEl = document.getElementById('deck-reg-label');
    const handlerEl = document.getElementById('deck-reg-handler');
    const approvalEl = document.getElementById('deck-reg-approval');
    const inputEl = document.getElementById('deck-reg-input');
    if (slugEl) slugEl.value = d.slug || '';
    if (labelEl) labelEl.value = d.display?.label || d.slug || '';
    if (handlerEl) handlerEl.value = d.handlerId || '';
    if (approvalEl) approvalEl.value = d.approvalMode === 'always_confirm' ? 'always_confirm' : 'policy';
    if (inputEl) inputEl.value = d.input && Object.keys(d.input).length > 0 ? JSON.stringify(d.input) : '';
    renderHandlerHint();
    showDeckNotice('deckDraftApplied', false, { slug: d.slug });
    slugEl?.focus?.();
  }

  async function refreshDeck() {
    try {
      const [hRes, aRes, pRes, iRes] = await Promise.all([
        deckFetch('/v1/deck/handlers'),
        deckFetch('/v1/deck/actions'),
        deckFetch('/v1/deck/profiles'),
        deckFetch('/v1/deck/invocations?limit=25'),
      ]);
      if (hRes.data?.ok) cachedHandlers = hRes.data.handlers || [];
      if (aRes.data?.ok) cachedActions = aRes.data.actions || [];
      if (pRes.data?.ok) cachedProfiles = pRes.data.profiles || [];
      if (iRes.data?.ok) cachedInvocations = iRes.data.invocations || [];
      renderHandlerSelect();
      renderHandlerHint();
      renderProfileSelect();
      renderDeckTiles();
      renderDeckHistory();
      syncEasyModeUi();
      syncFormModeUi();
      connectDeckEvents();
    } catch (err) {
      showDeckNotice('deckLoadFailed', true, { message: err?.message || err });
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
        showDeckNotice('deckError', true, { code: res.data?.errorCode || res.status, message: res.data?.message || t('deckInvokeFailed') });
      } else {
        const inv = res.data.invocation;
        showDeckNotice('deckOutcome', inv.status === 'failed', { slug: inv.actionSlug, revision: inv.actionRevision, status: inv.status, summary: inv.summary || '' });
      }
      await refreshDeck();
      return;
    }

    if (op === 'edit') {
      const target = cachedActions.find((a) => a.id === id);
      if (target) {
        if (target.handlerId === 'builtin.control.launch-app' || target.handlerId === 'builtin.control.open-url') {
          enterEasyEditMode(target);
        } else {
          exitEasyEditMode(false);
          const adv = document.getElementById('deck-advanced-details');
          if (adv) adv.open = true;
          enterEditMode(target);
        }
      }
      return;
    }

    if (op === 'toggle') {
      const next = btn.getAttribute('data-next');
      const res = await deckFetch(`/v1/deck/actions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ state: next }),
      });
      if (!res.data?.ok) {
        showDeckNotice('deckError', true, { code: res.data?.errorCode || res.status, message: res.data?.message || t('deckUpdateFailed') });
      } else {
        showDeckNotice('deckUpdated', false, { slug: res.data.action.slug, state: res.data.action.state });
      }
      await refreshDeck();
      return;
    }

    if (op === 'revoke') {
      if (!window.confirm(t('deckConfirmRevoke'))) return;
      const res = await deckFetch(`/v1/deck/actions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.data?.ok) {
        showDeckNotice('deckError', true, { code: res.data?.errorCode || res.status, message: res.data?.message || t('deckRevokeFailed') });
      } else {
        showDeckNotice('deckRevoked', false, { slug: res.data.action.slug });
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
      showDeckNotice('deckError', true, { code: res.data?.errorCode || res.status, message: res.data?.message || t('deckOperationFailed') });
    } else {
      const inv = res.data.invocation;
      showDeckNotice('deckInvocation', false, { id: inv.invocationId, status: inv.status });
    }
    await refreshDeck();
  }

  function initBindings() {
    window.BrainI18n?.onLocaleChange(() => {
      renderHandlerSelect();
      renderHandlerHint();
      renderProfileSelect();
      renderDeckTiles();
      renderDeckHistory();
      syncEasyModeUi();
      syncFormModeUi();
      if (lastNotice) showDeckNotice(lastNotice.key, lastNotice.isError, lastNotice.params);
    });
    document.getElementById('btn-deck-refresh')?.addEventListener('click', () => {
      void refreshDeck();
    });
    document.getElementById('deck-profile-select')?.addEventListener('change', (e) => {
      selectedProfileId = String(e.target.value || '');
      renderDeckTiles();
    });
    document.getElementById('deck-draft-assist-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const prompt = String(document.getElementById('deck-draft-prompt')?.value || '').trim();
      if (!prompt) {
        showDeckNotice('deckDraftMissingPrompt', true);
        return;
      }
      const preferredExecutionKind = String(document.getElementById('deck-draft-exec-kind')?.value || '').trim();
      const res = await deckFetch('/v1/deck/action-drafts/assist', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          ...(preferredExecutionKind ? { preferredExecutionKind } : {}),
        }),
      });
      if (!res.data?.ok) {
        showDeckNotice('deckError', true, { code: res.data?.errorCode || res.status, message: res.data?.message || t('deckOperationFailed') });
        return;
      }
      lastDraftProposal = res.data.draft;
      renderDraftPreview(res.data);
    });
    document.getElementById('btn-deck-mode-app')?.addEventListener('click', () => {
      easyMode = 'app';
      syncEasyModeUi();
    });
    document.getElementById('btn-deck-mode-url')?.addEventListener('click', () => {
      easyMode = 'url';
      syncEasyModeUi();
    });
    document.getElementById('btn-deck-find-apps')?.addEventListener('click', () => {
      void searchInstalledApps();
    });
    document.getElementById('btn-deck-easy-cancel')?.addEventListener('click', () => {
      exitEasyEditMode(true);
    });
    document.getElementById('deck-easy-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const label = String(document.getElementById('deck-easy-label')?.value || '').trim();
      const rawVal = easyMode === 'app'
        ? String(document.getElementById('deck-easy-app-target')?.value || '').trim()
        : normalizeEasyUrl(document.getElementById('deck-easy-url')?.value || '');
      if (!rawVal) {
        showDeckNotice('deckEasyMissingTarget', true);
        return;
      }
      const handlerId = easyMode === 'app' ? 'builtin.control.launch-app' : 'builtin.control.open-url';
      const input = easyMode === 'app' ? { target: rawVal } : { url: rawVal };
      const finalLabel = label || rawVal;

      if (easyEditing) {
        const res = await deckFetch(`/v1/deck/actions/${encodeURIComponent(easyEditing.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            expectedRevision: easyEditing.revision,
            display: { label: finalLabel },
            handlerId,
            input,
          }),
        });
        if (!res.data?.ok) {
          showDeckNotice('deckError', true, { code: res.data?.errorCode || res.status, message: res.data?.message || t('deckUpdateFailed') });
          return;
        }
        let settledAction = res.data.action;
        const shouldReenable = Boolean(document.getElementById('deck-easy-reenable')?.checked);
        if (shouldReenable && settledAction.state === 'draft') {
          const enRes = await deckFetch(`/v1/deck/actions/${encodeURIComponent(easyEditing.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ state: 'enabled' }),
          });
          if (enRes.data?.ok) settledAction = enRes.data.action;
        }
        showDeckNotice('deckEdited', false, {
          slug: settledAction.slug,
          revision: settledAction.revision,
          state: settledAction.state,
        });
        exitEasyEditMode(true);
        await refreshDeck();
        return;
      }

      const slug = buildEasySlug(easyMode, rawVal);
      const res = await deckFetch('/v1/deck/actions', {
        method: 'POST',
        body: JSON.stringify({
          slug,
          handlerId,
          display: { label: finalLabel },
          input,
          enableImmediately: true,
        }),
      });
      if (!res.data?.ok) {
        showDeckNotice('deckError', true, { code: res.data?.errorCode || res.status, message: res.data?.message || t('deckRegistrationFailed') });
        return;
      }
      showDeckNotice('deckRegistered', false, { slug: res.data.action.slug, state: res.data.action.state });
      exitEasyEditMode(true);
      await refreshDeck();
    });
    document.getElementById('deck-reg-handler')?.addEventListener('change', () => {
      renderHandlerHint();
    });
    document.getElementById('btn-deck-cancel-edit')?.addEventListener('click', () => {
      exitEditMode(true);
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
          showDeckNotice('deckInvalidJson', true);
          return;
        }
      }

      if (editingAction) {
        const res = await deckFetch(`/v1/deck/actions/${encodeURIComponent(editingAction.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            expectedRevision: editingAction.revision,
            display: { label: label || editingAction.slug },
            handlerId,
            approvalMode,
            input: input !== undefined ? input : {},
          }),
        });
        if (!res.data?.ok) {
          showDeckNotice('deckError', true, { code: res.data?.errorCode || res.status, message: res.data?.message || t('deckUpdateFailed') });
          return;
        }
        showDeckNotice('deckEdited', false, {
          slug: res.data.action.slug,
          revision: res.data.action.revision,
          state: res.data.action.state,
        });
        exitEditMode(true);
        await refreshDeck();
        return;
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
        showDeckNotice('deckError', true, { code: res.data?.errorCode || res.status, message: res.data?.message || t('deckRegistrationFailed') });
        return;
      }
      showDeckNotice('deckRegistered', false, { slug: res.data.action.slug, state: res.data.action.state });
      e.target.reset();
      renderHandlerHint();
      await refreshDeck();
    });

    document.getElementById('view-deck')?.addEventListener('click', (e) => {
      const presetBtn = e.target.closest('[data-deck-preset-val]');
      if (presetBtn) {
        const pLabel = presetBtn.getAttribute('data-deck-preset-label') || '';
        const pVal = presetBtn.getAttribute('data-deck-preset-val') || '';
        const labelEl = document.getElementById('deck-easy-label');
        if (labelEl) labelEl.value = pLabel;
        const targetEl = document.getElementById(easyMode === 'app' ? 'deck-easy-app-target' : 'deck-easy-url');
        if (targetEl) targetEl.value = pVal;
        return;
      }
      const pickAppBtn = e.target.closest('[data-deck-pick-app]');
      if (pickAppBtn) {
        const name = pickAppBtn.getAttribute('data-deck-pick-app') || '';
        const appEl = document.getElementById('deck-easy-app-target');
        const labelEl = document.getElementById('deck-easy-label');
        if (appEl) appEl.value = name;
        if (labelEl && !String(labelEl.value || '').trim()) labelEl.value = name;
        return;
      }
      if (e.target.closest('#btn-deck-draft-apply')) {
        applyDraftToAdvancedForm();
        return;
      }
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
    syncEasyModeUi();
  }

  window.BrainDeckView = {
    refreshDeck,
    initBindings,
  };
})();
