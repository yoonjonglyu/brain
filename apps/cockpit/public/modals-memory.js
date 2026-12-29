// modals-memory.js — Extracted Memory Hub & Harness² Domain Library Modal

// 3. Memory Hub & Harness² Modal
const harness2Modal = document.getElementById('harness2-modal');
const btnOpenHarness2 = document.getElementById('btn-open-harness2');
const btnCloseHarness2 = document.getElementById('btn-close-harness2');
const harness2DomainsList = document.getElementById('harness2-domains-list');
const memLtmList = document.getElementById('mem-ltm-list');
const memLtmSection = document.getElementById('mem-ltm-section');
const memLtmEntry = document.getElementById('mem-ltm-entry');
const btnMemLtmAdd = document.getElementById('btn-mem-ltm-add');
const memProfileSelect = document.getElementById('mem-profile-select');
const btnMemProfileRefresh = document.getElementById('btn-mem-profile-refresh');
const memProfFocus = document.getElementById('mem-prof-focus');
const memProfScene = document.getElementById('mem-prof-scene');
const memProfAffinity = document.getElementById('mem-prof-affinity');
const memProfMood = document.getElementById('mem-prof-mood');
const btnMemProfSave = document.getElementById('btn-mem-prof-save');
const memProfFeedback = document.getElementById('mem-prof-feedback');
const memFactKey = document.getElementById('mem-fact-key');
const memFactVal = document.getElementById('mem-fact-val');
const btnMemFactAdd = document.getElementById('btn-mem-fact-add');
const memProfFacts = document.getElementById('mem-prof-facts');
const memSharedAdd = document.getElementById('mem-shared-add');
const btnMemSharedAdd = document.getElementById('btn-mem-shared-add');
const memProfShared = document.getElementById('mem-prof-shared');
const memProfAtoms = document.getElementById('mem-prof-atoms');
const memAtomKind = document.getElementById('mem-atom-kind');
const memAtomSlot = document.getElementById('mem-atom-slot');
const memAtomContent = document.getElementById('mem-atom-content');
const btnMemAtomAdd = document.getElementById('btn-mem-atom-add');
const btnMemSnapshotExport = document.getElementById('btn-mem-snapshot-export');
const memSnapshotImportFile = document.getElementById('mem-snapshot-import-file');
const memProfEpisodes = document.getElementById('mem-prof-episodes');
const memPolPresence = document.getElementById('mem-pol-presence');
const memPolConsolidation = document.getElementById('mem-pol-consolidation');
const memPolProactive = document.getElementById('mem-pol-proactive');
const memPolAutoRecall = document.getElementById('mem-pol-autorecall');
const memPolContinuity = document.getElementById('mem-pol-continuity');
const memPolVoiceSynth = document.getElementById('mem-pol-voicesynth');
const memPolQuietStart = document.getElementById('mem-pol-quiet-start');
const memPolQuietEnd = document.getElementById('mem-pol-quiet-end');
const memProfTimeline = document.getElementById('mem-prof-timeline');
const btnMemPolicySave = document.getElementById('btn-mem-policy-save');
const btnMemPolicyProbe = document.getElementById('btn-mem-policy-probe');
const memPolProbeResult = document.getElementById('mem-pol-probe-result');
const memIngestInput = document.getElementById('mem-ingest-input');
const memIngestDomain = document.getElementById('mem-ingest-domain');
const btnMemIngestRun = document.getElementById('btn-mem-ingest-run');
const btnMemInboxScan = document.getElementById('btn-mem-inbox-scan');
const memIngestFeedback = document.getElementById('mem-ingest-feedback');
const memChronEvent = document.getElementById('mem-chron-event');
const memChronOutcome = document.getElementById('mem-chron-outcome');
const btnMemChronAdd = document.getElementById('btn-mem-chron-add');
const memChronicleList = document.getElementById('mem-chronicle-list');

function switchMemHubTab(tabName) {
  document.querySelectorAll('.mem-tab-btn').forEach((btn) => {
    const isActive = btn.getAttribute('data-mem-tab') === tabName;
    btn.classList.toggle('active', isActive);
  });
  document.querySelectorAll('.mem-tab-pane').forEach((pane) => {
    pane.style.display = pane.id === `mem-tab-${tabName}` ? 'flex' : 'none';
  });
}

