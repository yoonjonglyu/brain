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
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${rem}s`;
    return `${rem}s`;
  }

  function formatCountdown(isoTarget) {
    if (!isoTarget) return '--:--:--';
    const diffSec = Math.floor((new Date(isoTarget).getTime() - Date.now()) / 1000);
    if (!Number.isFinite(diffSec)) return '--:--:--';
    if (diffSec <= 0) return 'DUE NOW';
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

  // ── 1. View Routing (Overview / Chat / RSI / Dolls) ─────────────────────────
  function renderActiveView(view) {
    const ovEl = document.getElementById('view-overview');
    const chatEl = document.getElementById('chat-workspace');
    const rsiEl = document.getElementById('view-rsi');
    const dollsEl = document.getElementById('view-dolls');
    const dockEl = document.getElementById('prompt-dock');
    const compStrip = document.getElementById('companion-strip');

    if (ovEl) ovEl.style.display = view === 'overview' ? 'block' : 'none';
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
      const hostChipClass = hostLevel === 'nominal' ? 'chip-ok' : 'chip-warn';
      const hostChipHtml = hostT
        ? `<div class="pulse-chip ${hostChipClass} tabular-nums" title="${esc(`Host pressure: ${hostLevel}${hostT.preferCompactContext ? ' (compact-prefer)' : ''}`)}">
            <span>⚡ ${esc(hostLevel)}${typeof hostT.cpuUsagePct === 'number' ? ` · CPU ${esc(hostT.cpuUsagePct)}%` : ''} · RAM ${esc(hostT.ramUsedPct)}% · WAL ${esc(hostT.walMb)}MB · P${esc(hostT.recommendedParallelism)}</span>
          </div>`
        : '';
      const fatigueLevel = fatigueT?.level || 'fresh';
      const fatigueScore = Number(fatigueT?.score || 0);
      const fatigueChipClass = fatigueLevel === 'fresh' ? 'chip-muted' : 'chip-warn';
      const fatigueChipHtml = fatigueT
        ? `<div class="pulse-chip ${fatigueChipClass} tabular-nums" title="${esc(`Session fatigue: ${fatigueLevel} (${fatigueScore}/100, action=${fatigueT.recommendation || 'continue'})`)}">
            <span>🩺 ${esc(fatigueLevel)} (${esc(fatigueScore)}/100)</span>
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
            <div class="metric-kv"><span>${esc(tr('ovBudgetToday'))}</span><strong>$${todayUsd.toFixed(4)} (${Number(b.todayTokens || 0).toLocaleString()} tok)</strong></div>
            <div class="metric-kv"><span>${esc(tr('ovBudgetMonth'))}</span><strong>$${monthUsd.toFixed(4)} (${Number(b.monthTokens || 0).toLocaleString()} tok)</strong></div>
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
                    ${c.stateless ? '<span class="mini-badge">stateless</span>' : ''}
                    ${c.timezone ? `<span class="mini-badge">${esc(c.timezone)}</span>` : ''}
                    ${c.deliver ? `<span class="mini-badge">→ ${esc(c.deliver)}</span>` : ''}
                  </div>
                  <div class="cron-meta-line tabular-nums">
                    <span class="countdown-pill" data-countdown-target="${esc(c.scheduledAt || '')}">${esc(formatCountdown(c.scheduledAt))}</span>
                    <span class="streak-dots" title="Failure Streak: ${streak}">${dots}</span>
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

  // ── 3. RSI Evolution Console Rendering ──────────────────────────────────────
  function formatColorDiff(diffText) {
    const raw = String(diffText || '').trim();
    if (!raw) return '<div class="empty-hint">(No diff preview)</div>';
    return raw.split('\n').map((line) => {
      let cls = 'diff-ctx';
      if (line.startsWith('+') && !line.startsWith('+++')) cls = 'diff-add';
      else if (line.startsWith('-') && !line.startsWith('---')) cls = 'diff-del';
      else if (line.startsWith('@@') || line.startsWith('diff ') || line.startsWith('index ')) cls = 'diff-hunk';
      return `<div class="diff-line ${cls}">${esc(line)}</div>`;
    }).join('');
  }

  function renderRsiConsole(rsiData) {
    const st = window.BrainStore.getState();
    const boundaryBar = document.getElementById('rsi-boundary-bar');
    const tier0Drawer = document.getElementById('rsi-tier0-drawer');
    const filterBar = document.getElementById('rsi-filter-bar');
    const listEl = document.getElementById('rsi-proposal-list');
    const detailEl = document.getElementById('rsi-proposal-detail');

    if (!rsiData) return;
    const b = rsiData.boundary || {};

    if (boundaryBar) {
      boundaryBar.innerHTML = `
        <span class="tier-pill tier-0">Tier 0: ${esc(b.tier0Count ?? 0)}</span>
        <span class="tier-pill tier-1">Tier 1: ${esc(b.tier1Count ?? 0)}</span>
        <span class="tier-pill tier-2">Tier 2: ${esc(b.tier2Count ?? 0)}</span>
        <span class="tier-pill tier-3">Tier 3: ${esc(b.tier3Count ?? 0)}</span>
        <span class="bento-pill">${esc(tr('rsiInstallMode'))}: ${esc(rsiData.installMode || 'git')}</span>
        <button type="button" class="btn-pill btn-xs" data-action="toggle-tier0-drawer">${esc(tr('rsiTier0Toggle'))}</button>
      `;
    }

    if (tier0Drawer) {
      const rules = Array.isArray(b.tier0Rules) ? b.tier0Rules : [];
      tier0Drawer.innerHTML = rules.map((r) => `<code class="tier0-rule-chip">${esc(r)}</code>`).join('');
    }

    if (filterBar) {
      const c = rsiData.counts || {};
      const filters = [
        { key: 'all', label: `${tr('rsiFilterAll')} (${c.total || 0})` },
        { key: 'pending_review', label: `${tr('rsiFilterPending')} (${c.pending_review || 0})` },
        { key: 'promoted', label: `${tr('rsiFilterPromoted')} (${c.promoted || 0})` },
        { key: 'rejected', label: `${tr('rsiFilterRejected')} (${c.rejected || 0})` },
        { key: 'failed_gate', label: `${tr('rsiFilterFailed')} (${c.failed_gate || 0})` },
      ];
      filterBar.innerHTML = filters.map((f) => `
        <button type="button" class="btn-pill btn-xs ${st.rsiFilter === f.key ? 'is-active' : ''}" data-action="rsi-filter" data-filter="${esc(f.key)}">${esc(f.label)}</button>
      `).join('');
    }

    const allProposals = Array.isArray(rsiData.proposals) ? rsiData.proposals : [];
    const filtered = st.rsiFilter === 'all'
      ? allProposals
      : allProposals.filter((p) => p.status === st.rsiFilter);

    if (listEl) {
      if (filtered.length === 0) {
        listEl.innerHTML = `<div class="empty-hint">${esc(tr('rsiNoProposals'))}</div>`;
      } else {
        listEl.innerHTML = filtered.map((p) => `
          <button type="button" class="rsi-proposal-item ${p.id === st.selectedProposalId ? 'is-selected' : ''}" data-action="rsi-select" data-id="${esc(p.id)}">
            <div class="rsi-item-top">
              <span class="tier-pill tier-${esc(p.effectiveTier)}">T${esc(p.effectiveTier)}</span>
              <span class="rsi-status-pill status-${esc(p.status)}">${esc(uiEnumLabel('status', p.status))}</span>
            </div>
            <div class="rsi-item-title">${esc(p.title)}</div>
            <div class="rsi-item-meta tabular-nums">${esc((p.changedFiles || []).length)} files · ${esc(p.estimatedLoc || 0)} LOC</div>
          </button>
        `).join('');
      }
    }

    if (detailEl) {
      const selected = allProposals.find((p) => p.id === st.selectedProposalId) || filtered[0] || null;
      if (!selected) {
        detailEl.innerHTML = `<div class="empty-hint">${esc(tr('rsiSelectProposal'))}</div>`;
        return;
      }
      const checks = selected.gateReport?.checks || [];
      const canAct = selected.status === 'pending_review';
      detailEl.innerHTML = `
        <div class="rsi-detail-head">
          <div>
            <div class="rsi-detail-badges">
              <span class="tier-pill tier-${esc(selected.effectiveTier)}">Tier ${esc(selected.effectiveTier)}</span>
              <span class="rsi-status-pill status-${esc(selected.status)}">${esc(uiEnumLabel('status', selected.status))}</span>
              ${selected.gateReport?.antiGamingSafe ? '<span class="gate-pass-pill">anti-gaming PASS</span>' : ''}
            </div>
            <h3>${esc(selected.title)}</h3>
            <div class="rsi-detail-sub">${esc(selected.id)} · ${esc(selected.diagnosisRef)}</div>
          </div>
          ${canAct ? `
            <div class="rsi-action-group">
              <button type="button" class="btn btn-primary btn-compact" data-action="rsi-promote" data-id="${esc(selected.id)}" data-tier="${esc(selected.effectiveTier)}">${esc(tr('rsiPromoteBtn'))}</button>
              <button type="button" class="btn btn-danger btn-compact" data-action="rsi-reject" data-id="${esc(selected.id)}">${esc(tr('rsiRejectBtn'))}</button>
            </div>
          ` : ''}
        </div>
        <div class="rsi-section">
          <div class="mini-section-lbl">${esc(tr('rsiChangedFiles'))} (${esc((selected.changedFiles || []).length)} · ${esc(selected.estimatedLoc || 0)} LOC)</div>
          <div class="file-chips-wrap">
            ${(selected.changedFiles || []).map((f) => `<code class="file-chip">${esc(f)}</code>`).join('')}
          </div>
        </div>
        <div class="rsi-section">
          <div class="mini-section-lbl">${esc(tr('rsiGateChecks'))}</div>
          <div class="gate-checks-grid">
            ${checks.length > 0 ? checks.map((chk) => `
              <div class="gate-check-row ${chk.passed ? 'chk-pass' : 'chk-fail'}">
                <span>${chk.passed ? '✅' : '❌'} <strong>${esc(chk.name)}</strong></span>
                <span class="tabular-nums">${esc(chk.durationMs || 0)}ms · ${esc(chk.summary)}</span>
              </div>
            `).join('') : '<div class="empty-hint">-</div>'}
          </div>
        </div>
        <div class="rsi-section">
          <div class="mini-section-lbl">${esc(tr('rsiDiffPreview'))}</div>
          <div class="diff-viewer">${formatColorDiff(selected.diffPreview || selected.diffStat)}</div>
        </div>
      `;
    }
  }

  // ── 4. Right-Side Live Agent Inspector ──────────────────────────────────────
  function renderInspector() {
    const st = window.BrainStore.getState();
    const drawer = document.getElementById('agent-inspector');
    const topBtn = document.getElementById('btn-topbar-inspector');
    if (drawer) drawer.classList.toggle('is-open', Boolean(st.inspectorOpen));
    if (topBtn) topBtn.classList.toggle('is-active', Boolean(st.inspectorOpen));

    const tabs = ['trace', 'context', 'checkpoints'];
    tabs.forEach((tb) => {
      const tabBtn = document.getElementById(`inspector-tab-${tb}`);
      const pane = document.getElementById(`inspector-${tb}-pane`);
      if (tabBtn) tabBtn.classList.toggle('is-active', st.inspectorTab === tb);
      if (pane) pane.style.display = st.inspectorTab === tb ? 'flex' : 'none';
    });

    const traceList = document.getElementById('inspector-trace-list');
    if (traceList) {
      if (!st.traceSteps.length) {
        traceList.innerHTML = `<div class="empty-hint">${esc(tr('inspTraceEmpty'))}</div>`;
      } else {
        traceList.innerHTML = st.traceSteps.map((step) => `
          <div class="trace-step trace-${esc(step.status)}">
            <div class="trace-step-top tabular-nums">
              <span class="trace-kind">${esc(step.kind)}</span>
              <span class="trace-ts">${esc(step.ts)}</span>
            </div>
            <div class="trace-label">${esc(step.label)}</div>
            ${step.detail ? `<div class="trace-detail">${esc(step.detail)}</div>` : ''}
          </div>
        `).join('');
        traceList.scrollTop = traceList.scrollHeight;
      }
    }

    const ctxBody = document.getElementById('inspector-context-body');
    if (ctxBody) {
      const profileVal = document.getElementById('profile-select')?.value || 'developer';
      const modelVal = document.getElementById('model-select')?.value || 'default';
      const entities = st.currentLedger?.entities ? Object.values(st.currentLedger.entities) : [];
      ctxBody.innerHTML = `
        <div class="inspector-kv-list tabular-nums">
          <div class="inspector-kv"><span>${esc(tr('inspCtxSession'))}</span><code>${esc(st.currentSessionId)}</code></div>
          <div class="inspector-kv"><span>${esc(tr('inspCtxProfile'))}</span><span>${esc(profileVal)}</span></div>
          <div class="inspector-kv"><span>${esc(tr('inspCtxModel'))}</span><span>${esc(modelVal)}</span></div>
          <div class="inspector-kv"><span>${esc(tr('inspCtxTokens'))}</span><span>${Number(st.currentTokens || 0).toLocaleString()}</span></div>
        </div>
        <div class="mini-section-lbl" style="margin-top:14px;">${esc(tr('inspCtxLedger'))} (${entities.length})</div>
        <div class="ledger-entities-list">
          ${entities.length > 0 ? entities.map((e) => `
            <div class="ledger-chip">
              <span class="mini-badge">${esc(e.namespace)}</span>
              <strong>${esc(e.label || e.key)}</strong>
              <span class="ledger-meta">${esc(e.lastTool || '')} · T${esc(e.updatedTurn || 0)}</span>
            </div>
          `).join('') : `<div class="empty-hint">${esc(tr('inspCtxLedgerEmpty'))}</div>`}
        </div>
      `;
    }

    const cpBody = document.getElementById('inspector-checkpoints-body');
    if (cpBody) {
      const cps = Array.isArray(st.checkpoints) ? st.checkpoints : [];
      if (cps.length === 0) {
        cpBody.innerHTML = `<div class="empty-hint">${esc(tr('inspCpEmpty'))}</div>`;
      } else {
        cpBody.innerHTML = cps.slice(0, 15).map((cp) => {
          const cid = cp.id || cp.commit || cp.hash || cp.turn;
          return `
            <div class="cp-card">
              <div class="cp-top">
                <code class="cp-id">${esc(String(cid).slice(0, 10))}</code>
                <span class="tabular-nums">${esc(cp.createdAt ? String(cp.createdAt).slice(11, 19) : '')}</span>
              </div>
              <div class="cp-msg">${esc(cp.message || cp.label || 'Workspace snapshot')}</div>
              <div class="cp-actions">
                <button type="button" class="btn-pill btn-xs" data-action="cp-diff" data-cp-id="${esc(cid)}">${esc(tr('inspCpDiff'))}</button>
                <button type="button" class="btn-pill btn-xs" data-action="cp-rollback" data-cp-id="${esc(cid)}">${esc(tr('inspCpRollback'))}</button>
              </div>
              <pre class="cp-diff-box" id="cp-diff-${esc(String(cid).replace(/[^a-zA-Z0-9_-]/g, '_'))}" style="display:none;"></pre>
            </div>
          `;
        }).join('');
      }
    }
  }

  // ── 5. Sidebar Multi-Session List ───────────────────────────────────────────
  function renderSessionList(sessions) {
    const listEl = document.getElementById('session-list');
    if (!listEl) return;
    const st = window.BrainStore.getState();
    const items = Array.isArray(sessions) && sessions.length > 0
      ? sessions
      : [{ sessionId: st.currentSessionId, channel: 'web', turnCount: 0 }];

    listEl.innerHTML = items.slice(0, 10).map((s) => {
      const active = s.sessionId === st.currentSessionId;
      return `
        <button type="button" class="session-item ${active ? 'is-active' : ''}" data-action="switch-session" data-session-id="${esc(s.sessionId)}" title="${esc(s.lastInput || s.sessionId)}">
          <span class="session-item-icon">${channelBadgeIcon(s.channel)}</span>
          <span class="session-item-name truncate">${esc(s.sessionId)}</span>
          <span class="session-item-turns tabular-nums">${esc(s.turnCount || 0)}</span>
        </button>
      `;
    }).join('');
  }

  // ── 6. Ctrl+K Command Palette ───────────────────────────────────────────────
  let cmdActiveIdx = 0;
  let filteredCommands = [];

  function buildCommandCatalog() {
    const st = window.BrainStore.getState();
    const cmds = [
      { id: 'v-overview', group: tr('cmdGroupViews'), label: tr('navOverview'), run: () => window.BrainStore.setActiveView('overview') },
      { id: 'v-chat', group: tr('cmdGroupViews'), label: tr('navChat'), run: () => window.BrainStore.setActiveView('chat') },
      { id: 'v-rsi', group: tr('cmdGroupViews'), label: tr('navRsi'), run: () => window.BrainStore.setActiveView('rsi') },
      { id: 'v-dolls', group: tr('cmdGroupViews'), label: tr('navDolls'), run: () => window.BrainStore.setActiveView('dolls') },
      { id: 'act-insp', group: tr('cmdGroupActions'), label: `${tr('btnInspectorLabel')} (Ctrl+I)`, run: () => window.BrainStore.setInspectorOpen(!st.inspectorOpen) },
      { id: 'act-new-sess', group: tr('cmdGroupActions'), label: tr('btnNewSession'), run: () => document.getElementById('btn-new-session')?.click() },
      { id: 'act-mem', group: tr('cmdGroupActions'), label: tr('btnHarness2'), run: () => document.getElementById('btn-open-harness2')?.click() },
      { id: 'act-tasks', group: tr('cmdGroupActions'), label: tr('btnTasks'), run: () => document.getElementById('btn-open-tasks')?.click() },
      { id: 'act-skills', group: tr('cmdGroupActions'), label: tr('btnSkills'), run: () => document.getElementById('btn-open-skills')?.click() },
      { id: 'act-desk', group: tr('cmdGroupActions'), label: tr('btnDesktop'), run: () => document.getElementById('btn-open-desktop')?.click() },
      { id: 'act-env', group: tr('cmdGroupActions'), label: tr('btnEnv'), run: () => document.getElementById('btn-open-env')?.click() },
    ];

    (st.sessions || []).slice(0, 8).forEach((s) => {
      cmds.push({
        id: `sess-${s.sessionId}`,
        group: tr('cmdGroupSessions'),
        label: `${channelBadgeIcon(s.channel)} ${s.sessionId} (${s.turnCount} ${tr('ovTurnsSuffix')})`,
        run: () => switchToSession(s.sessionId),
      });
    });

    const profSelect = document.getElementById('profile-select');
    if (profSelect) {
      Array.from(profSelect.options).forEach((opt) => {
        cmds.push({
          id: `prof-${opt.value}`,
          group: tr('cmdGroupProfiles'),
          label: opt.textContent || opt.value,
          run: () => {
            profSelect.value = opt.value;
            profSelect.dispatchEvent(new Event('change'));
            window.BrainStore.setActiveView('chat');
          },
        });
      });
    }

    const modSelect = document.getElementById('model-select');
    if (modSelect) {
      Array.from(modSelect.options).forEach((opt) => {
        if (!opt.value) return;
        cmds.push({
          id: `mod-${opt.value}`,
          group: tr('cmdGroupModels'),
          label: opt.value,
          run: () => {
            modSelect.value = opt.value;
            modSelect.dispatchEvent(new Event('change'));
          },
        });
      });
    }
    return cmds;
  }

  function renderCommandPaletteList() {
    const inputEl = document.getElementById('cmd-palette-input');
    const listEl = document.getElementById('cmd-palette-list');
    if (!listEl) return;
    const q = (inputEl?.value || '').trim().toLowerCase();
    const all = buildCommandCatalog();
    filteredCommands = q
      ? all.filter((c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q))
      : all;
    if (cmdActiveIdx >= filteredCommands.length) cmdActiveIdx = 0;

    if (filteredCommands.length === 0) {
      listEl.innerHTML = `<div class="empty-hint">${esc(tr('cmdEmpty'))}</div>`;
      return;
    }

    listEl.innerHTML = filteredCommands.map((c, idx) => `
      <button type="button" class="cmd-item ${idx === cmdActiveIdx ? 'is-selected' : ''}" data-cmd-idx="${idx}">
        <span class="cmd-group-tag">${esc(c.group)}</span>
        <span class="cmd-label">${esc(c.label)}</span>
      </button>
    `).join('');
  }

  function openCommandPalette() {
    const modal = document.getElementById('cmd-palette-modal');
    const inputEl = document.getElementById('cmd-palette-input');
    if (!modal) return;
    modal.style.display = 'flex';
    window.BrainStore.setState('cmdPaletteOpen', true);
    cmdActiveIdx = 0;
    if (inputEl) {
      inputEl.value = '';
      setTimeout(() => inputEl.focus(), 20);
    }
    renderCommandPaletteList();
  }

  function closeCommandPalette() {
    const modal = document.getElementById('cmd-palette-modal');
    if (modal) modal.style.display = 'none';
    window.BrainStore.setState('cmdPaletteOpen', false);
  }

  async function switchToSession(sessionId) {
    if (window.BrainApp?.switchSession) {
      await window.BrainApp.switchSession(sessionId);
    }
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
            : `Error: ${data.error || res.status}`;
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
    if (action === 'toggle-tier0-drawer') {
      const drawer = document.getElementById('rsi-tier0-drawer');
      if (drawer) drawer.style.display = drawer.style.display === 'none' ? 'flex' : 'none';
      return;
    }
    if (action === 'rsi-filter') {
      window.BrainStore.setState('rsiFilter', btn.getAttribute('data-filter') || 'all');
      renderRsiConsole(window.BrainStore.getState().rsi);
      return;
    }
    if (action === 'rsi-select') {
      window.BrainStore.setState('selectedProposalId', btn.getAttribute('data-id'));
      renderRsiConsole(window.BrainStore.getState().rsi);
      return;
    }
    if (action === 'rsi-promote') {
      const pid = btn.getAttribute('data-id');
      const tier = Number(btn.getAttribute('data-tier') || 1);
      if (tier === 1 && !confirm(tr('rsiPromoteConfirm', { id: pid }))) return;
      btn.disabled = true;
      try {
        const res = await fetch(`/v1/rsi/proposals/${encodeURIComponent(pid)}/promote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hitlApproved: true, skipRestart: true }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          window.BrainStore.toast(tr('rsiPromotedToast', { id: pid }), 'info');
        } else {
          window.BrainStore.toast(data.message || data.error || tr('rsiPromoteFailed'), 'error');
        }
        await window.BrainStore.refreshRsi();
        await window.BrainStore.refreshOverview();
      } finally {
        btn.disabled = false;
      }
      return;
    }
    if (action === 'rsi-reject') {
      const pid = btn.getAttribute('data-id');
      const reason = prompt(tr('rsiRejectPrompt'), 'Rejected from Web Dashboard');
      if (reason === null) return;
      const res = await fetch(`/v1/rsi/proposals/${encodeURIComponent(pid)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        window.BrainStore.toast(tr('rsiRejectedToast', { id: pid }), 'info');
        await window.BrainStore.refreshRsi();
        await window.BrainStore.refreshOverview();
      } else {
        window.BrainStore.toast(data.message || data.error || tr('rsiRejectFailed'), 'error');
      }
      return;
    }
    if (action === 'cp-diff') {
      const cid = btn.getAttribute('data-cp-id');
      const safeId = `cp-diff-${String(cid).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      const pre = document.getElementById(safeId);
      if (!pre) return;
      if (pre.style.display === 'block') {
        pre.style.display = 'none';
        return;
      }
      pre.style.display = 'block';
      pre.textContent = tr('loadingDiff');
      const res = await fetch(`/v1/checkpoints/${encodeURIComponent(cid)}/diff`);
      const data = await res.json().catch(() => ({}));
      pre.textContent = data.diff || data.message || data.error || tr('emptyDiff');
      return;
    }
    if (action === 'cp-rollback') {
      const cid = btn.getAttribute('data-cp-id');
      if (!confirm(tr('inspCpRollbackConfirm', { id: cid }))) return;
      const res = await fetch('/v1/checkpoints/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkpointId: cid }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        window.BrainStore.toast(tr('inspCpRollbackDone', { id: cid }), 'info');
        window.BrainStore.refreshCheckpoints();
      } else {
        window.BrainStore.toast(data.message || data.error || tr('toastActionFailed'), 'error');
      }
    }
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
    document.getElementById('nav-view-rsi')?.addEventListener('click', () => store.setActiveView('rsi'));
    document.getElementById('nav-view-dolls')?.addEventListener('click', () => store.setActiveView('dolls'));

    document.getElementById('btn-ov-refresh')?.addEventListener('click', () => store.refreshOverview());
    document.getElementById('btn-rsi-refresh')?.addEventListener('click', () => store.refreshRsi());
    document.getElementById('btn-rsi-reconcile')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-rsi-reconcile');
      if (btn) btn.disabled = true;
      try {
        const res = await fetch('/v1/rsi/reconcile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apply: false }),
        });
        const data = await res.json().catch(() => ({}));
        store.toast(data.result?.message || tr('rsiReconcileDone'), res.ok ? 'info' : 'error');
        await store.refreshRsi();
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Inspector bindings
    document.getElementById('btn-topbar-inspector')?.addEventListener('click', () => {
      store.setInspectorOpen(!store.getState().inspectorOpen);
    });
    document.getElementById('btn-inspector-close')?.addEventListener('click', () => store.setInspectorOpen(false));
    document.getElementById('inspector-tab-trace')?.addEventListener('click', () => store.setState('inspectorTab', 'trace'));
    document.getElementById('inspector-tab-context')?.addEventListener('click', () => store.setState('inspectorTab', 'context'));
    document.getElementById('inspector-tab-checkpoints')?.addEventListener('click', () => {
      store.setState('inspectorTab', 'checkpoints');
      store.refreshCheckpoints();
    });
    document.getElementById('btn-inspector-clear-trace')?.addEventListener('click', () => store.clearTrace());

    // New session button
    document.getElementById('btn-new-session')?.addEventListener('click', async () => {
      const newId = `web-${Date.now().toString(36)}`;
      await switchToSession(newId);
      store.toast(tr('newSessionCreated', { id: newId }), 'info');
      store.refreshSessions();
    });

    // Command palette bindings
    document.getElementById('btn-topbar-cmd')?.addEventListener('click', openCommandPalette);
    document.getElementById('btn-close-cmd-palette')?.addEventListener('click', closeCommandPalette);
    const cmdInput = document.getElementById('cmd-palette-input');
    if (cmdInput) {
      cmdInput.addEventListener('input', () => {
        cmdActiveIdx = 0;
        renderCommandPaletteList();
      });
      cmdInput.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (filteredCommands.length > 0) {
            cmdActiveIdx = (cmdActiveIdx + 1) % filteredCommands.length;
            renderCommandPaletteList();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (filteredCommands.length > 0) {
            cmdActiveIdx = (cmdActiveIdx - 1 + filteredCommands.length) % filteredCommands.length;
            renderCommandPaletteList();
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const chosen = filteredCommands[cmdActiveIdx];
          if (chosen) {
            closeCommandPalette();
            chosen.run();
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeCommandPalette();
        }
      });
    }
    document.getElementById('cmd-palette-list')?.addEventListener('click', (e) => {
      const item = e.target.closest('[data-cmd-idx]');
      if (!item) return;
      const idx = parseInt(item.getAttribute('data-cmd-idx'), 10);
      const chosen = filteredCommands[idx];
      if (chosen) {
        closeCommandPalette();
        chosen.run();
      }
    });

    // Global keyboard shortcuts (Ctrl+K Command Palette, Ctrl+I Inspector)
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (store.getState().cmdPaletteOpen) closeCommandPalette();
        else openCommandPalette();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        store.setInspectorOpen(!store.getState().inspectorOpen);
      }
    });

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
      if (window.BrainDollView && window.BrainDollView.refreshLabels) {
        window.BrainDollView.refreshLabels();
      }
      renderInspector();
    },
  };

  document.addEventListener('DOMContentLoaded', initCockpitViews);
})();
