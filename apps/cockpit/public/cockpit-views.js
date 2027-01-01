// src/server/web/cockpit-views.js
// Mission Control Overview, RSI Evolution Console, Live Agent Inspector, Session Switcher & Ctrl+K Palette
(function () {
  'use strict';

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function tr(key, vars) {
    if (typeof t === 'function') return t(key, vars);
    return key;
  }

  function formatDuration(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return tr('ovDurHours', { h, m });
    if (m > 0) return tr('ovDurMins', { m, s: rem });
    return tr('ovDurSecs', { s: rem });
  }

  function formatCountdown(isoTarget) {
    if (!isoTarget) return '--:--:--';
    const diffSec = Math.floor((new Date(isoTarget).getTime() - Date.now()) / 1000);
    if (!Number.isFinite(diffSec)) return '--:--:--';
    if (diffSec <= 0) return tr('ovCronDueNow');
    const h = Math.floor(diffSec / 3600);
    const m = Math.floor((diffSec % 3600) / 60);
    const s = diffSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `T-${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  function channelBadgeIcon(channel) {
    if (channel === 'telegram') return '✈️';
    if (channel === 'cron') return '⏰';
    if (channel === 'slack') return '💬';
    if (channel === 'discord') return '🎮';
    return '🕸️';
  }

  // ── 1. View Routing (Overview / Chat / Deck / RSI / Dolls) ──────────────────
  function renderActiveView(view) {
    const ovEl = document.getElementById('view-overview');
    const chatEl = document.getElementById('chat-workspace');
    const deckEl = document.getElementById('view-deck');
    const rsiEl = document.getElementById('view-rsi');
    const dollsEl = document.getElementById('view-dolls');
    const dockEl = document.getElementById('prompt-dock');
    const compStrip = document.getElementById('companion-strip');

    if (ovEl) ovEl.style.display = view === 'overview' ? 'block' : 'none';
    if (deckEl) deckEl.style.display = view === 'deck' ? 'block' : 'none';
    if (rsiEl) rsiEl.style.display = view === 'rsi' ? 'block' : 'none';
    if (dollsEl) dollsEl.style.display = view === 'dolls' ? 'block' : 'none';
    if (chatEl) chatEl.style.display = view === 'chat' ? 'flex' : 'none';
    if (dockEl) dockEl.style.display = view === 'chat' ? 'block' : 'none';
    if (view !== 'chat') window.BrainCompanion?.stopVoice?.();
    if (compStrip && view !== 'chat') {
      compStrip.style.display = 'none';
    } else if (compStrip && view === 'chat') {
      if (window._brainCompanionState && window.BrainCompanion?.updateFromState) {
        window.BrainCompanion.updateFromState(window._brainCompanionState);
      } else if (window._brainDollSnapshot && window.BrainCompanion?.syncDollIdle) {
        window.BrainCompanion.syncDollIdle(window._brainDollSnapshot);
      }
    }

    const navMap = {
      overview: document.getElementById('nav-view-overview'),
      chat: document.getElementById('nav-view-chat'),
      deck: document.getElementById('nav-view-deck'),
      rsi: document.getElementById('nav-view-rsi'),
      dolls: document.getElementById('nav-view-dolls'),
    };
    Object.keys(navMap).forEach((k) => {
      if (navMap[k]) navMap[k].classList.toggle('is-active', k === view);
    });
  }

  // ── 2. Mission Control Overview Rendering ───────────────────────────────────
  function renderOverview(ov) {
    if (!ov) return;

    const rsiBadge = document.getElementById('nav-rsi-badge');
    if (rsiBadge) {
      const pending = ov.rsi?.pendingCount || 0;
      rsiBadge.textContent = String(pending);
      rsiBadge.style.display = pending > 0 ? 'inline-flex' : 'none';
    }

    const dollBadge = document.getElementById('nav-doll-badge');
    if (dollBadge) {
      if (ov.doll?.mounted) {
        const pendingAnchors = Number(ov.doll.pendingAnchors || 0);
        dollBadge.textContent = pendingAnchors > 0 ? String(pendingAnchors) : 'ON';
        dollBadge.style.display = 'inline-flex';
      } else {
        dollBadge.style.display = 'none';
      }
    }

    const pulseStrip = document.getElementById('ov-pulse-strip');
    if (pulseStrip) {
      const gwOn = Boolean(ov.gateway?.daemonRunning);
      const tgOn = Boolean(ov.gateway?.telegramConnected);
      const installMode = ov.runtime?.installMode || 'git';
      const dollChipText = ov.doll?.mounted
        ? `🐉 ${ov.doll.name} (${uiEnumLabel('mood', ov.doll.mood)}/${uiEnumLabel('activity', ov.doll.activity)})`
        : `🐉 ${tr('ovDollUnmounted')}`;
      const hostT = ov.telemetry?.host;
      const fatigueT = ov.telemetry?.fatigue;
      const hostLevel = hostT?.pressureLevel || 'nominal';
      const hostLevelLabel = typeof uiEnumLabel === 'function' ? uiEnumLabel('pressure', hostLevel) : hostLevel;
      const hostChipClass = hostLevel === 'nominal' ? 'chip-ok' : 'chip-warn';
      const hostChipHtml = hostT
        ? `<div class="pulse-chip ${hostChipClass} tabular-nums" title="${esc(tr('ovHostPressureTitle', { level: hostLevelLabel, hint: hostT.preferCompactContext ? tr('ovHostCompactHint') : '' }))}">
            <span>⚡ ${esc(hostLevelLabel)}${typeof hostT.cpuUsagePct === 'number' ? ` · CPU ${esc(hostT.cpuUsagePct)}%` : ''} · RAM ${esc(hostT.ramUsedPct)}% · WAL ${esc(hostT.walMb)}MB · P${esc(hostT.recommendedParallelism)}</span>
          </div>`
        : '';
      const fatigueLevel = fatigueT?.level || 'fresh';
      const fatigueLevelLabel = typeof uiEnumLabel === 'function' ? uiEnumLabel('fatigue', fatigueLevel) : fatigueLevel;
      const fatigueScore = Number(fatigueT?.score || 0);
      const fatigueChipClass = fatigueLevel === 'fresh' ? 'chip-muted' : 'chip-warn';
      const fatigueChipHtml = fatigueT
        ? `<div class="pulse-chip ${fatigueChipClass} tabular-nums" title="${esc(tr('ovFatigueTitle', { level: fatigueLevelLabel, score: fatigueScore, action: fatigueT.recommendation || 'continue' }))}">
            <span>🩺 ${esc(fatigueLevelLabel)} (${esc(fatigueScore)}/100)</span>
          </div>`
        : '';
      pulseStrip.innerHTML = `
        <div class="pulse-chip ${gwOn ? 'chip-ok' : 'chip-warn'}">
          <span class="pulse-led ${gwOn ? 'led-ok' : 'led-warn'}"></span>
          <span>${esc(gwOn ? tr('ovGatewayOnline') : tr('ovGatewayOffline'))}${ov.gateway?.pid ? ` (PID ${esc(ov.gateway.pid)})` : ''}</span>
        </div>
        <div class="pulse-chip ${tgOn ? 'chip-ok' : 'chip-muted'}">
          <span>${esc(tgOn ? tr('ovTelegramOn') : tr('ovTelegramOff'))}</span>
        </div>
        <button type="button" class="pulse-chip pulse-chip-btn ${ov.doll?.mounted ? 'chip-ok' : 'chip-muted'}" data-action="goto-view" data-view="dolls">
          <span>${esc(dollChipText)}</span>
        </button>
        ${hostChipHtml}
        ${fatigueChipHtml}
        <div class="pulse-chip chip-muted tabular-nums">
          <span>${esc(tr('ovUptime'))}: ${esc(formatDuration(ov.runtime?.uptimeSec || 0))}</span>
        </div>
        <div class="pulse-chip chip-muted">
          <span>v${esc(ov.runtime?.version || '2.1.0')} · ${esc(installMode)}</span>
        </div>
        <div class="pulse-chip chip-muted tabular-nums">
          <span>${esc(tr('ovSkillsLabel'))}: ${esc(ov.runtime?.skillsCount || 0)}</span>
        </div>
      `;
    }

    // Card 1: Model Router & Circuit Breaker Mesh
    const modelsCard = document.getElementById('ov-models-card');
    if (modelsCard) {
      const registered = ov.models?.registered || [];
      const nodesHtml = registered.map((m, idx) => {
        const isCooldown = m.health === 'cooldown';
        const stateClass = m.isActive ? 'node-active' : (isCooldown ? 'node-cooldown' : 'node-healthy');
        const statusText = m.isActive
          ? tr('ovModelActive')
          : isCooldown
            ? `${tr('ovModelCooldown')} ${m.cooldownRemainingSec}s`
            : tr('ovModelHealthy');
        const connector = idx < registered.length - 1 ? '<span class="mesh-arrow" aria-hidden="true">→</span>' : '';
        return `
          <button type="button" class="model-node ${stateClass}" data-action="switch-model" data-model-id="${esc(m.id)}" title="${esc(tr('ovModelSwitchPrompt'))}">
            <div class="model-node-top">
              <span class="node-dot"></span>
              <span class="model-node-id">${esc(m.id)}</span>
            </div>
            <div class="model-node-meta tabular-nums">
              <span>${esc(m.provider)}</span>
              <span>${esc(statusText)}${m.failureCount > 0 ? ` · ${esc(tr('ovModelFailures'))}:${m.failureCount}` : ''}</span>
            </div>
          </button>${connector}
        `;
      }).join('');

      modelsCard.innerHTML = `
        <div class="bento-card-head">
          <h3>${esc(tr('ovModelsTitle'))}</h3>
          <span class="bento-pill tabular-nums">${esc(ov.models?.active || 'default')}</span>
        </div>
        <div class="model-mesh-pipeline">${nodesHtml || '<div class="empty-hint">-</div>'}</div>
      `;
    }

    // Card 1B: Host System Resources (CPU / RAM / Disk / GPU / Top Processes)
    window.BrainResourceMonitor?.renderOverviewCard?.(ov.telemetry?.resources, ov.telemetry?.host);

    // Card 2: Token & Budget Gauge (Inline SVG Arc)
    const budgetCard = document.getElementById('ov-budget-card');
    if (budgetCard) {
      const b = ov.budget || {};
      const todayUsd = Number(b.todayUsd || 0);
      const monthUsd = Number(b.monthUsd || 0);
      const dailyLimit = b.dailyLimitUsd ? Number(b.dailyLimitUsd) : null;
      const pct = dailyLimit && dailyLimit > 0
        ? Math.min(100, Math.round((todayUsd / dailyLimit) * 100))
        : Math.min(100, Math.round(((Number(b.todayTokens || 0)) / 100000) * 100));
      const radius = 34;
      const circumference = 2 * Math.PI * radius;
      const offset = circumference - (pct / 100) * circumference;
      const strokeColor = pct >= 85 ? 'var(--signal-rose)' : pct >= 60 ? 'var(--signal-amber)' : 'var(--signal-sky)';
      const topModels = Array.isArray(b.byModel) ? b.byModel.slice(0, 4) : [];
      const maxModTokens = Math.max(1, ...topModels.map((x) => Number(x.tokens || 0)));

      budgetCard.innerHTML = `
        <div class="bento-card-head">
          <h3>${esc(tr('ovBudgetTitle'))}</h3>
          <span class="bento-pill">${esc(dailyLimit ? `${tr('ovBudgetLimit')}: $${dailyLimit.toFixed(2)}` : tr('ovBudgetNoLimit'))}</span>
        </div>
        <div class="budget-layout">
          <div class="budget-gauge-wrap">
            <svg width="88" height="88" viewBox="0 0 88 88" class="budget-svg" aria-hidden="true">
              <circle cx="44" cy="44" r="${radius}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="7"></circle>
              <circle cx="44" cy="44" r="${radius}" fill="none" stroke="${strokeColor}" stroke-width="7" stroke-linecap="round"
                stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"
                transform="rotate(-90 44 44)"></circle>
            </svg>
            <div class="budget-gauge-center tabular-nums">${pct}%</div>
          </div>
          <div class="budget-metrics tabular-nums">
            <div class="metric-kv"><span>${esc(tr('ovBudgetToday'))}</span><strong>$${todayUsd.toFixed(4)} (${(typeof formatNumber === 'function' ? formatNumber(Number(b.todayTokens || 0)) : Number(b.todayTokens || 0).toLocaleString())} ${esc(tr('ovBudgetTokUnit'))})</strong></div>
            <div class="metric-kv"><span>${esc(tr('ovBudgetMonth'))}</span><strong>$${monthUsd.toFixed(4)} (${(typeof formatNumber === 'function' ? formatNumber(Number(b.monthTokens || 0)) : Number(b.monthTokens || 0).toLocaleString())} ${esc(tr('ovBudgetTokUnit'))})</strong></div>
          </div>
        </div>
        ${topModels.length > 0 ? `
          <div class="budget-bars">
            <div class="mini-section-lbl">${esc(tr('ovBudgetTopModels'))}</div>
            ${topModels.map((m) => {
              const w = Math.max(6, Math.round((Number(m.tokens || 0) / maxModTokens) * 100));
              return `
                <div class="bar-row tabular-nums">
                  <span class="bar-name">${esc(m.modelId)}</span>
                  <div class="bar-track"><div class="bar-fill" style="width:${w}%"></div></div>
                  <span class="bar-val">${Number(m.tokens || 0).toLocaleString()}</span>
                </div>
              `;
            }).join('')}
          </div>
        ` : ''}
      `;
    }

    // Card 3: 24/7 Cron & Routine Timeline
    const cronsCard = document.getElementById('ov-crons-card');
    if (cronsCard) {
      const crons = ov.assistant?.crons || [];
      const briefings = (ov.assistant?.recentBriefings || []).slice(0, 3);
      const cronRows = crons.length > 0
        ? crons.map((c) => {
            const isPaused = c.status === 'paused';
            const streak = Number(c.failureStreak || 0);
            const dots = [0, 1, 2].map((i) => `<span class="streak-dot ${i < streak ? 'dot-fail' : 'dot-ok'}"></span>`).join('');
            return `
              <div class="cron-row ${isPaused ? 'cron-paused' : ''}">
                <div class="cron-row-main">
                  <div class="cron-title-line">
                    <strong>${esc(c.title)}</strong>
                    <code class="cron-expr">${esc(c.cron || '')}</code>
                    ${c.stateless ? `<span class="mini-badge">${esc(tr('ovCronStateless'))}</span>` : ''}
                    ${c.timezone ? `<span class="mini-badge">${esc(c.timezone)}</span>` : ''}
                    ${c.deliver ? `<span class="mini-badge">→ ${esc(c.deliver)}</span>` : ''}
                  </div>
                  <div class="cron-meta-line tabular-nums">
                    <span class="countdown-pill" data-countdown-target="${esc(c.scheduledAt || '')}">${esc(formatCountdown(c.scheduledAt))}</span>
                    <span class="streak-dots" title="${esc(tr('ovCronFailureStreak', { count: streak }))}">${dots}</span>
                    ${c.error ? `<span class="cron-err-tag" title="${esc(c.error)}">${esc(c.error.slice(0, 48))}</span>` : ''}
                  </div>
                </div>
                <div class="cron-row-actions">
                  <button type="button" class="btn-pill btn-xs" data-action="cron-trigger" data-cron-id="${esc(c.id)}">${esc(tr('ovCronRunNow'))}</button>
                  <button type="button" class="btn-pill btn-xs" data-action="${isPaused ? 'cron-resume' : 'cron-pause'}" data-cron-id="${esc(c.id)}">${esc(isPaused ? tr('ovCronResume') : tr('ovCronPause'))}</button>
                </div>
              </div>
            `;
          }).join('')
        : `<div class="empty-hint">${esc(tr('ovCronsEmpty'))}</div>`;

      const briefingHtml = briefings.length > 0
        ? `<div class="briefing-strip">
             <div class="mini-section-lbl">${esc(tr('ovBriefingsRecent'))}</div>
             ${briefings.map((b) => `
               <div class="briefing-mini-row">
                 <span class="bento-pill">${esc(uiEnumLabel('status', b.status))}</span>
                 <span class="briefing-mini-title">${esc(b.title)}</span>
                 <span class="briefing-mini-sum">${esc(String(b.summary || '').slice(0, 72))}</span>
               </div>
             `).join('')}
           </div>`
        : '';

      cronsCard.innerHTML = `
        <div class="bento-card-head">
          <h3>${esc(tr('ovCronsTitle'))}</h3>
          <span class="bento-pill tabular-nums">${crons.length}</span>
        </div>
        <div class="cron-list">${cronRows}</div>
        ${briefingHtml}
      `;
    }

    // Card 4: RSI Immunity & Active Sessions
    const rsiSessCard = document.getElementById('ov-rsi-sessions-card');
    if (rsiSessCard) {
      const rsi = ov.rsi || { pendingCount: 0, promotedCount: 0, tier0RulesCount: 0 };
      const sessList = (ov.sessions || []).slice(0, 6);
      rsiSessCard.innerHTML = `
        <div class="bento-card-head">
          <h3>${esc(tr('ovRsiTitle'))}</h3>
          <button type="button" class="btn-pill btn-xs" data-action="goto-view" data-view="rsi">${esc(tr('ovRsiOpenConsole'))}</button>
        </div>
        <div class="rsi-kpi-row tabular-nums">
          <div class="kpi-box"><span>${esc(tr('ovRsiTier0'))}</span><strong>${rsi.tier0RulesCount}</strong></div>
          <div class="kpi-box"><span>${esc(tr('ovRsiPending'))}</span><strong class="${rsi.pendingCount > 0 ? 'text-amber' : ''}">${rsi.pendingCount}</strong></div>
          <div class="kpi-box"><span>${esc(tr('ovRsiPromoted'))}</span><strong class="text-emerald">${rsi.promotedCount}</strong></div>
        </div>
        <div class="mini-section-lbl" style="margin-top:12px;">${esc(tr('ovSessionsTitle'))}</div>
        <div class="ov-sessions-mini">
          ${sessList.length > 0 ? sessList.map((s) => `
            <button type="button" class="ov-session-chip" data-action="switch-session" data-session-id="${esc(s.sessionId)}">
              <span>${channelBadgeIcon(s.channel)}</span>
              <span class="truncate">${esc(s.sessionId)}</span>
              <span class="mini-badge tabular-nums">${s.turnCount}</span>
            </button>
          `).join('') : `<div class="empty-hint">${esc(tr('ovSessionsEmpty'))}</div>`}
        </div>
      `;
    }

    // Card 5: System 1 Decision Metrics & Dry-Run Safety Preview
    const decisionCard = document.getElementById('ov-decision-card');
    if (decisionCard) {
      const dec = ov.decision || { totalDecisions: 0, estimatedTokensSaved: 0, brierScore: null, ece: null, bySource: {} };
      const srcEntries = Object.entries(dec.bySource || {});
      const srcSummary = srcEntries.length > 0
        ? srcEntries.map(([k, v]) => `${k}: ${v}`).join(' · ')
        : 'heuristic';
      const brierText = typeof dec.brierScore === 'number' ? dec.brierScore.toFixed(3) : '-';
      const eceText = typeof dec.ece === 'number' ? dec.ece.toFixed(3) : '-';
      decisionCard.innerHTML = `
        <div class="bento-card-head">
          <h3>${esc(tr('ovDecisionTitle'))}</h3>
          <span class="bento-pill tabular-nums">${esc(srcSummary)}</span>
        </div>
        <div class="rsi-kpi-row tabular-nums">
          <div class="kpi-box"><span>${esc(tr('ovDecisionTotal'))}</span><strong>${Number(dec.totalDecisions || 0)}</strong></div>
          <div class="kpi-box"><span>${esc(tr('ovDecisionSaved'))}</span><strong class="text-emerald">${Number(dec.estimatedTokensSaved || 0).toLocaleString()}</strong></div>
          <div class="kpi-box"><span>${esc(tr('ovDecisionBrier'))}</span><strong>${esc(brierText)}</strong></div>
          <div class="kpi-box"><span>${esc(tr('ovDecisionEce'))}</span><strong>${esc(eceText)}</strong></div>
        </div>
        <div class="inline-controls" style="margin-top:12px;">
          <input type="text" id="ov-dryrun-input" class="input-compact" style="flex:1;min-width:160px;" value="git status" placeholder="${esc(tr('ovDryRunPlaceholder'))}" />
          <button type="button" class="btn-pill btn-xs" data-action="ov-dry-run">${esc(tr('ovDryRunBtn'))}</button>
        </div>
        <pre id="ov-dryrun-output" class="cron-expr" style="margin-top:8px;white-space:pre-wrap;display:none;"></pre>
        <div class="mini-section-lbl" style="margin-top:12px;">${esc(tr('ovDecisionRecent'))}</div>
        <div class="ov-sessions-mini">
          ${Array.isArray(dec.recent) && dec.recent.length > 0
            ? dec.recent.map((e) => {
                const rated = typeof e.actualPositive === 'boolean';
                return `
                  <div class="briefing-mini-row" style="justify-content:space-between;align-items:center;">
                    <span><code>${esc(e.task)}</code> · ${esc(e.source)} · ${Math.round((Number(e.confidence) || 0) * 100)}%</span>
                    ${rated
                      ? `<span class="mini-badge">${esc(tr('ovDecisionResolved'))} (${e.actualPositive ? '👍' : '👎'})</span>`
                      : `<span class="inline-controls">
                           <button type="button" class="btn-pill btn-xs" data-action="ov-decision-fb" data-dec-id="${esc(e.id)}" data-val="true" title="${esc(tr('ovDecisionApprove'))}">👍</button>
                           <button type="button" class="btn-pill btn-xs" data-action="ov-decision-fb" data-dec-id="${esc(e.id)}" data-val="false" title="${esc(tr('ovDecisionReject'))}">👎</button>
                         </span>`}
                  </div>`;
              }).join('')
            : `<div class="empty-hint">${esc(tr('ovDecisionEmpty'))}</div>`}
        </div>
      `;
    }
  }

  // ── 3–6. Delegated to ./cockpit-rsi.js and ./cockpit-inspector.js ──────────
  function renderRsiConsole(rsiData) {
    window.BrainRsiView?.renderRsiConsole?.(rsiData);
  }
  function renderInspector() {
    window.BrainInspectorView?.renderInspector?.();
  }
  function renderSessionList(sessions) {
    window.BrainInspectorView?.renderSessionList?.(sessions);
  }
  async function switchToSession(sessionId) {
    if (window.BrainInspectorView?.switchToSession) {
      await window.BrainInspectorView.switchToSession(sessionId);
      return;
    }
    if (window.BrainApp?.switchSession) await window.BrainApp.switchSession(sessionId);
    window.BrainStore.setActiveView('chat');
  }

  // ── 7. Delegated Action Handlers & Initial Bindings ─────────────────────────
  async function handleDelegatedAction(btn) {
    const action = btn.getAttribute('data-action');
    if (!action) return;

    if (action === 'goto-view') {
      window.BrainStore.setActiveView(btn.getAttribute('data-view') || 'overview');
      return;
    }
    if (action === 'switch-session') {
      await switchToSession(btn.getAttribute('data-session-id') || 'default-session');
      return;
    }
    if (action === 'switch-model') {
      const mId = btn.getAttribute('data-model-id');
      const sel = document.getElementById('model-select');
      if (mId && sel) {
        sel.value = mId;
        sel.dispatchEvent(new Event('change'));
      }
      return;
    }
    if (action === 'ov-decision-fb') {
      const decisionId = btn.getAttribute('data-dec-id');
      const actualPositive = btn.getAttribute('data-val') === 'true';
      btn.disabled = true;
      try {
        const res = await fetch('/v1/models/decision/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decisionId, actualPositive }),
        });
        if (res.ok) {
          window.BrainStore.toast(tr('ovDecisionResolved'), 'info');
          window.BrainStore.refreshOverview();
        } else {
          window.BrainStore.toast(tr('toastActionFailed'), 'error');
        }
      } finally {
        btn.disabled = false;
      }
      return;
    }
    if (action === 'ov-dry-run') {
      const inp = document.getElementById('ov-dryrun-input');
      const out = document.getElementById('ov-dryrun-output');
      const cmd = inp && inp.value ? inp.value.trim() : 'git status';
      btn.disabled = true;
      try {
        const res = await fetch('/v1/world-model/dry-run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ actions: [{ kind: 'shell', command: cmd }] }),
        });
        const data = await res.json().catch(() => ({}));
        if (out) {
          out.style.display = 'block';
          out.textContent = res.ok
            ? `valid=${data.valid} | riskHints=${(data.riskHints || []).join(', ') || 'none'} | ${JSON.stringify(data.predictedDeltas || {})}`
            : tr('errorDetail', { error: data.error || res.status });
        }
      } finally {
        btn.disabled = false;
      }
      return;
    }
    if (action === 'cron-trigger') {
      const cid = btn.getAttribute('data-cron-id');
      const res = await fetch(`/v1/assistant/crons/${encodeURIComponent(cid)}/trigger`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        window.BrainStore.toast(tr('ovCronTriggered', { name: data.title || cid }), 'info');
        setTimeout(() => window.BrainStore.refreshOverview(), 800);
      } else {
        window.BrainStore.toast(data.error || tr('toastActionFailed'), 'error');
      }
      return;
    }
    if (action === 'cron-pause' || action === 'cron-resume') {
      const cid = btn.getAttribute('data-cron-id');
      const op = action === 'cron-pause' ? 'pause' : 'resume';
      const res = await fetch(`/v1/assistant/crons/${encodeURIComponent(cid)}/${op}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        window.BrainStore.toast(tr(op === 'pause' ? 'ovCronPaused' : 'ovCronResumed'), 'info');
        window.BrainStore.refreshOverview();
      } else {
        window.BrainStore.toast(data.error || tr('toastActionFailed'), 'error');
      }
      return;
    }
    if (window.BrainRsiView?.handleAction && (await window.BrainRsiView.handleAction(btn))) return;
    if (window.BrainInspectorView?.handleAction && (await window.BrainInspectorView.handleAction(btn))) return;
  }

  function initCockpitViews() {
    if (!window.BrainStore) return;
    const store = window.BrainStore;

    store.subscribe('activeView', renderActiveView);
    store.subscribe('overview', renderOverview);
    store.subscribe('rsi', renderRsiConsole);
    store.subscribe('sessions', renderSessionList);
    store.subscribe('currentSessionId', () => renderSessionList(store.getState().sessions));
    store.subscribe('inspectorOpen', renderInspector);
    store.subscribe('inspectorTab', renderInspector);
    store.subscribe('traceSteps', renderInspector);
    store.subscribe('currentLedger', renderInspector);
    store.subscribe('currentTokens', renderInspector);
    store.subscribe('checkpoints', renderInspector);

    // Navigation click bindings
    document.getElementById('nav-view-overview')?.addEventListener('click', () => store.setActiveView('overview'));
    document.getElementById('nav-view-chat')?.addEventListener('click', () => store.setActiveView('chat'));
    document.getElementById('nav-view-deck')?.addEventListener('click', () => store.setActiveView('deck'));
    document.getElementById('nav-view-rsi')?.addEventListener('click', () => store.setActiveView('rsi'));
    document.getElementById('nav-view-dolls')?.addEventListener('click', () => store.setActiveView('dolls'));

    document.getElementById('btn-ov-refresh')?.addEventListener('click', () => store.refreshOverview());
    window.BrainDeckView?.initBindings?.(store);
    window.BrainRsiView?.initBindings?.(store);
    window.BrainInspectorView?.initBindings?.(store);

    // Delegated clicks inside dynamic containers
    document.addEventListener('click', (e) => {
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        void handleDelegatedAction(actionBtn);
      }
    });

    // Live 1-second Cron countdown ticker
    setInterval(() => {
      if (document.hidden) return;
      if (store.getState().activeView !== 'overview') return;
      document.querySelectorAll('[data-countdown-target]').forEach((el) => {
        const target = el.getAttribute('data-countdown-target');
        el.textContent = formatCountdown(target);
      });
    }, 1000);

    // Initial render
    const initial = store.getState();
    renderActiveView(initial.activeView);
    renderInspector();
    renderSessionList(initial.sessions);
    if (initial.activeView === 'rsi') {
      store.refreshRsi();
    } else if (initial.activeView === 'dolls') {
      store.refreshDoll();
    }
  }

  window.BrainCockpit = {
    init: initCockpitViews,
    refreshLabels: function () {
      const st = window.BrainStore?.getState();
      if (!st) return;
      window.BrainStore.renderSsePill(st.sseStatus);
      if (st.overview) renderOverview(st.overview);
      if (st.rsi) renderRsiConsole(st.rsi);
      if (window.BrainResourceMonitor && window.BrainResourceMonitor.refreshLabels) {
        window.BrainResourceMonitor.refreshLabels();
      }
      if (window.BrainCompanion && window.BrainCompanion.refreshLabels) {
        window.BrainCompanion.refreshLabels();
      }
      if (window.BrainDollView && window.BrainDollView.refreshLabels) {
        window.BrainDollView.refreshLabels();
      }
      if (window.BrainInspectorView && window.BrainInspectorView.refreshLabels) {
        window.BrainInspectorView.refreshLabels();
      } else {
        renderInspector();
      }
    },
  };

  document.addEventListener('DOMContentLoaded', initCockpitViews);
})();
