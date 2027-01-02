// src/server/web/static-i18n.js
// Static DOM i18n applicator, hero description updater, responsive sidebar drawer & modal dismissal (classic browser script).
/* eslint-disable no-unused-vars */

function setNavBtnLabel(btnEl, text) {
  if (!btnEl) return;
  const lbl = btnEl.querySelector('.nav-label');
  if (lbl) lbl.textContent = text;
  else btnEl.textContent = text;
}

function updateHeroDescription(profileId) {
  const descEl = document.getElementById('profile-description');
  if (!descEl) return;
  const id = profileId || 'developer';
  if (id === 'chat') {
    descEl.textContent = t('profileDescChat');
  } else if (id === 'architect') {
    descEl.textContent = t('profileDescArchitect');
  } else if (id === 'reviewer') {
    descEl.textContent = t('profileDescReviewer');
  } else if (id === 'game-developer') {
    descEl.textContent = t('profileDescGameDev');
  } else if (id.startsWith('character-')) {
    descEl.textContent = t('profileDescCharacter', { name: id });
  } else {
    descEl.textContent = t('profileDescDeveloper');
  }
}

function applyStaticTranslations() {
  syncDocumentLocale();
  for (const [dataset, attr] of [['title', 'title'], ['aria', 'aria-label'], ['placeholder', 'placeholder']]) {
    document.querySelectorAll('[data-i18n-' + dataset + ']').forEach((el) => {
      const key = el.getAttribute('data-i18n-' + dataset);
      if (key) el.setAttribute(attr, t(key));
    });
  }
  const tokensVal = typeof totalSessionTokens !== 'undefined' ? totalSessionTokens : 0;
  const totalLabel = document.getElementById('session-tokens-label');
  if (totalLabel) totalLabel.textContent = t('tokenCount', { count: tokensVal.toLocaleString(currentLocale) });
  const langBtn = document.getElementById('btn-lang-toggle');
  if (langBtn) langBtn.textContent = t('langToggle');
  const lblProf = document.getElementById('lbl-profile');
  if (lblProf) lblProf.textContent = t('lblProfile');
  const lblMod = document.getElementById('lbl-model');
  if (lblMod) lblMod.textContent = t('lblModel');

  const btnEnv = document.getElementById('btn-open-env');
  if (btnEnv && !btnEnv.classList.contains('btn-pill-warn')) setNavBtnLabel(btnEnv, t('btnEnv'));
  setNavBtnLabel(document.getElementById('btn-open-skills'), t('btnSkills'));
  setNavBtnLabel(document.getElementById('btn-open-tasks'), t('btnTasks'));
  setNavBtnLabel(document.getElementById('btn-open-harness2'), t('btnHarness2'));

  const welcomeTitle = document.getElementById('welcome-title');
  if (welcomeTitle) welcomeTitle.textContent = t('welcomeTitle');
  document.querySelectorAll('[data-i18n-target]').forEach((el) => {
    const key = el.getAttribute('data-i18n-target');
    if (key) el.textContent = t(key);
  });
  if (window.BrainCockpit && window.BrainCockpit.refreshLabels) {
    window.BrainCockpit.refreshLabels();
  }

  const textMap = [
    ['onboarding-warn-title', 'onboardingWarnTitle'],
    ['onboarding-warn-desc', 'onboardingWarnDesc'],
    ['btn-onboarding-start', 'btnOnboardingStart'],
    ['hitl-modal-title', 'hitlTitle'],
    ['hitl-modal-sub', 'hitlSub'],
    ['btn-hitl-reject-text', 'hitlBtnReject'],
    ['btn-hitl-once-text', 'hitlBtnOnce'],
    ['btn-hitl-session-text', 'hitlBtnSession'],
    ['btn-hitl-approve-text', 'hitlBtnApprove'],
    ['tasks-modal-title', 'tasksModalTitle'],
    ['tasks-modal-sub', 'tasksModalSub'],
    ['tasks-queue-title', 'tasksTitleQueue'],
    ['btn-clear-tasks', 'tasksBtnClear'],
    ['tasks-briefings-title', 'tasksTitleBriefings'],
    ['btn-enqueue-task', 'tasksBtnEnqueue'],
    ['harness2-modal-title', 'harness2ModalTitle'],
    ['harness2-modal-sub', 'harness2ModalSub'],
    ['harness2-domains-title', 'harness2TitleDomains'],
    ['env-modal-title', 'envModalTitle'],
    ['env-lbl-path', 'envLblPath'],
    ['env-custom-title', 'envCustomTitle'],
    ['btn-add-custom-env', 'envCustomBtnAdd'],
    ['btn-init-env-template', 'envBtnResetTemplate'],
    ['btn-save-env', 'envBtnSave'],
    ['tasks-worktree-label', 'tasksWorktreeLabel'],
    ['tasks-worktrees-title', 'tasksWorktreesTitle'],
    ['mem-policy-title', 'memPolicyTitle'],
    ['btn-mem-policy-save', 'memPolicySave'],
    ['btn-mem-policy-probe', 'memPolicyProbe'],
    ['mem-timeline-title', 'memTimelineTitle'],
    ['mem-ingest-title', 'memIngestTitle'],
    ['btn-mem-ingest-run', 'memIngestBtn'],
    ['btn-mem-inbox-scan', 'memInboxScanBtn'],
    ['upd-panel-title', 'updPanelTitle'],
    ['btn-upd-check', 'updCheckBtn'],
    ['btn-upd-sync', 'updSyncBtn'],
    ['btn-upd-apply', 'updApplyBtn'],
    ['btn-upd-clean', 'updCleanBtn'],
    ['upd-opt-sync-label', 'updOptSync'],
    ['upd-opt-stash-label', 'updOptStash'],
    ['btn-update-banner-open', 'updBannerBtn'],
    ['tasks-council-title', 'tasksCouncilTitle'],
    ['btn-run-council', 'tasksCouncilRun'],
  ];
  for (const [elId, key] of textMap) {
    const el = document.getElementById(elId);
    if (el) el.textContent = t(key);
  }

  const inputEl = document.getElementById('user-input');
  if (inputEl) inputEl.placeholder = t('inputPlaceholder');
  const envSub = document.getElementById('env-modal-sub');
  if (envSub) envSub.textContent = t('envModalSub');
  const cTopic = document.getElementById('council-topic-input');
  if (cTopic) cTopic.placeholder = t('tasksCouncilTopicPlaceholder');

  if (window.BrainUpdateUI && window.BrainUpdateUI.refreshLabels) {
    window.BrainUpdateUI.refreshLabels();
  }
  if (window.BrainCompanion && window.BrainCompanion.syncVoiceButton) {
    window.BrainCompanion.syncVoiceButton();
  }
  if (window.BrainRemoteDesktop && window.BrainRemoteDesktop.refreshLabels) {
    window.BrainRemoteDesktop.refreshLabels();
  }

  const activeProf = typeof currentProfileId !== 'undefined' ? currentProfileId : 'developer';
  updateHeroDescription(activeProf);
}

