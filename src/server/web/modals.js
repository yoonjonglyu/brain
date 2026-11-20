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

async function loadTasksData() {
  loadApprovalGrants();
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
                <div style="font-size: 0.75rem; color: var(--text-muted);">${escapeHtml(tItem.profileId)} | ID: <code>${tItem.id}</code></div>
              </div>
              <div style="display: flex; align-items: center; gap: 8px;">
                <span class="task-badge-status task-status-${tItem.status}">${tItem.status}</span>
                ${isStoppable ? `<button class="btn-action-task btn-cancel-task" data-id="${tItem.id}" title="Stop task">${t('tasksStopBtn')}</button>` : ''}
                <button class="btn-action-task btn-delete-task" data-id="${tItem.id}" title="Delete task">${t('tasksDeleteBtn')}</button>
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
      const res = await fetch('/v1/assistant/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, prompt, priority: 'high' }),
      });
      const data = await res.json();
      if (data.success) {
        newTaskTitle.value = '';
        newTaskPrompt.value = '';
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

// 3. Harness² Modal
const harness2Modal = document.getElementById('harness2-modal');
const btnOpenHarness2 = document.getElementById('btn-open-harness2');
const btnCloseHarness2 = document.getElementById('btn-close-harness2');
const harness2DomainsList = document.getElementById('harness2-domains-list');

if (btnOpenHarness2) {
  btnOpenHarness2.addEventListener('click', async () => {
    harness2Modal.style.display = 'flex';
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
    if (needsOnboarding) {
      btnOpenEnv.classList.add('btn-pill-warn');
      btnOpenEnv.textContent = t('btnEnvWarn');
    } else {
      btnOpenEnv.classList.remove('btn-pill-warn');
      btnOpenEnv.textContent = t('btnEnv');
    }
  }
}

async function openEnvModal() {
  if (!envModal) return;
  envModal.style.display = 'flex';
  if (envSaveFeedback) envSaveFeedback.textContent = '';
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
        `<option value="${m}" ${m === data.activeModel ? 'selected' : ''}>${m}</option>`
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

// 5. Character & Custom Profile Studio Modal
const profilesModal = document.getElementById('profiles-modal');
const btnOpenProfiles = document.getElementById('btn-open-profiles');
const btnCloseProfiles = document.getElementById('btn-close-profiles');
const profilesManagerList = document.getElementById('profiles-manager-list');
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
  if (profSaveFeedback) profSaveFeedback.textContent = '';
}

function populateProfileForm(p) {
  if (!p) return;
  const isPersona = p.category === 'persona' || p.isConversational || Boolean(p.character) || String(p.profileId || '').startsWith('character-');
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
if (profImportFile) {
  profImportFile.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const card = JSON.parse(text);
      const res = await fetch('/v1/profiles/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ card }),
      });
      const data = await res.json();
      if (!data.success) {
        if (profSaveFeedback) profSaveFeedback.textContent = `❌ Import failed: ${data.error || 'Unknown error'}`;
        return;
      }
      populateProfileForm(data.profile);
      refreshHeaderProfileDropdown(data.profiles, data.profile.profileId);
      if (profSaveFeedback) profSaveFeedback.textContent = `📥 Imported '${data.profile.profileId}' (${data.profile.name})!`;
      await loadProfilesManager();
    } catch (err) {
      if (profSaveFeedback) profSaveFeedback.textContent = `❌ Invalid JSON card: ${err.message}`;
    } finally {
      e.target.value = '';
    }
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
