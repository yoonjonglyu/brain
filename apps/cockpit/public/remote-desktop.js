// src/server/web/remote-desktop.js
// App-Agnostic Mobile-First Remote Desktop Cockpit & Kill-Switch Controller

(function () {
  const modal = document.getElementById('desktop-modal');
  const btnOpenSidebar = document.getElementById('btn-open-desktop');
  const btnOpenTopbar = document.getElementById('btn-topbar-desktop');
  const btnClose = document.getElementById('btn-close-desktop');

  const btnKill = document.getElementById('desk-btn-kill');
  const activeWinBadge = document.getElementById('desk-active-window');
  const statusFeedback = document.getElementById('desk-status-feedback');

  const btnLiveToggle = document.getElementById('desk-btn-live');
  const btnSnapNow = document.getElementById('desk-btn-snap');
  const selectFps = document.getElementById('desk-select-fps');
  const selectQuality = document.getElementById('desk-select-quality');
  const selectWidth = document.getElementById('desk-select-width');
  const chkGrid = document.getElementById('desk-chk-grid');
  const chkSom = document.getElementById('desk-chk-som');

  const windowSelect = document.getElementById('desk-window-select');
  const btnRefreshWins = document.getElementById('desk-btn-refresh-wins');
  const btnFocusWin = document.getElementById('desk-btn-focus-win');

  const scopeInput = document.getElementById('desk-scope-input');
  const btnScopeApply = document.getElementById('desk-btn-scope-apply');
  const remoteUrlsEl = document.getElementById('desk-remote-urls');

  const screenWrap = document.getElementById('desk-screen-wrap');
  const screenImg = document.getElementById('desk-screen-img');
  let displayedObservationId = null;
  const screenOverlay = document.getElementById('desk-screen-overlay');
  const somInfoBar = document.getElementById('desk-som-info');

  if (screenImg) {
    screenImg.addEventListener('error', () => {
      if (screenImg.getAttribute('src')) {
        showFeedback(t('deskDecodeFailed'), true);
      }
    });
  }

  const modeBtns = document.querySelectorAll('.desk-mode-btn');
  const typeInput = document.getElementById('desk-type-input');
  const btnSendType = document.getElementById('desk-btn-send-type');
  const hotkeyInput = document.getElementById('desk-hotkey-input');
  const btnSendHotkey = document.getElementById('desk-btn-send-hotkey');
  const btnAskBrain = document.getElementById('desk-btn-ask-brain');

  if (!modal) return;

  let isStreaming = false;
  let streamTimer = null;
  let isFetchingFrame = false;
  let lastBlobUrl = null;
  let pointerMode = 'click'; // click | rclick | dblclick | drag | scroll
  let dragStartNorm = null;
  let killSwitchEngaged = false;
  let lastActiveWindowTitle = '';

  function showFeedback(msg, isError) {
    if (!statusFeedback) return;
    statusFeedback.textContent = msg || '';
    statusFeedback.style.color = isError ? 'var(--accent-danger)' : 'var(--text-secondary)';
  }

  function updateKillSwitchUi(engaged) {
    killSwitchEngaged = Boolean(engaged);
    if (!btnKill) return;
    if (killSwitchEngaged) {
      btnKill.textContent = t('deskBtnResume');
      btnKill.classList.remove('btn-danger-kill');
      btnKill.classList.add('btn-success-resume');
      btnKill.title = t('deskKillEngagedHint');
    } else {
      btnKill.textContent = t('deskBtnStop');
      btnKill.classList.remove('btn-success-resume');
      btnKill.classList.add('btn-danger-kill');
      btnKill.title = t('deskKillReadyHint');
    }
  }

  function updateStreamButtonUi() {
    if (!btnLiveToggle) return;
    btnLiveToggle.textContent = isStreaming ? t('deskBtnPause') : t('deskBtnLive');
    btnLiveToggle.classList.toggle('is-active', isStreaming);
  }

  function getNormFromEvent(e) {
    if (!screenImg) return null;
    const rect = screenImg.getBoundingClientRect();
    if (!rect || rect.width < 10 || rect.height < 10) return null;
    const clientX = e.clientX !== undefined ? e.clientX : e.touches?.[0]?.clientX;
    const clientY = e.clientY !== undefined ? e.clientY : e.touches?.[0]?.clientY;
    if (clientX === undefined || clientY === undefined) return null;
    const nx = Math.max(0, Math.min(1000, Math.round(((clientX - rect.left) / rect.width) * 1000)));
    const ny = Math.max(0, Math.min(1000, Math.round(((clientY - rect.top) / rect.height) * 1000)));
    return { x: nx, y: ny };
  }

  function spawnTapRipple(nx, ny, label) {
    if (!screenOverlay) return;
    const dot = document.createElement('div');
    dot.className = 'desk-tap-ripple';
    dot.style.left = (nx / 10) + '%';
    dot.style.top = (ny / 10) + '%';
    if (label) dot.setAttribute('data-label', label);
    screenOverlay.appendChild(dot);
    setTimeout(() => {
      if (dot.parentNode) dot.parentNode.removeChild(dot);
    }, 650);
  }

  async function refreshStatus() {
    try {
      const res = await fetch('/v1/desktop/status');
      const data = await res.json();
      if (!res.ok || !data.success) return;
      updateKillSwitchUi(data.killSwitchEngaged);
      window.BrainResourceMonitor?.renderDesktopStrip?.(data.resources);
      if (scopeInput && Array.isArray(data.policy?.allowApps)) {
        scopeInput.value = data.policy.allowApps.join(', ');
      }
      if (activeWinBadge && data.activeWindow) {
        const proc = data.activeWindow.processName || '';
        const title = data.activeWindow.title || '';
        lastActiveWindowTitle = proc ? `${proc} — ${title}` : title;
        activeWinBadge.textContent = lastActiveWindowTitle || t('deskNoWindow');
      }
      if (remoteUrlsEl && data.remoteAccess) {
        const parts = [];
        if (data.remoteAccess.tailscale?.url) {
          parts.push(`Tailscale: ${data.remoteAccess.tailscale.url}`);
        }
        if (Array.isArray(data.remoteAccess.lanUrls)) {
          const lan = data.remoteAccess.lanUrls.find((u) => !u.includes('127.0.0.1'));
          if (lan) parts.push(`LAN: ${lan}`);
        }
        remoteUrlsEl.textContent = parts.length ? parts.join('  |  ') : `Local: http://127.0.0.1:${data.remoteAccess.localPort || window.location.port || 3199}`;
      }
    } catch (err) {
      showFeedback(err.message, true);
    }
  }

  async function refreshWindows() {
    if (!windowSelect) return;
    try {
      const res = await fetch('/v1/desktop/windows');
      const data = await res.json();
      if (!res.ok || !data.success) return;
      const wins = Array.isArray(data.windows) ? data.windows : [];
      windowSelect.innerHTML = wins.length
        ? wins
            .map((w) => {
              const lbl = `${w.isActive ? '👉 ' : ''}[${w.processName || 'app'}] ${(w.title || '').slice(0, 48)}`;
              return `<option value="${escapeHtml(String(w.handle || w.title))}" ${w.isActive ? 'selected' : ''}>${escapeHtml(lbl)}</option>`;
            })
            .join('')
        : `<option value="">${escapeHtml(t('deskNoWindow'))}</option>`;
    } catch {}
  }

  function clearSomOverlayBadges() {
    if (!screenOverlay) return;
    screenOverlay.querySelectorAll('.desk-som-badge').forEach((el) => el.remove());
  }

  function renderSomOverlayBadges(uiElements, observationId) {
    clearSomOverlayBadges();
    if (!screenOverlay || !Array.isArray(uiElements) || uiElements.length === 0) return;
    for (const el of uiElements.slice(0, 50)) {
      const b = el.boundsNorm;
      if (!b || b.width <= 0 || b.height <= 0) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'desk-som-badge';
      btn.textContent = `[${el.id}]`;
      btn.title = `${el.controlType || 'Control'}: ${el.name || el.id}`;
      btn.style.left = Math.max(0, Math.min(98, b.x / 10)) + '%';
      btn.style.top = Math.max(0, Math.min(97, b.y / 10)) + '%';
      btn.addEventListener('pointerup', (ev) => {
        ev.stopPropagation();
      });
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (el.centerNorm) spawnTapRipple(el.centerNorm.x, el.centerNorm.y, `#${el.id}`);
        sendDesktopInput({
          action: 'clickElement',
          markId: el.id,
          expectedName: el.name,
          observationId,
          button: pointerMode === 'rclick' ? 'right' : 'left',
          doubleClick: pointerMode === 'dblclick',
        });
      });
      screenOverlay.appendChild(btn);
    }
  }

  async function refreshFrame() {
    if (isFetchingFrame || !screenImg) return;
    isFetchingFrame = true;
    try {
      const somEnabled = Boolean(chkSom?.checked);
      const params = new URLSearchParams({
        format: 'jpeg',
        quality: String(selectQuality?.value || 70),
        width: String(selectWidth?.value || 1280),
        grid: chkGrid?.checked ? '1' : '0',
        som: somEnabled ? '1' : '0',
        ...(somEnabled ? { encoding: 'json' } : {}),
        _ts: String(Date.now()),
      });

      const res = await fetch(`/v1/desktop/frame?${params.toString()}`);
      if (!res.ok) {
        displayedObservationId = null;
        clearSomOverlayBadges();
        const errJson = await res.json().catch(() => ({}));
        showFeedback(errJson.error || t('deskFrameHttp', { status: res.status }), true);
        return;
      }

      if (somEnabled) {
        const data = await res.json();
        if (activeWinBadge && data.activeWindow) {
          const proc = data.activeWindow.processName || '';
          const title = data.activeWindow.title || '';
          lastActiveWindowTitle = proc ? `${proc} — ${title}` : title;
          activeWinBadge.textContent = lastActiveWindowTitle || t('deskNoWindow');
        }
        if (data.base64) {
          screenImg.src = `data:${data.mimeType || 'image/jpeg'};base64,${data.base64}`;
          if (typeof screenImg.decode === 'function') await screenImg.decode();
        }
        displayedObservationId = data.observationId || null;
        renderSomOverlayBadges(data.uiElements || [], displayedObservationId);
        if (somInfoBar) {
          const cnt = Array.isArray(data.uiElements) ? data.uiElements.length : 0;
          somInfoBar.textContent = `${data.width || '?'}×${data.height || '?'} · SoM ${cnt} · ${new Date().toLocaleTimeString()}`;
        }
        showFeedback('', false);
        return;
      }

      clearSomOverlayBadges();
      const activeHeader = res.headers.get('X-Desktop-Active-Window');
      if (activeHeader && activeWinBadge) {
        try {
          const decoded = decodeURIComponent(activeHeader);
          if (decoded) {
            lastActiveWindowTitle = decoded;
            activeWinBadge.textContent = decoded;
          }
        } catch {}
      }

      const blob = await res.blob();
      const nextUrl = URL.createObjectURL(blob);
      const prevUrl = lastBlobUrl;
      lastBlobUrl = nextUrl;
      screenImg.src = nextUrl;
      if (typeof screenImg.decode === 'function') await screenImg.decode();
      displayedObservationId = res.headers.get('X-Desktop-Observation-Id') || null;
      if (prevUrl) {
        setTimeout(() => URL.revokeObjectURL(prevUrl), 150);
      }

      const dw = res.headers.get('X-Desktop-Width') || '?';
      const dh = res.headers.get('X-Desktop-Height') || '?';
      if (somInfoBar) {
        somInfoBar.textContent = `${dw}×${dh} · ${new Date().toLocaleTimeString()}`;
      }
      showFeedback('', false);
    } catch (err) {
      showFeedback(err.message, true);
    } finally {
      isFetchingFrame = false;
    }
  }

  function startStreamLoop() {
    stopStreamLoop(true);
    isStreaming = true;
    updateStreamButtonUi();
    refreshFrame();
    const ms = Math.max(500, Number(selectFps?.value || 1500));
    streamTimer = setInterval(() => {
      if (modal.style.display === 'flex' && isStreaming) {
        refreshFrame();
      } else {
        stopStreamLoop(false);
      }
    }, ms);
  }

  function stopStreamLoop(keepBtnState) {
    if (streamTimer) {
      clearInterval(streamTimer);
      streamTimer = null;
    }
    if (!keepBtnState) {
      isStreaming = false;
      updateStreamButtonUi();
    }
  }

  async function sendDesktopInput(payload) {
    const pointerInput = !['type', 'hotkey'].includes(payload.action);
    if (pointerInput) {
      const observationId = payload.observationId || displayedObservationId;
      if (!observationId) { showFeedback(t('deskRefreshRequired'), true); refreshFrame(); return false; }
      payload = {...payload, observationId};
    }
    try {
      const res = await fetch('/v1/desktop/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showFeedback(data.error || t('deskInputRejected'), true);
        if (data.code === 'KILL_SWITCH_ENGAGED') updateKillSwitchUi(true);
        if (['STALE_SOM_CACHE','WINDOW_DRIFT_DETECTED','MARK_TARGET_MISMATCH'].includes(data.code)) {
          displayedObservationId = null;
          clearSomOverlayBadges();
          setTimeout(refreshFrame, 100);
        }
        return false;
      }
      if (payload.action !== 'move') { displayedObservationId = null; clearSomOverlayBadges(); }
      if (navigator.vibrate) {
        try { navigator.vibrate(12); } catch {}
      }
      setTimeout(() => {
        if (modal.style.display === 'flex') refreshFrame();
      }, 240);
      return true;
    } catch (err) {
      showFeedback(err.message, true);
      return false;
    }
  }

  async function engageStop() {
    const res = await fetch('/v1/desktop/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Mobile Remote Cockpit STOP button' }),
    });
    const data = await res.json().catch(() => ({}));
    updateKillSwitchUi(true);
    stopStreamLoop(false);
    showFeedback(t('deskStoppedMsg'), true);
    return data;
  }

  async function engageResume() {
    const res = await fetch('/v1/desktop/resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    updateKillSwitchUi(false);
    showFeedback(t('deskResumedMsg'), false);
    refreshFrame();
    return data;
  }

  async function openModal() {
    modal.style.display = 'flex';
    refreshLabels();
    await Promise.all([refreshStatus(), refreshWindows(), refreshFrame()]);
  }

  function closeModal() {
    stopStreamLoop(false);
    modal.style.display = 'none';
  }

  function refreshLabels() {
    const titleEl = document.getElementById('desk-modal-title');
    if (titleEl) titleEl.textContent = t('deskModalTitle');
    const subEl = document.getElementById('desk-modal-sub');
    if (subEl) subEl.textContent = t('deskModalSub');
    const topBtnLbl = document.getElementById('btn-topbar-desktop-label');
    if (topBtnLbl) topBtnLbl.textContent = t('deskBtnShort');
    const sideBtnLbl = document.querySelector('#btn-open-desktop .nav-label');
    if (sideBtnLbl) sideBtnLbl.textContent = t('btnDesktop');
    updateKillSwitchUi(killSwitchEngaged);
    updateStreamButtonUi();
  }

  // Button bindings
  if (btnOpenSidebar) btnOpenSidebar.addEventListener('click', openModal);
  if (btnOpenTopbar) btnOpenTopbar.addEventListener('click', openModal);
  if (btnClose) btnClose.addEventListener('click', closeModal);

  if (btnKill) {
    btnKill.addEventListener('click', () => {
      if (killSwitchEngaged) engageResume();
      else engageStop();
    });
  }

  if (btnLiveToggle) {
    btnLiveToggle.addEventListener('click', () => {
      if (isStreaming) stopStreamLoop(false);
      else startStreamLoop();
    });
  }

  if (btnSnapNow) btnSnapNow.addEventListener('click', refreshFrame);
  if (chkGrid) chkGrid.addEventListener('change', refreshFrame);
  if (chkSom) chkSom.addEventListener('change', refreshFrame);
  if (selectFps) {
    selectFps.addEventListener('change', () => {
      if (isStreaming) startStreamLoop();
    });
  }

  if (btnRefreshWins) btnRefreshWins.addEventListener('click', refreshWindows);
  if (btnFocusWin) {
    btnFocusWin.addEventListener('click', async () => {
      const target = windowSelect?.value;
      if (!target) return;
      const res = await fetch('/v1/desktop/focus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showFeedback(data.error || t('deskFocusFailed'), true);
      } else {
        displayedObservationId = null;
        clearSomOverlayBadges();
        await refreshStatus();
        setTimeout(refreshFrame, 250);
      }
    });
  }

  if (btnScopeApply) {
    btnScopeApply.addEventListener('click', async () => {
      const raw = String(scopeInput?.value || '');
      const allowApps = raw.split(',').map((s) => s.trim()).filter(Boolean);
      const res = await fetch('/v1/desktop/policy', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowApps }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showFeedback(allowApps.length ? t('deskScopeApplied', { apps: allowApps.join(', ') }) : t('deskScopeCleared'), false);
      }
    });
  }

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      pointerMode = btn.getAttribute('data-mode') || 'click';
      modeBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
    });
  });

  if (screenWrap) {
    screenWrap.addEventListener('pointerdown', (e) => {
      if (e.target !== screenImg && e.target !== screenOverlay) return;
      const norm = getNormFromEvent(e);
      if (!norm) return;
      if (pointerMode === 'drag' || pointerMode === 'scroll') {
        dragStartNorm = norm;
      }
    });

    screenWrap.addEventListener('pointerup', async (e) => {
      if (e.target !== screenImg && e.target !== screenOverlay) return;
      const norm = getNormFromEvent(e);
      if (!norm) return;

      if (pointerMode === 'drag' && dragStartNorm) {
        const start = dragStartNorm;
        dragStartNorm = null;
        spawnTapRipple(norm.x, norm.y, 'drag');
        await sendDesktopInput({
          action: 'drag',
          fromX: start.x,
          fromY: start.y,
          toX: norm.x,
          toY: norm.y,
          button: 'left',
        });
        return;
      }

      if (pointerMode === 'scroll') {
        const start = dragStartNorm || norm;
        dragStartNorm = null;
        const dy = start && Math.abs(norm.y - start.y) > 20 ? Math.round((norm.y - start.y) * 2.4) : -240;
        spawnTapRipple(norm.x, norm.y, dy < 0 ? '▼' : '▲');
        await sendDesktopInput({ action: 'scroll', x: norm.x, y: norm.y, deltaY: dy, deltaX: 0 });
        return;
      }

      spawnTapRipple(norm.x, norm.y);
      await sendDesktopInput({
        action: pointerMode === 'rclick' ? 'rclick' : pointerMode === 'dblclick' ? 'dblclick' : 'click',
        x: norm.x,
        y: norm.y,
      });
    });

    screenWrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      const norm = getNormFromEvent(e) || { x: 500, y: 500 };
      const deltaY = e.deltaY > 0 ? -180 : 180;
      sendDesktopInput({ action: 'scroll', x: norm.x, y: norm.y, deltaY, deltaX: 0 });
    }, { passive: false });
  }

  if (btnSendType && typeInput) {
    const doType = async () => {
      const txt = typeInput.value;
      if (!txt) return;
      const ok = await sendDesktopInput({ action: 'type', text: txt });
      if (ok) typeInput.value = '';
    };
    btnSendType.addEventListener('click', doType);
    typeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        doType();
      }
    });
  }

  document.querySelectorAll('.desk-hotkey-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const keys = pill.getAttribute('data-hotkey');
      if (keys) sendDesktopInput({ action: 'hotkey', keys });
    });
  });

  if (btnSendHotkey && hotkeyInput) {
    btnSendHotkey.addEventListener('click', () => {
      const keys = hotkeyInput.value.trim();
      if (keys) sendDesktopInput({ action: 'hotkey', keys });
    });
  }

  if (btnAskBrain) {
    btnAskBrain.addEventListener('click', () => {
      const chatBox = document.getElementById('user-input');
      if (chatBox) {
        const winCtx = lastActiveWindowTitle ? `[Desktop: ${lastActiveWindowTitle}] ` : '[Desktop] ';
        if (!chatBox.value.startsWith('[Desktop')) {
          chatBox.value = winCtx + chatBox.value;
        }
        chatBox.focus();
      }
      closeModal();
    });
  }

  window.BrainRemoteDesktop = {
    open: openModal,
    close: closeModal,
    refreshFrame,
    toggleStream: () => (isStreaming ? stopStreamLoop(false) : startStreamLoop()),
    stop: engageStop,
    resume: engageResume,
    refreshLabels,
  };
})();