function isMobileViewport() {
  return window.matchMedia('(max-width: 960px)').matches;
}

function closeMobileDrawer() {
  const shell = document.getElementById('app-shell');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (shell) shell.classList.remove('mobile-drawer-open');
  if (backdrop) backdrop.classList.remove('visible');
}

function toggleSidebar() {
  const shell = document.getElementById('app-shell');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (!shell) return;
  if (isMobileViewport()) {
    const isOpen = shell.classList.toggle('mobile-drawer-open');
    if (backdrop) backdrop.classList.toggle('visible', isOpen);
  } else {
    shell.classList.toggle('sidebar-collapsed');
  }
}

function updateTopbarContext() {
  const profilePill = document.getElementById('topbar-profile-pill');
  const modelPill = document.getElementById('topbar-model-pill');
  const profSel = document.getElementById('profile-select');
  const modSel = document.getElementById('model-select');
  const activeProf = typeof currentProfileId !== 'undefined' ? currentProfileId : 'developer';
  if (profilePill && profSel) {
    profilePill.textContent = profSel.value || activeProf;
  }
  if (modelPill && modSel) {
    modelPill.textContent = modSel.value || 'default';
  }
}

function hideModalSafely(backdrop) {
  if (!backdrop) return;
  if (backdrop.id === 'desktop-modal' && window.BrainRemoteDesktop?.close) {
    window.BrainRemoteDesktop.close();
    return;
  }
  backdrop.style.display = 'none';
}

