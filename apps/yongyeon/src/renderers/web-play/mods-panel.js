// apps/yongyeon/src/renderers/web-play/mods-panel.js
// Modular Yongyeon Mod Manager UI (P1): Owner Bearer bootstrap, .yymod inspect/install preview, enable/disable/rollback/remove.

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Compare the selected mod's versions and pins, excluding the periodically ticking base world.
export function modSelectionFingerprint(list, modId) {
  const mods = (list?.mods || [])
    .filter((m) => m.modId === modId)
    .map((m) => JSON.stringify([m.version, m.digest, Boolean(m.enabled), Boolean(m.pinned)]))
    .sort();
  return JSON.stringify([list?.worldId ?? null, mods]);
}

export function createModsPanelController({ getLang, onRegistryChange }) {
  let ownerToken = null;
  let sampleMoonGardenPath = null;
  let lastList = null;
  let lastCatalog = null;
  let pendingInspect = null; // { mode: 'path' | 'binary', packPath?, fileBuffer?, result }
  let initialized = false;
  const busyModIds = new Set();

  const isEn = () => (typeof getLang === 'function' ? getLang() === 'en' : false);

  async function ensureOwnerToken() {
    if (ownerToken) return ownerToken;
    const res = await fetch('/api/mods/auth/bootstrap');
    const data = await res.json();
    if (data?.ok && data.ownerToken) {
      ownerToken = data.ownerToken;
      sampleMoonGardenPath = data.sampleMoonGardenPath || null;
    }
    return ownerToken;
  }

  async function modFetchJson(url, { method = 'GET', body, auth = false } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth) {
      const tok = await ensureOwnerToken();
      if (tok) headers.Authorization = `Bearer ${tok}`;
    }
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return await res.json();
  }

  function setStatus(msg, isError = false) {
    const el = document.getElementById('mods-status-banner');
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.textContent = msg;
    el.classList.toggle('mod-status-err', Boolean(isError));
  }

  function renderPreview() {
    const box = document.getElementById('mods-inspect-preview');
    if (!box) return;
    if (!pendingInspect?.result) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const r = pendingInspect.result;
    const p = r.preview;
    const title = isEn() ? p.title.en : p.title.ko;
    const summary = p.summary || {};
    const capsHtml = (p.capabilities || [])
      .map(
        (c) =>
          `<li><span class="mini-chip">${escapeHtml(c.risk)}</span> <code>${escapeHtml(c.id)}</code> — ${escapeHtml(isEn() ? c.labelEn : c.labelKo)}</li>`
      )
      .join('');
    const warnHtml = p.requiresUnsignedConfirmation
      ? `<div class="mod-warn-box">${
          isEn()
            ? '⚠️ Local unsigned mod: verify the source and capabilities before confirming installation.'
            : '⚠️ 서명되지 않은 로컬 모드입니다. 출처와 요청 권한을 확인한 뒤 설치를 확정하세요.'
        }</div>`
      : '';

    box.hidden = false;
    box.innerHTML = `
      <div class="card-head">
        <div>
          <p class="eyebrow">${isEn() ? 'PRE-INSTALL CAPABILITY PREVIEW' : '설치 전 권한 · 안전 미리보기'}</p>
          <h4>${escapeHtml(title)} <code>${escapeHtml(p.modId)}@${escapeHtml(p.version)}</code></h4>
        </div>
        <span class="status-badge">${escapeHtml(p.license)} · ${escapeHtml(p.trustTier)}</span>
      </div>
      ${warnHtml}
      <p style="font-size:12px;color:var(--muted);margin:6px 0;">
        ${isEn() ? 'Author' : '제작자'}: <strong>${escapeHtml(p.author)}</strong> ·
        SHA-256: <code>${escapeHtml(String(r.packDigest || '').slice(0, 16))}…</code> ·
        zones=${summary.zones || 0}, objects=${summary.objects || 0}, npcs=${summary.npcs || 0}, quests=${summary.quests || 0}, dialogues=${summary.dialogues || 0}
      </p>
      <ul class="mod-cap-list">${capsHtml}</ul>
      <div class="sim-bar" style="margin-top:10px;">
        <button type="button" class="btn btn-primary btn-sm" id="btn-mod-confirm-install">${isEn() ? 'Confirm & Install (Disabled by Default)' : '확인 후 설치 (기본 비활성)'}</button>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-mod-cancel-preview">${isEn() ? 'Cancel' : '취소'}</button>
      </div>
    `;

    document.getElementById('btn-mod-confirm-install')?.addEventListener('click', () => confirmInstall());
    document.getElementById('btn-mod-cancel-preview')?.addEventListener('click', () => {
      pendingInspect = null;
      renderPreview();
    });
  }

  function renderList() {
    const listEl = document.getElementById('mods-installed-list');
    const eventsEl = document.getElementById('mods-events-list');
    const seqBadge = document.getElementById('mods-world-seq');
    if (!listEl || !lastList) return;

    if (seqBadge) seqBadge.textContent = `seq #${lastList.worldSeq ?? 0}`;

    const mods = lastList.mods || [];
    if (mods.length === 0) {
      listEl.innerHTML = `<p style="font-size:13px;color:var(--muted);">${
        isEn()
          ? 'No mods installed yet. Inspect the official Moon Garden sample or drop a .yymod archive above.'
          : '설치된 모드가 아직 없습니다. 위에서 공식 달빛 정원 샘플을 미리보거나 .yymod 파일을 끌어다 놓아 보세요.'
      }</p>`;
    } else {
      listEl.innerHTML = mods
        .map((m) => {
          const p = m.preview || {};
          const title = isEn() ? (p.title?.en || m.modId) : (p.title?.ko || m.modId);
          const s = p.summary || {};
          const badge = m.enabled
            ? `<span class="status-badge badge-ready">${isEn() ? 'ENABLED' : '활성'}</span>`
            : `<span class="status-badge">${isEn() ? 'INSTALLED' : '비활성'}</span>`;
          return `
            <div class="mod-row" data-mod-id="${escapeHtml(m.modId)}">
              <div class="mod-row-info">
                <div class="mod-row-title">
                  <strong>${escapeHtml(title)}</strong>
                  <code>${escapeHtml(m.modId)}@${escapeHtml(m.version)}</code>
                  ${badge}
                </div>
                <div class="mod-row-meta">
                  ${escapeHtml(m.license?.content || 'unknown')} · ${escapeHtml(m.trustTier)} ·
                  zones=${s.zones || 0}, objects=${s.objects || 0}, quests=${s.quests || 0} ·
                  <code>${escapeHtml(String(m.digest || '').slice(0, 12))}…</code>
                </div>
              </div>
              <div class="mod-row-actions">
                ${
                  m.enabled
                    ? `<button type="button" class="btn btn-sm" data-mod-op="disable" data-mod-id="${escapeHtml(m.modId)}">${isEn() ? 'Disable' : '비활성화'}</button>`
                    : `<button type="button" class="btn btn-primary btn-sm" data-mod-op="enable" data-mod-id="${escapeHtml(m.modId)}" data-mod-version="${escapeHtml(m.version)}" data-mod-digest="${escapeHtml(m.digest)}">${isEn() ? 'Enable' : '활성화'}</button>`
                }
                <button type="button" class="btn btn-ghost btn-sm" data-mod-op="rollback" data-mod-id="${escapeHtml(m.modId)}">${isEn() ? 'Rollback' : '롤백'}</button>
                <button type="button" class="btn btn-ghost btn-sm" data-mod-op="remove" data-mod-id="${escapeHtml(m.modId)}">${isEn() ? 'Remove' : '제거'}</button>
              </div>
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-mod-op]').forEach((btn) => {
        btn.addEventListener('click', () => runModAction(btn.dataset.modOp, btn.dataset.modId, btn.dataset.modVersion, btn.dataset.modDigest).catch((err) => setStatus(err?.message || 'Mod action failed', true)));
      });
    }

    if (eventsEl) {
      const evs = lastList.events || [];
      eventsEl.innerHTML =
        evs.length === 0
          ? `<p style="font-size:12px;color:var(--muted);">${isEn() ? 'No mod lifecycle events yet.' : '아직 모드 이력이 없습니다.'}</p>`
          : evs
              .slice(0, 12)
              .map(
                (ev) =>
                  `<div class="mod-ev-row"><code>#${ev.worldSeq}</code> <strong>${escapeHtml(ev.eventType)}</strong> <span>${escapeHtml(ev.modId)}</span> <small>${escapeHtml(ev.toVersion || ev.fromVersion || '')}</small></div>`
              )
              .join('');
    }
  }

  function renderCatalog() {
    const el = document.getElementById('mods-catalog-list');
    const offlineBtn = document.getElementById('btn-mod-offline-toggle');
    if (offlineBtn && lastCatalog) {
      offlineBtn.textContent = lastCatalog.offlineMode
        ? isEn()
          ? '✈️ Offline Simulation ON'
          : '✈️ 오프라인 시뮬레이션 ON'
        : isEn()
          ? '🌐 Online (Offline Simulation OFF)'
          : '🌐 온라인 (오프라인 시뮬레이션 OFF)';
    }
    if (!el || !lastCatalog) return;
    const items = lastCatalog.items || [];
    el.innerHTML = items
      .map((item) => {
        const title = isEn() ? item.title?.en || item.modId : item.title?.ko || item.modId;
        const summary = isEn() ? item.summary?.en || '' : item.summary?.ko || '';
        const price = isEn() ? item.priceLabel?.en || item.pricingTier : item.priceLabel?.ko || item.pricingTier;
        const entBadge =
          item.entitlementStatus === 'unlocked'
            ? `<span class="status-badge badge-ready">${isEn() ? 'UNLOCKED' : '해제됨'}</span>`
            : item.entitlementStatus === 'refunded'
              ? `<span class="status-badge">${isEn() ? 'REFUNDED' : '환불됨'}</span>`
              : `<span class="status-badge">${isEn() ? 'LOCKED' : '잠금'}</span>`;
        const needsTicketRenewal = item.pricingTier === 'paid' && item.entitlementStatus === 'unlocked'
          && (!item.ticket || item.ticket.expired || item.ticket.valid === false);
        const canUnlock = item.pricingTier === 'paid'
          && (item.entitlementStatus !== 'unlocked' || needsTicketRenewal) && !lastCatalog.offlineMode;
        const canInstall = item.pricingTier === 'free' || item.entitlementStatus === 'unlocked';
        const canRefund = item.pricingTier === 'paid' && item.entitlementStatus === 'unlocked';
        const ticketMeta = item.ticket
          ? ` · ticket=${item.ticket.expired ? (isEn() ? 'expired' : '만료') : (isEn() ? 'valid' : '유효')}`
          : '';
        return `
          <div class="mod-row">
            <div class="mod-row-info">
              <div class="mod-row-title">
                <strong>${escapeHtml(title)}</strong>
                <span class="mini-chip">${escapeHtml(price)}</span>
                ${entBadge}
              </div>
              <div class="mod-row-meta">
                ${escapeHtml(summary)}<br />
                <code>${escapeHtml(item.sku)}</code> · ${escapeHtml(item.license)}${ticketMeta}
              </div>
            </div>
            <div class="mod-row-actions">
              ${
                canUnlock
                  ? `<button type="button" class="btn btn-primary btn-sm" data-cat-op="unlock" data-cat-sku="${escapeHtml(item.sku)}">${needsTicketRenewal ? (isEn() ? 'Renew Ticket (Mock)' : '\uD2F0\uCF13 \uAC31\uC2E0 (Mock)') : (isEn() ? 'Unlock (Mock)' : '잠금 해제 (Mock)')}</button>`
                  : ''
              }
              ${
                canInstall
                  ? `<button type="button" class="btn btn-sm" data-cat-op="install" data-cat-sku="${escapeHtml(item.sku)}">${item.installed ? (isEn() ? 'Reinstall & Enable' : '재설치·활성화') : isEn() ? 'Install & Enable' : '설치·활성화'}</button>`
                  : ''
              }
              ${
                canRefund
                  ? `<button type="button" class="btn btn-ghost btn-sm" data-cat-op="refund" data-cat-sku="${escapeHtml(item.sku)}">${isEn() ? 'Refund (Mock)' : '환불 (Mock)'}</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    el.querySelectorAll('[data-cat-op]').forEach((btn) => {
      btn.addEventListener('click', () => runCatalogAction(btn.dataset.catOp, btn.dataset.catSku).catch((err) => setStatus(err?.message || 'Catalog action failed', true)));
    });
  }

  async function runCatalogAction(op, sku) {
    if (!sku) return;
    const current = lastCatalog?.items?.find((item) => item.sku === sku);
    const body = op === 'install'
      ? { enable: true }
      : op === 'unlock' && current?.entitlementStatus === 'unlocked' && current.orderId
        ? { orderId: current.orderId }
        : {};
    const data = await modFetchJson(`/api/mods/catalog/${encodeURIComponent(sku)}/${op}`, {
      method: 'POST',
      auth: true,
      body,
    });
    if (!data?.ok) {
      setStatus(`[${data?.code || 'ERROR'}] ${data?.error || `Catalog ${op} failed`}`, true);
      return;
    }
    setStatus(isEn() ? `Catalog ${op} succeeded for ${sku}.` : `${sku}: ${op} 완료`);
    await refresh();
    await onRegistryChange?.();
  }

  async function toggleOfflineMode() {
    const nextOffline = !(lastCatalog?.offlineMode);
    const data = await modFetchJson('/api/mods/catalog/offline', {
      method: 'POST',
      auth: true,
      body: { offline: nextOffline },
    });
    if (!data?.ok) {
      setStatus(`[${data?.code || 'ERROR'}] ${data?.error || 'Offline toggle failed'}`, true);
      return;
    }
    setStatus(
      nextOffline
        ? isEn()
          ? 'Offline simulation enabled: installed mods continue working locally.'
          : '오프라인 시뮬레이션 켜짐: 이미 설치된 모드는 로컬에서 계속 실행됩니다.'
        : isEn()
          ? 'Online mode restored.'
          : '온라인 모드로 복귀했습니다.'
    );
    await refresh();
  }

  async function refresh() {
    await ensureOwnerToken();
    const [data, cat] = await Promise.all([modFetchJson('/api/mods'), modFetchJson('/api/mods/catalog')]);
    if (data?.ok) {
      lastList = data;
      renderList();
      const sampleBtn = document.getElementById('btn-mod-inspect-sample');
      if (sampleBtn) sampleBtn.disabled = !sampleMoonGardenPath;
    }
    if (cat?.ok) {
      lastCatalog = cat;
      renderCatalog();
    }
  }

  async function inspectPath(packPath) {
    setStatus(isEn() ? 'Inspecting mod package...' : '모드 패키지 검증 중...');
    const data = await modFetchJson('/api/mods/inspect', {
      method: 'POST',
      body: { packPath },
    });
    if (!data?.ok) {
      setStatus(`[${data?.code || 'ERROR'}] ${data?.error || 'Inspect failed'}`, true);
      return;
    }
    pendingInspect = { mode: 'path', packPath, result: data };
    setStatus('');
    renderPreview();
  }

  async function inspectFile(file) {
    if (!file) return;
    setStatus(isEn() ? `Inspecting ${file.name}...` : `${file.name} 검증 중...`);
    const buf = await file.arrayBuffer();
    const res = await fetch('/api/mods/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buf,
    });
    const data = await res.json();
    if (!data?.ok) {
      setStatus(`[${data?.code || 'ERROR'}] ${data?.error || 'Inspect failed'}`, true);
      return;
    }
    pendingInspect = { mode: 'binary', fileBuffer: buf, result: data };
    setStatus('');
    renderPreview();
  }

  async function confirmInstall() {
    if (!pendingInspect?.result) return;
    const tok = await ensureOwnerToken();
    const expectedDigest = pendingInspect.result.packDigest;
    setStatus(isEn() ? 'Installing mod atomically...' : '모드 원자적 설치 중...');
    let data;
    if (pendingInspect.mode === 'binary') {
      const res = await fetch('/api/mods/install', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          Authorization: `Bearer ${tok}`,
          'X-Mod-Expected-Digest': expectedDigest,
          'X-Mod-Allow-Unsigned': 'true',
        },
        body: pendingInspect.fileBuffer,
      });
      data = await res.json();
    } else {
      data = await modFetchJson('/api/mods/install', {
        method: 'POST',
        auth: true,
        body: {
          packPath: pendingInspect.packPath,
          expectedDigest,
          allowUnsigned: true,
        },
      });
    }
    if (!data?.ok) {
      setStatus(`[${data?.code || 'ERROR'}] ${data?.error || 'Install failed'}`, true);
      return;
    }
    pendingInspect = null;
    renderPreview();
    setStatus(
      isEn()
        ? `Installed ${data.modId}@${data.version}. Click Enable to activate it in this world.`
        : `${data.modId}@${data.version} 설치 완료. [활성화]를 눌러 월드에 적용할 수 있습니다.`
    );
    await refresh();
  }

  async function runModAction(op, modId, version, digest) {
    if (!modId || !lastList || busyModIds.has(modId)) return;
    busyModIds.add(modId);
    const selected = modSelectionFingerprint(lastList, modId);
    try {
      // World ticks are normal while users review this screen. Obtain a fresh sequence
      // and keep the optimistic guard, but do not act on a mod changed by another tab.
      const latest = await modFetchJson('/api/mods');
      if (!latest?.ok) {
        setStatus(latest?.error || 'Unable to refresh mod state', true);
        return;
      }
      lastList = latest;
      renderList();
      if (modSelectionFingerprint(latest, modId) !== selected) {
        setStatus(isEn() ? 'Mod selection changed. Review the refreshed list and try again.' : '\uBAA8\uB4DC \uC0C1\uD0DC\uAC00 \uBC14\uB00C\uC5C8\uC2B5\uB2C8\uB2E4. \uBAA9\uB85D\uC744 \uD655\uC778\uD558\uACE0 \uB2E4\uC2DC \uC2DC\uB3C4\uD558\uC138\uC694.', true);
        return;
      }
      const expectedSeq = latest.worldSeq;
      const base = '/api/mods/' + encodeURIComponent(modId);
      let data;
      if (op === 'remove') {
        data = await modFetchJson(base, {
          method: 'DELETE',
          auth: true,
          body: { expectedSeq, purgeState: false },
        });
      } else {
        data = await modFetchJson(base + '/' + op, {
          method: 'POST',
          auth: true,
          body: op === 'enable' ? { expectedSeq, version, digest } : { expectedSeq },
        });
      }
      if (!data?.ok) {
        if (data?.code === 'ERR_MOD_SEQ_CONFLICT') await refresh();
        setStatus('[' + (data?.code || 'ERROR') + '] ' + (data?.error || op + ' failed'), true);
        return;
      }
      setStatus(isEn() ? op + ' succeeded for ' + modId + '.' : modId + ': ' + op + ' \uC644\uB8CC');
      await refresh();
      await onRegistryChange?.();
    } finally {
      busyModIds.delete(modId);
    }
  }
  function init() {
    if (initialized) return;
    initialized = true;

    const dropzone = document.getElementById('mod-dropzone');
    const fileInput = document.getElementById('mod-file-input');
    const sampleBtn = document.getElementById('btn-mod-inspect-sample');
    const refreshBtn = document.getElementById('btn-mods-refresh');
    const offlineBtn = document.getElementById('btn-mod-offline-toggle');

    sampleBtn?.addEventListener('click', () => {
      if (sampleMoonGardenPath) inspectPath(sampleMoonGardenPath);
    });
    refreshBtn?.addEventListener('click', () => refresh());
    offlineBtn?.addEventListener('click', () => toggleOfflineMode());

    fileInput?.addEventListener('change', (ev) => {
      const f = ev.target?.files?.[0];
      if (f) inspectFile(f);
      ev.target.value = '';
    });

    if (dropzone) {
      dropzone.addEventListener('click', () => fileInput?.click());
      dropzone.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        dropzone.classList.add('drag-over');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
      dropzone.addEventListener('drop', (ev) => {
        ev.preventDefault();
        dropzone.classList.remove('drag-over');
        const f = ev.dataTransfer?.files?.[0];
        if (f) inspectFile(f);
      });
    }
  }

  return {
    init,
    refresh,
  };
}
