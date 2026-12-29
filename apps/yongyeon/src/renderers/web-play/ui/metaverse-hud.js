// apps/yongyeon/src/renderers/web-play/ui/metaverse-hud.js
// Co-Work Pomodoro Timer, Jade Points & Rewards Shop, VTuber Cheer Particles, and In-World Spatial Whiteboard.

const PROG_KEY = 'yongyeon_metaverse_progress_v1';
const DEFAULT_PROG = { jade: 35, totalJade: 35, sessions: 0, streak: 0, unlocked: [] };
const WB_KEY = 'yongyeon_whiteboard_notes_v1';

const REWARD_CATALOG = [
  { id: 'petals', cost: 30, icon: '🌸', ko: '벚꽃 꽃잎 이펙트', en: 'Sakura Petals Cheer', descKo: '월드 위로 벚꽃잎 리액션 흩뿌리기', descEn: 'Shower sakura petals across the world', particles: ['🌸', '🌺', '✨'], emote: 'celebrate' },
  { id: 'lanterns', cost: 45, icon: '🏮', ko: '별빛 등불 띄우기', en: 'Starlight Lanterns', descKo: '청옥·금빛 등불을 하늘로 띄우기', descEn: 'Release warm lanterns into the sky', particles: ['🏮', '✨', '🌟'], emote: 'tea' },
  { id: 'matcha', cost: 60, icon: '🍵', ko: '황금 말차 선물', en: 'Golden Matcha Gift', descKo: '아리아에게 특별한 차 선물 + 감사 모션', descEn: 'Gift premium matcha with special Aria reaction', particles: ['🍵', '💚', '✨'], emote: 'tea', clip: 'emote_tea_ceremony' },
  { id: 'aurora_filter', cost: 80, icon: '✨', ko: '오로라 포토 필터', en: 'Aurora Photo Filter', descKo: '포토부스 특수 오로라 필터 해금', descEn: 'Unlock special Aurora filter in Photo Booth', particles: ['✨', '🌌', '💎'], emote: 'celebrate' },
  { id: 'starburst', cost: 100, icon: '🎆', ko: '축포 스타버스트', en: 'Superchat Starburst', descKo: '대형 버튜버 응원 축포 이펙트', descEn: 'Grand VTuber celebration burst', particles: ['🎆', '🎉', '⭐', '💎'], emote: 'celebrate', clip: 'emote_celebrate_twirl' },
  { id: 'guardian_title', cost: 150, icon: '👑', ko: '용연 수호자 칭호', en: 'Yongyeon Guardian Title', descKo: '스페셜 수호자 배지 활성화', descEn: 'Activate special Guardian badge', particles: ['👑', '🐉', '✨'], emote: 'wave', clip: 'emote_warm_wave' },
];

