// apps/yongyeon/src/renderers/web-play/mobile-app.js
// Openbot-style 3-tab Yongyeon Mobile Commander PWA controller.
// Consumes /api/mobile/*, /api/voice/*, /api/events?scope=mobile, and handover/approval APIs.

import { createLipSyncController } from '/lipsync-engine.js';
import { createSpeechInputController, cancelActiveSpeechInput } from '/speech-input.js';
import { getLang, t, applyI18n, toggleLang, onLangChange } from '/i18n.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const state = {
  activeTab: 'briefing',
  botFilter: '',
  targetId: 'aria',
  mode: 'chat',
  incognito: false,
  autoTts: true,
  voiceSource: 'yongyeon-local',
  briefing: null,
  companion: null,
  thread: [],
  voiceTurn: 0,
  currentAudio: null,
};

const localSpeech = createLipSyncController();

function showToast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.style.display = 'none'; }, 2400);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  return res.json();
}

function stopAudio() {
  localSpeech.stop();
  if (state.currentAudio) {
    try { state.currentAudio.pause(); } catch {}
    if (state.currentAudio._objUrl) {
      try { URL.revokeObjectURL(state.currentAudio._objUrl); } catch {}
    }
    state.currentAudio = null;
  }
}

async function speakUnified(text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  stopAudio();
  try {
    const res = await fetch('/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean.slice(0, 480), lang: getLang() }),
    });
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ct.startsWith('audio/')) {
      const src = res.headers.get('x-tts-source') || 'brain-api';
      const prov = res.headers.get('x-tts-provider') || '';
      state.voiceSource = prov ? `${src}:${prov}` : src;
      updateVoiceLabel();
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio._objUrl = url;
      state.currentAudio = audio;
      audio.onended = () => {
        if (state.currentAudio === audio) stopAudio();
      };
      await audio.play().catch(() => {});
      return;
    }
    const meta = await res.json().catch(() => null);
    if (meta?.fallback === 'silent') return;
  } catch {}
  state.voiceSource = 'browser:local';
  updateVoiceLabel();
  await localSpeech.speak(clean, { voice: 'browser:local', lang: getLang() });
}

function updateVoiceLabel() {
  const el = $('voice-engine-label');
  if (el) el.textContent = t('mobile.voiceEngineLabel', { source: state.voiceSource });
}

function setConnState(mode) {
  const pill = $('conn-pill');
  if (!pill) return;
  pill.classList.remove('pill-warn', 'pill-danger');
  if (mode === 'connected') {
    pill.textContent = t('mobile.connected');
  } else if (mode === 'reconnecting') {
    pill.textContent = t('mobile.reconnecting');
    pill.classList.add('pill-warn');
  } else {
    pill.textContent = t('mobile.offline');
    pill.classList.add('pill-danger');
  }
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('[data-tab-panel]').forEach((el) => {
    el.hidden = el.dataset.tabPanel !== tab;
  });
  document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
}

function formatBudget(budget) {
  if (!budget) return '';
  const used = Number(budget.dailyTokensUsed || 0);
  const limit = budget.dailyTokenLimit;
  if (limit === 0 || limit === null || limit === undefined) {
    return t('mobile.budgetUnlimited', { used });
  }
  return t('mobile.budgetFormat', { used, limit });
}

function renderCompanion(companionRes) {
  const bar = $('companion-bar');
  if (!bar) return;
  const cfg = companionRes?.companion;
  const available = Boolean(companionRes?.available);
  state.companion = cfg || null;
  bar.style.display = 'block';
  const pill = $('companion-mode-pill');
  const lbl = $('companion-doll-label');
  const toggleBtn = $('btn-companion-toggle');
  if (!available && !cfg) {
    if (pill) {
      pill.textContent = 'OFFLINE';
      pill.classList.add('pill-warn');
    }
    if (lbl) lbl.textContent = t('mobile.companionOffline');
    if (toggleBtn) toggleBtn.hidden = true;
    return;
  }
  const enabled = Boolean(cfg?.enabled);
  if (pill) {
    pill.textContent = enabled ? 'ON' : 'OFF';
    pill.classList.toggle('pill-warn', !enabled);
  }
  if (lbl) {
    const aria = (state.briefing?.bots || []).find((b) => b.id === 'aria');
    lbl.textContent = aria?.provenance === 'brain-doll'
      ? t('mobile.companionDoll', { name: aria.displayName || 'Aria' })
      : t('mobile.companionUnmounted');
  }
  if (toggleBtn) {
    toggleBtn.hidden = !available;
    toggleBtn.textContent = t(enabled ? 'mobile.companionToggleOff' : 'mobile.companionToggleOn');
  }
  if (enabled && cfg?.incognitoDefault && !state.incognito) {
    state.incognito = true;
  }
  syncControlButtons();
}

