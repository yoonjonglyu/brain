// src/server/web/doll-view.js
// Zero-Build Modular Web Cockpit View for Single-Harness Doll Identity (#view-dolls, #/dolls)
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

  function tt(key, vars) {
    if (typeof t === 'function') return t(key, vars);
    return key;
  }

  function formatTs(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString([], {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  function pct(val, max) {
    const n = Number(val);
    const m = Number(max || 1);
    if (!Number.isFinite(n) || !Number.isFinite(m) || m <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((n / m) * 100)));
  }

  function setHeaderButtonsEnabled(initialized) {
    const dryBtn = document.getElementById('btn-doll-dryrun');
    const hbBtn = document.getElementById('btn-doll-heartbeat');
    const expBtn = document.getElementById('btn-doll-export');
    if (dryBtn) dryBtn.disabled = !initialized;
    if (hbBtn) hbBtn.disabled = !initialized;
    if (expBtn) expBtn.disabled = !initialized;
  }

  function renderOnboardingCard() {
    return `
      <div class="bento-card doll-init-card">
        <div class="bento-card-head">
          <div class="doll-head-emblem">
            <img src="./aria-sd.png" class="doll-sd-img" alt="Aria SD Mascot">
            <h3>${esc(t('dollInitTitle'))}</h3>
          </div>
          <span class="bento-pill">${esc(t('dollUnmounted'))}</span>
        </div>
        <p class="cockpit-view-sub" style="margin-bottom: 14px;">${esc(t('dollInitDesc'))}</p>
        <div class="doll-init-grid">
          <div class="field-block">
            <label for="doll-init-name" class="field-label">${esc(t('dollInitName'))}</label>
            <input type="text" id="doll-init-name" class="select-input" value="Aria" maxlength="40">
          </div>
          <div class="field-block">
            <label for="doll-init-archetype" class="field-label">${esc(t('dollInitArchetype'))}</label>
            <input type="text" id="doll-init-archetype" class="select-input" value="Azure Dragon guardian spirit &amp; calm autonomous co-explorer" maxlength="120">
          </div>
          <div class="field-block">
            <label for="doll-init-voice" class="field-label">${esc(t('dollInitVoice'))}</label>
            <input type="text" id="doll-init-voice" class="select-input" value="calm, articulate polite tone; crisp during engineering, gently warm and observant in conversation" maxlength="160">
          </div>
          <div class="field-block">
            <label for="doll-init-relation" class="field-label">${esc(t('dollInitRelation'))}</label>
            <input type="text" id="doll-init-relation" class="select-input" value="sworn companion &amp; guardian partner" maxlength="100">
          </div>
        </div>
        <div style="margin-top: 14px; display: flex; justify-content: flex-end;">
          <button type="button" class="btn btn-primary btn-compact" data-doll-action="init">${esc(t('dollInitBtn'))}</button>
        </div>
      </div>
    `;
  }

  function renderVitalsCard(genome, state) {
    const st = state || {};
    const energyPct = pct(st.energy ?? 0.85, 1);
    const attachPct = pct(st.attachment ?? 20, 100);
    const runsUsed = Number(st.dailyRunsUsed || 0);
    const rawMaxRuns = Number(genome.autonomy?.maxDailyAutonomousRuns ?? 6);
    const runsUnlimited = rawMaxRuns === 0;
    const runsPct = runsUnlimited ? 0 : pct(runsUsed, Math.max(1, rawMaxRuns));
    const runsLabel = runsUnlimited ? `${runsUsed} / ∞` : `${runsUsed}/${rawMaxRuns}`;
    const tokUsed = Number(st.dailyTokensUsed || 0);
    const rawTokCap = Number(genome.autonomy?.dailyTokenBudget ?? 120000);
    const tokUnlimited = rawTokCap === 0;
    const tokPct = tokUnlimited ? 0 : pct(tokUsed, Math.max(1, rawTokCap));
    const tokLabel = tokUnlimited ? `${tokUsed.toLocaleString()} / ∞` : `${tokUsed.toLocaleString()} / ${rawTokCap.toLocaleString()}`;

    return `
      <div class="bento-card">
        <div class="bento-card-head">
          <h3>${esc(t('dollVitalsTitle'))}</h3>
          <span class="bento-pill tabular-nums">${esc(uiEnumLabel('activity', st.activity || 'idle'))} · ${esc(uiEnumLabel('mood', st.mood || 'calm'))}</span>
        </div>
        <div class="doll-vitals-grid tabular-nums">
          <div class="kpi-box"><span>${esc(t('dollActivity'))}</span><strong>${esc(uiEnumLabel('activity', st.activity || 'idle'))}</strong></div>
          <div class="kpi-box"><span>${esc(t('dollMood'))}</span><strong>${esc(uiEnumLabel('mood', st.mood || 'calm'))}</strong></div>
          <div class="kpi-box"><span>${esc(t('dollUnansweredPings'))}</span><strong>${esc(st.unansweredPingCount || 0)} / ${esc(genome.autonomy?.maxUnansweredPings ?? 2)}</strong></div>
        </div>
        <div class="doll-meters-wrap">
          <div class="doll-meter-row tabular-nums">
            <span>${esc(t('dollEnergy'))}</span>
            <div class="doll-meter-track"><div class="doll-meter-fill meter-emerald" style="width:${energyPct}%"></div></div>
            <strong>${energyPct}%</strong>
          </div>
          <div class="doll-meter-row tabular-nums">
            <span>${esc(t('dollAttachment'))}</span>
            <div class="doll-meter-track"><div class="doll-meter-fill meter-sky" style="width:${attachPct}%"></div></div>
            <strong>${attachPct}%</strong>
          </div>
          <div class="doll-meter-row tabular-nums">
            <span>${esc(t('dollDailyRuns'))}</span>
            <div class="doll-meter-track"><div class="doll-meter-fill meter-amber" style="width:${runsPct}%"></div></div>
            <strong>${runsLabel}</strong>
          </div>
          <div class="doll-meter-row tabular-nums">
            <span>${esc(t('dollDailyTokens'))}</span>
            <div class="doll-meter-track"><div class="doll-meter-fill meter-violet" style="width:${tokPct}%"></div></div>
            <strong>${tokLabel}</strong>
          </div>
        </div>
        <div class="doll-focus-line">
          <span class="mini-section-lbl" style="margin-bottom:0;">${esc(t('dollFocus'))}:</span>
          <span class="truncate">${esc(st.currentFocus || '-')}</span>
        </div>
      </div>
    `;
  }

  function renderTraitsCard(genome) {
    const traits = genome.traits || {};
    const keys = ['warmth', 'directness', 'curiosity', 'playfulness', 'initiative'];
    return `
      <div class="bento-card">
        <div class="bento-card-head">
          <h3>${esc(t('dollTraitsTitle'))}</h3>
          <button type="button" class="btn-pill btn-xs" data-doll-action="evolve">${esc(t('dollEvolveBtn'))}</button>
        </div>
        <div class="doll-meters-wrap">
          ${keys.map((k) => {
            const val = Number(traits[k] ?? 0.5);
            const p = pct(val, 1);
            return `
              <div class="doll-meter-row tabular-nums">
                <span>${esc(uiEnumLabel('trait', k))}</span>
                <div class="doll-meter-track"><div class="doll-meter-fill meter-sky" style="width:${p}%"></div></div>
                <strong>${val.toFixed(2)}</strong>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function renderDrivesCard(genome) {
    const drives = genome.drives || {};
    const ids = ['curiosity', 'care', 'craft', 'order'];
    return `
      <div class="bento-card">
        <div class="bento-card-head">
          <h3>${esc(t('dollDrivesTitle'))}</h3>
          <span class="bento-pill tabular-nums">${ids.filter((id) => drives[id]?.enabled).length}/${ids.length}</span>
        </div>
        <div class="doll-drives-list">
          ${ids.map((id) => {
            const cfg = drives[id] || { enabled: false, weight: 0.5, cooldownMinutes: 180 };
            const w = Number(cfg.weight ?? 0.5);
            return `
              <div class="doll-drive-row">
                <label class="doll-drive-toggle-wrap">
                  <input type="checkbox" data-doll-drive-toggle="${esc(id)}" ${cfg.enabled ? 'checked' : ''}>
                  <strong class="doll-drive-name">${esc(uiEnumLabel('drive', id))}</strong>
                </label>
                <input type="range" class="doll-drive-slider" min="0" max="1" step="0.05" value="${w.toFixed(2)}" data-doll-drive-weight="${esc(id)}" aria-label="${esc(id)} weight">
                <span class="doll-drive-val tabular-nums">${w.toFixed(2)}</span>
                <span class="mini-badge tabular-nums">${esc(cfg.cooldownMinutes || 0)}${esc(t('dollDriveCooldown'))}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function renderBeliefsCard(genome, beliefs) {
    const anchors = genome.anchor?.nonNegotiablePrinciples || [];
    const list = Array.isArray(beliefs) ? beliefs : [];
    const pendingAnchors = list.filter((b) => b.status === 'pending_hitl');
    const regularBeliefs = list.filter((b) => b.status !== 'pending_hitl');

    return `
      <div class="bento-card">
        <div class="bento-card-head">
          <h3>${esc(t('dollBeliefsTitle'))}</h3>
          <span class="bento-pill tabular-nums">${regularBeliefs.length}</span>
        </div>

        <div class="mini-section-lbl">${esc(t('dollAnchorsLabel'))} (${anchors.length})</div>
        <div class="doll-anchors-list">
          ${anchors.map((a) => `
            <div class="doll-anchor-item">
              <span>🔒</span>
              <span>${esc(a.statement)}</span>
            </div>
          `).join('')}
        </div>

        ${pendingAnchors.length > 0 ? `
          <div class="mini-section-lbl" style="margin-top: 10px; color: var(--signal-amber);">
            ${esc(t('dollPendingAnchors'))} (${pendingAnchors.length})
          </div>
          <div class="doll-anchors-list">
            ${pendingAnchors.map((p) => `
              <div class="doll-anchor-item doll-anchor-pending">
                <span>⏳ ${esc(p.statement)}</span>
                <button type="button" class="btn btn-primary btn-xs" data-doll-action="approve-anchor" data-proposal-id="${esc(p.id)}">${esc(t('dollApproveBtn'))}</button>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <div class="mini-section-lbl" style="margin-top: 12px;">${esc(t('dollBeliefsListLabel'))}</div>
        <div class="doll-beliefs-list">
          ${regularBeliefs.length > 0 ? regularBeliefs.map((b) => `
            <div class="doll-belief-item">
              <div class="doll-belief-meta">
                <span class="mini-badge">${esc(b.category)}</span>
                <span class="mini-badge">${esc(uiEnumLabel('status', b.status))}</span>
                <span class="mini-badge tabular-nums">${esc(b.evidenceCount)}/3</span>
              </div>
              <div class="doll-belief-text">${esc(b.statement)}</div>
            </div>
          `).join('') : `<div class="empty-hint">${esc(t('dollBeliefEmpty'))}</div>`}
        </div>

        <div class="doll-belief-form">
          <select id="doll-belief-category" class="select-input">
            <option value="interest">interest</option>
            <option value="value">value</option>
            <option value="habit">habit</option>
            <option value="opinion">opinion</option>
          </select>
          <input type="text" id="doll-belief-stmt" class="select-input" placeholder="${esc(t('dollBeliefPlaceholder'))}" maxlength="240">
          <button type="button" class="btn-pill btn-xs" data-doll-action="add-belief">${esc(t('dollBeliefAddBtn'))}</button>
        </div>
      </div>
    `;
  }

  function renderStickerGalleryCard(genome) {
    const manifest = window.BrainStore?.getState?.()?.overview?.doll?.stickerManifest;
    const states = ['idle', 'working', 'observing', 'awaiting', 'sweating', 'success', 'resting'];
    const base = String(manifest?.webBasePath || './stickers').replace(/\/+$/, '');
    const curDensity = genome.channel?.interactionDensity || 'expressive';
    const sendStickers = genome.channel?.sendStickers !== false;

    return `
      <div class="bento-card bento-span-2">
        <div class="bento-card-head">
          <h3>${esc(t('dollStickerGallery'))}</h3>
          <span class="bento-pill">${esc(curDensity)} · ${sendStickers ? 'WebP ON' : 'WebP OFF'}</span>
        </div>
        <div class="doll-sticker-strip">
          ${states.map((st) => {
            const entry = manifest?.stickers?.[st];
            const label = entry?.label || st;
            const emoji = entry?.emoji || '✨';
            const file = entry?.png || `${st}.png`;
            return `
              <div class="doll-sticker-chip" title="${esc(label)}">
                <img src="${esc(`${base}/${file}`)}" alt="${esc(label)}" loading="lazy">
                <span class="doll-sticker-lbl">${esc(emoji)} ${esc(label)}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function renderChannelSnapshotsCard(genome, snapshots) {
    const ch = genome.channel || { mode: 'shared', botTokenEnvKey: '', allowedChatIds: [], interactionDensity: 'expressive', sendStickers: true };
    const snapList = Array.isArray(snapshots) ? snapshots : [];
    const curDensity = ch.interactionDensity || 'expressive';
    const stickersEnabled = ch.sendStickers !== false;

    return `
      <div class="bento-card">
        <div class="bento-card-head">
          <h3>${esc(t('dollChannelTitle'))}</h3>
          <span class="bento-pill">${esc(ch.mode || 'shared')} · ${esc(curDensity)}</span>
        </div>

        <div class="doll-channel-form">
          <div class="field-block">
            <label for="doll-interaction-density" class="field-label">${esc(t('dollDensityLabel'))}</label>
            <select id="doll-interaction-density" class="select-input">
              <option value="expressive" ${curDensity === 'expressive' ? 'selected' : ''}>${esc(t('dollDensityExpressive'))}</option>
              <option value="milestone" ${curDensity === 'milestone' ? 'selected' : ''}>${esc(t('dollDensityMilestone'))}</option>
              <option value="quiet" ${curDensity === 'quiet' ? 'selected' : ''}>${esc(t('dollDensityQuiet'))}</option>
            </select>
          </div>
          <label class="doll-sticker-toggle-row">
            <input type="checkbox" id="doll-send-stickers" ${stickersEnabled ? 'checked' : ''}>
            <span>${esc(t('dollStickersEnabled'))}</span>
          </label>
          <div class="field-block">
            <select id="doll-channel-mode" class="select-input">
              <option value="shared" ${ch.mode === 'shared' ? 'selected' : ''}>${esc(t('dollChannelShared'))}</option>
              <option value="dedicated" ${ch.mode === 'dedicated' ? 'selected' : ''}>${esc(t('dollChannelDedicated'))}</option>
            </select>
          </div>
          <div class="field-block">
            <label for="doll-channel-envkey" class="field-label">${esc(t('dollChannelEnvKeyLabel'))}</label>
            <input type="text" id="doll-channel-envkey" class="select-input" value="${esc(ch.botTokenEnvKey || '')}" placeholder="TELEGRAM_DOLL_BOT_TOKEN">
          </div>
          <div class="field-block">
            <label for="doll-channel-chats" class="field-label">${esc(t('dollChannelChatsLabel'))}</label>
            <input type="text" id="doll-channel-chats" class="select-input" value="${esc((ch.allowedChatIds || []).join(', '))}" placeholder="123456789">
          </div>
          <button type="button" class="btn-pill btn-xs" data-doll-action="save-channel">${esc(t('dollChannelSaveBtn'))}</button>
        </div>

        <div class="mini-section-lbl" style="margin-top: 14px;">${esc(t('dollSnapshotsTitle'))} (${snapList.length})</div>
        <div class="doll-snapshots-list">
          ${snapList.length > 0 ? snapList.slice(0, 6).map((s) => `
            <div class="doll-snapshot-row">
              <div class="doll-snap-info">
                <strong class="tabular-nums">v${esc(s.version)}</strong>
                <span class="truncate">${esc(s.reason || 'snapshot')}</span>
                <span class="doll-snap-ts tabular-nums">${esc(formatTs(s.createdAt))}</span>
              </div>
              <button type="button" class="btn-pill btn-xs" data-doll-action="rollback" data-version="${esc(s.version)}">${esc(t('dollRollbackBtn'))}</button>
            </div>
          `).join('') : `<div class="empty-hint">${esc(t('dollSnapshotsEmpty'))}</div>`}
        </div>
      </div>
    `;
  }

  function renderIntentionsCard(intentions) {
    const items = Array.isArray(intentions) ? intentions : [];
    return '<div class="bento-card bento-span-2"><div class="bento-card-head"><h3>' +
      esc(t('dollIntentionsTitle')) + '</h3><span class="bento-pill">' + items.length + '</span></div><div class="doll-journal-list">' +
      (items.length ? items.map(i => '<div class="doll-journal-entry"><div class="doll-journal-top"><div class="inline-controls"><span class="mini-badge">' +
        esc(uiEnumLabel('drive', i.driveId)) + '</span><span class="mini-badge">' + esc(uiEnumLabel('status', i.status)) + '</span></div>' +
        ((i.status === 'active' || i.status === 'blocked') ? '<button type="button" class="btn-pill btn-xs" data-doll-action="cancel-intention" data-intention-id="' + esc(i.id) + '">' + esc(t('dollIntentionCancel')) + '</button>' : '') +
        '</div><div class="doll-journal-sum"><strong>' + esc(i.focus) + '</strong><br>' + esc(i.checkpoint || '') +
        (i.lastAttemptSummary && i.lastAttemptSummary !== i.checkpoint ? '<br>' + esc(i.lastAttemptSummary) : '') +
        (i.nextAction ? '<br><span class="mini-section-lbl">' + esc(t('dollIntentionNext')) + '</span> ' + esc(i.nextAction) : '') +
        (i.status === 'blocked' ? '<br>' + esc(t('dollIntentionRetry')) + ': ' + esc(formatTs(i.nextEligibleAt)) : '') +
        '</div></div>').join('') : '<div class="empty-hint">' + esc(t('dollIntentionsEmpty')) + '</div>') + '</div></div>';
  }

  function renderJournalCard(journal) {
    const items = Array.isArray(journal) ? journal : [];
    return `
      <div class="bento-card bento-span-2">
        <div class="bento-card-head">
          <h3>${esc(t('dollJournalTitle'))}</h3>
          <span class="bento-pill tabular-nums">${items.length}</span>
        </div>
        <div class="doll-journal-list">
          ${items.length > 0 ? items.map((entry) => `
            <div class="doll-journal-entry">
              <div class="doll-journal-top tabular-nums">
                <div class="inline-controls">
                  <span class="mini-badge">${esc(entry.driveId)}</span>
                  <span class="mini-badge">${esc(entry.kind)}</span>
                  ${entry.sharedWithUser ? `<span class="mini-badge badge-shared">📣 ${esc(t('dollJournalShared'))}</span>` : ''}
                </div>
                <span class="doll-snap-ts">${esc(formatTs(entry.createdAt))}</span>
              </div>
              <div class="doll-journal-sum">${esc(entry.summary)}</div>
              ${Array.isArray(entry.artifacts) && entry.artifacts.length > 0 ? `
                <div class="file-chips-wrap">
                  ${entry.artifacts.map((a) => `<code class="file-chip">${esc(a)}</code>`).join('')}
                </div>
              ` : ''}
            </div>
          `).join('') : `<div class="empty-hint">${esc(t('dollJournalEmpty'))}</div>`}
        </div>
      </div>
    `;
  }

  function renderDollView(dollData) {
    const root = document.getElementById('doll-view-root');
    if (!root) return;

    if (!dollData || !dollData.genome) {
      setHeaderButtonsEnabled(false);
      root.innerHTML = renderOnboardingCard();
      return;
    }

    const genome = dollData.genome;
    setHeaderButtonsEnabled(true);

    const mounted = Boolean(dollData.mounted);
    root.innerHTML = `
      <div class="doll-banner">
        <div class="doll-banner-main">
          <div class="doll-banner-title">
            <img src="./aria-2d.png" class="doll-portrait-img" alt="Aria 2D Mascot Portrait">
            <div>
              <div class="doll-name-row">
                <strong>${esc(genome.anchor?.name || genome.id)}</strong>
                <code class="tier0-rule-chip">${esc(genome.id)} · v${esc(genome.version)}</code>
                <span class="pulse-chip ${mounted ? 'chip-ok' : 'chip-muted'}">${esc(mounted ? t('dollMounted') : t('dollUnmounted'))}</span>
              </div>
              <div class="doll-banner-sub">${esc(genome.anchor?.archetype || '')} · ${esc(genome.anchor?.voiceStyle || '')}</div>
            </div>
          </div>
        </div>
        <button type="button" class="btn ${mounted ? 'btn-pill' : 'btn-primary'} btn-compact" data-doll-action="toggle-mount">
          ${esc(mounted ? t('dollUnmountBtn') : t('dollMountBtn'))}
        </button>
      </div>

      <div class="bento-grid">
        ${renderVitalsCard(genome, dollData.state)}
        ${renderTraitsCard(genome)}
        ${renderStickerGalleryCard(genome)}
        ${renderDrivesCard(genome)}
        ${renderBeliefsCard(genome, dollData.beliefs)}
        ${renderChannelSnapshotsCard(genome, dollData.snapshots)}
        ${renderIntentionsCard(dollData.intentions)}
        ${renderJournalCard(dollData.recentJournal)}
      </div>
    `;
  }

  function showDrawer(title, text, allowCopy) {
    const drawer = document.getElementById('doll-export-drawer');
    if (!drawer) return;
    drawer.style.display = 'block';
    drawer.innerHTML = `
      <div class="doll-drawer-head">
        <strong>${esc(title)}</strong>
        <div class="inline-controls">
          ${allowCopy ? `<button type="button" class="btn-pill btn-xs" data-doll-action="copy-drawer">${esc(t('dollCopyBtn'))}</button>` : ''}
          <button type="button" class="btn-pill btn-xs" data-doll-action="close-drawer">${esc(t('dollCloseBtn'))}</button>
        </div>
      </div>
      <pre id="doll-drawer-pre" class="doll-export-pre">${esc(text)}</pre>
    `;
  }

  async function postJson(url, bodyObj, method) {
    const res = await fetch(url, {
      method: method || 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj || {}),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  async function refreshAllDollTelemetry() {
    if (!window.BrainStore) return;
    await window.BrainStore.refreshDoll();
    await window.BrainStore.refreshOverview();
  }

  async function handleDollAction(btn) {
    const action = btn.getAttribute('data-doll-action');
    if (!action) return;
    const store = window.BrainStore;
    if (!store) return;

    if (action === 'close-drawer') {
      const drawer = document.getElementById('doll-export-drawer');
      if (drawer) drawer.style.display = 'none';
      return;
    }

    if (action === 'copy-drawer') {
      const pre = document.getElementById('doll-drawer-pre');
      if (pre && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pre.textContent || '');
        store.toast(tt('dollCopiedToast'), 'info');
      }
      return;
    }

    if (action === 'cancel-intention') {
      btn.disabled = true;
      try {
        const { res, data } = await postJson('/v1/dolls/intentions/cancel', { id: btn.getAttribute('data-intention-id') });
        if (res.ok && data.success) await refreshAllDollTelemetry();
        else store.toast(data.error || tt('toastActionFailed'), 'error');
      } finally { btn.disabled = false; }
      return;
    }

    if (action === 'init') {
      const name = document.getElementById('doll-init-name')?.value?.trim() || 'Aria';
      const archetype = document.getElementById('doll-init-archetype')?.value?.trim() || '';
      const voiceStyle = document.getElementById('doll-init-voice')?.value?.trim() || '';
      const userRelation = document.getElementById('doll-init-relation')?.value?.trim() || '';
      btn.disabled = true;
      try {
        const { res, data } = await postJson('/v1/dolls/init', { name, archetype, voiceStyle, userRelation });
        if (res.ok && data.success) {
          store.toast(tt('dollInitDone', { name: data.genome?.anchor?.name || name }), 'info');
          await refreshAllDollTelemetry();
        } else {
          store.toast(data.error || tt('toastActionFailed'), 'error');
        }
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (action === 'toggle-mount') {
      btn.disabled = true;
      try {
        const { res, data } = await postJson('/v1/dolls/toggle', {});
        if (res.ok && data.success) {
          await refreshAllDollTelemetry();
        } else {
          store.toast(data.error || tt('toastActionFailed'), 'error');
        }
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (action === 'evolve') {
      btn.disabled = true;
      try {
        const { res, data } = await postJson('/v1/dolls/evolve', { force: true });
        if (res.ok && data.success) {
          const r = data.result;
          if (r?.evolved) {
            store.toast(tt('dollEvolveDone', { version: r.toVersion }), 'info');
          } else {
            store.toast(tt('dollEvolveSkipped', { reason: r?.skippedReason || 'none' }), 'info');
          }
          await refreshAllDollTelemetry();
        } else {
          store.toast(data.error || tt('toastActionFailed'), 'error');
        }
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (action === 'add-belief') {
      const catEl = document.getElementById('doll-belief-category');
      const stmtEl = document.getElementById('doll-belief-stmt');
      const category = catEl?.value || 'interest';
      const statement = stmtEl?.value?.trim() || '';
      if (!statement) return;
      btn.disabled = true;
      try {
        const { res, data } = await postJson('/v1/dolls/beliefs', { category, statement });
        if (res.ok && data.success) {
          store.toast(tt('dollBeliefAdded'), 'info');
          if (stmtEl) stmtEl.value = '';
          await refreshAllDollTelemetry();
        } else {
          store.toast(data.error || tt('toastActionFailed'), 'error');
        }
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (action === 'approve-anchor') {
      const proposalId = btn.getAttribute('data-proposal-id');
      if (!proposalId) return;
      btn.disabled = true;
      try {
        const { res, data } = await postJson('/v1/dolls/anchor/approve', { proposalId });
        if (res.ok && data.success) {
          store.toast(tt('dollApprovedToast'), 'info');
          await refreshAllDollTelemetry();
        } else {
          store.toast(data.message || data.error || tt('toastActionFailed'), 'error');
        }
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (action === 'save-channel') {
      const mode = document.getElementById('doll-channel-mode')?.value || 'shared';
      const botTokenEnvKey = document.getElementById('doll-channel-envkey')?.value?.trim() || null;
      const rawChats = document.getElementById('doll-channel-chats')?.value || '';
      const interactionDensity = document.getElementById('doll-interaction-density')?.value || 'expressive';
      const sendStickers = Boolean(document.getElementById('doll-send-stickers')?.checked ?? true);
      const allowedChatIds = rawChats
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      btn.disabled = true;
      try {
        const [{ res, data }, { res: intRes, data: intData }] = await Promise.all([
          postJson('/v1/dolls/channel', {
            mode,
            botTokenEnvKey,
            allowedChatIds,
          }),
          postJson('/v1/dolls/interaction', {
            interactionDensity,
            sendStickers,
          }),
        ]);
        if (res.ok && data.success && intRes.ok && intData.success) {
          store.toast(tt('dollChannelSaved', { mode: `${mode} · ${interactionDensity}` }), 'info');
          await refreshAllDollTelemetry();
        } else {
          store.toast(data.error || intData.error || tt('toastActionFailed'), 'error');
        }
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (action === 'rollback') {
      const ver = Number(btn.getAttribute('data-version'));
      if (!Number.isFinite(ver)) return;
      if (!confirm(tt('dollRollbackConfirm', { version: ver }))) return;
      btn.disabled = true;
      try {
        const { res, data } = await postJson('/v1/dolls/rollback', { version: ver });
        if (res.ok && data.success) {
          store.toast(tt('dollRollbackDone', { version: ver }), 'info');
          await refreshAllDollTelemetry();
        } else {
          store.toast(data.message || data.error || tt('toastActionFailed'), 'error');
        }
      } finally {
        btn.disabled = false;
      }
    }
  }

  async function handleDriveChange(target) {
    const store = window.BrainStore;
    if (!store) return;

    const toggleId = target.getAttribute('data-doll-drive-toggle');
    const weightId = target.getAttribute('data-doll-drive-weight');
    const driveId = toggleId || weightId;
    if (!driveId) return;

    const payload = {};
    if (toggleId) payload.enabled = Boolean(target.checked);
    if (weightId) payload.weight = Number(target.value);

    const { res, data } = await postJson(`/v1/dolls/drives/${encodeURIComponent(driveId)}`, payload, 'PATCH');
    if (res.ok && data.success) {
      store.toast(tt('dollDriveSaved', { id: driveId }), 'info');
      await refreshAllDollTelemetry();
    } else {
      store.toast(data.error || tt('toastActionFailed'), 'error');
      await store.refreshDoll();
    }
  }

  function initDollView() {
    if (!window.BrainStore) return;
    const store = window.BrainStore;

    store.subscribe('doll', renderDollView);
    store.subscribe('activeView', function (view) {
      if (view === 'dolls') {
        renderDollView(store.getState().doll);
      }
    });

    document.getElementById('btn-doll-refresh')?.addEventListener('click', () => store.refreshDoll());

    document.getElementById('btn-doll-dryrun')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-doll-dryrun');
      if (btn) btn.disabled = true;
      try {
        const { res, data } = await postJson('/v1/dolls/heartbeat', { force: true, dryRun: true });
        if (res.ok && data.success) {
          const r = data.result || {};
          const body = r.selectedDrive
            ? [
                `Drive: ${r.selectedDrive} (score=${Number(r.score || 0).toFixed(3)}, urgency=${Number(r.urgency || 0).toFixed(3)})`,
                `Focus: ${r.focus || '-'}`,
                `Workspace: ${r.workspaceDir || '-'}`,
                '',
                r.prompt || '',
              ].join('\n')
            : `Skipped: ${r.skippedReason || 'no_eligible_drive'}`;
          showDrawer(tt('dollDryRunTitle'), body, false);
        } else {
          store.toast(data.error || tt('toastActionFailed'), 'error');
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById('btn-doll-heartbeat')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-doll-heartbeat');
      if (btn) btn.disabled = true;
      try {
        const { res, data } = await postJson('/v1/dolls/heartbeat', { force: true, dryRun: false });
        if (res.ok && data.success) {
          const r = data.result || {};
          if (r.executed) {
            store.toast(tt('dollHeartbeatDone', { drive: r.selectedDrive || 'auto' }), 'info');
          } else {
            store.toast(tt('dollHeartbeatSkipped', { reason: r.skippedReason || 'skipped' }), 'info');
          }
          await refreshAllDollTelemetry();
        } else {
          store.toast(data.error || tt('toastActionFailed'), 'error');
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById('btn-doll-export')?.addEventListener('click', async () => {
      const res = await fetch('/v1/dolls/export');
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showDrawer(tt('dollExportTitle'), data.markdown || '', true);
      } else {
        store.toast(data.error || tt('toastActionFailed'), 'error');
      }
    });

    const viewEl = document.getElementById('view-dolls');
    if (viewEl) {
      viewEl.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('[data-doll-action]');
        if (actionBtn) {
          void handleDollAction(actionBtn);
        }
      });
      viewEl.addEventListener('change', (e) => {
        const target = e.target;
        if (target && (target.hasAttribute('data-doll-drive-toggle') || target.hasAttribute('data-doll-drive-weight'))) {
          void handleDriveChange(target);
        }
      });
    }

    if (store.getState().activeView === 'dolls') {
      store.refreshDoll();
    }
  }

  window.BrainDollView = {
    refreshLabels: function () {
      const st = window.BrainStore?.getState();
      if (st?.doll !== undefined) {
        renderDollView(st.doll);
      }
    },
  };

  document.addEventListener('DOMContentLoaded', initDollView);
})();
