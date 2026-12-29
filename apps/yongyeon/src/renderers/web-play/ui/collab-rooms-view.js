// apps/yongyeon/src/renderers/web-play/ui/collab-rooms-view.js
// Collaboration Rooms sub-tab renderer: quick gather, create room, room list, and turn-limited thread + kill switch.

const ZONE_OPTIONS = [
  ['pond', '연못 광장 (pond)'],
  ['nest', '정자 쉼터 (nest)'],
  ['archive', '문서 서고 (archive)'],
  ['craft', '제작 공방 (craft)'],
  ['observatory', '관측소 (observatory)'],
  ['courtyard', '객청 격리 (courtyard)'],
];

function formatTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function renderCollabRoomsTab({ container, state, helpers }) {
  const { api, escapeHtml, getWorld, applyWorld, showSpeech, soundscape, onRefreshRooms, onSelectRoom } = helpers;
  const bots = (getWorld()?.entities || []).filter((e) => e.kind === 'agent_bot');
  const zoneSelectOptions = ZONE_OPTIONS.map(([id, label]) => `<option value="${id}">${label}</option>`).join('');

  const participantsHtml = bots.length
    ? `<div class="collab-chips">
        ${bots.map((b) => `
          <label class="collab-check-chip">
            <input type="checkbox" name="room-participant" value="${escapeHtml(b.id)}" checked />
            <span>${escapeHtml(b.name || b.id)}</span>
          </label>
        `).join('')}
      </div>`
    : `<div class="collab-empty-inline">
        <span>배치된 팀원 봇이 없습니다.</span>
        <button type="button" class="btn btn-sm btn-primary" id="collab-seed-crew">기본 크루 소환</button>
      </div>`;

  const roomsListHtml = state.rooms.length
    ? state.rooms.map((r) => {
        const active = state.selectedRoomId === r.id;
        return `
          <button type="button" class="collab-card collab-room-card${active ? ' active' : ''}" data-collab-room-id="${escapeHtml(r.id)}">
            <div class="collab-card-head">
              <strong>${escapeHtml(r.topic)}</strong>
              <span class="collab-badge collab-badge-${escapeHtml(r.status)}">${escapeHtml(r.status)}</span>
            </div>
            <div class="collab-card-meta">
              <span class="mini-chip">${escapeHtml(r.zoneId)}</span>
              <span class="mini-chip">턴 ${Number(r.turnCount) || 0}/${Number(r.maxTurns) || 8}</span>
              ${r.currentSpeakerId ? `<span class="mini-chip">다음 @${escapeHtml(r.currentSpeakerId)}</span>` : ''}
            </div>
          </button>
        `;
      }).join('')
    : '<p class="office-2d-note">열려 있는 협업 회의실이 없습니다.</p>';

  const detail = state.selectedRoomDetail;
  let detailHtml = '';
  if (detail) {
    const canPost = detail.status === 'open';
    const participantChips = (detail.participants || []).map((pid) =>
      `<button type="button" class="collab-mention-chip" data-mention-bot="${escapeHtml(pid)}">@${escapeHtml(pid)}</button>`
    ).join('');
    const nextOptions = [
      '<option value="">자동 라우팅 (@멘션 우선)</option>',
      ...(detail.participants || []).map((pid) => `<option value="${escapeHtml(pid)}">다음 발언: @${escapeHtml(pid)}</option>`),
    ].join('');
    const messagesHtml = (detail.messages || []).length
      ? detail.messages.map((m) => `
          <div class="collab-msg">
            <div class="collab-msg-head">
              <span><strong>#${Number(m.turnIndex) || 0} ${escapeHtml(m.fromName || m.fromId)}</strong></span>
              <span class="collab-msg-meta">
                ${m.nextSpeakerId ? `→ @${escapeHtml(m.nextSpeakerId)}` : ''}
                ${formatTime(m.createdAt)}
              </span>
            </div>
            <div class="collab-msg-body">${escapeHtml(m.body)}</div>
          </div>
        `).join('')
      : '<p class="office-2d-note">아직 발언이 없습니다. 첫 안건을 남겨 보세요.</p>';

    const controlBtns = [];
    if (detail.status === 'open') {
      controlBtns.push('<button type="button" class="cam-btn" data-room-control="pause">⏸️ 일시정지</button>');
    } else if (detail.status === 'paused') {
      controlBtns.push('<button type="button" class="cam-btn" data-room-control="resume">▶ 재개</button>');
    }
    if (detail.status !== 'closed') {
      controlBtns.push('<button type="button" class="cam-btn" data-room-control="close">⏹️ 종료</button>');
    }

    detailHtml = `
      <div class="collab-section collab-detail-box">
        <div class="collab-card-head">
          <div>
            <strong>🏛️ ${escapeHtml(detail.topic)}</strong>
            <div class="collab-card-meta" style="margin-top:3px">
              <span class="collab-badge collab-badge-${escapeHtml(detail.status)}">${escapeHtml(detail.status)}</span>
              <span class="mini-chip">${escapeHtml(detail.zoneId)}</span>
              <span class="mini-chip">턴 ${Number(detail.turnCount) || 0}/${Number(detail.maxTurns) || 8}</span>
            </div>
          </div>
          <div class="collab-actions">${controlBtns.join('')}</div>
        </div>
        ${detail.summary ? `<p class="office-2d-note" style="margin:0">${escapeHtml(detail.summary)}</p>` : ''}
        ${participantChips ? `<div class="collab-chips">${participantChips}</div>` : ''}
        <div class="collab-thread" id="collab-room-thread">${messagesHtml}</div>
        <form class="collab-form" id="collab-room-msg-form">
          <div class="office-2d-row">
            <select id="collab-msg-next" ${canPost ? '' : 'disabled'}>${nextOptions}</select>
          </div>
          <div class="office-2d-row">
            <input type="text" id="collab-msg-body" maxlength="300" placeholder="${canPost ? '메시지 입력 (@botId 멘션으로 다음 발언자 지정)...' : `회의실이 ${detail.status} 상태라 발언할 수 없습니다.`}" ${canPost ? 'required' : 'disabled'} />
            <button type="submit" class="btn btn-primary btn-sm" ${canPost ? '' : 'disabled'}>전송</button>
          </div>
        </form>
      </div>
    `;
  }

  container.innerHTML = `
    <form class="collab-section collab-form" id="collab-gather-form">
      <div class="collab-sec-title">📍 빠른 집결 (Gather)</div>
      <div class="office-2d-row">
        <select id="collab-gather-zone">${zoneSelectOptions}</select>
        <input type="text" id="collab-gather-topic" maxlength="120" placeholder="집결 주제 (예: 배포 점검)" />
        <button type="submit" class="btn btn-sm btn-primary">📍 집결</button>
      </div>
    </form>

    <details class="collab-section" ${state.rooms.length === 0 ? 'open' : ''}>
      <summary class="collab-sec-title" style="cursor:pointer">➕ 새 협업 회의실 열기</summary>
      <form class="collab-form" id="collab-room-create-form" style="margin-top:8px">
        <input type="text" id="collab-room-topic" maxlength="140" placeholder="회의 주제 (필수)" required />
        <div class="office-2d-row">
          <select id="collab-room-zone">${zoneSelectOptions}</select>
          <input type="number" id="collab-room-maxturns" min="1" max="24" value="8" title="최대 턴 수 (1~24)" style="max-width:92px" />
        </div>
        ${participantsHtml}
        <button type="submit" class="btn btn-sm btn-primary">회의실 생성 &amp; 소집</button>
      </form>
    </details>

    <div class="collab-section">
      <div class="collab-sec-title">협업 회의실 목록 (${state.rooms.length})</div>
      <div class="collab-list">${roomsListHtml}</div>
    </div>

    ${detailHtml}
  `;

  container.querySelector('#collab-seed-crew')?.addEventListener('click', async () => {
    const r = await api('/api/world/hideout/seed', { method: 'POST', body: '{}' });
    if (r?.ok) {
      applyWorld(r.world);
      soundscape.playChime?.('greet');
      showSpeech('기본 크루를 오피스에 소환했어요.');
      await onRefreshRooms();
    } else {
      showSpeech(r?.error || '크루 소환에 실패했어요.');
    }
  });

  container.querySelector('#collab-gather-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const zoneId = container.querySelector('#collab-gather-zone')?.value || 'pond';
    const topic = container.querySelector('#collab-gather-topic')?.value?.trim() || '함께 모여 협업 논의';
    const r = await api('/api/world/hideout/gather', {
      method: 'POST',
      body: JSON.stringify({ zoneId, topic }),
    });
    if (r?.ok) {
      if (r.world) applyWorld(r.world);
      soundscape.playChime?.('greet');
      const skipCount = (r.skipped || []).length;
      showSpeech(`${zoneId}에 ${(r.gathered || []).length}명 집결 완료${skipCount ? ` (${skipCount}명 스코프 제외)` : ''}`);
    } else {
      showSpeech(r?.error || '집결 요청에 실패했어요.');
    }
  });

  container.querySelector('#collab-room-create-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const topic = container.querySelector('#collab-room-topic')?.value?.trim();
    if (!topic) return;
    const zoneId = container.querySelector('#collab-room-zone')?.value || 'pond';
    const maxTurns = Number(container.querySelector('#collab-room-maxturns')?.value) || 8;
    const participants = Array.from(container.querySelectorAll('input[name="room-participant"]:checked')).map((el) => el.value);
    const r = await api('/api/world/rooms', {
      method: 'POST',
      body: JSON.stringify({ topic, zoneId, maxTurns, participants }),
    });
    if (r?.ok && r.room) {
      if (r.world) applyWorld(r.world);
      soundscape.playChime?.('greet');
      const skipCount = (r.skipped || []).length;
      showSpeech(`회의실 '${r.room.topic}' 생성됨${skipCount ? ` (${skipCount}명 격리 제외)` : ''}`);
      await onRefreshRooms();
      await onSelectRoom(r.room.id);
    } else {
      showSpeech(r?.error || '회의실 생성에 실패했어요.');
    }
  });

  container.querySelectorAll('[data-collab-room-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onSelectRoom(btn.dataset.collabRoomId);
    });
  });

  container.querySelectorAll('[data-room-control]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!detail) return;
      const action = btn.dataset.roomControl;
      const r = await api(`/api/world/rooms/${encodeURIComponent(detail.id)}/control`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      if (r?.ok) {
        soundscape.playChime?.('jade');
        showSpeech(`회의실 상태 → ${r.room?.status || action}`);
        await onRefreshRooms();
        await onSelectRoom(detail.id);
      } else {
        showSpeech(r?.error || '회의실 제어에 실패했어요.');
      }
    });
  });

  container.querySelectorAll('[data-mention-bot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = container.querySelector('#collab-msg-body');
      if (!inp || inp.disabled) return;
      const token = `@${btn.dataset.mentionBot} `;
      if (!inp.value.includes(token.trim())) {
        inp.value = `${token}${inp.value}`;
      }
      inp.focus();
    });
  });

  container.querySelector('#collab-room-msg-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!detail) return;
    const inp = container.querySelector('#collab-msg-body');
    const bodyText = inp?.value?.trim();
    if (!bodyText) return;
    const nextSpeakerId = container.querySelector('#collab-msg-next')?.value || null;
    const clientMessageId = `ui_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const r = await api(`/api/world/rooms/${encodeURIComponent(detail.id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ fromId: 'user', body: bodyText, nextSpeakerId, clientMessageId }),
    });
    if (r?.ok) {
      soundscape.playChime?.('jade');
      if (r.autoClosed) showSpeech('최대 턴 예산에 도달해 회의실이 자동 종료되었어요.');
      await onRefreshRooms();
      await onSelectRoom(detail.id);
    } else {
      showSpeech(r?.error || '메시지 전송에 실패했어요.');
    }
  });

  const threadEl = container.querySelector('#collab-room-thread');
  if (threadEl) threadEl.scrollTop = threadEl.scrollHeight;
}