document.querySelectorAll('.mem-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.getAttribute('data-mem-tab');
    switchMemHubTab(tab);
    if (tab === 'ltm') loadMemoryLtm();
    else if (tab === 'profile') loadSelectedProfileMemory();
    else if (tab === 'chronicle') loadMemoryChronicle();
    else if (tab === 'domains') loadHarness2Domains();
  });
});

async function loadMemoryLtm() {
  if (!memLtmList) return;
  try {
    memLtmList.innerHTML = `<div class="loading-spinner">${escapeHtml(t('memLtmLoading'))}</div>`;
    const res = await fetch('/v1/memory');
    const data = await res.json();
    const sections = data?.ltm?.sections || {};
    const keys = Object.keys(sections);
    if (keys.length === 0) {
      memLtmList.innerHTML = `<div style="padding: 10px; color: var(--text-muted);">${escapeHtml(t('memLtmEmpty'))}</div>`;
      return;
    }
    memLtmList.innerHTML = keys.map((sec) => {
      const items = sections[sec] || [];
      if (items.length === 0) return '';
      return `
        <div class="domain-card" style="padding: 10px;">
          <div class="domain-card-head" style="margin-bottom: 6px;">
            <span class="domain-title">📌 ${escapeHtml(sec)}</span>
            <span class="skill-category">${items.length}</span>
          </div>
          ${items.map((item) => `
            <div class="task-item-row" style="padding: 5px 6px;">
              <div style="flex: 1; font-size: 0.82rem; padding-right: 8px;">${escapeHtml(item)}</div>
              <button class="btn-action-task btn-mem-ltm-del" data-kw="${escapeHtml(item.slice(0, 60))}" title="${escapeHtml(t('memLtmForgetTitle'))}">🗑️</button>
            </div>
          `).join('')}
        </div>
      `;
    }).join('');
    memLtmList.querySelectorAll('.btn-mem-ltm-del').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const kw = e.currentTarget.getAttribute('data-kw');
        if (!kw) return;
        await fetch(`/v1/memory/ltm?keyword=${encodeURIComponent(kw)}`, {
          method: 'DELETE',
        });
        loadMemoryLtm();
      });
    });
  } catch (err) {
    memLtmList.innerHTML = `<div style="color: #f43f5e;">${escapeHtml(t('memLtmLoadError', { error: err.message }))}</div>`;
  }
}

async function populateMemoryProfileDropdown() {
  if (!memProfileSelect) return;
  try {
    const res = await fetch('/v1/profiles');
    const data = await res.json();
    const activeMain = document.getElementById('profile-select')?.value || 'developer';
    const currentVal = memProfileSelect.value || activeMain;
    const list = Array.isArray(data.profiles) ? data.profiles : [];
    memProfileSelect.innerHTML = list.map((p) =>
      `<option value="${escapeHtml(p.profileId)}"${p.profileId === currentVal ? ' selected' : ''}>${escapeHtml(p.name || p.profileId)} (${escapeHtml(p.profileId)})</option>`
    ).join('');
    if (!memProfileSelect.value && activeMain) {
      memProfileSelect.value = activeMain;
    }
  } catch (_) {}
}

