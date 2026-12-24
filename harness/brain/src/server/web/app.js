// src/web/app.js — Brain Harness Web Client
'use strict';

// ── Server Remote Access & Auth Token Manager ────────────────────────────────
let serverToken = readBrowserPreference('brain_server_token') || '';
try {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has('token')) {
    serverToken = urlParams.get('token');
    writeBrowserPreference('brain_server_token', serverToken);
    urlParams.delete('token');
    const cleanSearch = urlParams.toString();
    const cleanUrl = window.location.pathname + (cleanSearch ? `?${cleanSearch}` : '') + window.location.hash;
    window.history.replaceState({}, document.title, cleanUrl);
  }
} catch (_) {}

const originalFetch = window.fetch;
let authPromptPromise = null;

window.withServerAuthToken = function (rawUrl) {
  const s = String(rawUrl || '');
  if (!serverToken || !s.startsWith('/v1/') || s.includes('token=')) return s;
  return s + (s.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(serverToken);
};

window.fetch = async function (input, init = {}) {
  const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
  const headers = new Headers(init.headers || (typeof input !== 'string' && input && input.headers ? input.headers : {}));

  // Attach Bearer token for /v1/ API calls if available
  if (url.includes('/v1/') && serverToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${serverToken}`);
  }

  const response = await originalFetch(input, { ...init, headers });

  // Handle 401 Unauthorized with a single-flight prompt guard to prevent parallel prompt storms
  if (response.status === 401 && url.includes('/v1/')) {
    if (!authPromptPromise) {
      authPromptPromise = Promise.resolve().then(() => {
        const inputToken = prompt(t('authPrompt'));
        if (inputToken && inputToken.trim()) {
          serverToken = inputToken.trim();
          writeBrowserPreference('brain_server_token', serverToken);
          return serverToken;
        }
        return null;
      }).finally(() => {
        authPromptPromise = null;
      });
    }
    const updatedToken = await authPromptPromise;
    if (updatedToken) {
      headers.set('Authorization', `Bearer ${updatedToken}`);
      return originalFetch(input, { ...init, headers });
    }
  }

  return response;
};

let currentSessionId = readBrowserPreference('brain_active_session') || 'default-session';
let currentInterrupt = null;
let currentProfileId = 'developer';
// (I18N dictionary, currentLocale, and t() are loaded from ./i18n.js)

// DOM Elements
const chatStream = document.getElementById('chat-stream');
const userInput = document.getElementById('user-input');
const btnSend = document.getElementById('btn-send');
const btnReset = document.getElementById('btn-reset');
const profileSelect = document.getElementById('profile-select');
const modelSelect = document.getElementById('model-select');
const profileDesc = document.getElementById('profile-description');
const typingIndicator = document.getElementById('typing-indicator');
const statusMessage = document.getElementById('status-message');
const hitlModal = document.getElementById('hitl-modal');
const hitlToolName = document.getElementById('hitl-tool-name');
const hitlTargetVal = document.getElementById('hitl-target-val');
const hitlRiskDesc = document.getElementById('hitl-risk-desc');
const hitlFeedback = document.getElementById('hitl-feedback');
const btnHitlApprove = document.getElementById('btn-hitl-approve');
const btnHitlOnce = document.getElementById('btn-hitl-once');
const btnHitlSession = document.getElementById('btn-hitl-session');
const btnHitlReject = document.getElementById('btn-hitl-reject');
const btnLangToggle = document.getElementById('btn-lang-toggle');

// Language toggle handler
function setNavBtnLabel(btnEl, text) {
  if (!btnEl) return;
  const lbl = btnEl.querySelector('.nav-label');
  if (lbl) lbl.textContent = text;
  else btnEl.textContent = text;
}

function applyStaticTranslations() {
  syncDocumentLocale();
  for (const [dataset, attr] of [['title', 'title'], ['aria', 'aria-label'], ['placeholder', 'placeholder']]) {
    document.querySelectorAll('[data-i18n-' + dataset + ']').forEach(el => {
      const key = el.getAttribute('data-i18n-' + dataset);
      if (key) el.setAttribute(attr, t(key));
    });
  }
  const totalLabel = document.getElementById('session-tokens-label');
  if (totalLabel) totalLabel.textContent = t('tokenCount', { count: totalSessionTokens.toLocaleString(currentLocale) });
  if (btnLangToggle) btnLangToggle.textContent = t('langToggle');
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

  const warnTitle = document.getElementById('onboarding-warn-title');
  if (warnTitle) warnTitle.textContent = t('onboardingWarnTitle');
  const warnDesc = document.getElementById('onboarding-warn-desc');
  if (warnDesc) warnDesc.textContent = t('onboardingWarnDesc');
  const btnOnb = document.getElementById('btn-onboarding-start');
  if (btnOnb) btnOnb.textContent = t('btnOnboardingStart');

  if (userInput) userInput.placeholder = t('inputPlaceholder');

  // HITL Modal
  const hitlTitle = document.getElementById('hitl-modal-title');
  if (hitlTitle) hitlTitle.textContent = t('hitlTitle');
  const hitlSub = document.getElementById('hitl-modal-sub');
  if (hitlSub) hitlSub.textContent = t('hitlSub');
  const hitlRejectTxt = document.getElementById('btn-hitl-reject-text');
  if (hitlRejectTxt) hitlRejectTxt.textContent = t('hitlBtnReject');
  const hitlOnceTxt = document.getElementById('btn-hitl-once-text');
  if (hitlOnceTxt) hitlOnceTxt.textContent = t('hitlBtnOnce');
  const hitlSessionTxt = document.getElementById('btn-hitl-session-text');
  if (hitlSessionTxt) hitlSessionTxt.textContent = t('hitlBtnSession');
  const hitlApproveTxt = document.getElementById('btn-hitl-approve-text');
  if (hitlApproveTxt) hitlApproveTxt.textContent = t('hitlBtnApprove');

  // Tasks modal
  const tasksTitle = document.getElementById('tasks-modal-title');
  if (tasksTitle) tasksTitle.textContent = t('tasksModalTitle');
  const tasksSub = document.getElementById('tasks-modal-sub');
  if (tasksSub) tasksSub.textContent = t('tasksModalSub');
  const tasksQTitle = document.getElementById('tasks-queue-title');
  if (tasksQTitle) tasksQTitle.textContent = t('tasksTitleQueue');
  const btnClearT = document.getElementById('btn-clear-tasks');
  if (btnClearT) btnClearT.textContent = t('tasksBtnClear');
  const tasksBTitle = document.getElementById('tasks-briefings-title');
  if (tasksBTitle) tasksBTitle.textContent = t('tasksTitleBriefings');
  const btnEnq = document.getElementById('btn-enqueue-task');
  if (btnEnq) btnEnq.textContent = t('tasksBtnEnqueue');

  // Harness² modal
  const h2Title = document.getElementById('harness2-modal-title');
  if (h2Title) h2Title.textContent = t('harness2ModalTitle');
  const h2Sub = document.getElementById('harness2-modal-sub');
  if (h2Sub) h2Sub.textContent = t('harness2ModalSub');
  const h2DomTitle = document.getElementById('harness2-domains-title');
  if (h2DomTitle) h2DomTitle.textContent = t('harness2TitleDomains');

  // Env modal
  const envTitle = document.getElementById('env-modal-title');
  if (envTitle) envTitle.textContent = t('envModalTitle');
  const envSub = document.getElementById('env-modal-sub');
  if (envSub) envSub.innerHTML = t('envModalSub');
  const envLblPath = document.getElementById('env-lbl-path');
  if (envLblPath) envLblPath.textContent = t('envLblPath');
  const envCustomTitle = document.getElementById('env-custom-title');
  if (envCustomTitle) envCustomTitle.textContent = t('envCustomTitle');
  const btnAddCustom = document.getElementById('btn-add-custom-env');
  if (btnAddCustom) btnAddCustom.textContent = t('envCustomBtnAdd');
  const btnInitEnv = document.getElementById('btn-init-env-template');
  if (btnInitEnv) btnInitEnv.textContent = t('envBtnResetTemplate');
  const btnSaveEnvEl = document.getElementById('btn-save-env');
  if (btnSaveEnvEl) btnSaveEnvEl.textContent = t('envBtnSave');

  const wtLbl = document.getElementById('tasks-worktree-label');
  if (wtLbl) wtLbl.textContent = t('tasksWorktreeLabel');
  const wtTitle = document.getElementById('tasks-worktrees-title');
  if (wtTitle) wtTitle.textContent = t('tasksWorktreesTitle');
  const polTitle = document.getElementById('mem-policy-title');
  if (polTitle) polTitle.textContent = t('memPolicyTitle');
  const polSave = document.getElementById('btn-mem-policy-save');
  if (polSave) polSave.textContent = t('memPolicySave');
  const polProbe = document.getElementById('btn-mem-policy-probe');
  if (polProbe) polProbe.textContent = t('memPolicyProbe');
  const tlTitle = document.getElementById('mem-timeline-title');
  if (tlTitle) tlTitle.textContent = t('memTimelineTitle');
  const ingTitle = document.getElementById('mem-ingest-title');
  if (ingTitle) ingTitle.textContent = t('memIngestTitle');
  const ingBtn = document.getElementById('btn-mem-ingest-run');
  if (ingBtn) ingBtn.textContent = t('memIngestBtn');
  const inboxBtn = document.getElementById('btn-mem-inbox-scan');
  if (inboxBtn) inboxBtn.textContent = t('memInboxScanBtn');
  const updTitle = document.getElementById('upd-panel-title');
  if (updTitle) updTitle.textContent = t('updPanelTitle');
  const updCheckBtn = document.getElementById('btn-upd-check');
  if (updCheckBtn) updCheckBtn.textContent = t('updCheckBtn');
  const updSyncBtn = document.getElementById('btn-upd-sync');
  if (updSyncBtn) updSyncBtn.textContent = t('updSyncBtn');
  const updApplyBtn = document.getElementById('btn-upd-apply');
  if (updApplyBtn) updApplyBtn.textContent = t('updApplyBtn');
  const updSyncLbl = document.getElementById('upd-opt-sync-label');
  if (updSyncLbl) updSyncLbl.textContent = t('updOptSync');
  const updStashLbl = document.getElementById('upd-opt-stash-label');
  if (updStashLbl) updStashLbl.textContent = t('updOptStash');
  const updBannerBtn = document.getElementById('btn-update-banner-open');
  if (updBannerBtn) updBannerBtn.textContent = t('updBannerBtn');
  if (window.BrainUpdateUI && window.BrainUpdateUI.refreshLabels) {
    window.BrainUpdateUI.refreshLabels();
  }
  if (window.BrainCompanion && window.BrainCompanion.syncVoiceButton) {
    window.BrainCompanion.syncVoiceButton();
  }
  if (window.BrainRemoteDesktop && window.BrainRemoteDesktop.refreshLabels) {
    window.BrainRemoteDesktop.refreshLabels();
  }
  const cTitle = document.getElementById('tasks-council-title');
  if (cTitle) cTitle.textContent = t('tasksCouncilTitle');
  const cBtn = document.getElementById('btn-run-council');
  if (cBtn) cBtn.textContent = t('tasksCouncilRun');
  const cTopic = document.getElementById('council-topic-input');
  if (cTopic) cTopic.placeholder = t('tasksCouncilTopicPlaceholder');

  updateHeroDescription(currentProfileId);
}

if (btnLangToggle) {
  btnLangToggle.addEventListener('click', () => {
    setUiLocale(currentLocale === 'en' ? 'ko' : 'en');
    applyStaticTranslations();
    // Refresh modals if visible
    if (tasksModal && tasksModal.style.display === 'flex') loadTasksData();
    if (envModal && envModal.style.display === 'flex') loadEnvData();
  });
}

// ── Responsive Sidebar Drawer, Topbar Context Sync & Modal Dismissal ─────────
const appShell = document.getElementById('app-shell');
const sidebarBackdrop = document.getElementById('sidebar-backdrop');
const btnSidebarToggle = document.getElementById('btn-sidebar-toggle');
const btnSidebarClose = document.getElementById('btn-sidebar-close');
const btnTopbarStudio = document.getElementById('btn-topbar-studio');
const btnTopbarMemory = document.getElementById('btn-topbar-memory');
const topbarProfilePill = document.getElementById('topbar-profile-pill');
const topbarModelPill = document.getElementById('topbar-model-pill');

function isMobileViewport() {
  return window.matchMedia('(max-width: 960px)').matches;
}

function closeMobileDrawer() {
  if (appShell) appShell.classList.remove('mobile-drawer-open');
  if (sidebarBackdrop) sidebarBackdrop.classList.remove('visible');
}

function toggleSidebar() {
  if (!appShell) return;
  if (isMobileViewport()) {
    const isOpen = appShell.classList.toggle('mobile-drawer-open');
    if (sidebarBackdrop) sidebarBackdrop.classList.toggle('visible', isOpen);
  } else {
    appShell.classList.toggle('sidebar-collapsed');
  }
}

function updateTopbarContext() {
  if (topbarProfilePill && profileSelect) {
    topbarProfilePill.textContent = profileSelect.value || currentProfileId || 'developer';
  }
  if (topbarModelPill && modelSelect) {
    topbarModelPill.textContent = modelSelect.value || 'default';
  }
}

if (btnSidebarToggle) btnSidebarToggle.addEventListener('click', toggleSidebar);
if (btnSidebarClose) btnSidebarClose.addEventListener('click', closeMobileDrawer);
if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', closeMobileDrawer);
if (btnTopbarStudio) {
  btnTopbarStudio.addEventListener('click', () => {
    document.getElementById('btn-open-profiles')?.click();
  });
}
if (btnTopbarMemory) {
  btnTopbarMemory.addEventListener('click', () => {
    document.getElementById('btn-open-harness2')?.click();
  });
}

// Auto-close mobile drawer when opening any sidebar module
document.querySelectorAll('.sidebar-nav .nav-item, #btn-open-profiles').forEach((el) => {
  el.addEventListener('click', () => {
    if (isMobileViewport()) closeMobileDrawer();
  });
});

// Close non-HITL modals on backdrop click or Escape key
function hideModalSafely(backdrop) {
  if (!backdrop) return;
  if (backdrop.id === 'desktop-modal' && window.BrainRemoteDesktop?.close) {
    window.BrainRemoteDesktop.close();
    return;
  }
  backdrop.style.display = 'none';
}

document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
  if (backdrop.id === 'hitl-modal') return;
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) hideModalSafely(backdrop);
  });
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  closeMobileDrawer();
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    if (backdrop.id !== 'hitl-modal' && backdrop.style.display === 'flex') {
      hideModalSafely(backdrop);
    }
  });
});

// Dynamic initialization
async function initDashboard() {
  applyStaticTranslations();
  try {
    const res = await fetch('/v1/health');
    const data = await res.json();
    if (adoptDefaultUiLocale(data.locale)) applyStaticTranslations();

    if (Array.isArray(data.models) && modelSelect) {
      modelSelect.innerHTML = data.models.map(m =>
        `<option value="${escapeHtml(m)}" ${m === data.activeModel ? 'selected' : ''}>${escapeHtml(m)}</option>`
      ).join('');
    }

    if (Array.isArray(data.profiles) && profileSelect) {
      const activeProf = data.activeProfile || 'developer';
      currentProfileId = activeProf;
      profileSelect.innerHTML = data.profiles.map(p =>
        `<option value="${escapeHtml(p)}" ${p === activeProf ? 'selected' : ''}>${escapeHtml(p)}</option>`
      ).join('');
      updateHeroDescription(activeProf);
    }

    updateTopbarContext();
    updateOnboardingBannerState(!!data.needsOnboarding);

    const appVerEl = document.getElementById('app-version-label');
    if (appVerEl && data.version) appVerEl.textContent = `v${data.version}`;
    if (window.BrainUpdateUI && window.BrainUpdateUI.loadUpdateStatus) {
      window.BrainUpdateUI.loadUpdateStatus(false);
    }

    // Preload profile avatars cleanly
    try {
      const profRes = await fetch('/v1/profiles');
      if (profRes.ok) {
        const profData = await profRes.json();
        window._brainProfileAvatars = window._brainProfileAvatars || {};
        for (const p of (profData.profiles || [])) {
          if (p.profileId && p.character?.avatar) {
            window._brainProfileAvatars[p.profileId] = p.character.avatar;
          }
        }
      }
    } catch (_) {}

    // Restore session conversation history on page load
    await loadSessionIntoChat(currentSessionId);
    if (window.BrainStore) {
      window.BrainStore.connectEvents();
      window.BrainStore.refreshSessions();
    }
  } catch (err) {
    console.warn('Dashboard init error:', err);
  }
}

async function loadSessionIntoChat(sessionId) {
  const nextId = String(sessionId || 'default-session').trim() || 'default-session';
  window.BrainCompanion?.resetForSession?.();
  currentSessionId = nextId;
  writeBrowserPreference('brain_active_session', nextId);
  const sessLabel = document.getElementById('session-id-label');
  if (sessLabel) sessLabel.textContent = nextId;
  if (window.BrainStore) {
    window.BrainStore.setState('currentSessionId', nextId);
  }

  const welcomeCard = document.getElementById('welcome-card');
  if (chatStream) {
    Array.from(chatStream.children).forEach((child) => {
      if (child !== welcomeCard) child.remove();
    });
    if (welcomeCard) welcomeCard.style.display = '';
  }
  totalSessionTokens = 0;
  const tokenLabel = document.getElementById('session-tokens-label');
  if (tokenLabel) tokenLabel.textContent = t('tokenCount', { count: '0' });
  if (window.BrainStore) window.BrainStore.setState('currentTokens', 0);

  try {
    const sessRes = await fetch(`/v1/sessions/${encodeURIComponent(nextId)}`);
    if (!sessRes.ok) return;
    const sessData = await sessRes.json();
    if (sessData.profileId) {
      currentProfileId = sessData.profileId;
      if (profileSelect) profileSelect.value = sessData.profileId;
      updateHeroDescription(sessData.profileId);
    }
    if (sessData.activeModel && modelSelect) {
      const hasOpt = Array.from(modelSelect.options).some((o) => o.value === sessData.activeModel);
      if (hasOpt) modelSelect.value = sessData.activeModel;
    }
    updateTopbarContext();
    if (sessData.companionState && window.BrainCompanion?.updateFromState) {
      window.BrainCompanion.updateFromState(sessData.companionState);
    }
    if (window.BrainStore) {
      window.BrainStore.setState('currentLedger', sessData.ledger || null);
    }
    if (Array.isArray(sessData.history) && sessData.history.length > 0 && chatStream) {
      for (const turn of sessData.history) {
        if (turn.input) appendUserMessage(turn.input);
        if (turn.output) appendAgentResponse(turn.output);
      }
    }
    if (sessData.interrupted && sessData.interrupted.interruptId) {
      triggerHitlModal(sessData.interrupted);
    }
  } catch (_) {}
}
document.addEventListener('DOMContentLoaded', initDashboard);

if (modelSelect) {
  modelSelect.addEventListener('change', async (e) => {
    const targetModel = e.target.value;
    try {
      showStatus(t('statusSwitchingModel', { model: targetModel }));
      const res = await fetch('/v1/models/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId: targetModel, sessionId: currentSessionId }),
      });
      const data = await res.json();
      hideStatus();
      if (data.success) {
        updateTopbarContext();
        appendSystemMessage(t('statusModelUpdated', { model: targetModel }));
      }
    } catch (err) {
      hideStatus();
      appendSystemMessage(t('statusModelFailed', { err: err.message }));
    }
  });
}

// Auto resize textarea
userInput.addEventListener('input', () => {
  userInput.style.height = 'auto';
  userInput.style.height = Math.min(userInput.scrollHeight, 180) + 'px';
});

// Profile Switcher Event
profileSelect.addEventListener('change', async (e) => {
  const newProfile = e.target.value;
  currentProfileId = newProfile;
  try {
    showStatus(t('statusSwitchingProfile', { profile: newProfile }));
    const res = await fetch(`/v1/sessions/${currentSessionId}/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId: newProfile }),
    });
    const data = await res.json();
    hideStatus();
    if (data.success) {
      updateTopbarContext();
      appendSystemMessage(t('statusProfileUpdated', { profile: newProfile, name: data.session?.profile?.name || newProfile }));
      updateHeroDescription(newProfile);
      if (data.companionState && window.BrainCompanion?.updateFromState) {
        window.BrainCompanion.updateFromState(data.companionState);
      }
    }
  } catch (err) {
    hideStatus();
    appendSystemMessage(t('statusProfileFailed', { err: err.message }));
  }
});

