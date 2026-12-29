// apps/yongyeon/src/renderers/web-play/work/focus-whiteboard.js
// Work domain HUD: Co-Work Pomodoro Timer and In-World Spatial Whiteboard (Routines, Skills, Sticky Notes).
// Architectural invariant: MUST NOT import from ../play/.

const WB_KEY = 'yongyeon_whiteboard_notes_v1';

export function createFocusWhiteboardController({
  api,
  escapeHtml,
  t,
  getWorld,
  getStage,
  showSpeech,
  soundscape,
  triggerEmote,
  onFocusSessionComplete,
}) {
  const stageBoxEl = document.getElementById('stage-container');
  const coworkBar = document.getElementById('cowork-bar');
  const coworkTimerEl = document.getElementById('cowork-timer');
  const coworkStatusEl = document.getElementById('cowork-status-label');
  const btnCoworkStart = document.getElementById('btn-cowork-start');
  const wbPanel = document.getElementById('whiteboard-panel');

  const pushMetaversePatch = (patch) => {
    api('/api/world/metaverse', { method: 'POST', body: JSON.stringify(patch) }).catch(() => {});
  };

  // Co-Work Pomodoro Timer
  let coworkMinutes = 25;
  let coworkRemainingSec = 25 * 60;
  let coworkInterval = null;

  const formatTimer = (sec) => {
    const m = Math.floor(Math.max(0, sec) / 60);
    const s = Math.max(0, sec) % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };
  const updateCoworkUi = () => {
    if (coworkTimerEl) coworkTimerEl.textContent = formatTimer(coworkRemainingSec);
    if (btnCoworkStart) btnCoworkStart.textContent = coworkInterval ? t('cowork.pause') : t('cowork.start');
    if (coworkStatusEl) {
      coworkStatusEl.textContent = coworkInterval
        ? t('cowork.running')
        : (coworkRemainingSec < coworkMinutes * 60 ? t('cowork.paused') : t('cowork.ready'));
    }
    if (stageBoxEl) {
      if (coworkInterval) stageBoxEl.dataset.focusSession = 'true';
      else delete stageBoxEl.dataset.focusSession;
    }
  };
  const stopCoworkInterval = () => {
    if (coworkInterval) {
      clearInterval(coworkInterval);
      coworkInterval = null;
    }
    updateCoworkUi();
  };
  const completeCoworkSession = () => {
    stopCoworkInterval();
    const reward = coworkMinutes >= 50 ? 130 : coworkMinutes >= 25 ? 60 : 15;
    onFocusSessionComplete?.({ minutes: coworkMinutes, reward });
    soundscape.playChime('celebrate');
    triggerEmote('celebrate', t('cowork.completedSpeech', { reward }));
    coworkRemainingSec = coworkMinutes * 60;
    updateCoworkUi();
  };

  // Spatial Whiteboard
  const loadWbNotes = () => {
    try {
      const arr = JSON.parse(localStorage.getItem(WB_KEY) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 12) : [];
    } catch { return []; }
  };
  let wbNotes = loadWbNotes();
  let wbRoutineCards = [];

  const saveWbNotes = () => {
    try { localStorage.setItem(WB_KEY, JSON.stringify(wbNotes.slice(0, 12))); } catch {}
    pushMetaversePatch({ whiteboardNotes: wbNotes.slice(0, 12) });
  };

  const refreshWhiteboardHarnessData = async () => {
    const [rutRes] = await Promise.all([
      api('/api/world/company/routines').catch(() => null),
      typeof window.__yongyeonRefreshCompany === 'function' ? window.__yongyeonRefreshCompany().catch(() => null) : Promise.resolve(null),
    ]);
    if (rutRes?.ok && Array.isArray(rutRes.routineCards)) {
      wbRoutineCards = rutRes.routineCards;
    }
  };

  const renderWhiteboard = () => {
    if (!wbPanel) return;
    const world = getWorld();
    const activeCards = (world?.feedCards || []).slice(-4).reverse();
    const bots = (world?.entities || []).filter((e) => e.kind === 'agent_bot');
    const idleText = t('board.botIdle');
    const activityText = t('board.activityDefault');

    const liveItemsHtml = [
      ...bots.slice(0, 4).map((b) => `<div class="reward-row"><div class="reward-meta"><strong>${escapeHtml(b.name)}</strong><small>${escapeHtml(b.state?.currentTask || b.state?.role || idleText)}</small></div><span class="mini-chip">${escapeHtml(b.zoneId)}</span></div>`),
      ...activeCards.map((c) => `<div class="reward-row"><div class="reward-meta"><strong>${escapeHtml(c.title || activityText)}</strong><small>${escapeHtml((c.summary || c.body || '').slice(0, 64))}</small></div></div>`),
    ].slice(0, 5).join('') || `<p class="office-2d-note">${escapeHtml(t('board.empty'))}</p>`;

    const routineCardsHtml = wbRoutineCards.length
      ? wbRoutineCards.slice(0, 5).map((rc) => {
          const statusText = rc.status === 'failing' ? t('board.routineError', { count: rc.failureStreak }) : rc.status;
          return `<div class="reward-row"><div class="reward-meta"><strong>⏰ ${escapeHtml(rc.title)}</strong><small>${escapeHtml(rc.schedule || t('board.routineScheduled'))} · ${escapeHtml(rc.provenance)}</small></div><span class="mini-chip">${escapeHtml(statusText)}</span></div>`;
        }).join('')
      : `<p class="office-2d-note">${escapeHtml(t('board.routinesEmpty'))}</p>`;

    const savedSkills = Array.isArray(window.__yongyeonLastCompany?.skills) ? window.__yongyeonLastCompany.skills : [];
    const skillsHtml = savedSkills.length
      ? savedSkills.slice(0, 4).map((sk) => `<div class="reward-row"><div class="reward-meta"><strong>🧩 ${escapeHtml(sk.name)}</strong><small>${escapeHtml(t('board.skillsRuns', { format: sk.outputFormat, count: sk.runCount }))}</small></div><button type="button" class="cam-btn" data-wb-run-skill="${escapeHtml(sk.id)}">${escapeHtml(t('board.skillsRunBtn'))}</button></div>`).join('')
      : `<p class="office-2d-note">${escapeHtml(t('board.skillsEmpty'))}</p>`;

    wbPanel.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('board.title'))}</h4>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-wb-close">✕</button>
      </div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);">${escapeHtml(t('board.tasks'))}</div>
      <div class="rewards-list">${liveItemsHtml}</div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);margin-top:6px;">${escapeHtml(t('board.routinesTitle'))}</div>
      <div class="rewards-list">${routineCardsHtml}</div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);margin-top:6px;">${escapeHtml(t('board.skillsTitle'))}</div>
      <div class="rewards-list">${skillsHtml}</div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);margin-top:6px;">${escapeHtml(t('board.notes'))}</div>
      <div class="whiteboard-notes" id="wb-notes-grid"></div>
      <form class="wb-form" id="wb-add-form">
        <input id="wb-note-input" type="text" maxlength="80" placeholder="${escapeHtml(t('board.addPlaceholder'))}" />
        <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t('board.addBtn'))}</button>
      </form>
    `;
    wbPanel.querySelector('#btn-wb-close')?.addEventListener('click', () => { wbPanel.hidden = true; });
    wbPanel.querySelectorAll('[data-wb-run-skill]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const skillId = btn.dataset.wbRunSkill;
        const fallbackBot = bots[0]?.id || null;
        const r = await api(`/api/world/company/skills/${encodeURIComponent(skillId)}/run`, {
          method: 'POST',
          body: JSON.stringify(fallbackBot ? { botId: fallbackBot } : {}),
        });
        if (r?.ok) {
          if (typeof window.__yongyeonRefreshCompany === 'function') await window.__yongyeonRefreshCompany();
          renderWhiteboard();
          showSpeech(r.needsApproval ? t('board.skillQueuedApproval') : t('board.skillQueued'));
        } else {
          showSpeech(r?.error || t('board.skillRunFail'));
        }
      });
    });
    const grid = wbPanel.querySelector('#wb-notes-grid');
    if (wbNotes.length === 0) {
      grid.innerHTML = `<p class="office-2d-note">${escapeHtml(t('board.empty'))}</p>`;
    } else {
      wbNotes.forEach((txt, idx) => {
        const div = document.createElement('div');
        div.className = 'wb-sticky';
        div.innerHTML = `<span>${escapeHtml(txt)}</span>`;
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '✕';
        del.addEventListener('click', () => {
          wbNotes.splice(idx, 1);
          saveWbNotes();
          renderWhiteboard();
        });
        div.appendChild(del);
        grid.appendChild(div);
      });
    }
    wbPanel.querySelector('#wb-add-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const inp = wbPanel.querySelector('#wb-note-input');
      const val = inp?.value?.trim();
      if (!val) return;
      wbNotes.unshift(val);
      wbNotes = wbNotes.slice(0, 12);
      saveWbNotes();
      soundscape.playChime('jade');
      renderWhiteboard();
    });
  };

  function mount() {
    document.getElementById('btn-cowork-toggle')?.addEventListener('click', () => {
      if (!coworkBar) return;
      coworkBar.hidden = !coworkBar.hidden;
      updateCoworkUi();
    });
    document.getElementById('btn-cowork-close')?.addEventListener('click', () => {
      if (coworkBar) coworkBar.hidden = true;
    });
    document.querySelectorAll('[data-cowork-min]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopCoworkInterval();
        coworkMinutes = Number(btn.dataset.coworkMin) || 25;
        coworkRemainingSec = coworkMinutes * 60;
        document.querySelectorAll('[data-cowork-min]').forEach((b) => b.classList.toggle('active', b === btn));
        updateCoworkUi();
      });
    });
    btnCoworkStart?.addEventListener('click', () => {
      if (coworkInterval) {
        stopCoworkInterval();
        return;
      }
      if (coworkRemainingSec <= 0) coworkRemainingSec = coworkMinutes * 60;
      soundscape.playChime('jade');
      const stg = getStage();
      if (stg?.mode === '3d') stg.playMotionClip?.('emote_keyboard_craft', { once: true });
      triggerEmote('focus', t('cowork.startedSpeech'));
      coworkInterval = setInterval(() => {
        coworkRemainingSec -= 1;
        if (coworkRemainingSec <= 0) {
          completeCoworkSession();
        } else {
          updateCoworkUi();
        }
      }, 1000);
      updateCoworkUi();
    });
    document.getElementById('btn-cowork-reset')?.addEventListener('click', () => {
      stopCoworkInterval();
      coworkRemainingSec = coworkMinutes * 60;
      updateCoworkUi();
    });

    document.getElementById('btn-whiteboard-toggle')?.addEventListener('click', async () => {
      if (!wbPanel) return;
      const willOpen = wbPanel.hidden;
      wbPanel.hidden = !willOpen;
      if (willOpen) {
        renderWhiteboard();
        await refreshWhiteboardHarnessData();
        renderWhiteboard();
      }
    });

    // Hydrate persisted whiteboard sticky notes
    api('/api/world/metaverse').then((mv) => {
      const serverMv = mv?.ok ? mv.metaverse : null;
      if (!serverMv) return;
      if (Array.isArray(serverMv.whiteboardNotes) && serverMv.whiteboardNotes.length > 0 && wbNotes.length === 0) {
        wbNotes = serverMv.whiteboardNotes.slice(0, 12);
        try { localStorage.setItem(WB_KEY, JSON.stringify(wbNotes)); } catch {}
      } else if (wbNotes.length > 0 && (!serverMv.whiteboardNotes || serverMv.whiteboardNotes.length === 0)) {
        pushMetaversePatch({ whiteboardNotes: wbNotes });
      }
    }).catch(() => {});
  }

  return {
    mount,
    renderWhiteboard,
    closeIfOpen: () => {
      if (wbPanel && !wbPanel.hidden) {
        wbPanel.hidden = true;
        return true;
      }
      return false;
    },
  };
}
