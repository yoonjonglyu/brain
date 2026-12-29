// apps/yongyeon/src/renderers/web-play/play/progression-hud.js
// Play domain HUD: Jade Points, Rewards Shop, Player Title, and VTuber Cheer Particles.
// Architectural invariant: MUST NOT import from ../work/.

const PROG_KEY = 'yongyeon_metaverse_progress_v1';
const DEFAULT_PROG = { jade: 35, totalJade: 35, sessions: 0, streak: 0, unlocked: [] };

const REWARD_CATALOG = [
  { id: 'petals', cost: 30, icon: '🌸', ko: '벚꽃 꽃잎 이펙트', en: 'Sakura Petals Cheer', descKo: '월드 위로 벚꽃잎 리액션 흩뿌리기', descEn: 'Shower sakura petals across the world', particles: ['🌸', '🌺', '✨'], emote: 'celebrate' },
  { id: 'lanterns', cost: 45, icon: '🏮', ko: '별빛 등불 띄우기', en: 'Starlight Lanterns', descKo: '청옥·금빛 등불을 하늘로 띄우기', descEn: 'Release warm lanterns into the sky', particles: ['🏮', '✨', '🌟'], emote: 'tea' },
  { id: 'matcha', cost: 60, icon: '🍵', ko: '황금 말차 선물', en: 'Golden Matcha Gift', descKo: '아리아에게 특별한 차 선물 + 감사 모션', descEn: 'Gift premium matcha with special Aria reaction', particles: ['🍵', '💚', '✨'], emote: 'tea', clip: 'emote_tea_ceremony' },
  { id: 'aurora_filter', cost: 80, icon: '✨', ko: '오로라 포토 필터', en: 'Aurora Photo Filter', descKo: '포토부스 특수 오로라 필터 해금', descEn: 'Unlock special Aurora filter in Photo Booth', particles: ['✨', '🌌', '💎'], emote: 'celebrate' },
  { id: 'starburst', cost: 100, icon: '🎆', ko: '축포 스타버스트', en: 'Superchat Starburst', descKo: '대형 버튜버 응원 축포 이펙트', descEn: 'Grand VTuber celebration burst', particles: ['🎆', '🎉', '⭐', '💎'], emote: 'celebrate', clip: 'emote_celebrate_twirl' },
  { id: 'guardian_title', cost: 150, icon: '👑', ko: '용연 수호자 칭호', en: 'Yongyeon Guardian Title', descKo: '스페셜 수호자 배지 활성화', descEn: 'Activate special Guardian badge', particles: ['👑', '🐉', '✨'], emote: 'wave', clip: 'emote_warm_wave' },
];

export function createProgressionHudController({
  api,
  escapeHtml,
  t,
  getLang,
  getWorld,
  getStage,
  soundscape,
  triggerEmote,
  renderSpiritsRail,
  onOpenAuroraFilter,
}) {
  const reactionLayer = document.getElementById('reaction-layer');
  const rewardsPopover = document.getElementById('rewards-popover');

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
  let codexCount = 0;
  let inventoryCount = 0;

  const pushMetaversePatch = (patch) => {
    api('/api/world/metaverse', { method: 'POST', body: JSON.stringify(patch) }).catch(() => {});
  };
  const cacheProgress = () => {
    try { localStorage.setItem(PROG_KEY, JSON.stringify(progress)); } catch {}
  };
  const saveProgress = () => {
    cacheProgress();
    pushMetaversePatch({ progress });
  };

  const applySnapshot = (snapshot) => {
    if (!snapshot?.profile) return;
    progress = {
      ...DEFAULT_PROG,
      jade: Number(snapshot.profile.jade ?? progress.jade),
      totalJade: Number(snapshot.profile.totalJade ?? progress.totalJade),
      sessions: Number(snapshot.profile.sessions ?? progress.sessions),
      streak: Number(snapshot.profile.streak ?? progress.streak),
      unlocked: Array.isArray(snapshot.unlocked) ? [...snapshot.unlocked] : progress.unlocked,
    };
    codexCount = Array.isArray(snapshot.codex) ? snapshot.codex.length : codexCount;
    inventoryCount = Array.isArray(snapshot.inventory) ? snapshot.inventory.length : inventoryCount;
    cacheProgress();
    syncProgressUi();
    if (rewardsPopover && !rewardsPopover.hidden) renderRewardsPopover();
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

  const recordFocusSession = ({ minutes = 25, reward = 0 } = {}) => {
    progress.sessions += 1;
    progress.streak += 1;
    if (reward > 0) {
      progress.jade += reward;
      progress.totalJade += reward;
    }
    cacheProgress();
    syncProgressUi();
    if (rewardsPopover && !rewardsPopover.hidden) renderRewardsPopover();
    spawnCheerParticles(['🎉', '💎', '✨', '🌸'], 22);
    const stg = getStage();
    if (stg?.mode === '3d') stg.playMotionClip?.('emote_celebrate_twirl', { once: true });
    api('/api/play/progression/focus-session', {
      method: 'POST',
      body: JSON.stringify({ minutes, reward }),
    }).then((res) => {
      if (res?.ok && res.progression) applySnapshot(res.progression);
    }).catch(() => {});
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
        <span class="mini-chip">🎒 ${inventoryCount} · 📖 ${codexCount}</span>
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
      btn.addEventListener('click', async () => {
        if (!owned) {
          if (progress.jade < item.cost) return;
          try {
            const res = await api('/api/play/progression/unlock', {
              method: 'POST',
              body: JSON.stringify({ itemId: item.id }),
            });
            if (res?.ok && res.progression) {
              applySnapshot(res.progression);
            } else {
              return;
            }
          } catch {
            progress.jade -= item.cost;
            progress.unlocked.push(item.id);
            saveProgress();
            syncProgressUi();
            renderRewardsPopover();
          }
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

  function mount() {
    document.getElementById('btn-rewards-toggle')?.addEventListener('click', () => {
      if (!rewardsPopover) return;
      const willOpen = rewardsPopover.hidden;
      rewardsPopover.hidden = !willOpen;
      if (willOpen) renderRewardsPopover();
    });
    syncProgressUi();

    // Hydrate from unified SQLite Play progression SSOT (1-time legacy migration)
    api('/api/play/progression').then(async (res) => {
      if (!res?.ok || !res.progression) return;
      if (!res.progression.profile?.migratedLegacyAt) {
        const mig = await api('/api/play/progression/migrate', {
          method: 'POST',
          body: JSON.stringify(progress),
        }).catch(() => null);
        if (mig?.ok && mig.progression) {
          applySnapshot(mig.progression);
          return;
        }
      }
      applySnapshot(res.progression);
    }).catch(() => {});

    // Hydrate agent avatar metadata from legacy metaverse store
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
      if (serverMv.agentAvatars && Object.keys(serverMv.agentAvatars).length > 0) {
        let localAv = {};
        try { localAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}
        const merged = { ...serverMv.agentAvatars, ...localAv };
        try { localStorage.setItem('yongyeon_agent_avatars_v1', JSON.stringify(merged)); } catch {}
        renderSpiritsRail?.();
        getStage()?.update?.(getWorld());
      }
    }).catch(() => {});
  }

  return {
    mount,
    applySnapshot,
    awardJade,
    recordFocusSession,
    spawnCheerParticles,
    syncProgressUi,
    closeIfOpen: () => {
      if (rewardsPopover && !rewardsPopover.hidden) {
        rewardsPopover.hidden = true;
        return true;
      }
      return false;
    },
  };
}
