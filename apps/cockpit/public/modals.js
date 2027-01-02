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
      skillsCatalogList.innerHTML = `<div style="color: #f43f5e;">${escapeHtml(t('skillsLoadError', { error: err.message }))}</div>`;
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
      approvalGrantsList.innerHTML = `<div style="padding: 10px; color: var(--text-muted);">${escapeHtml(t('grantsEmpty'))}</div>`;
      return;
    }
    approvalGrantsList.innerHTML = grants.map((g, idx) => `
      <div class="task-item-row">
        <div style="flex: 1; min-width: 0; padding-right: 10px; font-family: monospace; font-size: 0.78rem; overflow: hidden; text-overflow: ellipsis;">${idx + 1}. ${escapeHtml(g)}</div>
        <button class="btn-action-task btn-revoke-grant" data-grant="${escapeHtml(g)}" title="${escapeHtml(t('grantsRevokeTitle'))}">${escapeHtml(t('grantsRevoke'))}</button>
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
    approvalGrantsList.innerHTML = `<div style="color: #f43f5e;">${escapeHtml(t('grantsLoadError', { error: err.message }))}</div>`;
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
    if (!confirm(t('clearGrantsConfirm'))) return;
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
          <button class="btn-action-task btn-wt-diff" data-branch="${escapeHtml(wt.branch || wt.path)}">${escapeHtml(t('wtDiff'))}</button>
          <button class="btn-action-task btn-wt-merge" data-branch="${escapeHtml(wt.branch)}">${escapeHtml(t('wtMerge'))}</button>
          <button class="btn-action-task btn-wt-del" data-target="${escapeHtml(wt.branch || wt.path)}" style="color:#f43f5e;">${escapeHtml(t('wtPrune'))}</button>
        </div>
      </div>
    `).join('');

    worktreesList.querySelectorAll('.btn-wt-diff').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const target = e.currentTarget.getAttribute('data-branch');
        const r = await fetch(`/v1/worktrees/diff?target=${encodeURIComponent(target)}`);
        const d = await r.json();
        alert(d.stat ? `${d.stat}\n\n${(d.patch || '').slice(0, 2000)}` : (d.message || t('wtNoDiff')));
      });
    });
    worktreesList.querySelectorAll('.btn-wt-merge').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const branch = e.currentTarget.getAttribute('data-branch');
        if (!branch || !confirm(t('wtConfirmMerge', { branch }))) return;
        const r = await fetch('/v1/worktrees/merge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ branch }),
        });
        const d = await r.json();
        alert(d.message || (d.success ? t('wtMerged') : t('wtMergeFailed')));
        loadWorktreesList();
      });
    });
    worktreesList.querySelectorAll('.btn-wt-del').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const target = e.currentTarget.getAttribute('data-target');
        if (!target || !confirm(t('wtConfirmRemove', { target }))) return;
        await fetch(`/v1/worktrees?target=${encodeURIComponent(target)}`, { method: 'DELETE' });
        loadWorktreesList();
      });
    });
  } catch (err) {
    worktreesList.innerHTML = `<div style="color: #f43f5e;">${escapeHtml(t('wtLoadError', { error: err.message }))}</div>`;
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
                <span class="task-badge-status task-status-${escapeHtml(tItem.status)}">${escapeHtml(uiEnumLabel('status', tItem.status))}</span>
                ${isStoppable ? `<button class="btn-action-task btn-cancel-task" data-id="${escapeHtml(tItem.id)}" title="${escapeHtml(t('tasksStopTitle'))}">${escapeHtml(t('tasksStopBtn'))}</button>` : ''}
                <button class="btn-action-task btn-delete-task" data-id="${escapeHtml(tItem.id)}" title="${escapeHtml(t('tasksDeleteTitle'))}">${escapeHtml(t('tasksDeleteBtn'))}</button>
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
      { id: 'voice', title: t('envCatVoice') !== 'envCatVoice' ? t('envCatVoice') : '🎙️ Voice, STT & TTS' },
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
  const btnUpdClean = document.getElementById('btn-upd-clean');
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

  async function cleanReinstallSystem() {
    const mode = lastUpdateData?.installMode || 'unknown';
    const entered = prompt(t('updConfirmClean', { mode }));
    if (entered === null || entered.trim().toUpperCase() !== 'CLEAN') {
      if (updFeedback) updFeedback.textContent = t('updCleanCancelled');
      return;
    }
    if (btnUpdClean) btnUpdClean.disabled = true;
    if (btnUpdApply) btnUpdApply.disabled = true;
    if (updFeedback) updFeedback.textContent = t('updCleaning');
    if (updLog) updLog.style.display = 'none';
    try {
      const res = await fetch('/v1/system/update/clean', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirm: true,
          force: true,
          syncHome: Boolean(updOptSync?.checked ?? true),
        }),
      });
      const data = await res.json();
      if (updLog) {
        const lines = [];
        if (data.targetCodePath) lines.push(`Target Code: ${data.targetCodePath}`);
        if (data.preservedPaths) {
          lines.push(`Preserved Home: ${data.preservedPaths.userHome}`);
          lines.push(`Preserved Data: ${data.preservedPaths.dataDir}`);
        }
        if (Array.isArray(data.steps) && data.steps.length > 0) {
          for (const s of data.steps) {
            lines.push(`${s.status === 'ok' ? '✅' : s.status === 'skipped' ? '⏭️' : '❌'} ${s.step}${s.detail ? ` — ${s.detail}` : ''}`);
          }
        }
        if (data.homeSync?.summary) lines.push(`🏠 ${data.homeSync.summary}`);
        if (lines.length > 0) {
          updLog.textContent = lines.join('\n');
          updLog.style.display = 'block';
        }
      }
      if (data.success) {
        const newVer = data.newVersion || lastUpdateData?.latestVersion || 'latest';
        if (updFeedback) updFeedback.textContent = t('updRestartHint', { ver: newVer });
        appendSystemMessage(t('updRestartHint', { ver: newVer }));
        bannerDismissed = true;
        renderStatus({ ...lastUpdateData, currentVersion: newVer, latestVersion: newVer, updateAvailable: false });
      } else if (updFeedback) {
        updFeedback.textContent = `❌ ${data.error || 'Clean reinstall failed'}`;
      }
    } catch (err) {
      if (updFeedback) updFeedback.textContent = `❌ ${err.message}`;
    } finally {
      if (btnUpdClean) btnUpdClean.disabled = false;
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
  if (btnUpdClean) btnUpdClean.addEventListener('click', cleanReinstallSystem);

  window.BrainUpdateUI = {
    renderStatus,
    loadUpdateStatus,
    syncHomeConfig,
    applySystemUpdate,
    cleanReinstallSystem,
    refreshLabels: () => renderStatus(lastUpdateData),
  };
})();