function getInitialCockpitTheme() {
  try {
    const saved = localStorage.getItem('brain_theme') || localStorage.getItem('brain-site-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {}
  return 'dark';
}

function applyCockpitTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  if (document.body) document.body.classList.toggle('dark-theme', next === 'dark');
  try { localStorage.setItem('brain_theme', next); } catch {}
  const btn = document.getElementById('btn-cockpit-theme');
  if (btn) btn.textContent = next === 'dark' ? '☀️' : '🌙';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', next === 'dark' ? '#0c0c0c' : '#fdfaf4');
}

function initShellUiBindings() {
  applyCockpitTheme(getInitialCockpitTheme());
  const themeBtn = document.getElementById('btn-cockpit-theme');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      applyCockpitTheme(cur === 'dark' ? 'light' : 'dark');
    });
  }
  const langBtn = document.getElementById('btn-lang-toggle');
  if (langBtn) {
    langBtn.addEventListener('click', () => {
      setUiLocale(currentLocale === 'en' ? 'ko' : 'en');
      applyStaticTranslations();
      const tModal = document.getElementById('tasks-modal');
      const eModal = document.getElementById('env-modal');
      const mModal = document.getElementById('harness2-modal');
      const pModal = document.getElementById('profiles-modal');
      if (tModal && tModal.style.display === 'flex' && typeof loadTasksData === 'function') loadTasksData();
      if (eModal && eModal.style.display === 'flex' && typeof loadEnvData === 'function') loadEnvData();
      if (mModal && mModal.style.display === 'flex' && window.BrainMemoryModal?.refreshActiveTab) window.BrainMemoryModal.refreshActiveTab();
      if (pModal && pModal.style.display === 'flex' && window.BrainProfilesModal?.refresh) window.BrainProfilesModal.refresh();
    });
  }

  document.getElementById('btn-sidebar-toggle')?.addEventListener('click', toggleSidebar);
  document.getElementById('btn-sidebar-close')?.addEventListener('click', closeMobileDrawer);
  document.getElementById('sidebar-backdrop')?.addEventListener('click', closeMobileDrawer);
  document.getElementById('btn-topbar-studio')?.addEventListener('click', () => {
    document.getElementById('btn-open-profiles')?.click();
  });
  document.getElementById('btn-topbar-memory')?.addEventListener('click', () => {
    document.getElementById('btn-open-harness2')?.click();
  });

  document.querySelectorAll('.sidebar-nav .nav-item, #btn-open-profiles').forEach((el) => {
    el.addEventListener('click', () => {
      if (isMobileViewport()) closeMobileDrawer();
    });
  });

  document.querySelectorAll('details[data-auto-close] button').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.closest('details[data-auto-close]')?.removeAttribute('open');
    });
  });

  document.addEventListener('click', (e) => {
    document.querySelectorAll('details[data-auto-close][open]').forEach((d) => {
      if (!d.contains(e.target)) d.removeAttribute('open');
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    if (backdrop.id === 'hitl-modal') return;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) hideModalSafely(backdrop);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    document.querySelectorAll('details[data-auto-close][open]').forEach((d) => d.removeAttribute('open'));
    closeMobileDrawer();
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      if (backdrop.id !== 'hitl-modal' && backdrop.style.display === 'flex') {
        hideModalSafely(backdrop);
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', initShellUiBindings);
