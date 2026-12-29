// apps/yongyeon/src/renderers/web-play/coop-game-hud.js
// In-World Co-Op Sanctuary Games HUD:
// 1. Lantern Resonance Relay (User x Agent partner memory/rhythm co-op)
// 2. Jade Gomoku (9x9 board vs. Aria/Architect/Builder/Researcher + ally hint)

import { t, onLangChange } from './i18n.js';

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createCoopGameHudController({ getLang, onBeaconPulse, onJadeReward }) {
  let state = null;
  let open = false;
  let activeTab = 'relay'; // 'relay' | 'gomoku'
  let selectedAgent = 'aria';
  let litBeaconId = null;
  let replaying = false;

  const isEn = () => (typeof getLang === 'function' ? getLang() === 'en' : false);
  const pick = (loc) => (typeof loc === 'string' ? loc : isEn() ? loc?.en || loc?.ko || '' : loc?.ko || loc?.en || '');

  async function apiJson(url, body) {
    const res = await fetch(url, {
      method: body !== undefined ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return await res.json();
  }

  async function playSequenceVisual(seq = []) {
    if (replaying || !Array.isArray(seq) || seq.length === 0) return;
    replaying = true;
    for (const id of seq) {
      litBeaconId = id;
      onBeaconPulse?.(id);
      render();
      await new Promise((r) => setTimeout(r, 460));
      litBeaconId = null;
      render();
      await new Promise((r) => setTimeout(r, 170));
    }
    replaying = false;
  }

  function render() {
    const el = document.getElementById('coop-game-hud');
    if (!el) return;
    if (!open) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.hidden = false;

    const stats = state?.stats || {};
    const agents = state?.agents || [];
    const agentOptions = agents
      .map(
        (a) =>
          `<option value="${escapeHtml(a.id)}" ${selectedAgent === a.id ? 'selected' : ''}>${escapeHtml(
            isEn() ? `${a.nameEn} (${a.style})` : `${a.nameKo} (${a.style})`
          )}</option>`
      )
      .join('');

    let bodyHtml = '';
    if (activeTab === 'relay') {
      const r = state?.relay;
      const beacons = state?.beacons || [];
      const padsHtml = beacons
        .map(
          (b) =>
            `<button type="button" class="coop-beacon-btn ${litBeaconId === b.id ? 'lit' : ''}" data-coop-beacon="${escapeHtml(
              b.id
            )}" ${!r || r.status !== 'active' || replaying ? 'disabled' : ''}>${b.emoji} ${escapeHtml(
              isEn() ? b.en : b.ko
            )}</button>`
        )
        .join('');

      bodyHtml = `
        <div class="coop-row">
          <select id="coop-agent-select" class="coop-select">${agentOptions}</select>
          <button type="button" class="btn btn-primary btn-sm" id="btn-coop-relay-start">${escapeHtml(t('coop.startRelay'))}</button>
        </div>
        ${
          r
            ? `
          <div class="coop-status-line">
            <strong>${escapeHtml(t('coop.roundLabel', { round: r.round, max: r.maxRounds }))}</strong>
            <span>· ${escapeHtml(t('coop.progressLabel'))} ${r.cursor}/${r.sequence.length} · 🔥 ${r.combo}</span>
          </div>
          <p class="coop-commentary">💬 ${escapeHtml(pick(r.partnerName))}: ${escapeHtml(pick(r.lastMessage))}</p>
          <div class="coop-beacon-grid">${padsHtml}</div>
          <div class="coop-row">
            <button type="button" class="cam-btn" id="btn-coop-relay-replay" ${r.status !== 'active' ? 'disabled' : ''}>🔁 ${escapeHtml(t('coop.replaySignal'))}</button>
            <button type="button" class="cam-btn" id="btn-coop-relay-assist" ${
              r.status !== 'active' || r.assistUsedThisRound ? 'disabled' : ''
            }>🤝 ${escapeHtml(t('coop.partnerAssist'))}</button>
          </div>
        `
            : `<p class="coop-commentary">${escapeHtml(t('coop.relayIntro'))}</p>`
        }
      `;
    } else if (activeTab === 'gomoku') {
      const g = state?.gomoku;
      const winSet = new Set((g?.winLine || []).map(([rr, cc]) => `${rr},${cc}`));
      let boardHtml = '';
      if (g) {
        const cells = [];
        for (let r = 0; r < g.size; r++) {
          for (let c = 0; c < g.size; c++) {
            const v = g.board[r][c];
            const isLast =
              (g.lastUserMove && g.lastUserMove.row === r && g.lastUserMove.col === c) ||
              (g.lastAgentMove && g.lastAgentMove.row === r && g.lastAgentMove.col === c);
            const isHint = g.hint && g.hint.row === r && g.hint.col === c;
            const isWin = winSet.has(`${r},${c}`);
            const stoneHtml =
              v === 1
                ? '<span class="gomoku-stone user"></span>'
                : v === 2
                  ? '<span class="gomoku-stone agent"></span>'
                  : '';
            cells.push(
              `<button type="button" class="gomoku-cell ${isLast ? 'last' : ''} ${isHint ? 'hint' : ''} ${
                isWin ? 'win' : ''
              }" data-gomoku-r="${r}" data-gomoku-c="${c}" ${
                g.status !== 'active' || v !== 0 ? 'disabled' : ''
              }>${stoneHtml}</button>`
            );
          }
        }
        boardHtml = `
          <p class="coop-commentary">💬 ${escapeHtml(pick(g.opponentName))}: ${escapeHtml(pick(g.commentary))}</p>
          <div class="gomoku-grid">${cells.join('')}</div>
          <div class="coop-row">
            <button type="button" class="cam-btn" id="btn-coop-gomoku-hint" ${g.status !== 'active' ? 'disabled' : ''}>🤝 ${escapeHtml(t('coop.askAllyHint'))}</button>
            <small class="coop-meta">${escapeHtml(
              g.status === 'user_win'
                ? t('coop.youWin')
                : g.status === 'agent_win'
                  ? t('coop.agentWins')
                  : g.status === 'draw'
                    ? t('coop.draw')
                    : t('coop.movesCount', { count: g.moveCount })
            )}</small>
          </div>
        `;
      } else {
        boardHtml = `<p class="coop-commentary">${escapeHtml(t('coop.gomokuIntro'))}</p>`;
      }

      bodyHtml = `
        <div class="coop-row">
          <select id="coop-agent-select" class="coop-select">${agentOptions}</select>
          <button type="button" class="btn btn-primary btn-sm" id="btn-coop-gomoku-start">${escapeHtml(t('coop.newMatch'))}</button>
        </div>
        ${boardHtml}
      `;
    } else {
      const f = state?.fishing;
      const caughtCount = stats.fishingCatches || 0;
      const speciesCount = (stats.caughtSpecies || []).length;
      bodyHtml = `
        <div class="coop-row">
          <select id="coop-agent-select" class="coop-select">${agentOptions}</select>
          <button type="button" class="btn btn-primary btn-sm" id="btn-coop-fish-cast">${escapeHtml(t('coop.castLine'))}</button>
        </div>
        ${
          f
            ? `
          <div class="coop-status-line">
            <strong>${escapeHtml(t('coop.fishProgress'))} ${f.progress}%</strong>
            <span>· ${escapeHtml(t('coop.fishTension'))} ${f.tension}% · 🐟 ${caughtCount} (${speciesCount}/6)</span>
          </div>
          <p class="coop-commentary">💬 ${escapeHtml(pick(f.partnerName))}: ${escapeHtml(pick(f.lastMessage))}</p>
          <div class="coop-row">
            <button type="button" class="cam-btn" data-fish-act="pull" ${f.status !== 'biting' ? 'disabled' : ''}>🎣 ${escapeHtml(t('coop.fishPull'))}</button>
            <button type="button" class="cam-btn" data-fish-act="steady" ${f.status !== 'biting' ? 'disabled' : ''}>🫧 ${escapeHtml(t('coop.fishSteady'))}</button>
            <button type="button" class="cam-btn" data-fish-act="partner_net" ${
              f.status !== 'biting' || f.partnerNetUsed ? 'disabled' : ''
            }>🤝 ${escapeHtml(t('coop.fishSpiritNet'))}</button>
          </div>
        `
            : `<p class="coop-commentary">${escapeHtml(t('coop.fishIntro', { caught: caughtCount, species: speciesCount }))}</p>`
        }
      `;
    }

    el.innerHTML = `
      <div class="coop-hud-head">
        <span>🎮 ${escapeHtml(t('coop.title'))}</span>
        <div class="coop-row" style="gap:4px;">
          <span class="mini-chip">💎 ${stats.totalJadeEarned || 0}</span>
          <button type="button" class="cam-btn" id="btn-coop-close">✕</button>
        </div>
      </div>
      <div class="coop-tabs">
        <button type="button" class="cam-btn ${activeTab === 'relay' ? 'active' : ''}" id="btn-coop-tab-relay">🏮 ${escapeHtml(t('coop.tabRelay'))}</button>
        <button type="button" class="cam-btn ${activeTab === 'gomoku' ? 'active' : ''}" id="btn-coop-tab-gomoku">🐉 ${escapeHtml(t('coop.tabGomoku'))}</button>
        <button type="button" class="cam-btn ${activeTab === 'fishing' ? 'active' : ''}" id="btn-coop-tab-fishing">🎣 ${escapeHtml(t('coop.tabFishing'))}</button>
      </div>
      <div class="coop-hud-body">${bodyHtml}</div>
    `;

    document.getElementById('btn-coop-close')?.addEventListener('click', () => {
      open = false;
      render();
    });
    document.getElementById('btn-coop-tab-relay')?.addEventListener('click', () => {
      activeTab = 'relay';
      render();
    });
    document.getElementById('btn-coop-tab-gomoku')?.addEventListener('click', () => {
      activeTab = 'gomoku';
      render();
    });
    document.getElementById('btn-coop-tab-fishing')?.addEventListener('click', () => {
      activeTab = 'fishing';
      render();
    });
    document.getElementById('btn-coop-fish-cast')?.addEventListener('click', async () => {
      onBeaconPulse?.('jade');
      const data = await apiJson('/api/world/coop/fishing/cast', { partnerId: selectedAgent });
      if (data?.ok) {
        state = data.state;
        render();
      }
    });
    el.querySelectorAll('[data-fish-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.dataset.fishAct;
        onBeaconPulse?.(act === 'partner_net' ? 'gold' : 'ink');
        const data = await apiJson('/api/world/coop/fishing/reel', { action: act });
        if (data?.ok) {
          state = data.state;
          if (data.jadeReward > 0) onJadeReward?.(data.jadeReward);
          render();
        }
      });
    });
    document.getElementById('coop-agent-select')?.addEventListener('change', (ev) => {
      selectedAgent = ev.target.value;
    });
    document.getElementById('btn-coop-relay-start')?.addEventListener('click', async () => {
      const data = await apiJson('/api/world/coop/relay/start', { partnerId: selectedAgent });
      if (data?.ok) {
        state = data.state;
        render();
        await playSequenceVisual(state.relay?.sequence || []);
      }
    });
    document.getElementById('btn-coop-relay-replay')?.addEventListener('click', async () => {
      await playSequenceVisual(state?.relay?.sequence || []);
    });
    document.getElementById('btn-coop-relay-assist')?.addEventListener('click', async () => {
      const data = await apiJson('/api/world/coop/relay/assist', {});
      if (data?.ok) {
        state = data.state;
        if (data.assistedBeaconId) onBeaconPulse?.(data.assistedBeaconId);
        if (data.jadeReward > 0) onJadeReward?.(data.jadeReward);
        render();
        if (data.roundCleared && !data.completed) {
          await playSequenceVisual(state.relay?.sequence || []);
        }
      }
    });
    el.querySelectorAll('[data-coop-beacon]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.coopBeacon;
        onBeaconPulse?.(id);
        const data = await apiJson('/api/world/coop/relay/step', { beaconId: id });
        if (data?.ok) {
          state = data.state;
          if (data.jadeReward > 0) onJadeReward?.(data.jadeReward);
          render();
          if (data.roundCleared && !data.completed) {
            await playSequenceVisual(state.relay?.sequence || []);
          }
        }
      });
    });
    document.getElementById('btn-coop-gomoku-start')?.addEventListener('click', async () => {
      const data = await apiJson('/api/world/coop/gomoku/start', { opponentId: selectedAgent });
      if (data?.ok) {
        state = data.state;
        render();
      }
    });
    document.getElementById('btn-coop-gomoku-hint')?.addEventListener('click', async () => {
      const data = await apiJson('/api/world/coop/gomoku/hint', {});
      if (data?.ok) {
        state = data.state;
        render();
      }
    });
    el.querySelectorAll('[data-gomoku-r]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const data = await apiJson('/api/world/coop/gomoku/move', {
          row: Number(btn.dataset.gomokuR),
          col: Number(btn.dataset.gomokuC),
        });
        if (data?.ok) {
          state = data.state;
          if (data.jadeReward > 0) onJadeReward?.(data.jadeReward);
          render();
        }
      });
    });
  }

  async function refresh() {
    const data = await apiJson('/api/world/coop');
    if (data?.ok) {
      state = data;
      render();
    }
  }

  async function toggle() {
    open = !open;
    if (open && !state) {
      await refresh();
    } else {
      render();
    }
  }

  function applyState(nextState) {
    if (!nextState) return;
    state = nextState;
    if (open) render();
  }

  onLangChange(() => {
    if (open) render();
  });

  return { toggle, refresh, applyState, render };
}
