// src/server/web/modals.js
// Modals & Feature Panels (Skills, Assistant Tasks, Harness², .env Onboarding)

// 1. Skills Modal
const skillsModal = document.getElementById('skills-modal');
const btnOpenSkills = document.getElementById('btn-open-skills');
const btnCloseSkills = document.getElementById('btn-close-skills');
const skillsCatalogList = document.getElementById('skills-catalog-list');

if (btnOpenSkills) {
  btnOpenSkills.addEventListener('click', async () => {
    skillsModal.style.display = 'flex';
    try {
      skillsCatalogList.innerHTML = `<div class="loading-spinner">${t('skillsLoading')}</div>`;
      const res = await fetch('/v1/skills');
      const data = await res.json();
      if (data.skills && data.skills.length > 0) {
        skillsCatalogList.innerHTML = data.skills.map(s => `
          <div class="skill-card">
            <div class="skill-card-header">
              <span class="skill-title">${escapeHtml(s.name)}</span>
              <span class="skill-category">${escapeHtml(s.category)}</span>
            </div>
            <div class="skill-desc">${escapeHtml(s.description)}</div>
            <div class="skill-actions-wrap">
              ${(s.functions || []).map(f => `<span class="skill-func-chip" title="${escapeHtml(f.description)}">${escapeHtml(f.name)}</span>`).join('')}
            </div>
          </div>
        `).join('');
      } else {
        skillsCatalogList.innerHTML = `<div>${t('skillsEmpty')}</div>`;
      }
    } catch (err) {
      skillsCatalogList.innerHTML = `<div style="color: #f43f5e;">Error loading skills: ${escapeHtml(err.message)}</div>`;
    }
  });
}
if (btnCloseSkills) {
  btnCloseSkills.addEventListener('click', () => { skillsModal.style.display = 'none'; });
}

// 2. Assistant Tasks & Briefings Modal
const tasksModal = document.getElementById('tasks-modal');
const btnOpenTasks = document.getElementById('btn-open-tasks');
const btnCloseTasks = document.getElementById('btn-close-tasks');
const tasksList = document.getElementById('tasks-list');
const briefingsList = document.getElementById('briefings-list');
const approvalGrantsList = document.getElementById('approval-grants-list');
const approvalModeSelect = document.getElementById('approval-mode-select');
const btnClearGrants = document.getElementById('btn-clear-grants');
const assistantStatsBar = document.getElementById('assistant-stats-bar');
const btnEnqueueTask = document.getElementById('btn-enqueue-task');
const newTaskTitle = document.getElementById('new-task-title');
const newTaskPrompt = document.getElementById('new-task-prompt');
const newTaskWorktree = document.getElementById('new-task-worktree');
const worktreesList = document.getElementById('worktrees-list');
const btnRefreshWorktrees = document.getElementById('btn-refresh-worktrees');

async function loadApprovalGrants() {
  if (!approvalGrantsList) return;
  try {
    const res = await fetch('/v1/approvals/grants');
    const data = await res.json();
    if (approvalModeSelect && data.mode) {
      approvalModeSelect.value = data.mode;
    }
    const grants = Array.isArray(data.grants) ? data.grants : [];
    if (grants.length === 0) {
      approvalGrantsList.innerHTML = `<div style="padding: 10px; color: var(--text-muted);">No persistent approval grants recorded.</div>`;
      return;
    }
    approvalGrantsList.innerHTML = grants.map((g, idx) => `
      <div class="task-item-row">
        <div style="flex: 1; min-width: 0; padding-right: 10px; font-family: monospace; font-size: 0.78rem; overflow: hidden; text-overflow: ellipsis;">${idx + 1}. ${escapeHtml(g)}</div>
        <button class="btn-action-task btn-revoke-grant" data-grant="${escapeHtml(g)}" title="Revoke grant">Revoke</button>
      </div>
    `).join('');
    approvalGrantsList.querySelectorAll('.btn-revoke-grant').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const target = e.currentTarget.getAttribute('data-grant');
        await fetch('/v1/approvals/grants/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target }),
        });
        loadApprovalGrants();
      });
    });
  } catch (err) {
    approvalGrantsList.innerHTML = `<div style="color: #f43f5e;">Error loading approval grants: ${escapeHtml(err.message)}</div>`;
  }
}

if (approvalModeSelect) {
  approvalModeSelect.addEventListener('change', async (e) => {
    const mode = e.target.value;
    await fetch('/v1/approvals/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
  });
}

if (btnClearGrants) {
  btnClearGrants.addEventListener('click', async () => {
    if (!confirm('Clear all persistent HITL approval grants?')) return;
    await fetch('/v1/approvals/grants', { method: 'DELETE' });
    loadApprovalGrants();
  });
}

async function loadWorktreesList() {
  if (!worktreesList) return;
  try {
    const res = await fetch('/v1/worktrees');
    const data = await res.json();
    const list = Array.isArray(data.worktrees) ? data.worktrees : [];
    if (list.length === 0) {
      worktreesList.innerHTML = `<div style="padding: 10px; color: var(--text-muted);">${t('tasksWorktreesEmpty')}</div>`;
      return;
    }
    worktreesList.innerHTML = list.map((wt) => `
      <div class="task-item-row">
        <div style="flex: 1; min-width: 0; padding-right: 10px;">
          <div style="font-weight: 600;">🌿 ${escapeHtml(wt.branch || 'detached')}</div>
          <div style="font-size: 0.74rem; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(wt.path || '')} (${escapeHtml((wt.head || '').slice(0, 7))})</div>
        </div>
        <div style="display: flex; gap: 6px;">
          <button class="btn-action-task btn-wt-diff" data-branch="${escapeHtml(wt.branch || wt.path)}">Diff</button>
          <button class="btn-action-task btn-wt-merge" data-branch="${escapeHtml(wt.branch)}">Merge</button>
          <button class="btn-action-task btn-wt-del" data-target="${escapeHtml(wt.branch || wt.path)}" style="color:#f43f5e;">Prune</button>
        </div>
      </div>
    `).join('');

    worktreesList.querySelectorAll('.btn-wt-diff').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const target = e.currentTarget.getAttribute('data-branch');
        const r = await fetch(`/v1/worktrees/diff?target=${encodeURIComponent(target)}`);
        const d = await r.json();
        alert(d.stat ? `${d.stat}\n\n${(d.patch || '').slice(0, 2000)}` : (d.message || 'No diff changes'));
      });
    });
    worktreesList.querySelectorAll('.btn-wt-merge').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const branch = e.currentTarget.getAttribute('data-branch');
        if (!branch || !confirm(`Merge worktree branch '${branch}' into current workspace?`)) return;
        const r = await fetch('/v1/worktrees/merge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ branch }),
        });
        const d = await r.json();
        alert(d.message || (d.success ? 'Merged' : 'Merge failed'));
        loadWorktreesList();
      });
    });
    worktreesList.querySelectorAll('.btn-wt-del').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const target = e.currentTarget.getAttribute('data-target');
        if (!target || !confirm(`Remove worktree '${target}'?`)) return;
        await fetch(`/v1/worktrees?target=${encodeURIComponent(target)}`, { method: 'DELETE' });
        loadWorktreesList();
      });
    });
  } catch (err) {
    worktreesList.innerHTML = `<div style="color: #f43f5e;">Failed to load worktrees: ${escapeHtml(err.message)}</div>`;
  }
}