// Quick tags click handler
document.querySelectorAll('.tag-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    const prompt = pill.getAttribute('data-prompt');
    if (prompt) {
      userInput.value = prompt;
      sendMessage();
    }
  });
});

// Reset Chat
let totalSessionTokens = 0;

btnReset.addEventListener('click', async () => {
  if (!confirm(t('resetConfirm'))) return;
  try {
    await fetch(`/v1/sessions/${currentSessionId}/reset`, { method: 'POST' });
    const welcomeCard = document.getElementById('welcome-card');
    Array.from(chatStream.children).forEach((child) => {
      if (child !== welcomeCard) child.remove();
    });
    if (welcomeCard) welcomeCard.style.display = '';
    totalSessionTokens = 0;
    const tokenLabel = document.getElementById('session-tokens-label');
    if (tokenLabel) tokenLabel.textContent = t('tokenCount', { count: '0' });
    appendSystemMessage(t('resetDone'));
    if (isMobileViewport()) closeMobileDrawer();
  } catch (err) {
    alert(t('resetFailed') + err.message);
  }
});

// Send message on Enter (Shift+Enter for newline)
userInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

btnSend.addEventListener('click', sendMessage);

let isSendingMessage = false;
const pendingMessageQueue = [];
let pendingChatImages = [];
const MAX_CHAT_IMAGES = 4;
const MAX_CHAT_IMAGE_BYTES = 6 * 1024 * 1024;

