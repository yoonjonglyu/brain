// apps/cockpit/public/companion-settings.js
// Zero-build Cockpit panel for Phase 2 Configurable Companion Mode settings,
// collapsible Memory Drawer (existing beliefs/intentions/journal/experience),
// and per-session Incognito toggle.

(function initBrainCompanionSettings() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const DEFAULT_CFG = {
    enabled: false,
    incognitoDefault: false,
    recallCuesEnabled: true,
    conversationalHeartbeat: true,
    cadenceAdaptive: true,
    openingStyle: 'warm',
    liveBindDoll: true,
    collapseToolLogsInUi: true,
  };

  let _cfg = Object.assign({}, DEFAULT_CFG);
  let _mounted = false;
  let _dollName = null;
  let _sessionIncognito = false;
  let _drawerOpen = false;
  let _drawer = null;
  let _loadedOnce = false;
  let _autonomy = null;
  let _autonomyDollId = null;

  function tt(key, params) {
    if (window.BrainI18n && typeof window.BrainI18n.t === 'function') {
      return window.BrainI18n.t(key, params);
    }
    if (typeof window.t === 'function') return window.t(key, params);
    return key;
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showMsg(msg) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg);
      return;
    }
    if (typeof window.appendSystemMessage === 'function') {
      window.appendSystemMessage(msg);
    }
  }

  function syncIncognitoButton() {
    const btn = document.getElementById('btn-incognito-toggle');
    if (!btn) return;
    const active = Boolean(_sessionIncognito);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.textContent = tt(active ? 'compIncognitoOn' : 'compIncognitoOff');
    btn.classList.toggle('is-active', active);
  }

  function toggleRow(key, labelKey, descKey) {
    const checked = _cfg[key] ? ' checked' : '';
    return (
      '<label style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:7px 0;border-bottom:1px solid rgba(148,163,184,.16);cursor:pointer;">' +
        '<div>' +
          '<div style="font-size:13px;font-weight:600;">' + esc(tt(labelKey)) + '</div>' +
          '<div class="muted" style="font-size:11.5px;">' + esc(tt(descKey)) + '</div>' +
        '</div>' +
        '<input type="checkbox" data-companion-toggle="' + esc(key) + '"' + checked + ' />' +
      '</label>'
    );
  }

  function renderDrawerBody() {
    if (!_drawerOpen) return '';
    if (!_drawer) {
      return '<p class="muted" style="margin-top:8px;">' + esc(tt('compDrawerEmpty')) + '</p>';
    }
    const beliefs = Array.isArray(_drawer.beliefs) ? _drawer.beliefs.filter((b) => b.status === 'active').slice(0, 6) : [];
    const intentions = Array.isArray(_drawer.intentions) ? _drawer.intentions.filter((i) => i.status === 'active').slice(0, 5) : [];
    const journal = Array.isArray(_drawer.recentJournal) ? _drawer.recentJournal.slice(0, 5) : [];
    const candidates = Array.isArray(_drawer.experienceCandidates) ? _drawer.experienceCandidates.slice(0, 5) : [];

    if (!beliefs.length && !intentions.length && !journal.length && !candidates.length) {
      return '<p class="muted" style="margin-top:8px;">' + esc(tt('compDrawerEmpty')) + '</p>';
    }

    const section = (title, items) => {
      if (!items.length) return '';
      return (
        '<div style="margin-top:8px;">' +
          '<div style="font-size:12px;font-weight:700;margin-bottom:4px;">' + esc(title) + '</div>' +
          '<ul style="margin:0;padding-left:18px;font-size:12px;opacity:.92;">' +
            items.map((txt) => '<li style="margin:2px 0;">' + esc(txt) + '</li>').join('') +
          '</ul>' +
        '</div>'
      );
    };

    return (
      '<div style="margin-top:10px;padding:10px;border-radius:10px;background:rgba(15,23,42,.35);border:1px solid rgba(148,163,184,.18);">' +
        section(tt('compDrawerBeliefs'), beliefs.map((b) => '[' + b.category + '] ' + b.statement)) +
        section(tt('compDrawerIntentions'), intentions.map((i) => '[' + i.driveId + '] ' + i.focus)) +
        section(tt('compDrawerJournal'), journal.map((j) => '[' + j.kind + '] ' + j.summary)) +
        section(tt('compDrawerCandidates'), candidates.map((c) => '[' + c.approvalStatus + '/' + c.supportStatus + '] ' + c.statement)) +
      '</div>'
    );
  }

  function renderAutonomySection() {
    if (!_autonomy) return '';
    const q = _autonomy.quietHours || { start: 23, end: 8 };
    const qChecked = _autonomy.quietHoursEnabled === true ? ' checked' : '';
    return (
      '<div style="margin-top:14px;padding-top:12px;border-top:1px solid rgba(148,163,184,.22);">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">' +
          '<h4 style="margin:0;font-size:13.5px;">' + esc(tt('dollAutonomyTitle')) + '</h4>' +
          '<button type="button" class="btn btn-sm" id="btn-doll-autonomy-save">' + esc(tt('dollAutonomySaveBtn')) + '</button>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;font-size:12px;">' +
          '<label style="display:flex;flex-direction:column;gap:4px;">' +
            '<span>' + esc(tt('dollAutonomyTokenBudget')) + '</span>' +
            '<input type="number" id="inp-autonomy-budget" min="0" step="1000" value="' + esc(_autonomy.dailyTokenBudget ?? 120000) + '" />' +
          '</label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;">' +
            '<span>' + esc(tt('dollAutonomyMaxRuns')) + '</span>' +
            '<input type="number" id="inp-autonomy-runs" min="0" step="1" value="' + esc(_autonomy.maxDailyAutonomousRuns ?? 6) + '" />' +
          '</label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;">' +
            '<span>' + esc(tt('dollAutonomyInterval')) + '</span>' +
            '<input type="number" id="inp-autonomy-interval" min="1" step="1" value="' + esc(_autonomy.heartbeatIntervalMinutes ?? 30) + '" />' +
          '</label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;">' +
            '<span>' + esc(tt('dollAutonomyMaxPings')) + '</span>' +
            '<input type="number" id="inp-autonomy-pings" min="0" step="1" value="' + esc(_autonomy.maxUnansweredPings ?? 2) + '" />' +
          '</label>' +
        '</div>' +
        '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:9px;font-size:12px;">' +
          '<label style="display:flex;align-items:center;gap:6px;cursor:pointer;">' +
            '<input type="checkbox" id="chk-autonomy-quiet-enabled"' + qChecked + ' />' +
            '<span>' + esc(tt('dollAutonomyQuietEnabled')) + '</span>' +
          '</label>' +
          '<label style="display:flex;align-items:center;gap:4px;">' +
            '<span>' + esc(tt('dollAutonomyQuietStart')) + '</span>' +
            '<input type="number" id="inp-autonomy-quiet-start" min="0" max="23" style="width:58px;" value="' + esc(q.start ?? 23) + '" />' +
          '</label>' +
          '<label style="display:flex;align-items:center;gap:4px;">' +
            '<span>' + esc(tt('dollAutonomyQuietEnd')) + '</span>' +
            '<input type="number" id="inp-autonomy-quiet-end" min="0" max="23" style="width:58px;" value="' + esc(q.end ?? 8) + '" />' +
          '</label>' +
        '</div>' +
      '</div>'
    );
  }

  function renderPanel() {
    const root = document.getElementById('doll-companion-panel-root');
    if (!root) return;

    const statusBadge = _cfg.enabled
      ? '<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:#16a34a;color:#fff;">ON</span>'
      : '<span style="font-size:11px;padding:2px 8px;border-radius:999px;background:#64748b;color:#fff;">OFF</span>';

    const mountedLine = _mounted && _dollName
      ? esc(tt('compMountedBadge', { name: _dollName }))
      : esc(tt('compUnmountedHint'));

    root.innerHTML =
      '<div class="doll-card" style="margin-top:16px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">' +
          '<div>' +
            '<h3 style="margin:0;">' + esc(tt('compSettingsTitle')) + ' ' + statusBadge + '</h3>' +
            '<p class="muted" style="margin:2px 0 0;font-size:12px;">' + mountedLine + '</p>' +
          '</div>' +
          '<div style="display:flex;gap:6px;">' +
            '<button type="button" class="btn btn-sm" id="btn-comp-drawer-toggle">' + esc(tt(_drawerOpen ? 'compDrawerHideBtn' : 'compDrawerShowBtn')) + '</button>' +
            '<button type="button" class="btn btn-sm" id="btn-comp-settings-refresh">' + esc(tt('compSettingsRefreshBtn')) + '</button>' +
          '</div>' +
        '</div>' +
        toggleRow('enabled', 'compOptEnabled', 'compOptEnabledDesc') +
        toggleRow('incognitoDefault', 'compOptIncognitoDefault', 'compOptIncognitoDefaultDesc') +
        toggleRow('recallCuesEnabled', 'compOptRecallCues', 'compOptRecallCuesDesc') +
        toggleRow('conversationalHeartbeat', 'compOptConvHeartbeat', 'compOptConvHeartbeatDesc') +
        toggleRow('cadenceAdaptive', 'compOptCadenceAdaptive', 'compOptCadenceAdaptiveDesc') +
        toggleRow('liveBindDoll', 'compOptLiveBindDoll', 'compOptLiveBindDollDesc') +
        toggleRow('collapseToolLogsInUi', 'compOptCollapseTools', 'compOptCollapseToolsDesc') +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:9px 0 2px;">' +
          '<div>' +
            '<div style="font-size:13px;font-weight:600;">' + esc(tt('compOptOpeningStyle')) + '</div>' +
            '<div class="muted" style="font-size:11.5px;">' + esc(tt('compOptOpeningStyleDesc')) + '</div>' +
          '</div>' +
          '<select id="sel-comp-opening-style" style="min-width:128px;">' +
            '<option value="warm"' + (_cfg.openingStyle === 'warm' ? ' selected' : '') + '>' + esc(tt('compStyleWarm')) + '</option>' +
            '<option value="concise"' + (_cfg.openingStyle === 'concise' ? ' selected' : '') + '>' + esc(tt('compStyleConcise')) + '</option>' +
            '<option value="playful"' + (_cfg.openingStyle === 'playful' ? ' selected' : '') + '>' + esc(tt('compStylePlayful')) + '</option>' +
          '</select>' +
        '</div>' +
        renderDrawerBody() +
        renderAutonomySection() +
      '</div>';

    root.querySelectorAll('[data-companion-toggle]').forEach((input) => {
      input.addEventListener('change', async () => {
        const key = input.getAttribute('data-companion-toggle');
        await patchConfig({ [key]: Boolean(input.checked) });
      });
    });

    const sel = document.getElementById('sel-comp-opening-style');
    if (sel) {
      sel.addEventListener('change', async () => {
        await patchConfig({ openingStyle: sel.value });
      });
    }

    const refreshBtn = document.getElementById('btn-comp-settings-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        refreshConfig();
        if (_drawerOpen) refreshDrawer();
      });
    }

    const drawerBtn = document.getElementById('btn-comp-drawer-toggle');
    if (drawerBtn) {
      drawerBtn.addEventListener('click', async () => {
        _drawerOpen = !_drawerOpen;
        if (_drawerOpen) await refreshDrawer();
        else renderPanel();
      });
    }

    const saveAutonomyBtn = document.getElementById('btn-doll-autonomy-save');
    if (saveAutonomyBtn) {
      saveAutonomyBtn.addEventListener('click', saveAutonomy);
    }
  }

  async function refreshAutonomy() {
    if (typeof window.fetch !== 'function') return null;
    try {
      const res = await fetch('/v1/dolls/autonomy');
      if (!res.ok) {
        _autonomy = null;
        _autonomyDollId = null;
        renderPanel();
        return null;
      }
      const data = await res.json().catch(() => ({}));
      if (data && data.success && data.autonomy) {
        _autonomy = data.autonomy;
        _autonomyDollId = data.dollId || null;
        renderPanel();
      }
    } catch (_) {}
    return _autonomy;
  }

  async function saveAutonomy() {
    const numVal = (id, fallback) => {
      const el = document.getElementById(id);
      const n = el ? Number(el.value) : NaN;
      return Number.isFinite(n) ? Math.floor(n) : fallback;
    };
    const payload = {
      ...(_autonomyDollId ? { dollId: _autonomyDollId } : {}),
      dailyTokenBudget: numVal('inp-autonomy-budget', 120000),
      maxDailyAutonomousRuns: numVal('inp-autonomy-runs', 6),
      heartbeatIntervalMinutes: numVal('inp-autonomy-interval', 30),
      maxUnansweredPings: numVal('inp-autonomy-pings', 2),
      quietHoursEnabled: Boolean(document.getElementById('chk-autonomy-quiet-enabled')?.checked),
      quietHours: {
        start: numVal('inp-autonomy-quiet-start', 23),
        end: numVal('inp-autonomy-quiet-end', 8),
      },
    };
    try {
      const res = await fetch('/v1/dolls/autonomy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.autonomy) {
        _autonomy = data.autonomy;
        _autonomyDollId = data.dollId || _autonomyDollId;
        renderPanel();
        if (window.BrainStore && typeof window.BrainStore.refreshDoll === 'function') {
          window.BrainStore.refreshDoll();
        }
        showMsg(tt('dollAutonomySavedToast'));
      } else {
        showMsg(data.error || tt('dollAutonomyErrorToast'));
      }
    } catch (err) {
      showMsg(String((err && err.message) || tt('dollAutonomyErrorToast')));
    }
  }

  async function patchConfig(patch) {
    try {
      const res = await fetch('/v1/dolls/companion', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.config) {
        _cfg = Object.assign({}, DEFAULT_CFG, data.config);
        _mounted = Boolean(data.mounted);
        _dollName = data.dollName || null;
        if (!_loadedOnce) _loadedOnce = true;
        renderPanel();
        syncIncognitoButton();
        showMsg(tt('compSettingsSavedToast'));
      } else {
        showMsg(data.error || tt('compSettingsErrorToast'));
        renderPanel();
      }
    } catch (err) {
      showMsg(String((err && err.message) || tt('compSettingsErrorToast')));
      renderPanel();
    }
  }

  async function refreshConfig() {
    if (typeof window.fetch !== 'function') return _cfg;
    try {
      const res = await fetch('/v1/dolls/companion');
      if (!res.ok) return _cfg;
      const data = await res.json().catch(() => ({}));
      if (data && data.config) {
        _cfg = Object.assign({}, DEFAULT_CFG, data.config);
        _mounted = Boolean(data.mounted);
        _dollName = data.dollName || null;
        _loadedOnce = true;
        renderPanel();
        syncIncognitoButton();
      }
    } catch (_) {}
    await refreshAutonomy();
    return _cfg;
  }

  async function refreshDrawer() {
    if (typeof window.fetch !== 'function') return null;
    try {
      const res = await fetch('/v1/dolls/companion/memory-drawer');
      if (!res.ok) {
        renderPanel();
        return null;
      }
      const data = await res.json().catch(() => ({}));
      if (data && data.drawer) _drawer = data.drawer;
    } catch (_) {}
    renderPanel();
    return _drawer;
  }

  async function setSessionIncognito(sessionId, enabled) {
    const next = Boolean(enabled);
    _sessionIncognito = next;
    syncIncognitoButton();
    if (!sessionId || typeof window.fetch !== 'function') return next;
    try {
      const res = await fetch('/v1/sessions/' + encodeURIComponent(sessionId) + '/incognito', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        _sessionIncognito = Boolean(data.incognito);
        syncIncognitoButton();
      }
    } catch (_) {}
    return _sessionIncognito;
  }

  function bindGlobalEvents() {
    const btn = document.getElementById('btn-incognito-toggle');
    if (btn) {
      btn.addEventListener('click', () => {
        const sid = (window.BrainStore && window.BrainStore.getState && window.BrainStore.getState().currentSessionId) ||
          (typeof window.currentSessionId === 'string' ? window.currentSessionId : 'default-session');
        setSessionIncognito(sid, !_sessionIncognito);
      });
    }
    const navDolls = document.getElementById('nav-view-dolls');
    if (navDolls) {
      navDolls.addEventListener('click', () => {
        refreshConfig();
        if (_drawerOpen) refreshDrawer();
      });
    }
    syncIncognitoButton();
    renderPanel();
    refreshConfig();
  }

  window.BrainCompanionConfig = {
    get: () => Object.assign({}, _cfg),
    refresh: refreshConfig,
    refreshDrawer,
    shouldCollapseToolLogs: () => Boolean(_cfg.enabled && _cfg.collapseToolLogsInUi),
    isIncognito: () => Boolean(_sessionIncognito),
    syncSessionIncognito: (val) => {
      _sessionIncognito = Boolean(val);
      syncIncognitoButton();
    },
    setSessionIncognito,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindGlobalEvents);
  } else {
    bindGlobalEvents();
  }
})();