if (btnRefreshWorktrees) {
  btnRefreshWorktrees.addEventListener('click', loadWorktreesList);
}

async function loadTasksData() {
  loadApprovalGrants();
  loadWorktreesList();
  try {
    const [statusRes, tasksRes, briefingsRes] = await Promise.all([
      fetch('/v1/assistant/status').then(r => r.json()),
      fetch('/v1/assistant/tasks').then(r => r.json()),
      fetch('/v1/assistant/briefings?limit=5').then(r => r.json()),
    ]);

    if (statusRes.success && assistantStatsBar) {
      assistantStatsBar.innerHTML = `
        <span class="meta-tag">${statusRes.workerRunning ? t('tasksWorkerActive') : t('tasksWorkerIdle')}</span>
        <span class="meta-tag">${t('tasksPending', { count: statusRes.pending })}</span>
        <span class="meta-tag">${t('tasksRunning', { count: statusRes.running })}</span>
        <span class="meta-tag">${t('tasksCompleted', { count: statusRes.completed })}</span>
        <span class="meta-tag">${t('tasksFailed', { count: statusRes.failed })}</span>
      `;
    }

    if (tasksRes.tasks && tasksList) {
      if (tasksRes.tasks.length === 0) {
        tasksList.innerHTML = `<div style="padding: 12px; color: var(--text-muted);">${t('tasksEmptyQueue')}</div>`;
      } else {
        tasksList.innerHTML = tasksRes.tasks.map(tItem => {
          const isStoppable = tItem.status === 'pending' || tItem.status === 'running';
          return `
            <div class="task-item-row">
              <div style="flex: 1; min-width: 0; padding-right: 10px;">
                <div style="font-weight: 600; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">${escapeHtml(tItem.title)}</div>
                <div style="font-size: 0.75rem; color: var(--text-muted);">${escapeHtml(tItem.profileId)} | ID: <code>${escapeHtml(tItem.id)}</code></div>
              </div>
              <div style="display: flex; align-items: center; gap: 8px;">
                <span class="task-badge-status task-status-${escapeHtml(tItem.status)}">${escapeHtml(tItem.status)}</span>
                ${isStoppable ? `<button class="btn-action-task btn-cancel-task" data-id="${escapeHtml(tItem.id)}" title="Stop task">${escapeHtml(t('tasksStopBtn'))}</button>` : ''}
                <button class="btn-action-task btn-delete-task" data-id="${escapeHtml(tItem.id)}" title="Delete task">${escapeHtml(t('tasksDeleteBtn'))}</button>
              </div>
            </div>
          `;
        }).join('');

        // Action button event listeners
        tasksList.querySelectorAll('.btn-cancel-task').forEach(btn => {
          btn.addEventListener('click', async (e) => {
            const taskId = e.currentTarget.getAttribute('data-id');
            if (!confirm(t('tasksConfirmCancel', { id: taskId }))) return;
            try {
              const res = await fetch(`/v1/assistant/tasks/${taskId}/cancel`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reason: 'Cancelled by user via dashboard' }),
              });
              const data = await res.json();
              if (data.success) {
                appendSystemMessage(t('tasksCancelledMsg', { id: taskId }));
                loadTasksData();
              }
            } catch (err) {
              alert('Error stopping task: ' + err.message);
            }
          });
        });

        tasksList.querySelectorAll('.btn-delete-task').forEach(btn => {
          btn.addEventListener('click', async (e) => {
            const taskId = e.currentTarget.getAttribute('data-id');
            if (!confirm(t('tasksConfirmDelete', { id: taskId }))) return;
            try {
              const res = await fetch(`/v1/assistant/tasks/${taskId}`, { method: 'DELETE' });
              const data = await res.json();
              if (data.success) {
                appendSystemMessage(t('tasksDeletedMsg', { id: taskId }));
                loadTasksData();
              }
            } catch (err) {
              alert('Error deleting task: ' + err.message);
            }
          });
        });
      }
    }

    if (briefingsRes.briefings && briefingsList) {
      if (briefingsRes.briefings.length === 0) {
        briefingsList.innerHTML = `<div style="padding: 12px; color: var(--text-muted);">${t('tasksEmptyBriefings')}</div>`;
      } else {
        briefingsList.innerHTML = briefingsRes.briefings.map(b => `
          <div class="briefing-card">
            <div class="briefing-card-head">
              <span><strong>${escapeHtml(b.title)}</strong></span>
              <span>${b.timestamp ? b.timestamp.slice(11, 19) : ''}</span>
            </div>
            <div class="briefing-card-summary">${escapeHtml(b.summary || '')}</div>
          </div>
        `).join('');
      }
    }
  } catch (err) {
    console.error('Failed to load tasks data:', err);
  }
}

if (btnOpenTasks) {
  btnOpenTasks.addEventListener('click', () => {
    tasksModal.style.display = 'flex';
    loadTasksData();
  });
}
if (btnCloseTasks) {
  btnCloseTasks.addEventListener('click', () => { tasksModal.style.display = 'none'; });
}
if (btnEnqueueTask) {
  btnEnqueueTask.addEventListener('click', async () => {
    const title = newTaskTitle.value.trim();
    const prompt = newTaskPrompt.value.trim() || title;
    if (!title) return alert(t('tasksPromptRequired'));

    try {
      const isolateWorktree = Boolean(newTaskWorktree?.checked);
      const res = await fetch('/v1/assistant/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, prompt, priority: 'high', isolateWorktree }),
      });
      const data = await res.json();
      if (data.success) {
        newTaskTitle.value = '';
        newTaskPrompt.value = '';
        if (newTaskWorktree) newTaskWorktree.checked = false;
        loadTasksData();
        appendSystemMessage(t('tasksEnqueuedMsg', { title }));
      }
    } catch (err) {
      alert('Failed to enqueue task: ' + err.message);
    }
  });
}