const btnAttachImage = document.getElementById('btn-attach-image');
const chatImageInput = document.getElementById('chat-image-input');
const chatImagePreview = document.getElementById('chat-image-preview');
const promptDockEl = document.getElementById('prompt-dock');

function renderChatImagePreview() {
  if (!chatImagePreview) return;
  if (!pendingChatImages.length) {
    chatImagePreview.style.display = 'none';
    chatImagePreview.innerHTML = '';
    return;
  }
  chatImagePreview.style.display = 'flex';
  chatImagePreview.innerHTML = pendingChatImages
    .map(
      (img, idx) => `
      <div class="chat-image-chip">
        <img src="${img.dataUrl}" alt="${escapeHtml(img.label || 'image')}">
        <span>${escapeHtml((img.label || 'image').slice(0, 18))}</span>
        <button type="button" class="chat-image-remove" data-img-idx="${idx}" aria-label="Remove image">×</button>
      </div>`
    )
    .join('');

  chatImagePreview.querySelectorAll('.chat-image-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.getAttribute('data-img-idx') || '-1', 10);
      if (idx >= 0 && idx < pendingChatImages.length) {
        pendingChatImages.splice(idx, 1);
        renderChatImagePreview();
      }
    });
  });
}

function enqueueChatImageFiles(fileList) {
  if (!fileList || !fileList.length) return;
  for (const file of Array.from(fileList)) {
    if (pendingChatImages.length >= MAX_CHAT_IMAGES) {
      appendSystemMessage(`⚠️ Maximum ${MAX_CHAT_IMAGES} images per message.`);
      break;
    }
    if (!String(file.type || '').startsWith('image/')) continue;
    if (file.size > MAX_CHAT_IMAGE_BYTES) {
      appendSystemMessage(`⚠️ Image '${file.name || 'clipboard'}' exceeds 6MB limit.`);
      continue;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl.startsWith('data:image/')) return;
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : '';
      if (!base64 || pendingChatImages.length >= MAX_CHAT_IMAGES) return;
      pendingChatImages.push({
        mimeType: file.type || 'image/png',
        base64,
        dataUrl,
        label: file.name || `image_${pendingChatImages.length + 1}.png`,
      });
      renderChatImagePreview();
    };
    reader.readAsDataURL(file);
  }
}