function syncControlButtons() {
  const incBtn = $('btn-mobile-incognito');
  if (incBtn) {
    incBtn.setAttribute('aria-pressed', String(state.incognito));
    incBtn.classList.toggle('warn', state.incognito);
    incBtn.textContent = t(state.incognito ? 'mobile.incognitoOn' : 'mobile.incognitoOff');
  }
  const modeChat = $('btn-mode-chat');
  const modeTask = $('btn-mode-task');
  if (modeChat) modeChat.classList.toggle('primary', state.mode === 'chat');
  if (modeTask) modeTask.classList.toggle('primary', state.mode === 'task');
  const ttsBtn = $('btn-tts-toggle');
  if (ttsBtn) {
    ttsBtn.setAttribute('aria-pressed', String(state.autoTts));
    ttsBtn.textContent = t(state.autoTts ? 'mobile.ttsAutoOn' : 'mobile.ttsAutoOff');
    ttsBtn.classList.toggle('primary', state.autoTts);
  }
  const input = $('voice-input');
  if (input) {
    input.placeholder = t('mobile.dispatchPlaceholder', { target: state.targetId });
  }
}

function renderBriefing(data) {
  state.briefing = data;
  const bots = Array.isArray(data?.bots) ? data.bots : [];
  const events = Array.isArray(data?.events) ? data.events : [];
  const activeTasks = Array.isArray(data?.activeTasks) ? data.activeTasks : [];
  const approvals = data?.approvals || {};
  const handovers = Array.isArray(approvals.handover) ? approvals.handover : [];
  const companyPending = Array.isArray(approvals.companyPending) ? approvals.companyPending : [];
  const worldGates = Array.isArray(approvals.worldGates) ? approvals.worldGates : [];

  // Bot roster + budgets
  const rosterEl = $('bot-roster');
  if (rosterEl) {
    rosterEl.innerHTML = bots.map((b) => {
      const budgetTxt = formatBudget(b.budget);
      const health = (b.connections || [])[0]?.health;
      const healthBadge = health ? (health.healthy ? '🟢' : '🔴') : '';
      return `
        <div class="item">
          <div class="item-title">${healthBadge} ${esc(b.displayName || b.id)} <span class="pill">${esc(b.provenance)}</span></div>
          <div class="item-sub">${esc(b.status)}${budgetTxt ? ` · ${esc(budgetTxt)}` : ''}</div>
          <div class="btn-row">
            <button type="button" data-pick-bot="${esc(b.id)}">${esc(t('mobile.tabDispatch'))}</button>
          </div>
        </div>
      `;
    }).join('') || `<p class="note">${esc(t('mobile.briefingEmpty'))}</p>`;

    rosterEl.querySelectorAll('[data-pick-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.targetId = btn.dataset.pickBot || 'aria';
        renderTargetChips(bots);
        syncControlButtons();
        switchTab('dispatch');
      });
    });
  }

  // Filter chips
  const filterEl = $('briefing-filters');
  if (filterEl) {
    const chips = [
      { id: '', label: t('mobile.filterAll') },
      ...bots.map((b) => ({ id: b.id, label: b.displayName || b.id })),
    ];
    filterEl.innerHTML = chips.map((c) => `
      <button type="button" class="chip ${state.botFilter === c.id ? 'primary' : ''}" data-filter-bot="${esc(c.id)}">${esc(c.label)}</button>
    `).join('');
    filterEl.querySelectorAll('[data-filter-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.botFilter = btn.dataset.filterBot || '';
        refresh();
      });
    });
  }

  // Timeline events
  const evEl = $('briefing-list');
  if (evEl) {
    evEl.innerHTML = events.length
      ? events.map((e) => {
          const ts = e.createdAt ? new Date(e.createdAt).toLocaleTimeString() : '';
          return `
            <div class="item">
              <div class="item-title">[${esc(e.botId)}] ${esc(e.kind)} <span class="pill ${e.status === 'failed' ? 'pill-danger' : (e.status === 'needs_approval' ? 'pill-warn' : '')}">${esc(e.status)}</span></div>
              <div class="item-sub">${esc(e.summary)}<br/><span>${esc(e.provenance)}${ts ? ` · ${esc(ts)}` : ''}</span></div>
            </div>
          `;
        }).join('')
      : `<p class="note">${esc(t('mobile.briefingEmpty'))}</p>`;
  }

  // Target chips for Dispatch tab
  renderTargetChips(bots);

  // Active tasks with cancel buttons
  const actEl = $('active-tasks-list');
  if (actEl) {
    actEl.innerHTML = activeTasks.length
      ? activeTasks.map((tk) => `
          <div class="item">
            <div class="item-title">[${esc(tk.botId)}] ${esc(tk.summary)} <span class="pill pill-warn">${esc(tk.status)}</span></div>
            <div class="item-sub">${esc(tk.runtime)}</div>
            <div class="btn-row">
              <button type="button" class="danger" data-cancel-id="${esc(tk.itemId)}">${esc(t('mobile.cancelBtn'))}</button>
            </div>
          </div>
        `).join('')
      : `<p class="note">${esc(t('mobile.activeEmpty'))}</p>`;
    actEl.querySelectorAll('[data-cancel-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const r = await api(`/api/mobile/dispatch/${encodeURIComponent(btn.dataset.cancelId)}/cancel`, {
          method: 'POST',
          body: '{}',
        }).catch(() => null);
        showToast(r?.ok ? t('mobile.cancelledToast') : (r?.error || t('mobile.actionFailed')));
        refresh();
      });
    });
  }

  // Action Center: handovers + approvals
  const totalActions = handovers.length + companyPending.length + worldGates.length;
  const tabBadge = $('tab-actions-badge');
  if (tabBadge) tabBadge.textContent = totalActions > 0 ? ` (${totalActions})` : '';
  const hCount = $('handover-count');
  if (hCount) hCount.textContent = String(handovers.length);
  const hList = $('handover-list');
  if (hList) {
    hList.innerHTML = handovers.length
      ? handovers.map((h) => `
          <div class="item">
            <div class="item-title">[${esc((h.reason || 'login').toUpperCase())}] ${esc(h.botId)}</div>
            <div class="item-sub">${esc(h.summary)}${h.targetUrl ? `<br/>${esc(h.targetUrl)}` : ''}</div>
            <div class="btn-row">
              <button type="button" class="warn" data-release-id="${esc(h.id)}">${esc(t('mobile.handoverReleaseBtn'))}</button>
            </div>
          </div>
        `).join('')
      : `<p class="note">${esc(t('mobile.handoverEmpty'))}</p>`;
    hList.querySelectorAll('[data-release-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const r = await api(`/api/work/handovers/${encodeURIComponent(btn.dataset.releaseId)}/release`, {
          method: 'POST',
          body: JSON.stringify({ actorId: 'user', note: t('mobile.handoverReleasedNote') }),
        }).catch(() => null);
        showToast(r?.ok ? t('mobile.handoverReleasedToast') : (r?.error || t('mobile.handoverReleaseFail')));
        refresh();
      });
    });
  }

  const aCount = $('approval-count');
  if (aCount) aCount.textContent = String(companyPending.length + worldGates.length);
  const aList = $('approval-list');
  if (aList) {
    const rows = [
      ...companyPending.map((task) => `
        <div class="item">
          <div class="item-title">🤖 ${esc(task.title)}</div>
          <div class="item-sub">${esc(t('mobile.taskMeta', { botId: task.botId, kind: task.kind }))}</div>
          <div class="btn-row">
            <button type="button" class="primary" data-task-id="${esc(task.id)}" data-task-act="approve">${esc(t('mobile.btnApprove'))}</button>
            <button type="button" class="danger" data-task-id="${esc(task.id)}" data-task-act="cancel">${esc(t('mobile.btnReject'))}</button>
          </div>
        </div>
      `),
      ...worldGates.map((g) => `
        <div class="item">
          <div class="item-title">🏮 ${esc(g.title || g.summary || g.id)}</div>
          <div class="item-sub">${esc(t('mobile.gateSub'))}</div>
          <div class="btn-row">
            <button type="button" class="primary" data-gate-id="${esc(g.id)}" data-gate-dec="approve">${esc(t('mobile.btnApprove'))}</button>
            <button type="button" class="danger" data-gate-id="${esc(g.id)}" data-gate-dec="reject">${esc(t('mobile.btnReject'))}</button>
          </div>
        </div>
      `),
    ];
    aList.innerHTML = rows.join('') || `<p class="note">${esc(t('mobile.approvalEmpty'))}</p>`;
    aList.querySelectorAll('[data-task-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const r = await api(`/api/world/company/queue/${encodeURIComponent(btn.dataset.taskId)}/transition`, {
          method: 'POST',
          body: JSON.stringify({ action: btn.dataset.taskAct, actorId: 'user' }),
        }).catch(() => null);
        showToast(r?.ok ? (btn.dataset.taskAct === 'approve' ? t('mobile.taskApprovedToast') : t('mobile.taskCancelledToast')) : (r?.error || t('mobile.actionFailed')));
        refresh();
      });
    });
    aList.querySelectorAll('[data-gate-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const r = await api(`/api/world/approvals/${encodeURIComponent(btn.dataset.gateId)}`, {
          method: 'POST',
          body: JSON.stringify({ decision: btn.dataset.gateDec }),
        }).catch(() => null);
        showToast(r?.ok ? t('mobile.gateUpdatedToast') : (r?.error || t('mobile.actionFailed')));
        refresh();
      });
    });
  }
}

