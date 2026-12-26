// modals-profiles.js — Extracted Character & Custom Profile Studio Modal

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
        if (!id || !confirm(t('profileDeleteConfirm', { id }))) return;
        const delRes = await fetch(`/v1/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
        const delData = await delRes.json();
        if (!delData.success) {
          alert(delData.error || t('profileDeleteFailed'));
          return;
        }
        await loadProfilesManager();
      });
    });
  } catch (err) {
    profilesManagerList.innerHTML = `<div style="color: #f43f5e;">${escapeHtml(t('profileLoadError', { error: err.message }))}</div>`;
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
      if (profSaveFeedback) profSaveFeedback.textContent = t('forgeConceptRequired');
      return;
    }
    btnForgeCharacter.disabled = true;
    if (profSaveFeedback) profSaveFeedback.textContent = t('forgeGenerating');
    try {
      const res = await fetch('/v1/profiles/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ concept, language: profInputLang?.value || undefined }),
      });
      const data = await res.json();
      if (!data.success || !data.draft) {
        if (profSaveFeedback) profSaveFeedback.textContent = `❌ ${data.error || t('forgeFailed')}`;
        return;
      }
      populateProfileForm(data.draft);
      if (profSaveFeedback) profSaveFeedback.textContent = t('forgeDone');
    } catch (err) {
      if (profSaveFeedback) profSaveFeedback.textContent = `❌ ${t('errorDetail', { error: err.message })}`;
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
      if (profSaveFeedback) profSaveFeedback.textContent = `❌ ${t('errorDetail', { error: err.message })}`;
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