if (btnAttachImage && chatImageInput) {
  btnAttachImage.addEventListener('click', () => chatImageInput.click());
  chatImageInput.addEventListener('change', () => {
    enqueueChatImageFiles(chatImageInput.files);
    chatImageInput.value = '';
  });
}

if (userInput) {
  userInput.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items ? Array.from(e.clipboardData.items) : [];
    const imageFiles = items
      .filter((it) => it.kind === 'file' && String(it.type || '').startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (imageFiles.length > 0) {
      enqueueChatImageFiles(imageFiles);
    }
  });
}

if (promptDockEl) {
  promptDockEl.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  promptDockEl.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length) {
      const hasImages = Array.from(e.dataTransfer.files).some((f) => String(f.type || '').startsWith('image/'));
      if (hasImages) {
        e.preventDefault();
        enqueueChatImageFiles(e.dataTransfer.files);
      }
    }
  });
}

async function sendMessage() {
  const text = userInput.value.trim();
  const attachedImages = pendingChatImages.map((img) => ({
    mimeType: img.mimeType,
    base64: img.base64,
    dataUrl: img.dataUrl,
    label: img.label,
  }));
  if (!text && attachedImages.length === 0) return;

  userInput.value = '';
  userInput.style.height = 'auto';
  pendingChatImages = [];
  renderChatImagePreview();

  const displayLabel = text || '[Attached image(s)]';
  appendUserMessage(text, attachedImages);
  window.BrainStore?.pushTraceStep({ kind: 'USER', label: displayLabel.slice(0, 120), status: 'info' });
  pendingMessageQueue.push({ text, images: attachedImages });
  if (isSendingMessage) {
    showStatus(t('queueCount', { message: t('statusReasoning'), count: pendingMessageQueue.length }));
    return;
  }

  isSendingMessage = true;
  if (btnSend) btnSend.disabled = true;
  try {
    while (pendingMessageQueue.length > 0) {
      const nextItem = pendingMessageQueue.shift();
      const nextText = typeof nextItem === 'string' ? nextItem : nextItem.text;
      const nextImages = typeof nextItem === 'string' ? [] : (nextItem.images || []).map((img) => ({
        mimeType: img.mimeType,
        base64: img.base64,
        label: img.label,
      }));
      showStatus(
        pendingMessageQueue.length > 0
          ? t('queueCount', { message: t('statusReasoning'), count: pendingMessageQueue.length })
          : t('statusReasoning')
      );

      const replySessionId = currentSessionId;
      try {
        const response = await fetch(`/v1/sessions/${currentSessionId}/chat/stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: nextText,
            locale: currentLocale,
            ...(nextImages.length > 0 ? { images: nextImages } : {}),
          }),
        });

        let data = null;
        const contentType = String(response.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('text/event-stream') && response.body) {
          const reader = response.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let sseBuf = '';
          let doneData = null;
          let streamErr = null;

          const consumeBlock = (block) => {
            const lines = block.split(/\r?\n/);
            let evtName = 'message';
            const dataLines = [];
            for (const line of lines) {
              if (line.startsWith('event:')) evtName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (!dataLines.length) return;
            try {
              const payload = JSON.parse(dataLines.join('\n'));
              if (evtName === 'progress' && payload && payload.message) {
                showStatus(String(payload.message));
                window.BrainStore?.pushTraceStep({
                  kind: payload.stage || 'STEP',
                  label: String(payload.message),
                  detail: payload.tool ? `${payload.tool}` : '',
                  status: 'progress',
                });
              } else if (evtName === 'done') {
                doneData = payload;
              } else if (evtName === 'error') {
                streamErr = new Error(payload?.error || t('streamError'));
              }
            } catch {}
          };

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            sseBuf += decoder.decode(value, { stream: true });
            const blocks = sseBuf.split(/\r?\n\r?\n/);
            sseBuf = blocks.pop() || '';
            for (const b of blocks) consumeBlock(b);
          }
          if (sseBuf.trim()) consumeBlock(sseBuf);
          if (streamErr) throw streamErr;
          data = doneData || {};
        } else {
          data = await response.json();
          if (!response.ok || (data && data.error && !data.output)) {
            throw new Error(data?.error || `Request failed (HTTP ${response.status})`);
          }
        }

        if (data.stats && data.stats.tokens) {
          totalSessionTokens += data.stats.tokens;
          const tokenLabel = document.getElementById('session-tokens-label');
          if (tokenLabel) tokenLabel.textContent = t('tokenCount', { count: totalSessionTokens.toLocaleString(currentLocale) });
          window.BrainStore?.setState('currentTokens', totalSessionTokens);
        }

        if (data.interrupted) {
          window.BrainStore?.pushTraceStep({ kind: 'HITL', label: 'Awaiting human approval', status: 'warn' });
          triggerHitlModal(data.interruptPayload);
          appendAgentResponse(data.output, { isInterrupted: true, stats: data.stats });
          break;
        } else {
          window.BrainStore?.pushTraceStep({
            kind: 'DONE',
            label: 'Turn completed',
            detail: data.stats?.tokens ? `${data.stats.tokens} tokens` : '',
            status: 'ok',
          });
          appendAgentResponse(data.output, { stats: data.stats, attachments: data.attachments });
          if (window.BrainStore) {
            window.BrainStore.refreshSessions();
            if (window.BrainStore.getState().inspectorOpen) {
              fetch(`/v1/sessions/${encodeURIComponent(currentSessionId)}`)
                .then((r) => (r.ok ? r.json() : null))
                .then((s) => { if (s?.ledger) window.BrainStore.setState('currentLedger', s.ledger); })
                .catch(() => {});
            }
          }
          if (data.companionState && window.BrainCompanion?.updateFromState) {
            window.BrainCompanion.updateFromState(data.companionState);
          }
          if (!data.error && window.BrainCompanion?.speakResponse) {
            window.BrainCompanion.speakResponse(data.output, replySessionId);
          }
        }
      } catch (err) {
        appendSystemMessage(`❌ Error: ${err.message}`);
      }
    }
  } finally {
    hideStatus();
    isSendingMessage = false;
    if (btnSend) btnSend.disabled = false;
  }
}

// HITL Modal Handling
function triggerHitlModal(payload) {
  currentInterrupt = payload;
  hitlToolName.textContent = `${payload.toolCall?.skill}.${payload.toolCall?.skillName}`;
  const target = payload.securityAssessment?.targetPath || payload.securityAssessment?.command || 'N/A';
  hitlTargetVal.textContent = target;
  hitlRiskDesc.textContent = payload.securityAssessment?.potentialRisk || 'Critical Action requiring authorization';
  hitlFeedback.value = '';
  hitlModal.style.display = 'flex';
}

btnHitlApprove.addEventListener('click', () => handleHitlDecision(true, 'always'));
if (btnHitlOnce) btnHitlOnce.addEventListener('click', () => handleHitlDecision(true, 'once'));
if (btnHitlSession) btnHitlSession.addEventListener('click', () => handleHitlDecision(true, 'session'));
btnHitlReject.addEventListener('click', () => handleHitlDecision(false));

async function handleHitlDecision(approved, scope) {
  if (!currentInterrupt) return;
  hitlModal.style.display = 'none';

  const interruptId = currentInterrupt.interruptId;
  const replySessionId = currentSessionId;
  currentInterrupt = null;
  const feedback = hitlFeedback.value.trim();
  showStatus(approved ? t('hitlResumeApproved') : t('hitlResumeRejected'));

  try {
    const res = await fetch(`/v1/sessions/${currentSessionId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        interruptId,
        locale: currentLocale,
        approved,
        scope: approved ? (scope || 'always') : undefined,
        feedback: feedback || (approved ? t('hitlApprovedNote') : t('hitlRejectedNote')),
      }),
    });

    const data = await res.json();
    hideStatus();
    if (!res.ok || (data && data.error && !data.output)) {
      throw new Error(data?.error || t('resumeHttpError', { status: res.status }));
    }

    if (data.stats && data.stats.tokens) {
      totalSessionTokens += data.stats.tokens;
      const tokenLabel = document.getElementById('session-tokens-label');
      if (tokenLabel) tokenLabel.textContent = t('tokenCount', { count: totalSessionTokens.toLocaleString(currentLocale) });
    }

    if (data.interrupted) {
      triggerHitlModal(data.interruptPayload);
      appendAgentResponse(data.output, { isInterrupted: true, stats: data.stats });
    } else {
      appendAgentResponse(data.output, { stats: data.stats });
      if (data.companionState && window.BrainCompanion?.updateFromState) {
        window.BrainCompanion.updateFromState(data.companionState);
      }
      if (!data.error && window.BrainCompanion?.speakResponse) {
        window.BrainCompanion.speakResponse(data.output, replySessionId);
      }
    }
  } catch (err) {
    hideStatus();
    appendSystemMessage(`❌ Resume error: ${err.message}`);
  }
}