function renderTargetChips(bots) {
  const el = $('target-chips');
  if (!el) return;
  const list = bots.length ? bots : [{ id: 'aria', displayName: 'Aria' }];
  if (!list.some((b) => b.id === state.targetId)) {
    state.targetId = list[0].id;
  }
  el.innerHTML = list.map((b) => `
    <button type="button" class="chip ${state.targetId === b.id ? 'primary' : ''}" data-target-id="${esc(b.id)}">${esc(b.displayName || b.id)}</button>
  `).join('');
  el.querySelectorAll('[data-target-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.targetId = btn.dataset.targetId || 'aria';
      renderTargetChips(list);
      syncControlButtons();
    });
  });
}

function renderThread() {
  const el = $('dispatch-thread');
  if (!el) return;
  if (!state.thread.length) {
    el.innerHTML = `<p class="note">${esc(t('mobile.threadEmpty'))}</p>`;
    return;
  }
  el.innerHTML = state.thread.map((msg) => `
    <div class="item">
      <div class="item-title">${esc(msg.roleLabel)} <span class="pill ${msg.status === 'failed' ? 'pill-danger' : ''}">${esc(msg.status || msg.mode)}</span></div>
      <div class="item-sub" style="margin-bottom:0;white-space:pre-wrap">${esc(msg.text)}</div>
    </div>
  `).join('');
}

