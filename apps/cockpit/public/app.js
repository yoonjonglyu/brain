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

function isSameOriginApiUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  try {
    const parsed = new URL(s, window.location.origin);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/v1/');
  } catch (_) {
    return false;
  }
}

window.isSameOriginApiUrl = isSameOriginApiUrl;

window.withServerAuthToken = function (rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!serverToken || !isSameOriginApiUrl(s)) return s;
  try {
    const parsed = new URL(s, window.location.origin);
    if (parsed.searchParams.has('token')) return s;
    parsed.searchParams.set('token', serverToken);
    return parsed.pathname + parsed.search + parsed.hash;
  } catch (_) {
    return s;
  }
};

window.fetch = async function (input, init = {}) {
  const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
  const isApiTarget = isSameOriginApiUrl(url);
  const headers = new Headers(init.headers || (typeof input !== 'string' && input && input.headers ? input.headers : {}));

  // Attach Bearer token ONLY for normalized same-origin /v1/ API calls
  if (isApiTarget && serverToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${serverToken}`);
  }

  const response = await originalFetch(input, { ...init, headers });

  // Handle 401 Unauthorized with a single-flight prompt guard to prevent parallel prompt storms
  if (response.status === 401 && isApiTarget) {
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
let chatRevision = 0;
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

// Static DOM translations, sidebar drawer & modal dismissal live in ./static-i18n.js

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
  const revision = ++chatRevision;
  currentInterrupt = null;
  if (hitlModal) hitlModal.style.display = 'none';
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
    if (revision !== chatRevision) return;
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
    if (typeof window.BrainCompanionConfig?.syncSessionIncognito === 'function') {
      window.BrainCompanionConfig.syncSessionIncognito(Boolean(sessData.incognito ?? sessData.companionState?.incognito));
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
  pendingMessageQueue.push({ text, images: attachedImages, sessionId: currentSessionId, revision: chatRevision,
    voiceTurn: window.BrainCompanion?.beginVoiceTurn?.(currentSessionId) });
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

      const replySessionId = nextItem.sessionId || currentSessionId;
      const revision = nextItem.revision ?? chatRevision;
      if (revision !== chatRevision || currentSessionId !== replySessionId) continue;
      try {
        const response = await fetch(`/v1/sessions/${encodeURIComponent(replySessionId)}/chat/stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: nextText,
            locale: currentLocale,
            ...(window.BrainCompanionConfig?.isIncognito?.() ? { incognito: true } : {}),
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
            if (revision !== chatRevision) return;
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
          if (revision !== chatRevision) continue;
          sseBuf += decoder.decode();
          if (sseBuf.trim()) consumeBlock(sseBuf);
          if (streamErr) throw streamErr;
          if (!response.ok || !doneData) throw new Error(t('streamError'));
          data = doneData;
        } else {
          data = await response.json();
          if (revision !== chatRevision) continue;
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
          window.BrainCompanion?.finishVoiceTurn?.(nextItem.voiceTurn, data);
        }
      } catch (err) {
        if (revision === chatRevision) appendSystemMessage(`❌ Error: ${err.message}`);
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

btnHitlApprove.addEventListener('click', () => handleHitlDecision(true, 'once'));
if (btnHitlOnce) btnHitlOnce.addEventListener('click', () => handleHitlDecision(true, 'once'));
if (btnHitlSession) btnHitlSession.addEventListener('click', () => handleHitlDecision(true, 'session'));
btnHitlReject.addEventListener('click', () => handleHitlDecision(false));

async function handleHitlDecision(approved, scope) {
  if (!currentInterrupt) return;
  hitlModal.style.display = 'none';

  const interruptId = currentInterrupt.interruptId;
  const revision = chatRevision;
  const voiceTurn = window.BrainCompanion?.beginVoiceTurn?.(currentSessionId);
  const replySessionId = currentSessionId;
  currentInterrupt = null;
  const feedback = hitlFeedback.value.trim();
  showStatus(approved ? t('hitlResumeApproved') : t('hitlResumeRejected'));

  try {
    const res = await fetch(`/v1/sessions/${encodeURIComponent(replySessionId)}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        interruptId,
        locale: currentLocale,
        approved,
        scope: approved ? (scope || 'once') : undefined,
        feedback: feedback || (approved ? t('hitlApprovedNote') : t('hitlRejectedNote')),
      }),
    });

    const data = await res.json();
    if (revision !== chatRevision) return;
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
      if (approved) window.BrainCompanion?.finishVoiceTurn?.(voiceTurn, data);
    }
  } catch (err) {
    if (revision !== chatRevision) return;
    hideStatus();
    appendSystemMessage(`❌ Resume error: ${err.message}`);
  }
}

// Chat message rendering, escaping, and Markdown/XML helpers live in ./chat-renderer.js

window.BrainApp = {
  getCurrentSessionId: () => currentSessionId,
  switchSession: loadSessionIntoChat,
  applyStaticTranslations,
};

// Modals & Feature Panels logic lives in ./modals.js