async function loadSelectedProfileMemory() {
  if (!memProfileSelect) return;
  if (!memProfileSelect.options.length) await populateMemoryProfileDropdown();
  const pid = memProfileSelect.value || 'developer';
  try {
    const res = await fetch(`/v1/memory/profiles/${encodeURIComponent(pid)}`);
    const data = await res.json();
    const m = data.memory || {};
    if (memProfFocus) memProfFocus.value = m.currentFocus || '';
    if (memProfScene) memProfScene.value = m.currentScene || '';
    if (memProfAffinity) memProfAffinity.value = typeof m.relational?.affinity === 'number' ? m.relational.affinity : 0;
    if (memProfMood) memProfMood.value = m.relational?.mood || '';

    const facts = Object.entries(m.userFacts || {});
    if (memProfFacts) {
      memProfFacts.innerHTML = facts.length === 0
        ? `<div style="color: var(--text-muted);">${escapeHtml(t('memFactsEmpty'))}</div>`
        : facts.map(([k, v]) => `
            <div class="task-item-row" style="padding: 4px 6px;">
              <div style="flex: 1;"><strong>${escapeHtml(k)}</strong>: ${escapeHtml(String(v))}</div>
              <button class="btn-action-task btn-mem-fact-del" data-key="${escapeHtml(k)}">&times;</button>
            </div>
          `).join('');
      memProfFacts.querySelectorAll('.btn-mem-fact-del').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          const key = e.currentTarget.getAttribute('data-key');
          await fetch(`/v1/memory/profiles/${encodeURIComponent(pid)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ removeFactKey: key }),
          });
          loadSelectedProfileMemory();
        });
      });
    }

    const shared = Array.isArray(m.relational?.sharedMemories) ? m.relational.sharedMemories : [];
    if (memProfShared) {
      memProfShared.innerHTML = shared.length === 0
        ? `<div style="color: var(--text-muted);">${escapeHtml(t('memSharedEmpty'))}</div>`
        : shared.map((txt, idx) => `
            <div class="task-item-row" style="padding: 4px 6px;">
              <div style="flex: 1;">${escapeHtml(txt)}</div>
              <button class="btn-action-task btn-mem-shared-del" data-idx="${idx}">&times;</button>
            </div>
          `).join('');
      memProfShared.querySelectorAll('.btn-mem-shared-del').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          const idx = Number(e.currentTarget.getAttribute('data-idx'));
          await fetch(`/v1/memory/profiles/${encodeURIComponent(pid)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ removeMemoryIndex: idx }),
          });
          loadSelectedProfileMemory();
        });
      });
    }

    const episodes = Array.isArray(m.episodes) ? m.episodes : [];
    const rollups = Array.isArray(m.archivedRollups) ? m.archivedRollups : [];
    if (memProfEpisodes) {
      const epHtml = episodes.map((ep, idx) => `
        <div class="task-item-row" style="padding: 4px 6px;">
          <div style="flex: 1;">[${escapeHtml((ep.timestamp || '').slice(0, 10))}] ${escapeHtml(ep.summary || '')}</div>
          <button class="btn-action-task btn-mem-ep-del" data-idx="${idx}">&times;</button>
        </div>
      `).join('');
      const rollHtml = rollups.map((r) => `<div style="padding: 4px 6px; color: var(--text-muted); font-style: italic;">📦 ${escapeHtml(r)}</div>`).join('');
      memProfEpisodes.innerHTML = (epHtml || rollHtml)
        ? `${epHtml}${rollHtml}`
        : `<div style="color: var(--text-muted);">${escapeHtml(t('memEpisodesEmpty'))}</div>`;
      memProfEpisodes.querySelectorAll('.btn-mem-ep-del').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          const idx = Number(e.currentTarget.getAttribute('data-idx'));
          await fetch(`/v1/memory/profiles/${encodeURIComponent(pid)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ removeEpisodeIndex: idx }),
          });
          loadSelectedProfileMemory();
        });
      });
    }

    const atoms = Array.isArray(data.atoms) ? data.atoms : [];
    if (memProfAtoms) {
      memProfAtoms.innerHTML = atoms.length === 0
        ? `<div style="color: var(--text-muted);">${escapeHtml(t('memAtomsEmpty'))}</div>`
        : atoms.map((a) => `
            <div class="task-item-row" style="padding: 4px 6px;">
              <div style="flex: 1;">
                <span class="skill-category">${escapeHtml(a.kind)}</span>
                ${a.slotKey ? `<code style="font-size:0.72rem; opacity:0.8;">${escapeHtml(a.slotKey)}</code> ` : ''}
                ${escapeHtml(a.content || '')}
                ${a.dueAt ? `<span style="color:#fbbf24; font-size:0.72rem;"> (${escapeHtml(t('memAtomDue', { date: a.dueAt.slice(0, 10) }))})</span>` : ''}
              </div>
              <div style="display:flex; gap:4px;">
                <button class="btn-action-task btn-mem-atom-resolve" data-id="${escapeHtml(a.id)}" title="${escapeHtml(t('memAtomResolveTitle'))}">✓</button>
                <button class="btn-action-task btn-mem-atom-del" data-id="${escapeHtml(a.id)}" title="${escapeHtml(t('commonDelete'))}">&times;</button>
              </div>
            </div>
          `).join('');
      memProfAtoms.querySelectorAll('.btn-mem-atom-resolve').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          const id = e.currentTarget.getAttribute('data-id');
          await fetch(`/v1/memory/atoms/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'resolved' }),
          });
          loadSelectedProfileMemory();
        });
      });
      memProfAtoms.querySelectorAll('.btn-mem-atom-del').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          const id = e.currentTarget.getAttribute('data-id');
          await fetch(`/v1/memory/atoms/${encodeURIComponent(id)}`, { method: 'DELETE' });
          loadSelectedProfileMemory();
        });
      });
    }

    const pol = data.memoryPolicy || {};
    if (memPolPresence) memPolPresence.checked = Boolean(pol.enablePresence);
    if (memPolConsolidation) memPolConsolidation.checked = Boolean(pol.enableConsolidation);
    if (memPolProactive) memPolProactive.checked = Boolean(pol.enableProactive);
    if (memPolAutoRecall) memPolAutoRecall.checked = pol.enableAutoRecall !== undefined ? Boolean(pol.enableAutoRecall) : Boolean(pol.enablePresence);
    if (memPolContinuity) memPolContinuity.checked = pol.enableCrossChannelContinuity !== undefined ? Boolean(pol.enableCrossChannelContinuity) : Boolean(pol.enablePresence);
    if (memPolVoiceSynth) memPolVoiceSynth.checked = pol.proactive?.enableVoiceSynthesis !== false;
    if (memPolQuietStart) memPolQuietStart.value = String(pol.proactive?.quietHours?.start ?? 23);
    if (memPolQuietEnd) memPolQuietEnd.value = String(pol.proactive?.quietHours?.end ?? 8);

    const timeline = Array.isArray(data.timeline) ? data.timeline : [];
    if (memProfTimeline) {
      memProfTimeline.innerHTML = timeline.length === 0
        ? `<div style="color: var(--text-muted);">${escapeHtml(t('memTimelineEmpty'))}</div>`
        : timeline.map((ev) => `
            <div class="task-item-row" style="padding: 4px 6px;">
              <div style="flex: 1;">
                <span class="skill-category">${escapeHtml(ev.channel)}</span>
                <span style="font-size: 0.72rem; opacity: 0.7;">[${escapeHtml(ev.role)}]</span>
                ${escapeHtml(ev.content || '')}
              </div>
              <span style="font-size: 0.7rem; color: var(--text-muted);">${escapeHtml((ev.createdAt || '').slice(5, 16).replace('T', ' '))}</span>
            </div>
          `).join('');
    }
  } catch (err) {
    if (memProfEpisodes) memProfEpisodes.innerHTML = `<div style="color: #f43f5e;">${escapeHtml(t('memProfileLoadError', { error: err.message }))}</div>`;
  }
}