async function refreshVoiceStatus() {
  try {
    const res = await api('/api/voice/status');
    if (res?.ok) {
      const prov = res.tts?.provider || res.provider || '';
      state.voiceSource = prov ? `${res.providerSource}:${prov}` : (res.providerSource || 'yongyeon-local');
      updateVoiceLabel();
    }
  } catch {}
}

async function refresh() {
  const qs = new URLSearchParams({ limit: '40' });
  if (state.botFilter) qs.set('botId', state.botFilter);
  const [briefRes, compRes] = await Promise.all([
    api(`/api/mobile/briefing?${qs.toString()}`).catch(() => null),
    api('/api/mobile/companion').catch(() => null),
  ]);
  if (briefRes?.ok) {
    setConnState('connected');
    const syncEl = $('sync-status');
    if (syncEl) syncEl.textContent = t('mobile.syncedAt', { time: new Date().toLocaleTimeString() });
    renderBriefing(briefRes);
  } else {
    setConnState('offline');
  }
  if (compRes) renderCompanion(compRes);
}

const THEME_STORAGE_KEY = 'brain_theme';
const LEGACY_THEME_STORAGE_KEY = 'brain-site-theme';

function getInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) || localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {}
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch {}
  const btn = $('btn-mobile-theme');
  if (btn) btn.textContent = next === 'dark' ? '☀️' : '🌙';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', next === 'dark' ? '#0c0c0c' : '#fdfaf4');
}

