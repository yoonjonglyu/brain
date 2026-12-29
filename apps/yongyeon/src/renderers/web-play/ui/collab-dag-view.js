// apps/yongyeon/src/renderers/web-play/ui/collab-dag-view.js
// Task DAG & Shared Artifact BlackBoard sub-tab renderers for the Collaboration Hub.

const DAG_FILTERS = [
  ['all', '전체'],
  ['ready', 'ready'],
  ['in_progress', 'in_progress'],
  ['review', 'review'],
  ['blocked', 'blocked'],
  ['done', 'done'],
  ['failed', 'failed'],
];

const ARTIFACT_KINDS = ['spec', 'patch', 'report', 'checklist', 'note'];

export function renderCollabDagTab({ container, state, helpers }) {
  const { api, escapeHtml, getWorld, showSpeech, soundscape, onRefreshDag, onSetDagFilter } = helpers;
  const bots = (getWorld()?.entities || []).filter((e) => e.kind === 'agent_bot');
  const taskById = new Map(state.tasks.map((t) => [t.id, t]));
  const filtered = state.dagStatusFilter === 'all'
    ? state.tasks
    : state.tasks.filter((t) => t.status === state.dagStatusFilter);

  const filterHtml = DAG_FILTERS.map(([val, label]) =>
    `<button type="button" class="cam-btn${state.dagStatusFilter === val ? ' active' : ''}" data-dag-filter="${val}">${label}</button>`
  ).join('');

  const botOptions = bots.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name || b.id)}</option>`).join('');
  const roomOptions = ['<option value="">회의실 연결 없음</option>', ...state.rooms.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.topic)}</option>`)].join('');
  const depChecksHtml = state.tasks.length
    ? `<div class="collab-chips">
        ${state.tasks.slice(0, 16).map((t) => `
          <label class="collab-check-chip">
            <input type="checkbox" name="dag-dep" value="${escapeHtml(t.id)}" />
            <span>${escapeHtml(t.title.slice(0, 18))}</span>
          </label>
        `).join('')}
      </div>`
    : '<p class="office-2d-note" style="margin:0">선행 태스크가 아직 없습니다.</p>';

  const cardsHtml = filtered.length
    ? filtered.map((t) => {
        const actions = [];
        if (t.status === 'ready') {
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(t.id)}" data-dag-op="start">▶ 시작</button>`);
        } else if (t.status === 'in_progress') {
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(t.id)}" data-dag-op="complete">✓ 완료</button>`);
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(t.id)}" data-dag-op="fail">✕ 실패</button>`);
        } else if (t.status === 'review') {
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(t.id)}" data-dag-op="approve">✅ 승인</button>`);
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(t.id)}" data-dag-op="fail">✕ 실패</button>`);
        } else if (t.status === 'failed') {
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(t.id)}" data-dag-op="retry">↻ 재시도</button>`);
        }
        const depChips = (t.dependsOn || []).map((depId) => {
          const dep = taskById.get(depId);
          const done = dep?.status === 'done';
          return `<span class="mini-chip">${done ? '✓' : '⏳'} ← ${escapeHtml(depId)}</span>`;
        }).join('');

        return `
          <div class="collab-card">
            <div class="collab-card-head">
              <div>
                <strong>${escapeHtml(t.title)}</strong>
                <div class="collab-mono">${escapeHtml(t.id)}</div>
              </div>
              <span class="collab-badge collab-badge-${escapeHtml(t.status)}">${escapeHtml(t.status)}</span>
            </div>
            <div class="collab-card-meta">
              ${t.assigneeId ? `<span class="mini-chip">담당 @${escapeHtml(t.assigneeId)}</span>` : ''}
              ${t.reviewerId ? `<span class="mini-chip">리뷰 @${escapeHtml(t.reviewerId)}</span>` : ''}
              ${t.lockResource ? `<span class="mini-chip">🔒 ${escapeHtml(t.lockResource)}</span>` : ''}
              ${t.outputArtifactId ? `<span class="mini-chip">📎 ${escapeHtml(t.outputArtifactId)}</span>` : ''}
              ${t.retryCount ? `<span class="mini-chip">재시도 ${Number(t.retryCount)}</span>` : ''}
              ${depChips}
            </div>
            ${t.failureReason ? `<div class="collab-error-line">실패 사유: ${escapeHtml(t.failureReason)}</div>` : ''}
            ${actions.length ? `<div class="collab-actions">${actions.join('')}</div>` : ''}
          </div>
        `;
      }).join('')
    : '<p class="office-2d-note">조건에 맞는 DAG 태스크가 없습니다.</p>';

  container.innerHTML = `
    <div class="collab-chips" role="group" aria-label="태스크 상태 필터">${filterHtml}</div>

    <details class="collab-section" ${state.tasks.length === 0 ? 'open' : ''}>
      <summary class="collab-sec-title" style="cursor:pointer">➕ 새 DAG 태스크 생성</summary>
      <form class="collab-form" id="collab-dag-create-form" style="margin-top:8px">
        <input type="text" id="dag-title" maxlength="140" placeholder="태스크 제목 (필수)" required />
        <div class="office-2d-row">
          <select id="dag-assignee">
            <option value="">담당 미지정</option>
            ${botOptions}
          </select>
          <select id="dag-reviewer">
            <option value="">리뷰어 없음</option>
            <option value="user">리뷰: user</option>
            <option value="aria">리뷰: aria</option>
            ${botOptions}
          </select>
        </div>
        <div class="office-2d-row">
          <input type="text" id="dag-lock" maxlength="120" placeholder="배타 락 리소스 (예: src/app.js)" />
          <select id="dag-room">${roomOptions}</select>
        </div>
        <div class="collab-sub-label">선행 의존 태스크 (dependsOn)</div>
        ${depChecksHtml}
        <label class="office-2d-check">
          <input type="checkbox" id="dag-require-approval" />
          완료 전 리뷰/승인 게이트 요구 (review → approve)
        </label>
        <button type="submit" class="btn btn-sm btn-primary">태스크 등록</button>
      </form>
    </details>

    <div class="collab-section">
      <div class="collab-sec-title">태스크 DAG (${filtered.length}/${state.tasks.length})</div>
      <div class="collab-list">${cardsHtml}</div>
    </div>
  `;

  container.querySelectorAll('[data-dag-filter]').forEach((btn) => {
    btn.addEventListener('click', () => onSetDagFilter(btn.dataset.dagFilter));
  });

  container.querySelector('#collab-dag-create-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const title = container.querySelector('#dag-title')?.value?.trim();
    if (!title) return;
    const assigneeId = container.querySelector('#dag-assignee')?.value || null;
    const reviewerId = container.querySelector('#dag-reviewer')?.value || null;
    const lockResource = container.querySelector('#dag-lock')?.value?.trim() || null;
    const roomId = container.querySelector('#dag-room')?.value || null;
    const requireApproval = Boolean(container.querySelector('#dag-require-approval')?.checked);
    const dependsOn = Array.from(container.querySelectorAll('input[name="dag-dep"]:checked')).map((el) => el.value);
    const r = await api('/api/world/dag/tasks', {
      method: 'POST',
      body: JSON.stringify({ title, assigneeId, reviewerId, lockResource, roomId, requireApproval, dependsOn }),
    });
    if (r?.ok) {
      soundscape.playChime?.('jade');
      showSpeech(`태스크 '${r.task?.title || title}' 등록됨 (${r.task?.status || 'ready'})`);
      await onRefreshDag();
    } else {
      showSpeech(r?.error || '태스크 생성에 실패했어요.');
    }
  });

  container.querySelectorAll('[data-dag-op]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const taskId = btn.dataset.dagId;
      const op = btn.dataset.dagOp;
      const payload = op === 'fail' ? { reason: 'ui_marked_failed' } : {};
      const r = await api(`/api/world/dag/tasks/${encodeURIComponent(taskId)}/${op}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (r?.ok) {
        soundscape.playChime?.(op === 'approve' || op === 'complete' ? 'celebrate' : 'jade');
        const unblocked = Array.isArray(r.unblockedTasks) ? r.unblockedTasks.length : 0;
        const msg = unblocked > 0
          ? `태스크 ${r.task?.status || op} · 후속 ${unblocked}건 자동 해제!`
          : `태스크 상태 → ${r.task?.status || op}`;
        showSpeech(msg);
        await onRefreshDag();
      } else {
        showSpeech(r?.error || `태스크 '${op}' 실패`);
      }
    });
  });
}

export function renderCollabArtifactsTab({ container, state, helpers }) {
  const { api, escapeHtml, showSpeech, soundscape, onRefreshArtifacts, onSetDraftParent } = helpers;
  const parent = state.draftParentArtifact;
  const kindOptions = ARTIFACT_KINDS.map((k) =>
    `<option value="${k}"${parent?.kind === k ? ' selected' : ''}>${k}</option>`
  ).join('');
  const roomOptions = ['<option value="">회의실 연결 없음</option>', ...state.rooms.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.topic)}</option>`)].join('');

  const listHtml = state.artifacts.length
    ? state.artifacts.map((a) => `
        <div class="collab-card">
          <div class="collab-card-head">
            <div>
              <strong>${escapeHtml(a.title)}</strong>
              <div class="collab-mono">${escapeHtml(a.id)} · sha256:${escapeHtml(String(a.sha256 || '').slice(0, 8))}</div>
            </div>
            <div class="collab-actions">
              <span class="mini-chip">v${Number(a.version) || 1}</span>
              <span class="mini-chip">${escapeHtml(a.kind)}</span>
            </div>
          </div>
          <div class="collab-card-meta">
            <span class="mini-chip">작성 ${escapeHtml(a.authorId)}</span>
            ${a.parentId ? `<span class="mini-chip">↑ ${escapeHtml(a.parentId)}</span>` : ''}
            ${a.roomId ? `<span class="mini-chip">🏛️ ${escapeHtml(a.roomId)}</span>` : ''}
          </div>
          <details class="collab-art-details">
            <summary style="cursor:pointer;font-size:11.5px;color:var(--celadon)">내용 보기</summary>
            <pre class="drawer-pre" style="margin-top:6px;max-height:160px;overflow:auto">${escapeHtml(a.content || '')}</pre>
          </details>
          <div class="collab-actions">
            <button type="button" class="cam-btn" data-art-new-version="${escapeHtml(a.id)}">새 버전 작성</button>
          </div>
        </div>
      `).join('')
    : '<p class="office-2d-note">공유된 아티팩트가 아직 없습니다.</p>';

  container.innerHTML = `
    <form class="collab-section collab-form" id="collab-artifact-form">
      <div class="collab-card-head">
        <div class="collab-sec-title">📌 공유 아티팩트 등록</div>
        ${parent ? `<button type="button" class="cam-btn" id="art-clear-parent">버전 연결 해제 (${escapeHtml(parent.id)}) ✕</button>` : ''}
      </div>
      ${parent ? `<p class="office-2d-note" style="margin:0"><strong>${escapeHtml(parent.title)}</strong> v${Number(parent.version) || 1}의 다음 버전으로 저장됩니다.</p>` : ''}
      <input type="text" id="art-title" maxlength="120" value="${escapeHtml(parent?.title || '')}" placeholder="제목 (예: API 설계 초안)" required />
      <div class="office-2d-row">
        <select id="art-kind">${kindOptions}</select>
        <select id="art-room">${roomOptions}</select>
      </div>
      <textarea id="art-content" rows="3" placeholder="공유할 명세, 패치 노트, 체크리스트, 리포트 내용을 입력하세요..." required></textarea>
      <button type="submit" class="btn btn-sm btn-primary">${parent ? '새 버전 발행' : '아티팩트 발행'}</button>
    </form>

    <div class="collab-section">
      <div class="collab-sec-title">공유 보드 (${state.artifacts.length})</div>
      <div class="collab-list">${listHtml}</div>
    </div>
  `;

  container.querySelector('#art-clear-parent')?.addEventListener('click', () => onSetDraftParent(null));

  container.querySelectorAll('[data-art-new-version]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.artifacts.find((a) => a.id === btn.dataset.artNewVersion) || null;
      onSetDraftParent(target);
      container.querySelector('#art-content')?.focus();
    });
  });

  container.querySelector('#collab-artifact-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const title = container.querySelector('#art-title')?.value?.trim();
    const kind = container.querySelector('#art-kind')?.value || 'note';
    const roomId = container.querySelector('#art-room')?.value || null;
    const content = container.querySelector('#art-content')?.value || '';
    if (!title || !content.trim()) return;
    const r = await api('/api/world/artifacts', {
      method: 'POST',
      body: JSON.stringify({
        title,
        kind,
        roomId,
        content,
        authorId: 'user',
        parentId: parent?.id || null,
      }),
    });
    if (r?.ok) {
      soundscape.playChime?.('jade');
      showSpeech(`아티팩트 '${r.artifact?.title || title}' v${r.artifact?.version || 1} 발행됨`);
      onSetDraftParent(null);
      await onRefreshArtifacts();
    } else {
      showSpeech(r?.error || '아티팩트 발행에 실패했어요.');
    }
  });
}