async function loadMemoryChronicle() {
  if (!memChronicleList) return;
  try {
    memChronicleList.innerHTML = `<div class="loading-spinner">${escapeHtml(t('memChronLoading'))}</div>`;
    const res = await fetch('/v1/memory/chronicle?limit=20');
    const data = await res.json();
    const episodes = Array.isArray(data.episodes) ? data.episodes : [];
    if (episodes.length === 0) {
      memChronicleList.innerHTML = `<div style="padding: 10px; color: var(--text-muted);">${escapeHtml(t('memChronEmpty'))}</div>`;
      return;
    }
    memChronicleList.innerHTML = episodes.map((ep) => `
      <div class="domain-card" style="padding: 8px 10px;">
        <div style="font-size: 0.84rem; font-weight: 500;">
          ${ep.significance === 'milestone' ? '⭐ ' : ''}[${escapeHtml((ep.timestamp || '').slice(0, 10))}] ${ep.roleUsed ? `[${escapeHtml(ep.roleUsed)}] ` : ''}${escapeHtml(ep.event || '')}
        </div>
        ${ep.outcome ? `<div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 3px;">└ ${escapeHtml(ep.outcome)}</div>` : ''}
      </div>
    `).join('');
  } catch (err) {
    memChronicleList.innerHTML = `<div style="color: #f43f5e;">${escapeHtml(t('memChronLoadError', { error: err.message }))}</div>`;
  }
}

async function loadHarness2Domains() {
  if (!harness2DomainsList) return;
  try {
    harness2DomainsList.innerHTML = `<div class="loading-spinner">${escapeHtml(t('memDomainsLoading'))}</div>`;
    const res = await fetch('/v1/memory/domains');
    const data = await res.json();

    if (data.domains && data.domains.length > 0) {
      let html = '';
      for (const dom of data.domains) {
        const guideRes = await fetch(`/v1/memory/domains/guidance?domain=${encodeURIComponent(dom.name)}`);
        const guideData = await guideRes.json();
        const lessons = guideData.guidance || [];

        html += `
          <div class="domain-card">
            <div class="domain-card-head">
              <span class="domain-title">🌐 [${escapeHtml(dom.name)}]</span>
              <span class="skill-category">${t('harness2LessonsBadge', { count: dom.lessonsCount })}</span>
            </div>
            <div class="lessons-wrap">
              ${lessons.length > 0 ? lessons.map((l, i) => `<div class="lesson-item">${i + 1}. ${escapeHtml(l)}</div>`).join('') : `<div class="lesson-item" style="color: var(--text-muted);">${t('harness2NoLessons')}</div>`}
            </div>
          </div>
        `;
      }
      harness2DomainsList.innerHTML = html;
    } else {
      harness2DomainsList.innerHTML = `<div style="padding: 12px; color: var(--text-muted);">${t('harness2EmptyDomains')}</div>`;
    }
  } catch (err) {
    harness2DomainsList.innerHTML = `<div style="color: #f43f5e;">${escapeHtml(t('memDomainsLoadError', { error: err.message }))}</div>`;
  }
}

if (btnMemLtmAdd) {
  btnMemLtmAdd.addEventListener('click', async () => {
    const entry = memLtmEntry?.value.trim();
    const section = memLtmSection?.value.trim() || 'User Preferences & Guidelines';
    if (!entry) return;
    await fetch('/v1/memory/ltm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section, entry }),
    });
    memLtmEntry.value = '';
    loadMemoryLtm();
  });
}

if (memProfileSelect) {
  memProfileSelect.addEventListener('change', loadSelectedProfileMemory);
}
if (btnMemProfileRefresh) {
  btnMemProfileRefresh.addEventListener('click', loadSelectedProfileMemory);
}
if (btnMemProfSave) {
  btnMemProfSave.addEventListener('click', async () => {
    const pid = memProfileSelect?.value || 'developer';
    await fetch(`/v1/memory/profiles/${encodeURIComponent(pid)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentFocus: memProfFocus?.value || '',
        currentScene: memProfScene?.value || '',
        affinity: Number(memProfAffinity?.value || 0),
        mood: memProfMood?.value || '',
      }),
    });
    if (memProfFeedback) {
      memProfFeedback.textContent = t('memSaved');
      setTimeout(() => { memProfFeedback.textContent = ''; }, 2000);
    }
    loadSelectedProfileMemory();
  });
}
if (btnMemFactAdd) {
  btnMemFactAdd.addEventListener('click', async () => {
    const pid = memProfileSelect?.value || 'developer';
    const key = memFactKey?.value.trim();
    const value = memFactVal?.value.trim();
    if (!key || !value) return;
    await fetch(`/v1/memory/profiles/${encodeURIComponent(pid)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fact: { key, value } }),
    });
    memFactKey.value = '';
    memFactVal.value = '';
    loadSelectedProfileMemory();
  });
}
if (btnMemSharedAdd) {
  btnMemSharedAdd.addEventListener('click', async () => {
    const pid = memProfileSelect?.value || 'developer';
    const addMemory = memSharedAdd?.value.trim();
    if (!addMemory) return;
    await fetch(`/v1/memory/profiles/${encodeURIComponent(pid)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addMemory }),
    });
    memSharedAdd.value = '';
    loadSelectedProfileMemory();
  });
}
if (btnMemChronAdd) {
  btnMemChronAdd.addEventListener('click', async () => {
    const event = memChronEvent?.value.trim();
    const outcome = memChronOutcome?.value.trim();
    if (!event) return;
    await fetch('/v1/memory/chronicle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, outcome, roleUsed: document.getElementById('profile-select')?.value || 'developer' }),
    });
    memChronEvent.value = '';
    memChronOutcome.value = '';
    loadMemoryChronicle();
  });
}
if (btnMemAtomAdd) {
  btnMemAtomAdd.addEventListener('click', async () => {
    const pid = memProfileSelect?.value || 'developer';
    const content = memAtomContent?.value.trim();
    if (!content) return;
    const kind = memAtomKind?.value || 'fact';
    const slotKey = memAtomSlot?.value.trim() || undefined;
    await fetch('/v1/memory/atoms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopeId: pid, kind, slotKey, content, importance: kind === 'commitment' ? 4 : 3 }),
    });
    if (memAtomContent) memAtomContent.value = '';
    if (memAtomSlot) memAtomSlot.value = '';
    loadSelectedProfileMemory();
  });
}
if (btnMemSnapshotExport) {
  btnMemSnapshotExport.addEventListener('click', async () => {
    const pid = memProfileSelect?.value || 'developer';
    const res = await fetch(`/v1/memory/snapshots/${encodeURIComponent(pid)}`);
    const data = await res.json();
    if (data.success && data.snapshot) {
      const blob = new Blob([JSON.stringify(data.snapshot, null, 2)], { type: 'application/json' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `brain-snapshot-${pid}.json`;
      a.click();
      URL.revokeObjectURL(blobUrl);
    }
  });
}
if (memSnapshotImportFile) {
  memSnapshotImportFile.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const pid = memProfileSelect?.value || undefined;
      await fetch('/v1/memory/snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot: parsed.snapshot || parsed, targetProfileId: pid }),
      });
      if (memProfFeedback) {
        memProfFeedback.textContent = t('memSnapshotRestored');
        setTimeout(() => { memProfFeedback.textContent = ''; }, 2500);
      }
      loadSelectedProfileMemory();
    } catch (err) {
      alert(t('memSnapshotImportError', { error: err.message }));
    } finally {
      e.target.value = '';
    }
  });
}
if (btnMemPolicySave) {
  btnMemPolicySave.addEventListener('click', async () => {
    const pid = memProfileSelect?.value || 'developer';
    const quietStart = Number(memPolQuietStart?.value ?? 23);
    const quietEnd = Number(memPolQuietEnd?.value ?? 8);
    try {
      const res = await fetch(`/v1/memory/profiles/${encodeURIComponent(pid)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memoryPolicy: {
            enablePresence: Boolean(memPolPresence?.checked),
            enableConsolidation: Boolean(memPolConsolidation?.checked),
            enableProactive: Boolean(memPolProactive?.checked),
            enableAutoRecall: Boolean(memPolAutoRecall?.checked),
            enableCrossChannelContinuity: Boolean(memPolContinuity?.checked),
            proactive: {
              enableVoiceSynthesis: Boolean(memPolVoiceSynth?.checked ?? true),
              quietHours: {
                start: Number.isFinite(quietStart) ? (quietStart % 24) : 23,
                end: Number.isFinite(quietEnd) ? (quietEnd % 24) : 8,
              },
            },
          },
        }),
      });
      const data = await res.json();
      if (memPolProbeResult) {
        memPolProbeResult.textContent = data.success ? t('memPolicySaved') : `❌ ${data.error || t('commonFailed')}`;
        setTimeout(() => { if (memPolProbeResult) memPolProbeResult.textContent = ''; }, 2500);
      }
    } catch (err) {
      if (memPolProbeResult) memPolProbeResult.textContent = `❌ ${err.message}`;
    }
  });
}
if (btnMemPolicyProbe) {
  btnMemPolicyProbe.addEventListener('click', async () => {
    const pid = memProfileSelect?.value || 'developer';
    if (memPolProbeResult) memPolProbeResult.textContent = t('memProbing');
    try {
      const res = await fetch('/v1/memory/impulses/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: pid, forceOptIn: true, ignoreQuietHours: true }),
      });
      const data = await res.json();
      const count = Array.isArray(data.impulses) ? data.impulses.length : 0;
      if (memPolProbeResult) {
        memPolProbeResult.textContent = count > 0
          ? t('memImpulsesFound', { count, preview: data.impulses[0].message.slice(0, 70) })
          : t('memNoImpulses');
      }
    } catch (err) {
      if (memPolProbeResult) memPolProbeResult.textContent = `❌ ${err.message}`;
    }
  });
}
if (btnMemIngestRun) {
  btnMemIngestRun.addEventListener('click', async () => {
    const raw = (memIngestInput?.value || '').trim();
    if (!raw) return;
    const pid = memProfileSelect?.value || 'developer';
    const domain = (memIngestDomain?.value || '').trim() || undefined;
    const looksLikeFile =
      !raw.includes('\n') &&
      raw.length < 240 &&
      (/^(?:[a-zA-Z]:[\\/]|\.\.?[\\/]|\/)/.test(raw) || (!/\s/.test(raw) && /\.[a-z0-9]{1,6}$/i.test(raw)));
    const payload = /^https?:\/\//i.test(raw)
      ? { url: raw, scopeId: pid, domain }
      : (looksLikeFile
          ? { filePath: raw, scopeId: pid, domain }
          : { text: raw, scopeId: pid, domain });
    if (memIngestFeedback) memIngestFeedback.textContent = t('memExtracting');
    try {
      const res = await fetch('/v1/memory/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        if (memIngestInput) memIngestInput.value = '';
        if (memIngestFeedback) memIngestFeedback.textContent = t('memIngestSuccess', { count: data.atoms?.length || 0, domain: data.domain || 'general' });
        loadSelectedProfileMemory();
      } else {
        if (memIngestFeedback) memIngestFeedback.textContent = `❌ ${data.error || t('memIngestFailed')}`;
      }
    } catch (err) {
      if (memIngestFeedback) memIngestFeedback.textContent = `❌ ${err.message}`;
    }
  });
}
if (btnMemInboxScan) {
  btnMemInboxScan.addEventListener('click', async () => {
    const pid = memProfileSelect?.value || 'developer';
    if (memIngestFeedback) memIngestFeedback.textContent = t('memInboxScanning');
    try {
      const res = await fetch('/v1/memory/inbox/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopeId: pid }),
      });
      const data = await res.json();
      const s = data.summary;
      if (memIngestFeedback) {
        memIngestFeedback.textContent = t('memInboxScanned', { scanned: s?.scanned || 0, ingested: s?.ingested || 0 });
      }
      loadSelectedProfileMemory();
    } catch (err) {
      if (memIngestFeedback) memIngestFeedback.textContent = `❌ ${err.message}`;
    }
  });
}

window.BrainMemoryModal = {
  refreshActiveTab: function () {
    const activeTab = document.querySelector('.mem-tab-btn.active')?.getAttribute('data-mem-tab') || 'ltm';
    if (activeTab === 'ltm') loadMemoryLtm();
    else if (activeTab === 'profile') loadSelectedProfileMemory();
    else if (activeTab === 'chronicle') loadMemoryChronicle();
    else if (activeTab === 'domains') loadHarness2Domains();
  },
};

if (btnOpenHarness2) {
  btnOpenHarness2.addEventListener('click', async () => {
    harness2Modal.style.display = 'flex';
    switchMemHubTab('ltm');
    await populateMemoryProfileDropdown();
    loadMemoryLtm();
  });
}
if (btnCloseHarness2) {
  btnCloseHarness2.addEventListener('click', () => { harness2Modal.style.display = 'none'; });
}