// UI Append Helpers
function hideWelcomeCard() {
  const welcomeCard = document.getElementById('welcome-card');
  if (welcomeCard) welcomeCard.style.display = 'none';
}

function appendUserMessage(text, images = []) {
  hideWelcomeCard();
  const row = document.createElement('div');
  row.className = 'message-row message-row-user';
  const imgHtml =
    Array.isArray(images) && images.length > 0
      ? `<div class="message-attachments">${images
          .filter((img) => img && (img.dataUrl || img.base64))
          .map((img) => {
            const src = img.dataUrl || `data:${escapeHtml(img.mimeType || 'image/png')};base64,${img.base64}`;
            return `<img src="${src}" alt="${escapeHtml(img.label || 'image')}">`;
          })
          .join('')}</div>`
      : '';
  const textHtml = text ? `<div>${escapeHtml(text)}</div>` : '';
  row.innerHTML = `
    <div class="message-content">
      <div class="message-bubble user-bubble">${imgHtml}${textHtml}</div>
    </div>
  `;
  chatStream.appendChild(row);
  scrollToBottom();
}

function appendAgentResponse(rawText, options = {}) {
  hideWelcomeCard();
  const row = document.createElement('div');
  row.className = 'message-row message-row-agent';

  const rawAvatarUrl = !options.isInterrupted ? window.BrainCompanion?.getAvatarUrl?.(currentProfileId) : null;
  const avatarUrl = rawAvatarUrl ? (window.withServerAuthToken ? window.withServerAuthToken(rawAvatarUrl) : rawAvatarUrl) : null;
  const avatarHtml = avatarUrl
    ? `<img src="${escapeHtml(avatarUrl)}" alt="Avatar" class="avatar-img">`
    : (options.isInterrupted ? '⏸️' : '🧠');

  let stats = options.stats || {};
  let bodyText = rawText || '';

  const footerMatch = bodyText.match(/\n\n---\nAPI Calls: (\d+) \| Tokens: (\d+)(?: \([^)]+\))?/);
  if (footerMatch) {
    bodyText = bodyText.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: [^\n]+$/, '').trim();
    if (!stats.tokens && footerMatch[2]) {
      stats = {
        apiCalls: parseInt(footerMatch[1], 10),
        tokens: parseInt(footerMatch[2], 10),
      };
    }
  }

  const content = renderFormattedAgentXml(bodyText);

  let attachmentsHtml = '';
  if (Array.isArray(options.attachments) && options.attachments.length > 0) {
    const photos = options.attachments.filter((a) => a && a.type === 'photo' && a.base64);
    if (photos.length > 0) {
      attachmentsHtml = `<div class="message-attachments">${photos
        .map((a) => {
          const mime = escapeHtml(a.mimeType || 'image/png');
          const cap = escapeHtml(a.caption || a.filename || 'Generated Image');
          return `<img src="data:${mime};base64,${a.base64}" alt="${cap}" title="${cap}">`;
        })
        .join('')}</div>`;
    }
  }

  let metaHtml = '';
  if (stats && (stats.tokens || stats.apiCalls)) {
    const tokensFormatted = (stats.tokens || 0).toLocaleString();
    const promptFormatted = (stats.promptTokens || 0).toLocaleString();
    const compFormatted = (stats.completionTokens || 0).toLocaleString();
    metaHtml = `
      <div class="message-meta">
        <span class="meta-tag">${t('apiCallsTag', { count: stats.apiCalls || 1 })}</span>
        <span class="meta-tag">${t('tokensTag', { total: tokensFormatted, prompt: promptFormatted, completion: compFormatted })}</span>
      </div>
    `;
  }

  row.innerHTML = `
    <div class="avatar avatar-agent">${avatarHtml}</div>
    <div class="message-content">
      <div class="message-bubble agent-bubble">
        ${content}
        ${attachmentsHtml}
        ${metaHtml}
      </div>
    </div>
  `;
  chatStream.appendChild(row);
  bindCodeCopyButtons(row);
  scrollToBottom();
}

