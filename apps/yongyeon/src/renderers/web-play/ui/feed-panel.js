// apps/yongyeon/src/renderers/web-play/ui/feed-panel.js
// Top HUD, Proactive Brief, Onboarding/Setup cards, Feed stream, Routines, Events/Observation digest, Rollout Simulator, Replay & Backup.

export function createFeedPanelController({
  state,
  api,
  escapeHtml,
  t,
  getLang,
  soundscape,
  showSpeech,
  applyWorld,
  switchTab,
  ensureStageInitialized,
  updateCameraHud,
}) {
  function renderTopHud() {
    if (!state.world) return;
    const mode = state.bridge?.mode || 'standalone';
    const pb = document.getElementById('pill-bridge');
    if (pb) {
      pb.className = `pill ${mode === 'brain-api' ? 'live' : mode === 'local-db-mirror' ? 'mirror' : ''}`;
      pb.textContent = mode === 'brain-api' ? 'Brain API' : mode === 'local-db-mirror' ? '로컬 DB 미러' : '독립 성역';
    }

    const pendingCount = (state.world.pendingApprovals || []).filter((g) => g.status === 'needs_input').length;
    const badge = document.getElementById('badge-pending');
    if (badge) {
      badge.textContent = String(pendingCount);
      badge.hidden = pendingCount === 0;
    }

    const orbScore = document.getElementById('orb-hunt-score');
    if (orbScore) {
      const mg = state.world.miniGame;
      if (mg?.kind === 'orb_hunt' && (mg.active || mg.score > 0)) {
        orbScore.textContent = `${mg.score}/${mg.total}`;
        orbScore.hidden = false;
      } else {
        orbScore.hidden = true;
      }
    }
    soundscape.setWeather?.(state.world.atmosphere?.weather);

    const atmoMapKo = { clear: '맑음', mist: '물안개', rain: '비', dusk: '황혼', night: '밤빛', dawn: '새벽', day: '낮', moonlit: '달빛' };
    const weatherRaw = String(state.world.atmosphere?.weather || 'clear');
    const lightRaw = String(state.world.atmosphere?.lighting || 'day');
    const isEn = getLang() === 'en';
    const weatherLabel = isEn ? weatherRaw : (atmoMapKo[weatherRaw] || weatherRaw);
    const lightLabel = isEn ? lightRaw : (atmoMapKo[lightRaw] || lightRaw);
    const tickBadge = document.getElementById('stage-tick-badge');
    const weatherBadge = document.getElementById('stage-weather-badge');
    const themeBtn = document.getElementById('btn-theme');
    if (tickBadge) tickBadge.textContent = `${weatherLabel} · ${lightLabel}`;
    if (weatherBadge) weatherBadge.textContent = weatherRaw;
    if (themeBtn) themeBtn.textContent = state.theme === 'night' ? '☀️' : '🌙';
  }

  function renderOnboardingCard() {
    const card = document.getElementById('onboarding-card');
    const list = document.getElementById('onboarding-steps');
    if (!card || !list) return;
    if (localStorage.getItem('yongyeon_onboarding_dismissed') === '1') {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    const mode = state.bridge?.mode || state.setupData?.bridgeMode || 'standalone';
    const brainDone = mode !== 'standalone';
    const crewCount = (state.world?.entities || []).filter((e) => e.id !== 'aria' && (e.kind === 'agent_bot' || e.kind === 'bot' || e.kind === 'peer_bot' || e.kind === 'visitor')).length;
    const crewDone = crewCount > 0;
    const avatarDone = Boolean(state.currentAvatarMeta?.url);

    const steps = [
      {
        done: brainDone,
        title: t('onboard.stepBrain'),
        meta: mode === 'brain-api' ? 'Brain API' : mode === 'local-db-mirror' ? 'Local DB Mirror' : 'Standalone',
        btnLabel: t('onboard.syncBtn'),
        onClick: async () => {
          const res = await api('/api/world/sync', { method: 'POST' });
          if (res?.ok) {
            applyWorld(res.world, res.bridge);
            await refreshBrief();
            showSpeech(`동기화 완료 (${res.sync?.mode || mode})`);
          }
        },
      },
      {
        done: crewDone,
        title: t('onboard.stepCrew'),
        meta: crewDone ? `${crewCount}` : '0',
        btnLabel: crewDone ? t('onboard.officeBtn') : t('onboard.seedBtn'),
        onClick: async () => {
          if (!crewDone) {
            const res = await api('/api/world/hideout/seed', { method: 'POST', body: '{}' });
            if (res?.ok) {
              applyWorld(res.world);
              soundscape.playChime('greet');
              showSpeech(`아지트 팀 ${res.bots?.length || 0}명이 각 구역에 자리했어요!`);
            }
          } else {
            state.preferredRenderer = '2d';
            switchTab('work');
            await ensureStageInitialized();
          }
        },
      },
      {
        done: avatarDone,
        title: t('onboard.stepStudio'),
        meta: avatarDone ? (state.currentAvatarMeta.format || 'vrm').toUpperCase() : 'Aria',
        btnLabel: t('onboard.liveBtn'),
        onClick: () => switchTab('live'),
      },
    ];

    list.innerHTML = '';
    for (const s of steps) {
      const row = document.createElement('div');
      row.className = `onboard-step${s.done ? ' done' : ''}`;
      row.innerHTML = `<div class="onboard-step-info"><strong>${s.done ? '✓ ' : '○ '}${escapeHtml(s.title)}</strong><span>${escapeHtml(s.meta)}</span></div>`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm';
      btn.textContent = s.btnLabel;
      btn.addEventListener('click', s.onClick);
      row.appendChild(btn);
      list.appendChild(row);
    }
  }

  function renderSetupCard() {
    const s = state.setupData || state.briefData?.alreadyKnowsSetup;
    if (!s) return;
    const mb = document.getElementById('setup-mode-badge');
    if (mb) {
      mb.textContent = s.bridgeMode || s.mode || 'standalone';
      mb.className = `status-badge ${mb.textContent === 'standalone' ? 'badge-needs-input' : 'badge-ready'}`;
    }

    const gw = s.gateway || {};
    const modelName = s.defaultModel || s.models?.defaultModel || '미연결';
    const stageText = s.stages?.planner || s.models?.stages?.planner || '-';
    const items = [
      ['게이트웨이 버전', gw.version || s.gatewayVersion ? `v${gw.version || s.gatewayVersion} (${gw.commit || s.gatewayCommit || ''})` : '미감지'],
      ['Telegram 연결', gw.telegram || s.telegramConnected ? '연결됨' : '오프라인'],
      ['기본 모델', modelName],
      ['Planner 모델', stageText],
      ['Dolls DB 미러', s.dollsDbPresent ? '읽기 전용 연결됨' : '없음'],
      ['Tasks DB 미러', s.tasksDbPresent ? '읽기 전용 연결됨' : '없음'],
    ];
    const grid = document.getElementById('setup-grid');
    if (grid) {
      grid.innerHTML = items
        .map(([k, v]) => `<div class="setup-item"><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></div>`)
        .join('');
    }
  }

  function renderBrief() {
    const briefData = state.briefData;
    if (!briefData) return;
    const greetingEl = document.getElementById('brief-greeting');
    const headlineEl = document.getElementById('brief-headline');
    const eyebrowEl = document.getElementById('brief-eyebrow');
    if (greetingEl) greetingEl.textContent = briefData.greeting;
    if (headlineEl) headlineEl.textContent = briefData.headline;
    if (eyebrowEl) eyebrowEl.textContent = `${t('feed.eyebrow')} · ${briefData.stats.lighting} / ${briefData.stats.weather}`;

    const metrics = document.getElementById('brief-metrics');
    if (metrics) {
      metrics.innerHTML = [
        `에너지 ${briefData.stats.energy}%`,
        `연못 맑기 ${briefData.stats.clarity}%`,
        `정령 ${briefData.stats.spiritsCount}`,
        `유물 ${briefData.stats.relicsCount}`,
        `방문객 ${briefData.stats.visitorsCount}`,
      ].map((txt) => `<span class="metric-chip">${escapeHtml(txt)}</span>`).join('');
    }

    const pri = document.getElementById('brief-priorities');
    if (pri) {
      pri.innerHTML = '';
      for (const p of briefData.priorities || []) {
        const btn = document.createElement('button');
        btn.className = `btn btn-sm ${p.level === 'needs_input' ? 'btn-amber' : ''}`;
        btn.textContent = p.label;
        btn.onclick = async () => {
          if (p.actionType === 'routine') await runRoutine(p.target);
          else if (p.actionType === 'act') {
            const res = await api('/api/world/act', { method: 'POST', body: JSON.stringify(p.payload) });
            if (res.ok) { applyWorld(res.world); refreshBrief(); }
          } else if (p.actionType === 'open_tab') switchTab(p.target);
        };
        pri.appendChild(btn);
      }
      const jumpBtn = document.createElement('button');
      jumpBtn.className = 'btn btn-sm btn-primary';
      jumpBtn.textContent = '용연에서 Aria 만나기 →';
      jumpBtn.onclick = async () => {
        switchTab('play');
        await ensureStageInitialized();
        state.activeCamPreset = 'walk';
        document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
        state.stage?.walkToAria?.();
        updateCameraHud();
      };
      pri.appendChild(jumpBtn);
    }

    renderSetupCard();
    renderOnboardingCard();
  }

  function renderFeed() {
    if (!state.world) return;
    const stream = document.getElementById('feed-stream');
    if (!stream) return;
    stream.innerHTML = '';

    const items = [];
    for (const c of state.world.feedCards || []) {
      items.push({ kind: 'card', seq: c.seq || 0, at: c.at, data: c });
    }
    for (const m of (state.world.recentMessages || []).slice(-16)) {
      items.push({ kind: 'msg', seq: m.seq || 0, at: m.at, data: m });
    }
    items.sort((a, b) => (b.seq - a.seq) || String(b.at).localeCompare(String(a.at)));

    if (items.length === 0) {
      stream.innerHTML = `
        <div class="feed-card aria-msg">
          <div class="feed-card-head">
            <span class="feed-card-title">Aria가 용연에서 깨어났어요</span>
            <span class="status-badge badge-ready">준비됨</span>
          </div>
          <p class="feed-card-body">아래 입력창에서 말을 걸거나, "만들기 · 예측" 탭에서 신사 루틴을 실행해 보세요.</p>
        </div>`;
      return;
    }

    for (const item of items) {
      if (item.kind === 'card') {
        const c = item.data;
        const div = document.createElement('div');
        const isPending = c.status === 'needs_input' && c.meta?.gateId;
        div.className = `feed-card ${isPending ? 'approval' : ''}`;
        const badgeClass =
          c.status === 'working' ? 'badge-working' :
          c.status === 'needs_input' ? 'badge-needs-input' :
          c.status === 'rejected' ? 'badge-rejected' : 'badge-ready';
        const badgeLabel =
          c.status === 'working' ? '진행 중' :
          c.status === 'needs_input' ? '확인 필요' :
          c.status === 'rejected' ? '거절됨' : '완료';

        div.innerHTML = `
          <div class="feed-card-head">
            <span class="feed-card-title">${escapeHtml(c.title)}</span>
            <span class="status-badge ${badgeClass}">${badgeLabel}</span>
          </div>
          <p class="feed-card-body">${escapeHtml(c.body)}</p>
          <div class="feed-card-meta">${escapeHtml(c.kind)}${c.kind === 'proactive' && c.meta?.botId ? ` · ${escapeHtml(c.meta.botId)}` : ''} · #${c.seq || 0}</div>
        `;

        if (isPending) {
          const actions = document.createElement('div');
          actions.className = 'approval-actions';
          const btnOk = document.createElement('button');
          btnOk.className = 'btn btn-primary btn-sm';
          btnOk.textContent = '승인 (객청 차 대접)';
          btnOk.onclick = () => resolveGate(c.meta.gateId, 'approve');
          const btnNo = document.createElement('button');
          btnNo.className = 'btn btn-danger btn-sm';
          btnNo.textContent = '거절 (배웅)';
          btnNo.onclick = () => resolveGate(c.meta.gateId, 'reject');
          actions.append(btnOk, btnNo);
          div.appendChild(actions);
        }
        stream.appendChild(div);
      } else {
        const m = item.data;
        const div = document.createElement('div');
        div.className = `feed-card ${m.actorId === 'user' ? 'user-msg' : 'aria-msg'}`;
        div.innerHTML = `
          <div class="feed-card-meta">${escapeHtml(m.name)} · #${m.seq}</div>
          <p class="feed-card-body">${escapeHtml(m.text)}</p>
        `;
        stream.appendChild(div);
      }
    }
  }

  function renderRoutines() {
    const list = document.getElementById('routine-list');
    if (!list) return;
    list.innerHTML = '';
    for (const r of state.routines) {
      const card = document.createElement('div');
      card.className = 'routine-card';
      card.innerHTML = `
        <div>
          <h4>${escapeHtml(r.title)} ${r.requiresApproval ? '<span class="status-badge badge-needs-input">승인 포함</span>' : ''}</h4>
          <p>${escapeHtml(r.desc)}</p>
        </div>
      `;
      const btn = document.createElement('button');
      btn.className = 'btn btn-primary btn-sm';
      btn.textContent = '실행';
      btn.onclick = () => runRoutine(r.id);
      card.appendChild(btn);
      list.appendChild(card);
    }
  }

  function fetchObservationDigest() {
    api('/api/world/observation').then((d) => {
      if (!d?.ok) return;
      const digestEl = document.getElementById('obs-digest');
      const tokensEl = document.getElementById('obs-tokens');
      if (digestEl) digestEl.textContent = d.digest;
      if (tokensEl) tokensEl.textContent = `~${d.approxTokens} tokens`;
    }).catch(() => {});
  }

  function renderEventsAndObs() {
    if (!state.world) return;
    const list = document.getElementById('event-list');
    if (list) {
      list.innerHTML = '';
      for (const ev of (state.world.recentEvents || []).slice(0, 18)) {
        const item = document.createElement('div');
        item.className = 'event-item';
        item.innerHTML = `<strong>#${ev.seq} [${escapeHtml(ev.actionType)}]</strong> ${escapeHtml(ev.summary)}`;
        list.appendChild(item);
      }
    }
    const obsDetails = document.querySelector('.obs-details');
    if (obsDetails?.open) {
      fetchObservationDigest();
    }
  }

  async function refreshBrief() {
    const res = await api('/api/world/brief').catch(() => null);
    if (res?.ok) {
      state.briefData = res.brief;
      state.setupData = res.setup;
      renderBrief();
    }
  }

  async function runRoutine(routineId) {
    const res = await api(`/api/world/routines/${encodeURIComponent(routineId)}/run`, { method: 'POST' });
    if (res?.ok) {
      applyWorld(res.world);
      await refreshBrief();
      if (res.card) showSpeech(res.card.title);
      switchTab('feed');
    }
  }

  async function resolveGate(gateId, decision) {
    const res = await api(`/api/world/approvals/${encodeURIComponent(gateId)}`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    if (res?.ok) {
      applyWorld(res.world);
      await refreshBrief();
    }
  }

  async function runRollout(goalText) {
    const res = await api('/api/world/simulate', {
      method: 'POST',
      body: JSON.stringify({ goal: goalText || '다음 최적 행동 탐색' }),
    });
    if (!res?.ok) return;
    state.lastSim = res.simulation;
    const box = document.getElementById('sim-results');
    if (!box) return;
    box.innerHTML = '';
    state.lastSim.evaluations.forEach((ev, idx) => {
      const energyPct = Math.max(0, Math.min(100, 50 + ev.energyDelta * 2.5));
      const clarityPct = Math.max(0, Math.min(100, 50 + ev.pondClarityDelta * 250));
      const confPct = typeof ev.confidence === 'number' ? Math.round(ev.confidence * 100) : null;
      const gateLabel =
        ev.gateDecision === 'execute' ? '자동 실행 가능' :
        ev.gateDecision === 'escalate' ? '검증 권장' :
        ev.gateDecision === 'hitl' ? '승인 필요' : null;
      const gateClass =
        ev.gateDecision === 'execute' ? 'badge-ready' :
        ev.gateDecision === 'escalate' ? 'badge-working' : 'badge-needs-input';
      const card = document.createElement('div');
      card.className = `sim-card ${idx === 0 ? 'best' : ''}`;
      card.innerHTML = `
        <div class="sim-card-head">
          <span>${idx === 0 ? '★ ' : ''}${escapeHtml(ev.label)}</span>
          <span class="status-badge ${ev.valid ? 'badge-ready' : 'badge-rejected'}">점수 ${ev.driveUtilityScore}</span>
        </div>
        <div>${escapeHtml(ev.predictedSummary)} · 리스크 ${ev.riskScore}${confPct !== null ? ` · 신뢰도 ${confPct}%` : ''}</div>
        ${gateLabel ? `<div><span class="status-badge ${gateClass}">${gateLabel}</span></div>` : ''}
        <div class="delta-bar-wrap">
          <span>에너지 변화 (${ev.energyDelta >= 0 ? '+' : ''}${ev.energyDelta})</span>
          <div class="delta-bar"><i style="width:${energyPct}%"></i></div>
          <span>연못 맑기 변화 (${ev.pondClarityDelta >= 0 ? '+' : ''}${ev.pondClarityDelta})</span>
          <div class="delta-bar"><i style="width:${clarityPct}%"></i></div>
        </div>
      `;
      const btn = document.createElement('button');
      btn.className = idx === 0 ? 'btn btn-primary btn-sm' : 'btn btn-sm';
      btn.textContent = '이 계획 실행 (Commit)';
      btn.disabled = !ev.traceId;
      btn.onclick = async () => {
        btn.disabled = true;
        const c = await api('/api/world/commit-plan', {
          method: 'POST',
          body: JSON.stringify({ traceId: ev.traceId }),
        });
        if (c.ok) {
          applyWorld(c.world);
          await refreshBrief();
          showSpeech(`계획 실행 완료 (예측 오차 ${c.errorCheck?.predictionError ?? 0})`);
        } else {
          if (c.world) applyWorld(c.world);
          showSpeech(c.error || 'Plan is no longer executable. Simulate again.');
        }
      };
      card.appendChild(btn);
      box.appendChild(card);
    });
  }

  async function refreshRolloutAnalytics() {
    const replaySlider = document.getElementById('replay-slider');
    const replaySeqLabel = document.getElementById('replay-seq-label');
    const analyticsKpis = document.getElementById('analytics-kpis');
    const analyticsSpark = document.getElementById('analytics-sparkline');
    const maxSeq = state.world?.clock?.tickSeq || 0;
    if (replaySlider) {
      replaySlider.max = String(maxSeq);
      replaySlider.value = String(maxSeq);
    }
    if (replaySeqLabel) replaySeqLabel.textContent = `#${maxSeq}`;

    const res = await api('/api/world/rollouts/analytics').catch(() => null);
    if (!res?.ok) return;
    if (analyticsKpis) {
      analyticsKpis.innerHTML = [
        `총 트레이스 ${res.totalTraces}`,
        `실행 커밋 ${res.committedCount}`,
        `평균 예측 오차 ${res.avgPredictionError !== null ? res.avgPredictionError : '-'}`,
        `최고 예상 점수 ${res.bestPredictedScore !== null ? res.bestPredictedScore : '-'}`,
      ].map((txt) => `<span class="mini-chip">${escapeHtml(txt)}</span>`).join('');
    }
    if (analyticsSpark) {
      const pts = res.trend || [];
      if (pts.length === 0) {
        analyticsSpark.innerHTML = '<p class="panel-note">롤아웃 계획을 실행하면 예측 오차 추이가 여기에 그려져요.</p>';
      } else {
        const w = 360;
        const h = 48;
        const maxE = Math.max(0.1, ...pts.map((p) => Number(p.predictionError || 0)));
        const poly = pts.map((p, i) => {
          const x = pts.length === 1 ? w / 2 : (i / (pts.length - 1)) * (w - 12) + 6;
          const y = h - 6 - (Number(p.predictionError || 0) / maxE) * (h - 14);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        }).join(' ');
        analyticsSpark.innerHTML = `<svg width="100%" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="예측 오차 추이"><polyline fill="none" stroke="var(--celadon)" stroke-width="2.2" points="${poly}" /></svg>`;
      }
    }
  }

  function mount() {
    document.getElementById('btn-sync')?.addEventListener('click', async () => {
      const res = await api('/api/world/sync', { method: 'POST' });
      if (res.ok) {
        applyWorld(res.world, res.bridge);
        await refreshBrief();
        showSpeech(`동기화 완료 (${res.sync.mode})`);
      }
    });
    document.getElementById('btn-brief-refresh')?.addEventListener('click', refreshBrief);
    document.getElementById('btn-tick')?.addEventListener('click', async () => {
      const res = await api('/api/world/act', { method: 'POST', body: JSON.stringify({ type: 'tick' }) });
      if (res.ok) { applyWorld(res.world); refreshBrief(); }
    });
    document.getElementById('btn-spawn-spirit')?.addEventListener('click', async () => {
      const seq = (state.world?.clock?.tickSeq || 0) + 1;
      const res = await api('/api/world/act', {
        method: 'POST',
        body: JSON.stringify({
          type: 'spawn_spirit',
          spiritId: `spirit_demo_${seq}`,
          name: `연못 등불 정령 #${seq}`,
          role: 'task',
          zoneId: state.selectedZoneId === 'courtyard' ? 'pond' : state.selectedZoneId,
        }),
      });
      if (res.ok) applyWorld(res.world);
    });
    document.getElementById('btn-orb-hunt')?.addEventListener('click', async () => {
      const res = await api('/api/world/minigame/orb-hunt/start', { method: 'POST', body: '{}' });
      if (res?.ok) {
        applyWorld(res.world);
        soundscape.playChime('greet');
        showSpeech('✨ 여의주 빛 모으기 시작! 5개 구역의 빛을 모아보세요 ([E] 또는 2D 클릭).');
      }
    });
    document.getElementById('btn-invite-visitor')?.addEventListener('click', () => runRoutine('visitor_tea'));
    document.getElementById('btn-run-sim')?.addEventListener('click', () => {
      runRollout(document.getElementById('sim-goal')?.value || '');
    });
    document.querySelector('.obs-details')?.addEventListener('toggle', (ev) => {
      if (ev.currentTarget?.open) fetchObservationDigest();
    });

    const replaySlider = document.getElementById('replay-slider');
    const replaySeqLabel = document.getElementById('replay-seq-label');
    const replayPreview = document.getElementById('replay-preview');
    replaySlider?.addEventListener('input', async (ev) => {
      const seq = Number(ev.target.value) || 0;
      if (replaySeqLabel) replaySeqLabel.textContent = `#${seq}`;
      const res = await api(`/api/world/replay?seq=${seq}`).catch(() => null);
      if (res?.ok && replayPreview) {
        const s = res.snapshot;
        replayPreview.textContent = `tick #${s.tickSeq} (${s.lighting}/${s.weather}) · Aria: ${s.ariaZoneId} (에너지 ${s.ariaEnergy ?? '-'}%) · 연못 맑기 ${Math.round((s.pondClarity ?? 0) * 100)}% · 존재 ${s.entitiesCount} · 유물 ${s.relicsCount} · 퀘스트 ${s.questsCount}`;
      }
    });
    document.getElementById('btn-refresh-analytics')?.addEventListener('click', refreshRolloutAnalytics);
    document.getElementById('btn-export-backup')?.addEventListener('click', async () => {
      const res = await api('/api/world/backup').catch(() => null);
      if (!res?.ok) return;
      const blob = new Blob([JSON.stringify(res.backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `yongyeon-backup-${res.backup.tickSeq}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showSpeech('성역 백업 JSON을 저장했어요! (비밀/토큰/개인키 제외)');
    });

    document.getElementById('btn-onboard-dismiss')?.addEventListener('click', () => {
      localStorage.setItem('yongyeon_onboarding_dismissed', '1');
      renderOnboardingCard();
    });

    refreshRolloutAnalytics();
  }

  return {
    mount,
    renderTopHud,
    renderBrief,
    renderOnboardingCard,
    renderSetupCard,
    renderFeed,
    renderRoutines,
    renderEventsAndObs,
    refreshBrief,
    runRoutine,
    resolveGate,
    runRollout,
    refreshRolloutAnalytics,
  };
}