const btnClearTasks = document.getElementById('btn-clear-tasks');
if (btnClearTasks) {
  btnClearTasks.addEventListener('click', async () => {
    if (!confirm(t('tasksConfirmClear'))) return;
    try {
      const res = await fetch('/v1/assistant/tasks/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statuses: ['completed', 'cancelled', 'failed'] }),
      });
      const data = await res.json();
      if (data.success) {
        appendSystemMessage(t('tasksClearedMsg', { count: data.clearedCount }));
        loadTasksData();
      }
    } catch (err) {
      alert('Failed to clear tasks: ' + err.message);
    }
  });
}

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
    memLtmList.innerHTML = '<div class="loading-spinner">Loading long-term memory...</div>';
    const res = await fetch('/v1/memory');
    const data = await res.json();
    const sections = data?.ltm?.sections || {};
    const keys = Object.keys(sections);
    if (keys.length === 0) {
      memLtmList.innerHTML = '<div style="padding: 10px; color: var(--text-muted);">No long-term memories stored yet.</div>';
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
              <button class="btn-action-task btn-mem-ltm-del" data-kw="${escapeHtml(item.slice(0, 60))}" title="Forget this memory">🗑️</button>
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
    memLtmList.innerHTML = `<div style="color: #f43f5e;">Failed to load LTM: ${escapeHtml(err.message)}</div>`;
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
        ? '<div style="color: var(--text-muted);">No user facts recorded.</div>'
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
        ? '<div style="color: var(--text-muted);">No shared memories yet.</div>'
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
        : '<div style="color: var(--text-muted);">No episodes recorded yet.</div>';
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
        ? '<div style="color: var(--text-muted);">No structured MemoryAtoms recorded yet.</div>'
        : atoms.map((a) => `
            <div class="task-item-row" style="padding: 4px 6px;">
              <div style="flex: 1;">
                <span class="skill-category">${escapeHtml(a.kind)}</span>
                ${a.slotKey ? `<code style="font-size:0.72rem; opacity:0.8;">${escapeHtml(a.slotKey)}</code> ` : ''}
                ${escapeHtml(a.content || '')}
                ${a.dueAt ? `<span style="color:#fbbf24; font-size:0.72rem;"> (due: ${escapeHtml(a.dueAt.slice(0, 10))})</span>` : ''}
              </div>
              <div style="display:flex; gap:4px;">
                <button class="btn-action-task btn-mem-atom-resolve" data-id="${escapeHtml(a.id)}" title="Mark resolved">✓</button>
                <button class="btn-action-task btn-mem-atom-del" data-id="${escapeHtml(a.id)}" title="Delete">&times;</button>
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
        ? '<div style="color: var(--text-muted);">No cross-channel timeline events recorded yet.</div>'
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
    if (memProfEpisodes) memProfEpisodes.innerHTML = `<div style="color: #f43f5e;">Failed to load profile memory: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadMemoryChronicle() {
  if (!memChronicleList) return;
  try {
    memChronicleList.innerHTML = '<div class="loading-spinner">Loading chronicle...</div>';
    const res = await fetch('/v1/memory/chronicle?limit=20');
    const data = await res.json();
    const episodes = Array.isArray(data.episodes) ? data.episodes : [];
    if (episodes.length === 0) {
      memChronicleList.innerHTML = '<div style="padding: 10px; color: var(--text-muted);">No chronicle entries recorded yet.</div>';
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
    memChronicleList.innerHTML = `<div style="color: #f43f5e;">Failed to load chronicle: ${escapeHtml(err.message)}</div>`;
  }
}

async function loadHarness2Domains() {
  if (!harness2DomainsList) return;
  try {
    harness2DomainsList.innerHTML = '<div class="loading-spinner">Loading domain library...</div>';
    const res = await fetch('/v1/harness2/domains');
    const data = await res.json();

    if (data.domains && data.domains.length > 0) {
      let html = '';
      for (const dom of data.domains) {
        const guideRes = await fetch(`/v1/harness2/guidance?domain=${encodeURIComponent(dom.name)}`);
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
    harness2DomainsList.innerHTML = `<div style="color: #f43f5e;">Failed to load domain library: ${escapeHtml(err.message)}</div>`;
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
      memProfFeedback.textContent = '✅ Saved';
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
        memProfFeedback.textContent = '📥 Snapshot restored';
        setTimeout(() => { memProfFeedback.textContent = ''; }, 2500);
      }
      loadSelectedProfileMemory();
    } catch (err) {
      alert(`Snapshot import failed: ${err.message}`);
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
        memPolProbeResult.textContent = data.success ? '✅ Policy saved' : `❌ ${data.error || 'Failed'}`;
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
    if (memPolProbeResult) memPolProbeResult.textContent = '🔍 Probing...';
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
          ? `🔔 ${count} impulse(s): ${data.impulses[0].message.slice(0, 70)}`
          : '😴 No impulses triggered right now';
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
    if (memIngestFeedback) memIngestFeedback.textContent = '⏳ Extracting knowledge...';
    try {
      const res = await fetch('/v1/memory/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        if (memIngestInput) memIngestInput.value = '';
        if (memIngestFeedback) memIngestFeedback.textContent = `✅ Added ${data.atoms?.length || 0} atom(s) [${data.domain || 'general'}]`;
        loadSelectedProfileMemory();
      } else {
        if (memIngestFeedback) memIngestFeedback.textContent = `❌ ${data.error || 'Ingest failed'}`;
      }
    } catch (err) {
      if (memIngestFeedback) memIngestFeedback.textContent = `❌ ${err.message}`;
    }
  });
}
if (btnMemInboxScan) {
  btnMemInboxScan.addEventListener('click', async () => {
    const pid = memProfileSelect?.value || 'developer';
    if (memIngestFeedback) memIngestFeedback.textContent = '📂 Scanning inbox...';
    try {
      const res = await fetch('/v1/memory/inbox/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopeId: pid }),
      });
      const data = await res.json();
      const s = data.summary;
      if (memIngestFeedback) {
        memIngestFeedback.textContent = `📂 Scanned ${s?.scanned || 0}, ingested ${s?.ingested || 0} file(s)`;
      }
      loadSelectedProfileMemory();
    } catch (err) {
      if (memIngestFeedback) memIngestFeedback.textContent = `❌ ${err.message}`;
    }
  });
}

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

// 4. .env Configuration & Onboarding Modal
const envModal = document.getElementById('env-modal');
const btnOpenEnv = document.getElementById('btn-open-env');
const btnCloseEnv = document.getElementById('btn-close-env');
const btnOnboardingStart = document.getElementById('btn-onboarding-start');
const onboardingBanner = document.getElementById('onboarding-banner');
const envFilePathEl = document.getElementById('env-file-path');
const envStatusBadgeEl = document.getElementById('env-status-badge');
const envVarsContainer = document.getElementById('env-vars-container');
const btnSaveEnv = document.getElementById('btn-save-env');
const btnInitEnvTemplate = document.getElementById('btn-init-env-template');
const envSaveFeedback = document.getElementById('env-save-feedback');
const customEnvKeyInput = document.getElementById('custom-env-key');
const customEnvValInput = document.getElementById('custom-env-val');
const btnAddCustomEnv = document.getElementById('btn-add-custom-env');

function updateOnboardingBannerState(needsOnboarding) {
  if (onboardingBanner) {
    onboardingBanner.style.display = needsOnboarding ? 'flex' : 'none';
  }
  if (btnOpenEnv) {
    const lbl = btnOpenEnv.querySelector('.nav-label');
    if (needsOnboarding) {
      btnOpenEnv.classList.add('btn-pill-warn');
      if (lbl) lbl.textContent = t('btnEnvWarn');
      else btnOpenEnv.textContent = t('btnEnvWarn');
    } else {
      btnOpenEnv.classList.remove('btn-pill-warn');
      if (lbl) lbl.textContent = t('btnEnv');
      else btnOpenEnv.textContent = t('btnEnv');
    }
  }
}

async function openEnvModal() {
  if (!envModal) return;
  envModal.style.display = 'flex';
  if (envSaveFeedback) envSaveFeedback.textContent = '';
  if (window.BrainUpdateUI && window.BrainUpdateUI.loadUpdateStatus) {
    window.BrainUpdateUI.loadUpdateStatus(false);
  }
  await loadEnvData();
}

async function loadEnvData() {
  if (!envVarsContainer) return;
  try {
    envVarsContainer.innerHTML = '<div class="loading-spinner">Loading .env variables...</div>';
    const res = await fetch('/v1/env');
    const data = await res.json();

    if (envFilePathEl && data.envPath) {
      envFilePathEl.textContent = data.envPath;
    }
    if (envStatusBadgeEl) {
      if (data.hasAnyApiKey) {
        envStatusBadgeEl.textContent = t('envBadgeReady');
        envStatusBadgeEl.style.background = 'rgba(16, 185, 129, 0.2)';
        envStatusBadgeEl.style.color = '#34d399';
      } else {
        envStatusBadgeEl.textContent = t('envBadgeMissing');
        envStatusBadgeEl.style.background = 'rgba(245, 158, 11, 0.2)';
        envStatusBadgeEl.style.color = '#fbbf24';
      }
    }

    updateOnboardingBannerState(!!data.needsOnboarding);

    if (Array.isArray(data.models) && modelSelect) {
      modelSelect.innerHTML = data.models.map(m =>
        `<option value="${escapeHtml(m)}" ${m === data.activeModel ? 'selected' : ''}>${escapeHtml(m)}</option>`
      ).join('');
    }

    const vars = Array.isArray(data.variables) ? data.variables : [];
    const categories = [
      { id: 'providers', title: t('envCatProviders') },
      { id: 'gateway', title: t('envCatGateway') },
      { id: 'server', title: t('envCatServer') },
      { id: 'custom', title: t('envCatCustom') },
    ];

    let html = '';
    for (const cat of categories) {
      const items = vars.filter(v => v.category === cat.id);
      if (items.length === 0) continue;

      html += `
        <div class="env-group">
          <div class="env-group-title">${cat.title}</div>
          <div class="env-group-list">
            ${items.map(v => `
              <div class="env-row" data-env-key="${escapeHtml(v.key)}">
                <div class="env-row-meta">
                  <div class="env-key-line">
                    <code class="env-key-name">${escapeHtml(v.key)}</code>
                    <span class="env-key-label">${escapeHtml(v.label || '')}</span>
                    <span class="env-status-chip ${v.isSet ? 'chip-set' : 'chip-unset'}">
                      ${v.isSet ? t('envStatusSet', { val: escapeHtml(v.value) }) : t('envStatusUnset')}
                    </span>
                  </div>
                  <div class="env-key-desc">${escapeHtml(v.description || '')}</div>
                </div>
                <div class="env-row-controls">
                  <input
                    type="${v.secret ? 'password' : 'text'}"
                    class="env-input-field"
                    data-key="${escapeHtml(v.key)}"
                    placeholder="${v.isSet ? t('envPlaceholderKeep') : escapeHtml(v.placeholder || t('envPlaceholderInput'))}"
                    autocomplete="off"
                  />
                  ${v.isSet ? `<button type="button" class="btn-action-task btn-delete-task btn-unset-env" data-unset-key="${escapeHtml(v.key)}" title="Remove variable">${t('envBtnDelete')}</button>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    envVarsContainer.innerHTML = html || '<div style="padding:12px;">No environment variables to display.</div>';

    envVarsContainer.querySelectorAll('.btn-unset-env').forEach(btn => {
      btn.addEventListener('click', async () => {
        const targetKey = btn.getAttribute('data-unset-key');
        if (!targetKey) return;
        if (!confirm(t('envConfirmDelete', { key: targetKey }))) return;
        try {
          const delRes = await fetch(`/v1/env/${encodeURIComponent(targetKey)}`, { method: 'DELETE' });
          const delData = await delRes.json();
          if (delData.success) {
            if (envSaveFeedback) envSaveFeedback.textContent = t('envDeletedMsg', { key: targetKey });
            await loadEnvData();
          }
        } catch (err) {
          alert('Failed to delete: ' + err.message);
        }
      });
    });
  } catch (err) {
    envVarsContainer.innerHTML = `<div style="color: #f43f5e;">Failed to load .env configuration: ${escapeHtml(err.message)}</div>`;
  }
}

async function saveEnvChanges() {
  if (!envVarsContainer) return;
  const inputs = envVarsContainer.querySelectorAll('.env-input-field');
  const updates = {};

  inputs.forEach(input => {
    const k = input.getAttribute('data-key');
    const val = input.value.trim();
    if (k && val !== '') {
      updates[k] = val;
    }
  });

  if (customEnvKeyInput && customEnvValInput) {
    const customK = customEnvKeyInput.value.trim();
    const customV = customEnvValInput.value.trim();
    if (customK && customV) {
      updates[customK] = customV;
      customEnvKeyInput.value = '';
      customEnvValInput.value = '';
    }
  }

  if (Object.keys(updates).length === 0) {
    if (envSaveFeedback) envSaveFeedback.textContent = t('envNoChanges');
    return;
  }

  try {
    if (envSaveFeedback) envSaveFeedback.textContent = t('envSaving');
    const res = await fetch('/v1/env', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variables: updates }),
    });
    const data = await res.json();
    if (data.success) {
      if (envSaveFeedback) {
        envSaveFeedback.textContent = t('envSaved', { count: Object.keys(updates).length });
      }
      appendSystemMessage(t('envSavedSystem', { keys: Object.keys(updates).join(', ') }));
      await loadEnvData();
    } else {
      if (envSaveFeedback) envSaveFeedback.textContent = t('envSaveFailed', { err: data.error || 'Unknown error' });
    }
  } catch (err) {
    if (envSaveFeedback) envSaveFeedback.textContent = `❌ Network error: ${err.message}`;
  }
}

if (btnOpenEnv) btnOpenEnv.addEventListener('click', openEnvModal);
if (btnOnboardingStart) btnOnboardingStart.addEventListener('click', openEnvModal);
if (btnCloseEnv) btnCloseEnv.addEventListener('click', () => { envModal.style.display = 'none'; });
if (btnSaveEnv) btnSaveEnv.addEventListener('click', saveEnvChanges);

if (btnAddCustomEnv) {
  btnAddCustomEnv.addEventListener('click', async () => {
    const k = customEnvKeyInput ? customEnvKeyInput.value.trim() : '';
    const v = customEnvValInput ? customEnvValInput.value.trim() : '';
    if (!k || !v) {
      alert(t('envCustomAlertMissing'));
      return;
    }
    await saveEnvChanges();
  });
}

if (btnInitEnvTemplate) {
  btnInitEnvTemplate.addEventListener('click', async () => {
    try {
      const res = await fetch('/v1/env', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ init: true }),
      });
      const data = await res.json();
      if (data.success) {
        if (envSaveFeedback) envSaveFeedback.textContent = t('envTemplateChecked', { path: data.envPath });
        await loadEnvData();
      }
    } catch (err) {
      alert('Template init error: ' + err.message);
    }
  });
}

// 4-b. Runtime Self-Update & ~/.brain Sync UI
(() => {
  const telemetryRow = document.getElementById('update-telemetry-row');
  const appVersionEl = document.getElementById('app-version-label');
  const sidebarPill = document.getElementById('update-status-pill');
  const updateBanner = document.getElementById('update-banner');
  const updateBannerText = document.getElementById('update-banner-text');
  const btnBannerOpen = document.getElementById('btn-update-banner-open');
  const btnBannerDismiss = document.getElementById('btn-update-banner-dismiss');

  const updCurrentVer = document.getElementById('upd-current-version');
  const updInstallMode = document.getElementById('upd-install-mode');
  const updLatestStatus = document.getElementById('upd-latest-status');
  const updOptSync = document.getElementById('upd-opt-sync');
  const updOptStashWrap = document.getElementById('upd-opt-stash-wrap');
  const updOptStash = document.getElementById('upd-opt-stash');
  const btnUpdCheck = document.getElementById('btn-upd-check');
  const btnUpdSync = document.getElementById('btn-upd-sync');
  const btnUpdApply = document.getElementById('btn-upd-apply');
  const updFeedback = document.getElementById('upd-feedback');
  const updLog = document.getElementById('upd-log');

  let lastUpdateData = null;
  let bannerDismissed = false;

  function renderStatus(data) {
    if (!data) return;
    lastUpdateData = data;
    const curVer = data.currentVersion || '';
    const latestLabel = data.latestVersion
      ? `v${data.latestVersion}`
      : (data.remoteCommit || curVer);

    if (appVersionEl && curVer) appVersionEl.textContent = `v${curVer}`;
    if (updCurrentVer && curVer) updCurrentVer.textContent = `v${curVer}`;
    if (updInstallMode) updInstallMode.textContent = data.installMode || 'unknown';
    if (updOptStashWrap) {
      updOptStashWrap.style.display = data.installMode === 'git' ? 'inline-flex' : 'none';
    }

    if (sidebarPill) {
      sidebarPill.classList.remove('update-pill-available', 'update-pill-ok');
      if (data.updateAvailable) {
        sidebarPill.textContent = t('updAvailablePill', { latest: latestLabel });
        sidebarPill.classList.add('update-pill-available');
      } else {
        sidebarPill.textContent = t('updUpToDate');
        sidebarPill.classList.add('update-pill-ok');
      }
    }

    if (updLatestStatus) {
      updLatestStatus.classList.remove('update-pill-available', 'update-pill-ok');
      if (data.updateAvailable) {
        updLatestStatus.textContent = t('updLatestLabel', { ver: latestLabel });
        updLatestStatus.classList.add('update-pill-available');
      } else {
        updLatestStatus.textContent = t('updUpToDate');
        updLatestStatus.classList.add('update-pill-ok');
      }
    }

    if (updateBanner && updateBannerText) {
      if (data.updateAvailable && !bannerDismissed) {
        updateBannerText.textContent = t('updBannerText', { current: curVer, latest: latestLabel });
        updateBanner.style.display = 'flex';
      } else {
        updateBanner.style.display = 'none';
      }
    }

    if (updFeedback && data.dirtyWorkingTree && data.updateAvailable) {
      updFeedback.textContent = t('updDirtyHint');
    } else if (updFeedback && data.error) {
      updFeedback.textContent = `⚠️ ${data.error}`;
    }
  }

  async function loadUpdateStatus(force = false) {
    try {
      if (force && updFeedback) updFeedback.textContent = t('updChecking');
      const res = await fetch(force ? '/v1/system/update/check' : '/v1/system/update', {
        method: force ? 'POST' : 'GET',
      });
      if (!res.ok) return;
      const data = await res.json();
      if (updFeedback && force && !data.error) updFeedback.textContent = '';
      renderStatus(data);
    } catch (_) {}
  }

  async function syncHomeConfig() {
    if (updFeedback) updFeedback.textContent = t('updSyncing');
    if (updLog) updLog.style.display = 'none';
    try {
      const res = await fetch('/v1/system/update/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ createBackup: true }),
      });
      const data = await res.json();
      if (data.success && data.sync) {
        if (updFeedback) updFeedback.textContent = `✅ ${data.sync.summary}`;
        if (updLog) {
          const lines = [
            `User Home: ${data.sync.userHome}`,
            `Models +${data.sync.modelsAdded.length}, Endpoints +${data.sync.endpointsAdded.length}, Policy +${data.sync.policyFieldsAdded.length}`,
            `Profiles +${data.sync.profilesAdded.length}, Updated ${data.sync.profilesUpdated.length}, Custom preserved ${data.sync.profilesSkippedCustom.length}`,
          ];
          updLog.textContent = lines.join('\n');
          updLog.style.display = 'block';
        }
        appendSystemMessage(`🗂️ ${data.sync.summary}`);
      } else if (updFeedback) {
        updFeedback.textContent = `❌ ${data.error || 'Sync failed'}`;
      }
    } catch (err) {
      if (updFeedback) updFeedback.textContent = `❌ ${err.message}`;
    }
  }

  async function applySystemUpdate() {
    const mode = lastUpdateData?.installMode || 'unknown';
    if (!confirm(t('updConfirmApply', { mode }))) return;
    if (btnUpdApply) btnUpdApply.disabled = true;
    if (updFeedback) updFeedback.textContent = t('updApplying');
    if (updLog) updLog.style.display = 'none';
    try {
      const res = await fetch('/v1/system/update/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          syncHome: Boolean(updOptSync?.checked ?? true),
          stash: Boolean(updOptStash?.checked),
        }),
      });
      const data = await res.json();
      if (updLog && Array.isArray(data.steps) && data.steps.length > 0) {
        const lines = data.steps.map((s) => `${s.status === 'ok' ? '✅' : s.status === 'skipped' ? '⏭️' : '❌'} ${s.step}${s.detail ? ` — ${s.detail}` : ''}`);
        if (data.homeSync?.summary) lines.push(`🏠 ${data.homeSync.summary}`);
        updLog.textContent = lines.join('\n');
        updLog.style.display = 'block';
      }
      if (data.success) {
        const newVer = data.newVersion || lastUpdateData?.latestVersion || 'latest';
        if (updFeedback) updFeedback.textContent = t('updRestartHint', { ver: newVer });
        appendSystemMessage(t('updRestartHint', { ver: newVer }));
        bannerDismissed = true;
        renderStatus({ ...lastUpdateData, currentVersion: newVer, latestVersion: newVer, updateAvailable: false });
      } else if (updFeedback) {
        updFeedback.textContent = `❌ ${data.error || 'Update failed'}`;
      }
    } catch (err) {
      if (updFeedback) updFeedback.textContent = `❌ ${err.message}`;
    } finally {
      if (btnUpdApply) btnUpdApply.disabled = false;
    }
  }

  if (telemetryRow) {
    telemetryRow.addEventListener('click', async () => {
      await openEnvModal();
      loadUpdateStatus(true);
    });
  }
  if (btnBannerOpen) {
    btnBannerOpen.addEventListener('click', async () => {
      await openEnvModal();
    });
  }
  if (btnBannerDismiss) {
    btnBannerDismiss.addEventListener('click', () => {
      bannerDismissed = true;
      if (updateBanner) updateBanner.style.display = 'none';
    });
  }
  if (btnUpdCheck) btnUpdCheck.addEventListener('click', () => loadUpdateStatus(true));
  if (btnUpdSync) btnUpdSync.addEventListener('click', syncHomeConfig);
  if (btnUpdApply) btnUpdApply.addEventListener('click', applySystemUpdate);

  window.BrainUpdateUI = {
    renderStatus,
    loadUpdateStatus,
    syncHomeConfig,
    applySystemUpdate,
    refreshLabels: () => renderStatus(lastUpdateData),
  };
})();

// 5. Character & Custom Profile Studio Modal
const profilesModal = document.getElementById('profiles-modal');
const btnOpenProfiles = document.getElementById('btn-open-profiles');
const btnCloseProfiles = document.getElementById('btn-close-profiles');
const profilesManagerList = document.getElementById('profiles-manager-list');
const profForgeBanner = document.getElementById('prof-forge-banner');
const profAvatarPreview = document.getElementById('prof-avatar-preview');
const profForgeConcept = document.getElementById('prof-forge-concept');
const btnForgeCharacter = document.getElementById('btn-forge-character');
const profImportFile = document.getElementById('prof-import-file');
const profInputId = document.getElementById('prof-input-id');
const profInputName = document.getElementById('prof-input-name');
const profInputBase = document.getElementById('prof-input-base');
const profInputContext = document.getElementById('prof-input-context');
const profInputTone = document.getElementById('prof-input-tone');
const profInputInstruction = document.getElementById('prof-input-instruction');
const profPersonaFields = document.getElementById('prof-persona-fields');
const profInputScenario = document.getElementById('prof-input-scenario');
const profInputLang = document.getElementById('prof-input-lang');
const profInputTemp = document.getElementById('prof-input-temp');
const profInputGreeting = document.getElementById('prof-input-greeting');
const profInputExamples = document.getElementById('prof-input-examples');
const profInputConstraints = document.getElementById('prof-input-constraints');
const profInputHistory = document.getElementById('prof-input-history');
const profSaveFeedback = document.getElementById('prof-save-feedback');
const btnSaveProfile = document.getElementById('btn-save-profile');
const btnResetProfileForm = document.getElementById('btn-reset-profile-form');

function syncPersonaFieldsVisibility() {
  if (!profPersonaFields || !profInputBase) return;
  profPersonaFields.style.display = profInputBase.value === 'persona' ? 'block' : 'none';
}

function clearProfileForm() {
  if (profForgeConcept) profForgeConcept.value = '';
  if (profInputId) profInputId.value = '';
  if (profInputName) profInputName.value = '';
  if (profInputContext) profInputContext.value = '';
  if (profInputTone) profInputTone.value = '';
  if (profInputInstruction) profInputInstruction.value = '';
  if (profInputScenario) profInputScenario.value = '';
  if (profInputGreeting) profInputGreeting.value = '';
  if (profInputExamples) profInputExamples.value = '';
  if (profInputConstraints) profInputConstraints.value = '';
  if (profInputTemp) profInputTemp.value = '0.85';
  if (profInputHistory) profInputHistory.value = '10';
  if (profAvatarPreview) { profAvatarPreview.src = ''; profAvatarPreview.style.display = 'none'; }
  if (profSaveFeedback) profSaveFeedback.textContent = '';
}

function populateProfileForm(p) {
  if (!p) return;
  const isPersona = p.category === 'persona' || p.isConversational || Boolean(p.character) || String(p.profileId || '').startsWith('character-');
  const avatarUrl = p.character?.avatar || p.avatar || '';
  if (profAvatarPreview) {
    if (avatarUrl) {
      profAvatarPreview.src = window.withServerAuthToken ? window.withServerAuthToken(avatarUrl) : avatarUrl;
      profAvatarPreview.style.display = 'block';
    } else {
      profAvatarPreview.src = '';
      profAvatarPreview.style.display = 'none';
    }
  }
  if (profInputBase) profInputBase.value = isPersona ? 'persona' : (p.baseProfileId || 'developer');
  syncPersonaFieldsVisibility();
  if (profInputId) profInputId.value = p.profileId || '';
  if (profInputName) profInputName.value = p.name || '';
  if (profInputInstruction) profInputInstruction.value = p.instruction || '';
  if (profInputContext) profInputContext.value = p.context || '';
  if (profInputTone) profInputTone.value = p.tone || p.traits?.tone || '';
  if (profInputLang) profInputLang.value = (p.language || p.traits?.language || 'ko') === 'en' ? 'en' : 'ko';
  if (profInputScenario) profInputScenario.value = p.scenario || p.character?.scenario || '';
  if (profInputGreeting) profInputGreeting.value = p.greeting || p.character?.greeting || '';
  const examplesArr = Array.isArray(p.examples) ? p.examples : (Array.isArray(p.character?.examples) ? p.character.examples : []);
  if (profInputExamples) profInputExamples.value = examplesArr.join('\n\n');
  const constraintsArr = Array.isArray(p.constraints) ? p.constraints : [];
  if (profInputConstraints) profInputConstraints.value = constraintsArr.join('\n');
  if (profInputTemp) profInputTemp.value = String(p.temperature ?? p.runtime?.temperature ?? (isPersona ? 0.85 : 0.3));
  if (profInputHistory) profInputHistory.value = String(p.historyLimit ?? 10);
}

function refreshHeaderProfileDropdown(profileIds, activeId) {
  if (!profileSelect || !Array.isArray(profileIds)) return;
  const target = activeId || profileSelect.value || 'developer';
  profileSelect.innerHTML = profileIds.map((p) =>
    `<option value="${escapeHtml(p)}" ${p === target ? 'selected' : ''}>${escapeHtml(p)}</option>`
  ).join('');
}

async function activateProfileInCockpit(id, greetingText) {
  await fetch(`/v1/sessions/${currentSessionId}/switch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileId: id }),
  });
  currentProfileId = id;
  if (profileSelect) profileSelect.value = id;
  if (typeof updateTopbarContext === 'function') updateTopbarContext();
  updateHeroDescription(id);
  appendSystemMessage(`🔄 Switched profile to '${id}'.`);
  if (greetingText && typeof appendAgentResponse === 'function') {
    appendAgentResponse(greetingText);
  }
}

async function loadProfilesManager() {
  if (!profilesManagerList) return;
  try {
    const res = await fetch('/v1/profiles');
    const data = await res.json();
    const list = Array.isArray(data.profiles) ? data.profiles : [];
    refreshHeaderProfileDropdown(list.map((p) => p.profileId), currentProfileId);
    if (list.length === 0) {
      profilesManagerList.innerHTML = `<div style="padding: 10px; color: var(--text-muted);">No profiles found.</div>`;
      return;
    }
    profilesManagerList.innerHTML = list.map((p) => {
      const isPersona = p.category === 'persona' || p.isConversational || Boolean(p.character);
      const typeIcon = isPersona ? '🎭' : '💻';
      const badge = p.isCustom
        ? '<span class="badge-v2" style="font-size: 0.7rem; margin-left: 6px;">Custom</span>'
        : '<span class="meta-tag" style="font-size: 0.7rem; margin-left: 6px;">Built-in</span>';
      return `
        <div class="task-item-row" style="align-items: center;">
          <div style="flex: 1; min-width: 0; padding-right: 10px;">
            <div style="font-weight: 600;">${typeIcon} ${escapeHtml(p.profileId)} — ${escapeHtml(p.name || p.profileId)} ${badge}</div>
            <div style="font-size: 0.78rem; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(p.instruction || p.description || '')}</div>
          </div>
          <div style="display: flex; gap: 6px;">
            <button class="btn-action-task btn-prof-use" data-id="${escapeHtml(p.profileId)}">Use</button>
            <button class="btn-action-task btn-prof-edit" data-id="${escapeHtml(p.profileId)}" title="Load into form to edit or customize">Edit</button>
            <button class="btn-action-task btn-prof-export" data-id="${escapeHtml(p.profileId)}" title="Download profile JSON">JSON</button>
            ${p.isCustom ? `<button class="btn-action-task btn-prof-del" data-id="${escapeHtml(p.profileId)}" style="color:#f43f5e;">Delete</button>` : ''}
          </div>
        </div>
      `;
    }).join('');

    profilesManagerList.querySelectorAll('.btn-prof-use').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        if (!id) return;
        const found = list.find((item) => item.profileId === id);
        await activateProfileInCockpit(id, found?.character?.greeting);
        profilesModal.style.display = 'none';
      });
    });

    profilesManagerList.querySelectorAll('.btn-prof-edit').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        if (!id) return;
        const r = await fetch(`/v1/profiles/${encodeURIComponent(id)}`);
        const d = await r.json();
        if (d.success && d.profile) {
          populateProfileForm(d.profile);
          if (profSaveFeedback) profSaveFeedback.textContent = `✏️ Loaded '${id}' into editor. Modify and click Save.`;
        }
      });
    });

    profilesManagerList.querySelectorAll('.btn-prof-export').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        if (!id) return;
        const r = await fetch(`/v1/profiles/${encodeURIComponent(id)}`);
        const d = await r.json();
        if (d.success && d.profile) {
          const blob = new Blob([JSON.stringify(d.profile, null, 2)], { type: 'application/json' });
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = `${id}.json`;
          a.click();
          URL.revokeObjectURL(blobUrl);
        }
      });
    });

    profilesManagerList.querySelectorAll('.btn-prof-del').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        if (!id || !confirm(`Delete custom profile '${id}'?`)) return;
        const delRes = await fetch(`/v1/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
        const delData = await delRes.json();
        if (!delData.success) {
          alert(delData.error || 'Failed to delete profile');
          return;
        }
        await loadProfilesManager();
      });
    });
  } catch (err) {
    profilesManagerList.innerHTML = `<div style="color: #f43f5e;">Error loading profiles: ${escapeHtml(err.message)}</div>`;
  }
}

if (profInputBase) {
  profInputBase.addEventListener('change', syncPersonaFieldsVisibility);
}
if (btnResetProfileForm) {
  btnResetProfileForm.addEventListener('click', clearProfileForm);
}
if (btnForgeCharacter) {
  btnForgeCharacter.addEventListener('click', async () => {
    const concept = (profForgeConcept?.value || '').trim();
    if (!concept) {
      if (profSaveFeedback) profSaveFeedback.textContent = '❌ 캐릭터 한 줄 컨셉을 입력해 주세요.';
      return;
    }
    btnForgeCharacter.disabled = true;
    if (profSaveFeedback) profSaveFeedback.textContent = '✨ AI가 캐릭터 설정·인사말·예시 대화를 생성 중입니다...';
    try {
      const res = await fetch('/v1/profiles/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ concept, language: profInputLang?.value || undefined }),
      });
      const data = await res.json();
      if (!data.success || !data.draft) {
        if (profSaveFeedback) profSaveFeedback.textContent = `❌ ${data.error || '생성 실패'}`;
        return;
      }
      populateProfileForm(data.draft);
      if (profSaveFeedback) profSaveFeedback.textContent = '✅ 캐릭터 초안이 채워졌습니다! 검토 후 [💾 저장 & 대화 시작]을 누르세요.';
    } catch (err) {
      if (profSaveFeedback) profSaveFeedback.textContent = `❌ Error: ${err.message}`;
    } finally {
      btnForgeCharacter.disabled = false;
    }
  });
}
async function importCharacterCardFile(file) {
  if (!file) return;
  try {
    const isPng = file.type === 'image/png' || /\.png$/i.test(file.name);
    let payload;
    if (isPng) {
      const pngBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      payload = { pngBase64 };
    } else {
      const text = await file.text();
      payload = { card: JSON.parse(text) };
    }

    const res = await fetch('/v1/profiles/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.success) {
      if (profSaveFeedback) profSaveFeedback.textContent = `❌ Import failed: ${data.error || 'Unknown error'}`;
      return;
    }
    if (data.profile?.profileId && data.profile?.character?.avatar) {
      window._brainProfileAvatars = window._brainProfileAvatars || {};
      window._brainProfileAvatars[data.profile.profileId] = data.profile.character.avatar;
    }
    populateProfileForm(data.profile);
    refreshHeaderProfileDropdown(data.profiles, data.profile.profileId);
    if (profSaveFeedback) profSaveFeedback.textContent = `📥 Imported '${data.profile.profileId}' (${data.profile.name})!`;
    await loadProfilesManager();
  } catch (err) {
    if (profSaveFeedback) profSaveFeedback.textContent = `❌ Card import error: ${err.message}`;
  }
}

if (profImportFile) {
  profImportFile.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    await importCharacterCardFile(file);
    e.target.value = '';
  });
}
if (profForgeBanner) {
  profForgeBanner.addEventListener('dragover', (e) => {
    e.preventDefault();
    profForgeBanner.classList.add('drag-over');
  });
  profForgeBanner.addEventListener('dragleave', () => {
    profForgeBanner.classList.remove('drag-over');
  });
  profForgeBanner.addEventListener('drop', async (e) => {
    e.preventDefault();
    profForgeBanner.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) await importCharacterCardFile(file);
  });
}
if (btnOpenProfiles && profilesModal) {
  btnOpenProfiles.addEventListener('click', () => {
    profilesModal.style.display = 'flex';
    if (profSaveFeedback) profSaveFeedback.textContent = '';
    syncPersonaFieldsVisibility();
    loadProfilesManager();
  });
}
if (btnCloseProfiles && profilesModal) {
  btnCloseProfiles.addEventListener('click', () => { profilesModal.style.display = 'none'; });
}
if (btnSaveProfile) {
  btnSaveProfile.addEventListener('click', async () => {
    let profileId = (profInputId?.value || '').trim().toLowerCase();
    const name = (profInputName?.value || '').trim() || profileId;
    const baseProfileId = profInputBase?.value || 'persona';
    const isPersona = baseProfileId === 'persona';
    if (isPersona && profileId && !profileId.startsWith('character-')) {
      profileId = `character-${profileId}`;
    }
    const context = (profInputContext?.value || '').trim();
    const tone = (profInputTone?.value || '').trim();
    const instruction = (profInputInstruction?.value || '').trim();
    const scenario = (profInputScenario?.value || '').trim();
    const greeting = (profInputGreeting?.value || '').trim();
    const language = profInputLang?.value || undefined;
    const temperature = Number(profInputTemp?.value);
    const historyLimit = Number(profInputHistory?.value);
    const examples = (profInputExamples?.value || '')
      .split(/\n\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const constraints = (profInputConstraints?.value || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (!profileId || !instruction) {
      if (profSaveFeedback) profSaveFeedback.textContent = '❌ Profile ID와 성격/지시문(Instruction)은 필수입니다.';
      return;
    }

    try {
      const res = await fetch('/v1/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId,
          name,
          baseProfileId,
          category: isPersona ? 'persona' : 'work',
          isConversational: isPersona,
          context,
          tone: tone || undefined,
          language,
          instruction,
          scenario: isPersona ? (scenario || context) : undefined,
          greeting: isPersona ? greeting : undefined,
          examples: isPersona && examples.length > 0 ? examples : undefined,
          constraints: constraints.length > 0 ? constraints : undefined,
          temperature: Number.isFinite(temperature) ? temperature : undefined,
          historyLimit: Number.isFinite(historyLimit) ? historyLimit : undefined,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        if (profSaveFeedback) profSaveFeedback.textContent = `❌ ${data.error || 'Save failed'}`;
        return;
      }

      refreshHeaderProfileDropdown(data.profiles, data.profile.profileId);
      await activateProfileInCockpit(data.profile.profileId, data.profile.character?.greeting);
      if (profSaveFeedback) profSaveFeedback.textContent = `✅ '${data.profile.profileId}' 저장 및 대화 전환 완료!`;
      await loadProfilesManager();
      profilesModal.style.display = 'none';
    } catch (err) {
      if (profSaveFeedback) profSaveFeedback.textContent = `❌ Error: ${err.message}`;
    }
  });
}

// 6. Multi-Profile Council Runner (inside Tasks Modal)
const btnRunCouncil = document.getElementById('btn-run-council');
const councilTopicInput = document.getElementById('council-topic-input');
const councilModeSelect = document.getElementById('council-mode-select');
const councilWorktreeChk = document.getElementById('council-worktree');
const councilFeedback = document.getElementById('council-feedback');

if (btnRunCouncil && councilTopicInput) {
  btnRunCouncil.addEventListener('click', async () => {
    const topic = councilTopicInput.value.trim();
    if (!topic) {
      councilTopicInput.focus();
      return;
    }
    btnRunCouncil.disabled = true;
    if (councilFeedback) councilFeedback.textContent = t('tasksCouncilRunning');
    try {
      const res = await fetch('/v1/council/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic,
          mode: councilModeSelect?.value || 'engineering',
          isolateWorktree: Boolean(councilWorktreeChk?.checked),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (councilFeedback) councilFeedback.textContent = `❌ ${data.error || 'Council failed'}`;
        return;
      }
      const turns = Array.isArray(data.result?.turns) ? data.result.turns : [];
      const combined = turns
        .map((tr) => `### [${tr.stage}] ${tr.profileName} (${tr.durationMs}ms)\n${tr.output}`)
        .join('\n\n---\n\n');
      appendAgentResponse(combined || data.result?.summary || 'Council finished.');
      councilTopicInput.value = '';
      if (councilFeedback) councilFeedback.textContent = '✅ Done';
      if (tasksModal) tasksModal.style.display = 'none';
    } catch (err) {
      if (councilFeedback) councilFeedback.textContent = `❌ ${err.message}`;
    } finally {
      btnRunCouncil.disabled = false;
    }
  });
}