function bindCodeCopyButtons(container) {
  container.querySelectorAll('.btn-copy-code').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const codeEl = btn.closest('.code-block-wrap')?.querySelector('pre code');
      if (!codeEl) return;
      try {
        await navigator.clipboard.writeText(codeEl.textContent || '');
        const prev = btn.textContent;
        btn.textContent = t('copied');
        setTimeout(() => { btn.textContent = prev; }, 1400);
      } catch (_) {}
    });
  });
}

function appendSystemMessage(text) {
  const row = document.createElement('div');
  row.className = 'message-row message-row-system';
  row.innerHTML = `<div class="system-pill-msg">${escapeHtml(text)}</div>`;
  chatStream.appendChild(row);
  scrollToBottom();
}

function renderSafeMarkdown(rawText) {
  const codeBlocks = [];
  let text = String(rawText || '');

  // 1. Extract fenced code blocks before escaping
  text = text.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    const safeLang = escapeHtml((lang || 'code').trim());
    const safeCode = escapeHtml(code.replace(/\n$/, ''));
    codeBlocks.push(
      `<div class="code-block-wrap"><div class="code-block-header"><span>${safeLang}</span><button type="button" class="btn-copy-code">Copy</button></div><pre><code>${safeCode}</code></pre></div>`
    );
    return `\n__BRAIN_CODE_BLOCK_${idx}__\n`;
  });

  // 2. Escape remaining HTML safely
  let escaped = escapeHtml(text);

  // 3. Inline code
  escaped = escaped.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
  // 4. Bold & Italic
  escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  escaped = escaped.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  // 5. Safe https/http links
  escaped = escaped.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  // 6. Block-level lines (headings, blockquotes, lists, paragraphs)
  const lines = escaped.split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      closeLists();
      continue;
    }
    if (/^__BRAIN_(?:CODE|XML)_BLOCK_\d+__$/.test(trimmed)) {
      closeLists();
      out.push(trimmed);
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeLists();
      const lvl = hMatch[1].length;
      out.push(`<h${lvl}>${hMatch[2]}</h${lvl}>`);
      continue;
    }
    if (trimmed.startsWith('&gt; ')) {
      closeLists();
      out.push(`<blockquote>${trimmed.slice(5)}</blockquote>`);
      continue;
    }
    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push(`<li>${ulMatch[1]}</li>`);
      continue;
    }
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push(`<li>${olMatch[1]}</li>`);
      continue;
    }
    closeLists();
    out.push(`<p>${trimmed}</p>`);
  }
  closeLists();

  let html = out.join('\n');
  codeBlocks.forEach((blockHtml, idx) => {
    html = html.replace(`__BRAIN_CODE_BLOCK_${idx}__`, () => blockHtml);
  });
  return html;
}