function init() {
  applyI18n(document, { titleKey: 'mobile.pageTitle' });
  applyTheme(getInitialTheme());
  $('btn-mobile-theme')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });
  $('btn-mobile-lang')?.addEventListener('click', () => toggleLang());
  onLangChange(() => {
    cancelActiveSpeechInput();
    applyI18n(document, { titleKey: 'mobile.pageTitle' });
    syncControlButtons();
    updateVoiceLabel();
    renderThread();
    refresh();
  });

  document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('btn-mobile-incognito')?.addEventListener('click', () => {
    state.incognito = !state.incognito;
    syncControlButtons();
    showToast(t(state.incognito ? 'mobile.incognitoOnToast' : 'mobile.incognitoOffToast'));
  });

  $('btn-companion-toggle')?.addEventListener('click', async () => {
    const nextEnabled = !Boolean(state.companion?.enabled);
    const r = await api('/api/mobile/companion', {
      method: 'PUT',
      body: JSON.stringify({ enabled: nextEnabled }),
    }).catch(() => null);
    if (r?.ok) {
      renderCompanion(r);
      showToast(t('mobile.companionUpdated'));
    } else {
      showToast(r?.error || t('mobile.actionFailed'));
    }
  });

  $('btn-mode-chat')?.addEventListener('click', () => { state.mode = 'chat'; syncControlButtons(); });
  $('btn-mode-task')?.addEventListener('click', () => { state.mode = 'task'; syncControlButtons(); });
  $('btn-tts-toggle')?.addEventListener('click', () => {
    state.autoTts = !state.autoTts;
    if (!state.autoTts) stopAudio();
    syncControlButtons();
  });

  $('btn-read-briefing')?.addEventListener('click', async () => {
    const items = (state.briefing?.events || []).slice(0, 3);
    if (!items.length) {
      showToast(t('mobile.readBriefingEmpty'));
      return;
    }
    const text = items.map((e) => `${e.botId}: ${e.summary}`).join('. ');
    await speakUnified(text);
  });

  const voiceInput = $('voice-input');
  const mobileMic = $('btn-mic');
  const speechInput = createSpeechInputController({
    getContext: () => JSON.stringify([state.voiceTurn, getLang(), voiceInput?.value || '']),
    onTranscript: (text) => { if (voiceInput) voiceInput.value = text; },
    onStateChange: (active) => {
      mobileMic?.setAttribute('aria-pressed', String(active));
      if (active) showToast(t('mobile.voiceListening'));
    },
    onUnsupported: () => showToast(t('mobile.voiceUnsupported')),
  });
  mobileMic?.addEventListener('click', () => speechInput.toggle(getLang() === 'en' ? 'en-US' : 'ko-KR'));

  $('voice-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    cancelActiveSpeechInput();
    const text = voiceInput?.value?.trim() || '';
    if (!text) return;
    const turn = ++state.voiceTurn;
    stopAudio();
    voiceInput.value = '';
    const targetId = state.targetId;
    const mode = state.mode;
    if (!state.incognito) {
      state.thread.unshift({ roleLabel: `Me → ${targetId}`, mode, status: 'sent', text });
      renderThread();
    }
    const r = await api('/api/mobile/dispatch', {
      method: 'POST',
      body: JSON.stringify({ targetId, mode, text, incognito: state.incognito }),
    }).catch(() => null);
    if (turn !== state.voiceTurn || document.hidden) return;
    const replyText = r?.reply || (r?.task ? `[${r.runtime}] ${r.task.status}: ${r.task.title}` : (r?.error || t('mobile.voiceNoReply')));
    state.thread.unshift({
      roleLabel: targetId,
      mode,
      status: r?.status || (r?.ok ? 'ok' : 'failed'),
      text: replyText,
    });
    if (state.thread.length > 30) state.thread.length = 30;
    renderThread();
    refresh();
    if (state.autoTts && r?.reply && r.ok !== false) {
      await speakUnified(r.reply);
    }
  });

  $('handover-req-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botId = $('handover-bot-input')?.value?.trim() || 'aria';
    const reason = $('handover-reason-select')?.value || 'login';
    const summaryInput = $('handover-summary-input');
    const summary = summaryInput?.value?.trim() || `${reason} handover`;
    const r = await api('/api/work/handovers', {
      method: 'POST',
      body: JSON.stringify({ botId, reason, summary }),
    }).catch(() => null);
    if (r?.ok) {
      if (summaryInput) summaryInput.value = '';
      showToast(t('mobile.handoverRequestedToast'));
      refresh();
    } else {
      showToast(r?.error || t('mobile.handoverRequestFail'));
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { state.voiceTurn++; stopAudio(); }
  });

  const es = new EventSource('/api/events?scope=mobile');
  es.onopen = () => setConnState('connected');
  es.onerror = () => setConnState('reconnecting');
  es.addEventListener('mobile.briefing_event', () => refresh());
  es.addEventListener('company', () => refresh());
  es.addEventListener('companion', () => refresh());
  es.addEventListener('handover', () => refresh());

  syncControlButtons();
  renderThread();
  refreshVoiceStatus();
  refresh();
}

init();
