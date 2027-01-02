// apps/yongyeon/src/renderers/web-play/ui/hideout-panel.js
// Sanctuary Dock, DOLL Soul & Memory panels, Spirits/Crew roster rail, Hideout Collab log, and per-agent VRM upload/hydration.

import { AGENT_ARCHETYPES, resolveAgentArchetype } from '../agent-avatars.js';
import { MSG_STATUS_LABELS } from './state.js';

export function createHideoutPanelController({
  state,
  api,
  escapeHtml,
  t,
  getLang,
  soundscape,
  showSpeech,
  applyWorld,
  refreshBrief,
  ensureStageInitialized,
  updateCameraHud,
  syncAgentVrmsToStage,
  setChatTarget,
  getMetaverseHud,
}) {
  function renderSanctuaryDock() {
    if (!state.world) return;
    const zone = state.world.zones.find((z) => z.id === state.selectedZoneId) || state.world.zones[0];
    const titleEl = document.getElementById('zone-title');
    const descEl = document.getElementById('zone-desc');
    const trustEl = document.getElementById('zone-trust');
    if (titleEl) titleEl.textContent = `${zone.name} (${zone.enName})`;
    if (descEl) descEl.textContent = zone.description;
    if (trustEl) trustEl.textContent = zone.trustTier;

    const container = document.getElementById('zone-objects');
    if (!container) return;
    container.innerHTML = '';
    for (const obj of state.world.objects.filter((o) => o.zoneId === zone.id)) {
      const chip = document.createElement('div');
      chip.className = 'obj-chip';
      chip.innerHTML = `<strong>${escapeHtml(obj.title)}</strong>`;
      for (const verb of obj.affordances) {
        const b = document.createElement('button');
        b.className = 'btn btn-sm';
        b.textContent = verb;
        b.onclick = async () => {
          const note = document.getElementById('custom-note')?.value?.trim() || '';
          const res = await api('/api/world/act', {
            method: 'POST',
            body: JSON.stringify({
              type: 'interact',
              actorId: 'aria',
              objectId: obj.id,
              verb,
              autoMove: true,
              title: note || undefined,
              note: note || undefined,
            }),
          });
          if (res.ok) {
            applyWorld(res.world);
            if (res.delta?.effects?.[0]) showSpeech(res.delta.effects[0]);
            refreshBrief();
          }
        };
        chip.appendChild(b);
      }
      container.appendChild(chip);
    }
  }

  function renderDollSoulPanel() {
    const dp = state.world?.dollProfile || null;
    const badge = document.getElementById('doll-mount-badge');
    const arch = document.getElementById('doll-archetype');
    const drivesBox = document.getElementById('doll-drives');
    const metaRow = document.getElementById('doll-meta-row');
    const intentPill = document.getElementById('doll-intention-pill');
    if (!badge || !arch || !drivesBox || !metaRow || !intentPill) return;

    if (!dp) {
      badge.textContent = '독립 모드';
      badge.className = 'status-badge badge-needs-input';
      arch.textContent = 'Brain dolls.db 미연결 — 독립 청룡 페르소나';
      drivesBox.innerHTML = '';
      metaRow.innerHTML = '';
      intentPill.hidden = true;
      return;
    }

    badge.textContent = dp.mounted ? `장착 v${dp.version || 1}` : '해제됨';
    badge.className = `status-badge ${dp.mounted ? 'badge-ready' : 'badge-rejected'}`;
    arch.textContent = dp.archetype || 'Azure Dragon guardian spirit';

    const driveLabels = { curiosity: '호기심', care: '돌봄', craft: '장인', order: '질서' };
    drivesBox.innerHTML = (dp.drives || [])
      .map((d) => {
        const pct = Math.round((d.weight || 0) * 100);
        return `<div class="drive-row"><span>${escapeHtml(driveLabels[d.id] || d.id)}</span><div class="drive-bar"><i style="width:${pct}%"></i></div><span>${pct}%</span></div>`;
      })
      .join('');

    const runsMax = dp.autonomy?.maxDailyAutonomousRuns ? `/${dp.autonomy.maxDailyAutonomousRuns}` : '';
    const tokMax = dp.autonomy?.dailyTokenBudget ? `/${Math.round(dp.autonomy.dailyTokenBudget / 1000)}k` : '';
    metaRow.innerHTML = [
      `에너지 ${dp.state?.energy ?? 0}%`,
      `애착 ${dp.state?.attachment ?? 0}%`,
      `자율 ${dp.state?.dailyRunsUsed ?? 0}${runsMax}`,
      `토큰 ${Math.round((dp.state?.dailyTokensUsed ?? 0) / 1000)}k${tokMax}`,
      ...(state.world?.companion?.enabled
        ? [state.world.companion.incognitoDefault ? 'Companion · Incognito' : 'Companion ON']
        : []),
    ].map((txt) => `<span class="mini-chip">${escapeHtml(txt)}</span>`).join('');

    const openIntent = (dp.intentions || []).find((i) => i.status === 'active' || i.status === 'blocked');
    if (openIntent) {
      intentPill.textContent = `[${openIntent.status === 'blocked' ? '확인 대기' : '진행'}] ${openIntent.focus}`;
      intentPill.hidden = false;
    } else {
      intentPill.hidden = true;
    }
  }

  function renderDollMemoryCard() {
    const bBox = document.getElementById('doll-beliefs-list');
    const jBox = document.getElementById('doll-journal-list');
    if (!bBox || !jBox) return;
    const dp = state.world?.dollProfile || null;
    if (!dp) {
      bBox.innerHTML = '<p class="panel-note">연결된 Brain dolls.db가 없습니다.</p>';
      jBox.innerHTML = '<p class="panel-note">최근 저널이 없습니다.</p>';
      return;
    }
    const beliefs = dp.beliefs || [];
    bBox.innerHTML = beliefs.length
      ? beliefs.map((b) => `<div class="memory-item"><strong>${escapeHtml(b.category)} · ${Math.round((b.confidence || 0) * 100)}%</strong><p>${escapeHtml(b.statement)}</p></div>`).join('')
      : '<p class="panel-note">등록된 신념이 없습니다.</p>';

    const journal = dp.recentJournal || [];
    jBox.innerHTML = journal.length
      ? journal.map((j) => `<div class="memory-item"><strong>${escapeHtml(j.driveId || j.kind)}</strong><p>${escapeHtml(j.summary)}</p></div>`).join('')
      : '<p class="panel-note">최근 저널이 없습니다.</p>';
  }

  function renderHideoutPanel() {
    if (!state.world) return;
    const bots = state.world.entities.filter((e) => e.kind === 'agent_bot');
    const countBadge = document.getElementById('hideout-count-badge');
    if (countBadge) countBadge.textContent = `${bots.length} 봇`;
    const questPill = document.getElementById('hideout-quest-pill');
    if (questPill) {
      const activeQuests = (state.world.quests || []).filter((q) => q.status !== 'done').length;
      questPill.textContent = `퀘스트 ${activeQuests}`;
    }
    const collabList = document.getElementById('hideout-collab-list');
    if (!collabList) return;
    if (state.selectedChatTargetId && state.selectedBotThread.length > 0) {
      collabList.innerHTML = state.selectedBotThread
        .slice(-8)
        .reverse()
        .map((m) => {
          const stLabel = MSG_STATUS_LABELS[m.status] || m.status || '발신';
          const corr = m.correlationId && m.direction === 'outbound_from_peer' ? ' · ↩' : '';
          return `
            <div class="collab-item">
              <div class="collab-head">
                <span>${escapeHtml(m.fromName || m.fromId)} → ${escapeHtml(m.toId === 'user' ? '나' : m.toId)}</span>
                <span class="mini-chip">${escapeHtml(stLabel)}${corr}</span>
              </div>
              <p>${escapeHtml(m.summary)}</p>
            </div>
          `;
        })
        .join('');
      return;
    }
    const logs = Array.isArray(state.world.collabLog) ? state.world.collabLog.slice(0, 6) : [];
    if (logs.length === 0) {
      collabList.innerHTML = '<div class="collab-empty">봇을 소환하고 광장 모임·협업을 시작해 보세요.</div>';
      return;
    }
    const nameOf = (id) => {
      if (id === 'user') return '나';
      if (id === 'all') return '전체';
      return state.world.entities.find((e) => e.id === id)?.name || id;
    };
    collabList.innerHTML = logs
      .map((c) => `
        <div class="collab-item">
          <div class="collab-head">
            <span>${escapeHtml(nameOf(c.fromId))} → ${escapeHtml(nameOf(c.toId))}</span>
            <span class="mini-chip">${escapeHtml(c.kind)}${c.worldLocal ? ' · local' : ''}</span>
          </div>
          <p>${escapeHtml(c.summary)}</p>
        </div>
      `)
      .join('');
  }

  function renderSpiritsRail() {
    if (!state.world) return;
    const aria = state.world.entities.find((e) => e.id === 'aria');
    const others = state.world.entities.filter((e) => e.id !== 'aria');
    const countBadge = document.getElementById('spirits-count-badge');
    if (countBadge) countBadge.textContent = `${others.length + 2} 존재`;
    const list = document.getElementById('spirits-list');
    if (!list) return;
    list.innerHTML = '';

    const rosterRows = [
      { name: '나 (산책자)', zoneId: 'pond', badge: '접속 중', badgeClass: 'badge-ready', desc: '1인칭 디딤돌 탐방', canWalk: false },
      ...(aria ? [{
        name: aria.name || 'Aria (청룡)',
        zoneId: aria.zoneId,
        badge: aria.state?.mood || '평온함',
        badgeClass: aria.state?.expression === 'awaiting' ? 'badge-needs-input' : 'badge-working',
        desc: aria.state?.currentFocus || aria.state?.activity || '',
        canWalk: true,
        isAria: true,
      }] : []),
      ...others.map((e) => {
        const isPending = Boolean(e.state?.pendingApproval);
        const isBot = e.kind === 'agent_bot';
        const provTag = e.provenance === 'brain-bot-role' ? 'bot-role' : e.provenance === 'brain-profile' ? 'brain' : e.provenance === 'brain-session' ? 'live' : e.provenance === 'external-peer' ? 'peer' : 'local';
        const isDegraded = e.state?.status === 'offline' || e.state?.status === 'paused' || e.state?.connectionHealthy === false;
        const budgetSnippet = typeof e.state?.budgetUsed === 'number'
          ? `tok ${e.state.budgetUsed}/${e.state.budgetLimit ?? '∞'}`
          : '';
        const roleDesc = isBot
          ? [e.state?.audienceKind, budgetSnippet, e.state?.currentTask || e.state?.bio || ''].filter(Boolean).join(' · ')
          : (e.state?.summary || e.state?.mood || '');
        return {
          id: e.id,
          name: e.name,
          zoneId: e.zoneId,
          badge: isBot
            ? `${e.state?.role || 'bot'} · ${provTag}`
            : isPending ? '승인 대기' : e.kind === 'spirit' ? e.state?.role || '작업 중' : '방문 중',
          badgeClass: isBot ? (isDegraded ? 'badge-needs-input' : 'badge-ready') : isPending ? 'badge-needs-input' : e.kind === 'spirit' ? 'badge-working' : 'badge-ready',
          desc: roleDesc,
          canWalk: true,
          isBot,
          rawEntity: e,
        };
      }),
    ];

    let customAgentAvatars = {};
    try { customAgentAvatars = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}

    for (const r of rosterRows) {
      const customAv = r.isBot && r.id ? customAgentAvatars[r.id] : null;
      const activeArchetype = r.isBot ? resolveAgentArchetype(r.rawEntity, customAv?.presetId) : null;
      const avatarPrefix = r.isBot ? `${customAv?.icon || activeArchetype?.icon || '🤖'} ` : '';
      const archetypeLabel = activeArchetype ? (getLang() === 'en' ? activeArchetype.en : activeArchetype.ko) : '';
      const card = document.createElement('div');
      card.className = 'spirit-card';
      card.innerHTML = `
        <div class="spirit-card-head">
          <strong>${escapeHtml(avatarPrefix + r.name)}</strong>
          <span class="status-badge ${r.badgeClass}">${escapeHtml(r.badge)}</span>
        </div>
        <div class="feed-card-meta">구역: ${escapeHtml(r.zoneId)}${archetypeLabel ? ` · ${escapeHtml(archetypeLabel)}` : ''}${r.desc ? ` · ${escapeHtml(r.desc.slice(0, 42))}` : ''}</div>
      `;
      if (r.canWalk) {
        const rowActions = document.createElement('div');
        rowActions.className = 'avatar-actions';
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'btn btn-sm btn-ghost roster-go-btn';
        go.textContent = '다가가기';
        go.onclick = async () => {
          await ensureStageInitialized();
          state.activeCamPreset = 'walk';
          document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
          if (r.isAria) state.stage?.walkToAria?.();
          else if (r.isBot && r.id) state.stage?.walkToEntity?.(r.id);
          else state.stage?.walkToZone?.(r.zoneId);
          updateCameraHud();
        };
        rowActions.appendChild(go);
        if (r.isBot && r.id) {
          const cust = document.createElement('button');
          cust.type = 'button';
          cust.className = 'btn btn-sm btn-ghost';
          cust.textContent = t('agent.customize');
          cust.onclick = () => {
            const curIdx = AGENT_ARCHETYPES.findIndex((p) => p.id === activeArchetype?.id);
            const next = AGENT_ARCHETYPES[(curIdx + 1) % AGENT_ARCHETYPES.length];
            customAgentAvatars[r.id] = { icon: next.icon, color: next.color, presetId: next.id };
            try { localStorage.setItem('yongyeon_agent_avatars_v1', JSON.stringify(customAgentAvatars)); } catch {}
            api('/api/world/metaverse', { method: 'POST', body: JSON.stringify({ agentAvatars: customAgentAvatars }) }).catch(() => {});
            state.stage?.setAgentPreset?.(r.id, next.id);
            renderSpiritsRail();
            state.stage?.update?.(state.world);
            soundscape.playChime('jade');
            const nextName = getLang() === 'en' ? next.en : next.ko;
            showSpeech(
              getLang() === 'en'
                ? `${next.icon} Switched ${r.name} to ${nextName}!`
                : `${next.icon} ${r.name} 아바타를 ${nextName} 아키타입으로 바꿨어요!`
            );
          };
          rowActions.appendChild(cust);

          const forgeBtn = document.createElement('button');
          forgeBtn.type = 'button';
          forgeBtn.className = 'btn btn-sm btn-ghost';
          forgeBtn.textContent = t('agent.presetVrm');
          forgeBtn.title = getLang() === 'en'
            ? 'Apply CC0 VRM preset for this archetype (cached or forged via Python + Pillow)'
            : '현재 아키타입의 CC0 VRM 프리셋을 생성·적용합니다 (Python + Pillow)';
          forgeBtn.onclick = async () => {
            const archId = activeArchetype?.id || 'claude';
            forgeBtn.disabled = true;
            try {
              const res = await api(`/api/world/agents/${encodeURIComponent(r.id)}/avatar/preset`, {
                method: 'POST',
                body: JSON.stringify({ archetype: archId }),
              });
              if (res?.ok && res.avatar?.url) {
                state.agentVrmMap[r.id] = res.avatar;
                syncAgentVrmsToStage();
                renderSpiritsRail();
                soundscape.playChime('celebrate');
                showSpeech(
                  getLang() === 'en'
                    ? `Applied CC0 VRM preset (${archId}) to ${r.name}!`
                    : `${r.name}에게 ${archId} CC0 VRM 프리셋을 적용했어요!`
                );
              } else {
                showSpeech(res?.error || 'VRM 프리셋 생성에 실패했어요.');
              }
            } finally {
              forgeBtn.disabled = false;
            }
          };
          rowActions.appendChild(forgeBtn);

          const vrmBtn = document.createElement('button');
          vrmBtn.type = 'button';
          vrmBtn.className = 'btn btn-sm btn-ghost';
          vrmBtn.textContent = t('agent.uploadVrm');
          vrmBtn.title = getLang() === 'en' ? 'Upload custom .vrm / .glb 3D avatar' : '커스텀 .vrm / .glb 3D 아바타 업로드';
          vrmBtn.onclick = () => {
            state.pendingAgentVrmBotId = r.id;
            const inp = document.getElementById('agent-avatar-file-input');
            if (inp) {
              inp.value = '';
              inp.click();
            }
          };
          rowActions.appendChild(vrmBtn);

          if (state.agentVrmMap[r.id]?.url) {
            const resetVrmBtn = document.createElement('button');
            resetVrmBtn.type = 'button';
            resetVrmBtn.className = 'btn btn-sm btn-ghost';
            resetVrmBtn.textContent = t('agent.resetVrm');
            resetVrmBtn.onclick = async () => {
              const res = await api(`/api/world/agents/${encodeURIComponent(r.id)}/avatar`, { method: 'DELETE' });
              if (res?.ok) {
                delete state.agentVrmMap[r.id];
                syncAgentVrmsToStage();
                renderSpiritsRail();
                soundscape.playChime('jade');
                showSpeech(
                  getLang() === 'en'
                    ? `Restored built-in chibi avatar for ${r.name}.`
                    : `${r.name}의 기본 3D 치비 아바타로 되돌렸어요.`
                );
              }
            };
            rowActions.appendChild(resetVrmBtn);
          }

          const talk = document.createElement('button');
          talk.type = 'button';
          talk.className = 'btn btn-sm roster-go-btn';
          talk.textContent = '말 걸기';
          talk.onclick = () => {
            setChatTarget(r.id);
            const inp = document.getElementById('stage-chat-input') || document.getElementById('composer-input');
            if (inp) {
              inp.focus();
              inp.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
            }
            showSpeech(`@${r.name}에게 직접 대화 모드로 전환했어요.`);
          };
          rowActions.appendChild(talk);
        }
        card.appendChild(rowActions);
      }
      list.appendChild(card);
    }
    renderHideoutPanel();
  }

  function mount() {
    document.getElementById('btn-doll-heartbeat')?.addEventListener('click', async () => {
      const res = await api('/api/world/doll/heartbeat', { method: 'POST', body: JSON.stringify({}) });
      if (res?.ok) {
        applyWorld(res.world);
        await refreshBrief();
        showSpeech(res.source === 'brain-api' ? 'Brain DOLL 하트비트 완료!' : '로컬 미러 동기화 및 성역 돌봄 완료!');
      }
    });

    document.getElementById('btn-hideout-seed')?.addEventListener('click', async () => {
      const res = await api('/api/world/hideout/seed', { method: 'POST', body: '{}' });
      if (res?.ok) {
        applyWorld(res.world);
        soundscape.playChime('greet');
        showSpeech(`아지트 팀 ${res.bots?.length || 0}명이 각 구역에 자리했어요!`);
      }
    });

    document.getElementById('btn-hideout-huddle')?.addEventListener('click', async () => {
      const res = await api('/api/world/hideout/huddle', {
        method: 'POST',
        body: JSON.stringify({ zoneId: 'pond', topic: '용연 광장 스탠드업 모임' }),
      });
      if (res?.ok) {
        applyWorld(res.world);
        soundscape.playChime('celebrate');
        showSpeech('전원 용연 중앙 광장에 모였어요!');
      }
    });

    document.getElementById('btn-hideout-tea')?.addEventListener('click', async () => {
      const res = await api('/api/world/hideout/tea-round', {
        method: 'POST',
        body: JSON.stringify({ zoneId: 'pond', topic: '용연 청옥 차 나누기' }),
      });
      if (res?.ok) {
        applyWorld(res.world);
        soundscape.playChime('greet');
        showSpeech('모두 용연 연못가에 모여 따뜻한 차를 나눴어요! (에너지 +8)');
      }
    });

    document.getElementById('btn-hideout-collab')?.addEventListener('click', async () => {
      const res = await api('/api/world/hideout/collab', { method: 'POST', body: '{}' });
      if (res?.ok) {
        applyWorld(res.world);
        getMetaverseHud?.()?.awardJade?.(10, 'collab');
        if (res.collab?.summary) showSpeech(res.collab.summary);
      } else if (res?.error) {
        showSpeech(res.error);
      }
    });

    // Per-agent VRM / GLB upload handler & boot hydration
    document.getElementById('agent-avatar-file-input')?.addEventListener('change', async (ev) => {
      const file = ev.target?.files?.[0];
      const botId = state.pendingAgentVrmBotId;
      state.pendingAgentVrmBotId = null;
      if (!file || !botId) return;
      try {
        const buf = await file.arrayBuffer();
        const resp = await fetch(`/api/world/agents/${encodeURIComponent(botId)}/avatar`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Avatar-Filename': encodeURIComponent(file.name),
          },
          body: buf,
        });
        const data = await resp.json();
        if (!resp.ok || !data?.ok) throw new Error(data?.error || 'Upload failed');
        state.agentVrmMap[botId] = data.avatar;
        renderSpiritsRail();
        syncAgentVrmsToStage();
        soundscape.playChime('celebrate');
        showSpeech(
          getLang() === 'en'
            ? `Applied custom 3D avatar (${file.name})!`
            : `커스텀 3D 아바타(${file.name})를 적용했어요!`
        );
      } catch (err) {
        showSpeech(
          getLang() === 'en'
            ? `Avatar upload failed: ${err?.message || 'invalid file'}`
            : `아바타 업로드 실패: ${err?.message || '유효한 VRM/GLB 파일이 아닙니다'}`
        );
      }
    });

    api('/api/world/agents/avatars')
      .then((res) => {
        if (res?.ok && res.avatars && typeof res.avatars === 'object') {
          state.agentVrmMap = res.avatars;
          state.agentPresetVrmMap = res.presets || {};
          renderSpiritsRail();
          syncAgentVrmsToStage();
        }
      })
      .catch(() => {});
  }

  return {
    mount,
    renderSanctuaryDock,
    renderDollSoulPanel,
    renderDollMemoryCard,
    renderSpiritsRail,
    renderHideoutPanel,
  };
}