export function createMetaverseHudController({
  api,
  escapeHtml,
  t,
  getLang,
  getWorld,
  getStage,
  showSpeech,
  soundscape,
  triggerEmote,
  renderSpiritsRail,
  onOpenAuroraFilter,
}) {
  const stageBoxEl = document.getElementById('stage-container');
  const reactionLayer = document.getElementById('reaction-layer');
  const rewardsPopover = document.getElementById('rewards-popover');
  const coworkBar = document.getElementById('cowork-bar');
  const coworkTimerEl = document.getElementById('cowork-timer');
  const coworkStatusEl = document.getElementById('cowork-status-label');
  const btnCoworkStart = document.getElementById('btn-cowork-start');
  const wbPanel = document.getElementById('whiteboard-panel');

  const loadProgress = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(PROG_KEY) || 'null');
      if (parsed && typeof parsed.jade === 'number') {
        return { ...DEFAULT_PROG, ...parsed, unlocked: Array.isArray(parsed.unlocked) ? parsed.unlocked : [] };
      }
    } catch {}
    return { ...DEFAULT_PROG };
  };
  let progress = loadProgress();

  const pushMetaversePatch = (patch) => {
    api('/api/world/metaverse', { method: 'POST', body: JSON.stringify(patch) }).catch(() => {});
  };
  const saveProgress = () => {
    try { localStorage.setItem(PROG_KEY, JSON.stringify(progress)); } catch {}
    pushMetaversePatch({ progress });
  };

  const spawnCheerParticles = (icons = ['✨', '💖'], count = 14) => {
    if (!reactionLayer) return;
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span');
      el.className = 'reaction-particle';
      el.textContent = icons[i % icons.length];
      el.style.left = `${12 + Math.random() * 76}%`;
      el.style.setProperty('--drift', `${Math.round((Math.random() - 0.5) * 140)}px`);
      el.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 42)}deg`);
      el.style.setProperty('--dur', `${(1.7 + Math.random() * 1.1).toFixed(2)}s`);
      el.style.animationDelay = `${(i * 0.06).toFixed(2)}s`;
      reactionLayer.appendChild(el);
      setTimeout(() => el.remove(), 3200);
    }
  };

  const syncProgressUi = () => {
    const badge = document.getElementById('jade-points-badge');
    if (badge) badge.textContent = String(progress.jade);
    const boothJade = document.getElementById('booth-jade-count');
    if (boothJade) boothJade.textContent = String(progress.jade);
    const auroraBtn = document.getElementById('btn-filter-aurora');
    if (auroraBtn) auroraBtn.hidden = !progress.unlocked.includes('aurora_filter');
  };

  const awardJade = (amount, reason = '') => {
    if (!amount || amount <= 0) return;
    progress.jade += amount;
    progress.totalJade += amount;
    saveProgress();
    syncProgressUi();
    if (rewardsPopover && !rewardsPopover.hidden) renderRewardsPopover();
    if (reason) spawnCheerParticles(['💎', '✨'], 8);
  };

  const getPlayerTitle = () => {
    const isEn = getLang() === 'en';
    if (progress.unlocked.includes('guardian_title')) return isEn ? '👑 Yongyeon Guardian' : '👑 용연의 수호자';
    if (progress.totalJade >= 200) return isEn ? '🐉 Sanctuary Master' : '🐉 신사의 장인';
    if (progress.totalJade >= 80) return isEn ? '💎 Jade Companion' : '💎 청옥의 동행자';
    return isEn ? '🌿 Shrine Traveler' : '🌿 용연의 여행자';
  };

  const renderRewardsPopover = () => {
    if (!rewardsPopover) return;
    const isEn = getLang() === 'en';
    const baseCheers = [
      { label: isEn ? '👏 Clap' : '👏 박수', icons: ['👏', '✨'], emote: 'celebrate', msgKo: '짝짝짝! 응원에 힘이 나요!', msgEn: 'Thank you for the applause!' },
      { label: isEn ? '🍵 Tea' : '🍵 차 건네기', icons: ['🍵', '🌿', '✨'], emote: 'tea', msgKo: '따뜻한 차 고마워요. 같이 쉬어가요.', msgEn: 'Thanks for the warm tea!' },
      { label: isEn ? '💖 Cheer' : '💖 응원', icons: ['💖', '⭐', '✨'], emote: 'wave', msgKo: '응원 덕분에 신사가 더 환해졌어요!', msgEn: 'Your cheer brightens the shrine!' },
    ];
    rewardsPopover.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('rewards.title'))}</h4>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-rewards-close">✕</button>
      </div>
      <div class="rewards-stats">
        <span class="mini-chip">💎 ${progress.jade}</span>
        <span class="mini-chip">${escapeHtml(getPlayerTitle())}</span>
        <span class="mini-chip">${escapeHtml(t('rewards.sessions'))} ${progress.sessions}</span>
        <span class="mini-chip">${escapeHtml(t('rewards.streak'))} ${progress.streak}</span>
      </div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);">${escapeHtml(t('rewards.cheers'))}</div>
      <div class="rewards-cheers" id="rewards-cheers-row"></div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);">${escapeHtml(t('rewards.shop'))}</div>
      <div class="rewards-list" id="rewards-shop-list"></div>
    `;
    rewardsPopover.querySelector('#btn-rewards-close')?.addEventListener('click', () => { rewardsPopover.hidden = true; });
    const cheersRow = rewardsPopover.querySelector('#rewards-cheers-row');
    for (const ch of baseCheers) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-sm';
      b.textContent = ch.label;
      b.addEventListener('click', () => {
        spawnCheerParticles(ch.icons, 14);
        soundscape.playChime('greet');
        triggerEmote(ch.emote, isEn ? ch.msgEn : ch.msgKo);
      });
      cheersRow?.appendChild(b);
    }
    const shopList = rewardsPopover.querySelector('#rewards-shop-list');
    for (const item of REWARD_CATALOG) {
      const owned = progress.unlocked.includes(item.id);
      const row = document.createElement('div');
      row.className = `reward-row${owned ? ' unlocked' : ''}`;
      row.innerHTML = `<div class="reward-meta"><strong>${item.icon} ${escapeHtml(isEn ? item.en : item.ko)}</strong><small>${escapeHtml(isEn ? item.descEn : item.descKo)}</small></div>`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn btn-sm ${owned ? 'btn-primary' : ''}`;
      btn.textContent = owned ? t('rewards.unlocked') : `💎 ${item.cost} ${t('rewards.unlock')}`;
      btn.disabled = !owned && progress.jade < item.cost;
      btn.addEventListener('click', () => {
        if (!owned) {
          if (progress.jade < item.cost) return;
          progress.jade -= item.cost;
          progress.unlocked.push(item.id);
          saveProgress();
          syncProgressUi();
          renderRewardsPopover();
        }
        spawnCheerParticles(item.particles, item.id === 'starburst' ? 24 : 16);
        soundscape.playChime('celebrate');
        const stg = getStage();
        if (item.clip && stg?.mode === '3d') stg.playMotionClip?.(item.clip, { once: true });
        if (item.id === 'aurora_filter') {
          onOpenAuroraFilter?.();
        } else {
          triggerEmote(item.emote || 'celebrate', isEn ? `${item.en} activated!` : `${item.ko} 발동!`);
        }
      });
      row.appendChild(btn);
      shopList?.appendChild(row);
    }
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
    progress.sessions += 1;
    progress.streak += 1;
    awardJade(reward, 'cowork');
    spawnCheerParticles(['🎉', '💎', '✨', '🌸'], 22);
    soundscape.playChime('celebrate');
    const stg = getStage();
    if (stg?.mode === '3d') stg.playMotionClip?.('emote_celebrate_twirl', { once: true });
    triggerEmote('celebrate', getLang() === 'en'
      ? `Focus session complete! +${reward} Jade earned!`
      : `공동작업 집중 완료! 청옥 +${reward} 획득했어요!`);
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
    const liveItemsHtml = [
      ...bots.slice(0, 4).map((b) => `<div class="reward-row"><div class="reward-meta"><strong>${escapeHtml(b.name)}</strong><small>${escapeHtml(b.state?.currentTask || b.state?.role || '대기 중')}</small></div><span class="mini-chip">${escapeHtml(b.zoneId)}</span></div>`),
      ...activeCards.map((c) => `<div class="reward-row"><div class="reward-meta"><strong>${escapeHtml(c.title || '활동')}</strong><small>${escapeHtml((c.summary || c.body || '').slice(0, 64))}</small></div></div>`),
    ].slice(0, 5).join('') || `<p class="office-2d-note">${escapeHtml(t('board.empty'))}</p>`;

    const routineCardsHtml = wbRoutineCards.length
      ? wbRoutineCards.slice(0, 5).map((rc) => {
          const statusText = rc.status === 'failing' ? `오류(${rc.failureStreak})` : rc.status;
          return `<div class="reward-row"><div class="reward-meta"><strong>⏰ ${escapeHtml(rc.title)}</strong><small>${escapeHtml(rc.schedule || '예약')} · ${escapeHtml(rc.provenance)}</small></div><span class="mini-chip">${escapeHtml(statusText)}</span></div>`;
        }).join('')
      : '<p class="office-2d-note">연결된 Brain 스케줄/크론 루틴이 없어요.</p>';

    const savedSkills = Array.isArray(window.__yongyeonLastCompany?.skills) ? window.__yongyeonLastCompany.skills : [];
    const skillsHtml = savedSkills.length
      ? savedSkills.slice(0, 4).map((sk) => `<div class="reward-row"><div class="reward-meta"><strong>🧩 ${escapeHtml(sk.name)}</strong><small>${escapeHtml(sk.outputFormat)} · 실행 ${sk.runCount}회</small></div><button type="button" class="cam-btn" data-wb-run-skill="${escapeHtml(sk.id)}">재실행</button></div>`).join('')
      : '<p class="office-2d-note">저장된 Aside Skill이 아직 없어요.</p>';

    wbPanel.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('board.title'))}</h4>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-wb-close">✕</button>
      </div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);">${escapeHtml(t('board.tasks'))}</div>
      <div class="rewards-list">${liveItemsHtml}</div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);margin-top:6px;">⏰ Brain Routine 카드 (읽기 전용)</div>
      <div class="rewards-list">${routineCardsHtml}</div>
      <div style="font-size:11.5px;font-weight:600;color:var(--muted);margin-top:6px;">🧩 저장된 Skill (Aside)</div>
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
          showSpeech(r.needsApproval ? 'Skill을 승인 대기 큐에 등록했어요.' : 'Skill을 작업 큐로 재실행했어요!');
        } else {
          showSpeech(r?.error || 'Skill 재실행에 실패했어요.');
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
    document.getElementById('btn-rewards-toggle')?.addEventListener('click', () => {
      if (!rewardsPopover) return;
      const willOpen = rewardsPopover.hidden;
      rewardsPopover.hidden = !willOpen;
      if (willOpen) renderRewardsPopover();
    });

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
      triggerEmote('focus', getLang() === 'en' ? 'Starting co-work focus together!' : '아리아와 함께 공동작업 집중을 시작해요!');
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
    syncProgressUi();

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

    // Hydrate persisted metaverse progress, whiteboard notes, and agent avatars
    api('/api/world/metaverse').then((mv) => {
      const serverMv = mv?.ok ? mv.metaverse : null;
      if (!serverMv) return;
      if (serverMv.progress && (serverMv.progress.totalJade || 0) > (progress.totalJade || 0)) {
        progress = { ...DEFAULT_PROG, ...serverMv.progress };
        try { localStorage.setItem(PROG_KEY, JSON.stringify(progress)); } catch {}
        syncProgressUi();
      } else if ((progress.totalJade || 0) > (serverMv.progress?.totalJade || 0)) {
        pushMetaversePatch({ progress });
      }
      if (Array.isArray(serverMv.whiteboardNotes) && serverMv.whiteboardNotes.length > 0 && wbNotes.length === 0) {
        wbNotes = serverMv.whiteboardNotes.slice(0, 12);
        try { localStorage.setItem(WB_KEY, JSON.stringify(wbNotes)); } catch {}
      } else if (wbNotes.length > 0 && (!serverMv.whiteboardNotes || serverMv.whiteboardNotes.length === 0)) {
        pushMetaversePatch({ whiteboardNotes: wbNotes });
      }
      if (serverMv.agentAvatars && Object.keys(serverMv.agentAvatars).length > 0) {
        let localAv = {};
        try { localAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}
        const merged = { ...serverMv.agentAvatars, ...localAv };
        try { localStorage.setItem('yongyeon_agent_avatars_v1', JSON.stringify(merged)); } catch {}
        renderSpiritsRail();
        getStage()?.update?.(getWorld());
      }
    }).catch(() => {});
  }

  return {
    mount,
    awardJade,
    spawnCheerParticles,
    syncProgressUi,
    closePopoversIfOpen: () => {
      if (wbPanel && !wbPanel.hidden) { wbPanel.hidden = true; return true; }
      if (rewardsPopover && !rewardsPopover.hidden) { rewardsPopover.hidden = true; return true; }
      return false;
    },
  };
}