function renderFormattedAgentXml(text) {
  if (!text) return '';

  const preservedBlocks = [];
  const stashBlock = (renderedHtml) => {
    const token = `__BRAIN_XML_BLOCK_${preservedBlocks.length}__`;
    preservedBlocks.push(renderedHtml);
    return `\n${token}\n`;
  };

  let sanitized = String(text);

  // Extract & safely render thinking blocks
  sanitized = sanitized.replace(/<thinking>([\s\S]*?)<\/thinking>/gi, (m, body) => {
    return stashBlock(`
      <div class="thinking-accordion">
        <div class="thinking-header" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none'">
          <span>${escapeHtml(t('thinkingHeader'))}</span>
        </div>
        <div class="thinking-body" style="display: none;">${escapeHtml(body.trim())}</div>
      </div>
    `);
  });

  // Extract & safely render tool calls
  sanitized = sanitized.replace(/<tool_call\b([^>]*)>([\s\S]*?)<\/tool_call>/gi, (m, attrs, body) => {
    return stashBlock(`<div class="tool-card"><div class="tool-title">${escapeHtml(t('toolCallTitle'))}</div><code>${escapeHtml(body.trim())}</code></div>`);
  });

  // Strip known internal XML wrapper tags while safely formatting markdown
  sanitized = sanitized.replace(/<\/?(?:final_response|response|message|tool_result|observation)\b[^>]*>/gi, '');
  let html = renderSafeMarkdown(sanitized.trim());

  preservedBlocks.forEach((blockHtml, idx) => {
    html = html.replace(`__BRAIN_XML_BLOCK_${idx}__`, () => blockHtml);
  });

  return html;
}

function showStatus(msg) {
  statusMessage.textContent = msg;
  typingIndicator.style.display = 'flex';
}

function hideStatus() {
  typingIndicator.style.display = 'none';
}

function scrollToBottom() {
  const workspace = document.getElementById('chat-workspace');
  workspace.scrollTop = workspace.scrollHeight;
}

function updateHeroDescription(profileId) {
  if (!profileDesc) return;
  if (profileId === 'chat') {
    profileDesc.innerHTML = t('profileDescChat');
  } else if (profileId === 'architect') {
    profileDesc.innerHTML = t('profileDescArchitect');
  } else if (profileId === 'reviewer') {
    profileDesc.innerHTML = t('profileDescReviewer');
  } else if (profileId === 'game-developer') {
    profileDesc.innerHTML = t('profileDescGameDev');
  } else if (profileId.startsWith('character-')) {
    profileDesc.innerHTML = t('profileDescCharacter', { name: escapeHtml(profileId) });
  } else {
    profileDesc.innerHTML = t('profileDescDeveloper');
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

window.BrainApp = {
  getCurrentSessionId: () => currentSessionId,
  switchSession: loadSessionIntoChat,
  applyStaticTranslations,
};

// Modals & Feature Panels logic lives in ./modals.js

