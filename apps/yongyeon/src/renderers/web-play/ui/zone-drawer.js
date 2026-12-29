// apps/yongyeon/src/renderers/web-play/ui/zone-drawer.js
// Zone Inspector Drawer (Hideout Phase 2): pond, nest, archive, craft, observatory, courtyard.

import { t, onLangChange } from '../i18n.js';

const KNOWN_ZONES = new Set(['pond', 'nest', 'archive', 'craft', 'observatory', 'courtyard']);

export function createZoneDrawerController({
  api,
  escapeHtml,
  getWorld,
  getSelectedZoneId,
  applyWorld,
  showSpeech,
  soundscape,
}) {
  const drawerBackdrop = document.getElementById('zone-drawer-backdrop');
  const drawerBody = document.getElementById('zone-drawer-body');
  const drawerTitle = document.getElementById('drawer-title');
  const drawerEyebrow = document.getElementById('drawer-eyebrow');

  let drawerZoneId = 'pond';
  let lastOffice = null;
  let lastCreatedPeerInfo = null;
  let lastIssuedPassport = null;
  let lastPassports = [];

  function updateDrawerHeader() {
    const key = KNOWN_ZONES.has(drawerZoneId) ? drawerZoneId : 'default';
    if (drawerTitle) drawerTitle.textContent = t(`drawer.zone.${key}.title`);
    if (drawerEyebrow) drawerEyebrow.textContent = t(`drawer.zone.${key}.sub`);
    document.querySelectorAll('#drawer-zone-tabs [data-dzone]').forEach((b) => {
      b.classList.toggle('active', b.dataset.dzone === drawerZoneId);
    });
  }

  async function openZoneDrawer(zoneId) {
    drawerZoneId = zoneId || getSelectedZoneId() || 'pond';
    if (!drawerBackdrop) return;
    drawerBackdrop.hidden = false;
    await refreshZoneDrawer();
  }

  function closeZoneDrawer() {
    if (!drawerBackdrop) return;
    drawerBackdrop.hidden = true;
    lastCreatedPeerInfo = null; // never keep newly minted token in memory after closing
  }

  async function refreshZoneDrawer() {
    updateDrawerHeader();
    const res = await api('/api/world/office').catch(() => null);
    if (res?.ok) lastOffice = res.office;
    if (drawerZoneId === 'courtyard') {
      const pr = await api('/api/world/passports').catch(() => null);
      if (pr?.ok) lastPassports = pr.passports || [];
    }
    renderZoneDrawerBody();
  }

  function renderZoneDrawerBody() {
    if (!drawerBody) return;
    const o = lastOffice;
    const world = getWorld();
    if (!o) {
      drawerBody.innerHTML = `<div class="drawer-section"><p>${escapeHtml(t('drawer.loading'))}</p></div>`;
      return;
    }
    const staleTag = o.stale
      ? `<span class="status-badge badge-needs-input">${escapeHtml(t('drawer.staleBadge'))}</span>`
      : `<span class="status-badge badge-ready">${escapeHtml(t('drawer.connectedBadge'))}</span>`;

    if (drawerZoneId === 'pond') {
      const dec = o.decision;
      const aria = world?.entities?.find((e) => e.id === 'aria');
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <div class="drawer-item-head"><h4>${escapeHtml(t('drawer.sanctuaryBridgeTitle'))}</h4>${staleTag}</div>
          <div class="drawer-kv">
            <div><span>${escapeHtml(t('drawer.mode'))}</span><strong>${escapeHtml(o.bridgeMode)}</strong></div>
            <div><span>${escapeHtml(t('drawer.ariaEnergy'))}</span><strong>${aria?.state?.energy ?? o.dollState?.energy ?? '-'}%</strong></div>
            <div><span>${escapeHtml(t('drawer.pondClarity'))}</span><strong>${Math.round((world?.atmosphere?.pondClarity ?? 0.9) * 100)}%</strong></div>
            <div><span>${escapeHtml(t('drawer.pendingApprovals'))}</span><strong>${escapeHtml(t('drawer.pendingCount', { count: o.pendingApprovalsCount }))}</strong></div>
          </div>
        </div>
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.weatherTitle'))}</h4>
          <div class="avatar-actions">
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="clear">${escapeHtml(t('drawer.wxClear'))}</button>
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="mist">${escapeHtml(t('drawer.wxMist'))}</button>
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="rain">${escapeHtml(t('drawer.wxRain'))}</button>
            <button type="button" class="btn btn-sm drawer-wx-btn" data-wx="starlight">${escapeHtml(t('drawer.wxStarlight'))}</button>
          </div>
        </div>
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.sys1Title'))}</h4>
          ${dec ? `
            <div class="drawer-kv">
              <div><span>${escapeHtml(t('drawer.sys1Total'))}</span><strong>${dec.totalDecisions}</strong></div>
              <div><span>${escapeHtml(t('drawer.sys1Saved'))}</span><strong>${dec.estimatedTokensSaved}</strong></div>
              <div><span>${escapeHtml(t('drawer.sys1Brier'))}</span><strong>${dec.brierScore !== null ? dec.brierScore.toFixed(3) : escapeHtml(t('drawer.sys1Pending'))}</strong></div>
              <div><span>${escapeHtml(t('drawer.sys1Ece'))}</span><strong>${dec.ece !== null ? dec.ece.toFixed(3) : escapeHtml(t('drawer.sys1Pending'))}</strong></div>
            </div>
          ` : `<p class="panel-note">${escapeHtml(t('drawer.sys1OfflineNote'))}</p>`}
        </div>
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.drivesTitle'))}</h4>
          ${(o.drives || []).length
            ? o.drives.map((d) => `<div class="drive-row"><span>${escapeHtml(d.id)}</span><div class="drive-bar"><i style="width:${Math.round((d.weight || 0) * 100)}%"></i></div><span>${Math.round((d.weight || 0) * 100)}%</span></div>`).join('')
            : `<p class="panel-note">${escapeHtml(t('drawer.drivesEmpty'))}</p>`}
        </div>`;
      drawerBody.querySelectorAll('.drawer-wx-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const w = btn.dataset.wx;
          const r = await api('/api/world/atmosphere', {
            method: 'POST',
            body: JSON.stringify({ weather: w }),
          });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(t('drawer.wxChanged', { weather: w })); }
        });
      });
    } else if (drawerZoneId === 'nest') {
      const aria = world?.entities?.find((e) => e.id === 'aria');
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.nestTitle'))}</h4>
          <div class="drawer-kv">
            <div><span>${escapeHtml(t('drawer.nestMood'))}</span><strong>${escapeHtml(aria?.state?.mood || t('drawer.nestCalm'))}</strong></div>
            <div><span>${escapeHtml(t('drawer.nestEnergy'))}</span><strong>${aria?.state?.energy ?? 80}%</strong></div>
          </div>
          <div class="avatar-actions">
            <button type="button" class="btn btn-primary btn-sm" id="drawer-btn-rest">${escapeHtml(t('drawer.btnRest'))}</button>
            <button type="button" class="btn btn-sm" id="drawer-btn-tea">${escapeHtml(t('drawer.btnTea'))}</button>
          </div>
        </div>`;
      drawerBody.querySelector('#drawer-btn-rest')?.addEventListener('click', async () => {
        const r = await api('/api/world/act', {
          method: 'POST',
          body: JSON.stringify({ type: 'interact', actorId: 'aria', objectId: 'nest_cushion', verb: 'rest', autoMove: true }),
        });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(t('drawer.restSpeech')); }
      });
      drawerBody.querySelector('#drawer-btn-tea')?.addEventListener('click', async () => {
        const r = await api('/api/world/hideout/tea-round', { method: 'POST', body: '{}' });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(t('drawer.teaSpeech')); }
      });
    } else if (drawerZoneId === 'archive') {
      const notes = Array.isArray(world?.whiteboard) ? world.whiteboard : [];
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.wbTitle', { count: notes.length }))}</h4>
          <form class="drawer-form" id="drawer-wb-form">
            <input type="text" id="wb-text" placeholder="${escapeHtml(t('drawer.wbPlaceholder'))}" required />
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('drawer.wbAddBtn'))}</button>
          </form>
          <div class="drawer-list">
            ${notes.length
              ? notes.map((n) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(n.authorName)}</span><button type="button" class="btn btn-sm btn-ghost drawer-wb-del" data-nid="${escapeHtml(n.id)}">✕</button></div><div>${escapeHtml(n.text)}</div></div>`).join('')
              : `<p class="panel-note">${escapeHtml(t('drawer.wbEmpty'))}</p>`}
          </div>
        </div>
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.archiveSearchTitle'))}</h4>
          <input type="search" id="drawer-archive-q" placeholder="${escapeHtml(t('drawer.archiveSearchPlaceholder'))}" style="padding:7px 9px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--ink);" />
          <div class="drawer-list" id="drawer-archive-list"></div>
        </div>`;
      drawerBody.querySelector('#drawer-wb-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const text = drawerBody.querySelector('#wb-text')?.value?.trim();
        const r = await api('/api/world/whiteboard', { method: 'POST', body: JSON.stringify({ text, zoneId: 'archive', color: 'jade' }) });
        if (r?.ok) { applyWorld(r.world); renderZoneDrawerBody(); showSpeech(t('drawer.wbAddedSpeech')); }
      });
      drawerBody.querySelectorAll('.drawer-wb-del').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const r = await api(`/api/world/whiteboard/${encodeURIComponent(btn.dataset.nid)}`, { method: 'DELETE' });
          if (r?.ok) { applyWorld(r.world); renderZoneDrawerBody(); }
        });
      });
      const drawItems = (q = '') => {
        const term = q.trim().toLowerCase();
        const beliefs = (o.beliefs || []).filter((b) => !term || `${b.category} ${b.statement}`.toLowerCase().includes(term));
        const journal = (o.recentJournal || []).filter((j) => !term || `${j.driveId} ${j.summary}`.toLowerCase().includes(term));
        const target = drawerBody.querySelector('#drawer-archive-list');
        if (!target) return;
        const rows = [
          ...beliefs.map((b) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(t('drawer.beliefPrefix', { category: b.category }))}</span><span>${Math.round((b.confidence || 0) * 100)}%</span></div><div>${escapeHtml(b.statement)}</div></div>`),
          ...journal.map((j) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(t('drawer.journalPrefix', { kind: j.driveId || j.kind }))}</span></div><div>${escapeHtml(j.summary)}</div></div>`),
        ];
        target.innerHTML = rows.length ? rows.join('') : `<p class="panel-note">${escapeHtml(t('drawer.archiveEmpty'))}</p>`;
      };
      drawItems();
      drawerBody.querySelector('#drawer-archive-q')?.addEventListener('input', (ev) => drawItems(ev.target.value));
    } else if (drawerZoneId === 'craft') {
      const quests = Array.isArray(world?.quests) ? world.quests : [];
      const botOptions = (world?.entities || []).filter((e) => e.id === 'aria' || e.kind === 'agent_bot');
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.questBoardTitle', { count: quests.filter((q) => q.status !== 'done').length }))}</h4>
          <form class="drawer-form" id="drawer-quest-form">
            <input type="text" id="quest-title" placeholder="${escapeHtml(t('drawer.questTitlePlaceholder'))}" required />
            <select id="quest-zone">
              <option value="craft">${escapeHtml(t('drawer.questZoneCraft'))}</option>
              <option value="pond">${escapeHtml(t('drawer.questZonePond'))}</option>
              <option value="archive">${escapeHtml(t('drawer.questZoneArchive'))}</option>
              <option value="observatory">${escapeHtml(t('drawer.questZoneObservatory'))}</option>
              <option value="nest">${escapeHtml(t('drawer.questZoneNest'))}</option>
            </select>
            <input type="text" id="quest-reward" placeholder="${escapeHtml(t('drawer.questRewardPlaceholder'))}" />
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('drawer.questAddBtn'))}</button>
          </form>
          <div class="drawer-list" id="drawer-quest-list">
            ${quests.length
              ? quests.map((q) => `
                <div class="drawer-item">
                  <div class="drawer-item-head">
                    <span>${escapeHtml(q.title)}</span>
                    <span class="mini-chip">${escapeHtml(q.status)} · ${q.progress}%</span>
                  </div>
                  <div style="font-size:11px;color:var(--muted);">${escapeHtml(t('drawer.questMetaZone', { zone: q.zoneId }))}${q.assigneeId ? escapeHtml(t('drawer.questMetaAssignee', { name: q.assigneeId })) : ''}${q.rewardRelic ? escapeHtml(t('drawer.questMetaReward', { reward: q.rewardRelic })) : ''}</div>
                  ${q.status !== 'done' ? `
                    <div class="avatar-actions" style="margin-top:5px;">
                      <button type="button" class="btn btn-sm drawer-quest-claim" data-qid="${escapeHtml(q.id)}">${escapeHtml(t('drawer.questClaimBtn', { name: botOptions[0]?.name || 'Aria' }))}</button>
                      <button type="button" class="btn btn-sm btn-primary drawer-quest-done" data-qid="${escapeHtml(q.id)}">${escapeHtml(t('drawer.questDoneBtn'))}</button>
                    </div>` : ''}
                </div>`).join('')
              : `<p class="panel-note">${escapeHtml(t('drawer.questEmpty'))}</p>`}
          </div>
        </div>
        <div class="drawer-section">
          <div class="drawer-item-head"><h4>${escapeHtml(t('drawer.brainTasksTitle'))}</h4>${staleTag}</div>
          <div class="drawer-list">
            ${o.tasks.length
              ? o.tasks.map((task) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(task.title)}</span><span class="mini-chip">${escapeHtml(task.status)}</span></div></div>`).join('')
              : `<p class="panel-note">${escapeHtml(t('drawer.brainTasksEmpty'))}</p>`}
          </div>
        </div>
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.relicsTitle', { count: o.relics.length }))}</h4>
          <div class="drawer-list">
            ${o.relics.length
              ? o.relics.map((r) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(r.title)}</span></div><div>${escapeHtml(r.summary)}</div></div>`).join('')
              : `<p class="panel-note">${escapeHtml(t('drawer.relicsEmpty'))}</p>`}
          </div>
        </div>`;
      drawerBody.querySelector('#drawer-quest-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const title = drawerBody.querySelector('#quest-title')?.value?.trim();
        const zoneId = drawerBody.querySelector('#quest-zone')?.value || 'craft';
        const rewardRelic = drawerBody.querySelector('#quest-reward')?.value?.trim() || undefined;
        const r = await api('/api/world/quests', {
          method: 'POST',
          body: JSON.stringify({ title, zoneId, rewardRelic }),
        });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(t('drawer.questAddedSpeech', { title })); }
      });
      drawerBody.querySelectorAll('.drawer-quest-claim').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const qid = btn.dataset.qid;
          const assigneeId = botOptions[0]?.id || 'aria';
          const r = await api(`/api/world/quests/${encodeURIComponent(qid)}/claim`, {
            method: 'POST',
            body: JSON.stringify({ assigneeId }),
          });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); }
        });
      });
      drawerBody.querySelectorAll('.drawer-quest-done').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const qid = btn.dataset.qid;
          const r = await api(`/api/world/quests/${encodeURIComponent(qid)}/complete`, {
            method: 'POST',
            body: JSON.stringify({ actorId: 'aria' }),
          });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); soundscape.playChime('celebrate'); showSpeech(t('drawer.questDoneSpeech')); }
        });
      });
    } else if (drawerZoneId === 'observatory') {
      drawerBody.innerHTML = `
        <div class="drawer-section">
          <div class="drawer-item-head"><h4>${escapeHtml(t('drawer.cronsTitle', { count: o.crons.length }))}</h4>${staleTag}</div>
          <div class="drawer-list">
            ${o.crons.length
              ? o.crons.map((c) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(c.title)}</span><span class="mini-chip">${escapeHtml(c.status)}</span></div><div>${escapeHtml(c.cron)}${c.failureStreak ? escapeHtml(t('drawer.cronFailStreak', { count: c.failureStreak })) : ''}</div></div>`).join('')
              : `<p class="panel-note">${escapeHtml(t('drawer.cronsEmpty'))}</p>`}
          </div>
        </div>
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.dryRunTitle'))}</h4>
          <form class="drawer-form" id="drawer-dryrun-form">
            <input type="text" id="drawer-dryrun-cmd" value="git status" placeholder="${escapeHtml(t('drawer.dryRunPlaceholder'))}" />
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('drawer.dryRunBtn'))}</button>
          </form>
          <pre class="drawer-pre" id="drawer-dryrun-out">${escapeHtml(t('drawer.dryRunHint'))}</pre>
        </div>
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.customBotTitle'))}</h4>
          <form class="drawer-form" id="drawer-bot-form">
            <input type="text" id="new-bot-name" placeholder="${escapeHtml(t('drawer.botNamePlaceholder'))}" required />
            <input type="text" id="new-bot-role" value="reviewer" placeholder="${escapeHtml(t('drawer.botRolePlaceholder'))}" />
            <select id="new-bot-zone">
              <option value="pond">${escapeHtml(t('drawer.questZonePond'))}</option>
              <option value="observatory">${escapeHtml(t('drawer.questZoneObservatory'))}</option>
              <option value="craft">${escapeHtml(t('drawer.questZoneCraft'))}</option>
              <option value="archive">${escapeHtml(t('drawer.questZoneArchive'))}</option>
            </select>
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('drawer.botAddBtn'))}</button>
          </form>
        </div>`;
      drawerBody.querySelector('#drawer-bot-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = drawerBody.querySelector('#new-bot-name')?.value?.trim();
        const role = drawerBody.querySelector('#new-bot-role')?.value?.trim() || 'helper';
        const zoneId = drawerBody.querySelector('#new-bot-zone')?.value || 'pond';
        const r = await api('/api/world/hideout/bots', { method: 'POST', body: JSON.stringify({ name, role, zoneId }) });
        if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(t('drawer.botAddedSpeech', { name })); }
        else if (r?.error) showSpeech(r.error);
      });
      drawerBody.querySelector('#drawer-dryrun-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const cmd = drawerBody.querySelector('#drawer-dryrun-cmd')?.value?.trim() || 'git status';
        const outEl = drawerBody.querySelector('#drawer-dryrun-out');
        const r = await api('/api/world/dry-run', {
          method: 'POST',
          body: JSON.stringify({ actions: [{ kind: 'shell', command: cmd }] }),
        });
        if (outEl) {
          outEl.textContent = r?.ok
            ? `[${r.source}] valid=${r.valid} · hints=${(r.riskHints || []).join(', ') || 'none'}\n${JSON.stringify(r.predictedDeltas || {}, null, 2)}`
            : t('drawer.dryRunError', { error: r?.error || t('drawer.dryRunFailed') });
        }
      });
    } else if (drawerZoneId === 'courtyard') {
      const tokenBlock = lastCreatedPeerInfo ? `
        <div class="drawer-token-box">
          <strong>${escapeHtml(t('drawer.peerCreatedHead', { botId: lastCreatedPeerInfo.peer.botId }))}</strong>
          <pre class="drawer-pre">${escapeHtml(lastCreatedPeerInfo.mcpJson)}</pre>
          <button type="button" class="btn btn-sm btn-primary" id="drawer-copy-mcp">${escapeHtml(t('pop.copyMcp'))}</button>
        </div>` : '';
      drawerBody.innerHTML = `
        ${tokenBlock}
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.peersTitle', { count: o.peers.length }))}</h4>
          <div class="drawer-list">
            ${o.peers.length
              ? o.peers.map((p) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(p.name)} (${escapeHtml(p.adapter)})</span><span class="mini-chip">${escapeHtml(p.trustScope)} · ${p.online ? 'online' : 'offline'}${p.webhookConfigured ? ' · webhook' : ''}</span></div><div class="avatar-actions" style="margin-top:4px;"><button type="button" class="btn btn-sm btn-danger drawer-peer-del" data-pid="${escapeHtml(p.botId)}">${escapeHtml(t('drawer.peerDisconnect'))}</button></div></div>`).join('')
              : `<p class="panel-note">${escapeHtml(t('drawer.peersEmpty'))}</p>`}
          </div>
        </div>
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.peerRegisterTitle'))}</h4>
          <form class="drawer-form" id="drawer-peer-form">
            <input type="text" id="peer-name" placeholder="${escapeHtml(t('drawer.peerNamePlaceholder'))}" required />
            <select id="peer-adapter">
              <option value="mcp">MCP (stdio)</option>
              <option value="hermes">Hermes</option>
              <option value="dot">Dot</option>
              <option value="muse">Muse</option>
              <option value="custom">Custom HTTP</option>
            </select>
            <select id="peer-scope">
              <option value="courtyard">${escapeHtml(t('drawer.peerScopeCourtyard'))}</option>
              <option value="hideout">${escapeHtml(t('drawer.peerScopeHideout'))}</option>
            </select>
            <input type="url" id="peer-webhook" placeholder="${escapeHtml(t('drawer.peerWebhookPlaceholder'))}" />
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('drawer.peerRegisterBtn'))}</button>
          </form>
        </div>
        <div class="drawer-section">
          <h4>${escapeHtml(t('drawer.passportTitle'))}</h4>
          ${lastIssuedPassport ? `
            <div class="drawer-token-box">
              <strong>${escapeHtml(t('drawer.passportIssuedHead', { id: lastIssuedPassport.passportId }))}</strong>
              <pre class="drawer-pre">${escapeHtml(JSON.stringify(lastIssuedPassport.capsule, null, 2))}</pre>
            </div>` : ''}
          <form class="drawer-form" id="drawer-passport-form">
            <input type="text" id="passport-guest" placeholder="${escapeHtml(t('drawer.passportGuestPlaceholder'))}" required />
            <input type="text" id="passport-note" placeholder="${escapeHtml(t('drawer.passportNotePlaceholder'))}" />
            <button type="submit" class="btn btn-sm btn-primary">${escapeHtml(t('drawer.passportIssueBtn'))}</button>
          </form>
          <div class="drawer-list">
            ${lastPassports.length
              ? lastPassports.map((p) => `<div class="drawer-item"><div class="drawer-item-head"><span>${escapeHtml(p.guestName)}</span><span class="mini-chip">${escapeHtml(p.revoked ? t('drawer.passportRevoked') : t('drawer.passportValid'))}</span></div>${!p.revoked ? `<button type="button" class="btn btn-sm btn-danger drawer-passport-revoke" data-ppid="${escapeHtml(p.passportId)}" style="margin-top:4px;">${escapeHtml(t('drawer.passportRevokeBtn'))}</button>` : ''}</div>`).join('')
              : `<p class="panel-note">${escapeHtml(t('drawer.passportEmpty'))}</p>`}
          </div>
        </div>`;
      drawerBody.querySelector('#drawer-copy-mcp')?.addEventListener('click', async () => {
        if (!lastCreatedPeerInfo?.mcpJson) return;
        try {
          await navigator.clipboard.writeText(lastCreatedPeerInfo.mcpJson);
          showSpeech(t('pop.mcpCopied'));
        } catch {
          showSpeech(t('pop.mcpCopyFail'));
        }
      });
      drawerBody.querySelectorAll('.drawer-peer-del').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pid = btn.dataset.pid;
          const r = await api(`/api/world/peers/${encodeURIComponent(pid)}`, { method: 'DELETE' });
          if (r?.ok) { applyWorld(r.world); refreshZoneDrawer(); showSpeech(t('drawer.peerDisconnectedSpeech', { pid })); }
        });
      });
      drawerBody.querySelector('#drawer-peer-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const name = drawerBody.querySelector('#peer-name')?.value?.trim();
        const adapter = drawerBody.querySelector('#peer-adapter')?.value || 'mcp';
        const trustScope = drawerBody.querySelector('#peer-scope')?.value || 'courtyard';
        const webhookUrl = drawerBody.querySelector('#peer-webhook')?.value?.trim() || undefined;
        const r = await api('/api/world/peers/register', {
          method: 'POST',
          body: JSON.stringify({ name, adapter, trustScope, webhookUrl }),
        });
        if (r?.ok) {
          const mcpJson = JSON.stringify({
            mcpServers: {
              [`yongyeon-${r.peer.botId}`]: {
                command: 'node',
                args: ['apps/yongyeon/src/cli.js', 'mcp', '--url', location.origin, '--bot-id', r.peer.botId, '--name', r.peer.name, '--scope', r.peer.trustScope],
                env: { YONGYEON_PEER_TOKEN: r.token },
              },
            },
          }, null, 2);
          lastCreatedPeerInfo = { peer: r.peer, mcpJson };
          applyWorld(r.world);
          refreshZoneDrawer();
        } else {
          showSpeech(r?.error || t('drawer.peerRegisterFail'));
        }
      });
      drawerBody.querySelector('#drawer-passport-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const guestName = drawerBody.querySelector('#passport-guest')?.value?.trim();
        const note = drawerBody.querySelector('#passport-note')?.value?.trim() || '';
        const r = await api('/api/world/passports/issue', {
          method: 'POST',
          body: JSON.stringify({ guestName, note, ttlMinutes: 60 }),
        });
        if (r?.ok) {
          lastIssuedPassport = r;
          lastPassports = r.passports || [];
          renderZoneDrawerBody();
          showSpeech(t('drawer.passportIssuedSpeech', { name: guestName }));
        }
      });
      drawerBody.querySelectorAll('.drawer-passport-revoke').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const ppid = btn.dataset.ppid;
          const r = await api(`/api/world/passports/${encodeURIComponent(ppid)}`, { method: 'DELETE' });
          if (r?.ok) {
            lastPassports = r.passports || [];
            renderZoneDrawerBody();
            showSpeech(t('drawer.passportRevokedSpeech'));
          }
        });
      });
    }
  }

  function isOpen() {
    return Boolean(drawerBackdrop && !drawerBackdrop.hidden);
  }

  function mount() {
    document.getElementById('btn-open-zone-drawer')?.addEventListener('click', () => openZoneDrawer(getSelectedZoneId()));
    document.getElementById('btn-close-zone-drawer')?.addEventListener('click', closeZoneDrawer);
    drawerBackdrop?.addEventListener('click', (ev) => {
      if (ev.target === drawerBackdrop) closeZoneDrawer();
    });
    document.querySelectorAll('#drawer-zone-tabs [data-dzone]').forEach((btn) => {
      btn.addEventListener('click', () => openZoneDrawer(btn.dataset.dzone));
    });
    onLangChange(() => {
      if (isOpen()) {
        updateDrawerHeader();
        renderZoneDrawerBody();
      }
    });
  }

  return {
    mount,
    open: openZoneDrawer,
    close: closeZoneDrawer,
    isOpen,
    getLastCreatedPeerInfo: () => lastCreatedPeerInfo,
    setLastCreatedPeerInfo: (info) => { lastCreatedPeerInfo = info; },
  };
}
