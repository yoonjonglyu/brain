// apps/yongyeon/src/renderers/web-play/ui/collab-dag-view.js
// Task DAG & Shared Artifact BlackBoard sub-tab renderers for the Collaboration Hub.

import { t } from '../i18n.js';

const DAG_FILTER_IDS = ['all', 'ready', 'in_progress', 'review', 'blocked', 'done', 'failed'];
const ARTIFACT_KINDS = ['spec', 'patch', 'report', 'checklist', 'note'];

export function renderCollabDagTab({ container, state, helpers }) {
  const { api, escapeHtml, getWorld, showSpeech, soundscape, onRefreshDag, onSetDagFilter } = helpers;
  const bots = (getWorld()?.entities || []).filter((e) => e.kind === 'agent_bot');
  const taskById = new Map(state.tasks.map((task) => [task.id, task]));
  const filtered = state.dagStatusFilter === 'all'
    ? state.tasks
    : state.tasks.filter((task) => task.status === state.dagStatusFilter);

  const filterHtml = DAG_FILTER_IDS.map((val) => {
    const label = val === 'all' ? t('collab.dag.filterAll') : val;
    return `<button type="button" class="cam-btn${state.dagStatusFilter === val ? ' active' : ''}" data-dag-filter="${val}">${escapeHtml(label)}</button>`;
  }).join('');

  const botOptions = bots.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name || b.id)}</option>`).join('');
  const roomOptions = [`<option value="">${escapeHtml(t('collab.dag.noRoom'))}</option>`, ...state.rooms.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.topic)}</option>`)].join('');
  const depChecksHtml = state.tasks.length
    ? `<div class="collab-chips">
        ${state.tasks.slice(0, 16).map((task) => `
          <label class="collab-check-chip">
            <input type="checkbox" name="dag-dep" value="${escapeHtml(task.id)}" />
            <span>${escapeHtml(task.title.slice(0, 18))}</span>
          </label>
        `).join('')}
      </div>`
    : `<p class="office-2d-note" style="margin:0">${escapeHtml(t('collab.dag.noDeps'))}</p>`;

  const cardsHtml = filtered.length
    ? filtered.map((task) => {
        const actions = [];
        if (task.status === 'ready') {
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(task.id)}" data-dag-op="start">${escapeHtml(t('collab.dag.start'))}</button>`);
        } else if (task.status === 'in_progress') {
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(task.id)}" data-dag-op="complete">${escapeHtml(t('collab.dag.complete'))}</button>`);
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(task.id)}" data-dag-op="fail">${escapeHtml(t('collab.dag.fail'))}</button>`);
        } else if (task.status === 'review') {
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(task.id)}" data-dag-op="approve">${escapeHtml(t('collab.dag.approve'))}</button>`);
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(task.id)}" data-dag-op="fail">${escapeHtml(t('collab.dag.fail'))}</button>`);
        } else if (task.status === 'failed') {
          actions.push(`<button type="button" class="cam-btn" data-dag-id="${escapeHtml(task.id)}" data-dag-op="retry">${escapeHtml(t('collab.dag.retry'))}</button>`);
        }
        const depChips = (task.dependsOn || []).map((depId) => {
          const dep = taskById.get(depId);
          const done = dep?.status === 'done';
          return `<span class="mini-chip">${done ? '✓' : '⏳'} ← ${escapeHtml(depId)}</span>`;
        }).join('');

        return `
          <div class="collab-card">
            <div class="collab-card-head">
              <div>
                <strong>${escapeHtml(task.title)}</strong>
                <div class="collab-mono">${escapeHtml(task.id)}</div>
              </div>
              <span class="collab-badge collab-badge-${escapeHtml(task.status)}">${escapeHtml(task.status)}</span>
            </div>
            <div class="collab-card-meta">
              ${task.assigneeId ? `<span class="mini-chip">${escapeHtml(t('collab.dag.assignee', { id: task.assigneeId }))}</span>` : ''}
              ${task.reviewerId ? `<span class="mini-chip">${escapeHtml(t('collab.dag.reviewer', { id: task.reviewerId }))}</span>` : ''}
              ${task.lockResource ? `<span class="mini-chip">🔒 ${escapeHtml(task.lockResource)}</span>` : ''}
              ${task.outputArtifactId ? `<span class="mini-chip">📎 ${escapeHtml(task.outputArtifactId)}</span>` : ''}
              ${task.retryCount ? `<span class="mini-chip">${escapeHtml(t('collab.dag.retries', { count: Number(task.retryCount) }))}</span>` : ''}
              ${depChips}
            </div>
            ${task.failureReason ? `<div class="collab-error-line">${escapeHtml(t('collab.dag.failureReason', { reason: task.failureReason }))}</div>` : ''}
            ${actions.length ? `<div class="collab-actions">${actions.join('')}</div>` : ''}
          </div>
        `;
      }).join('')
    : `<p class="office-2d-note">${escapeHtml(t('collab.dag.empty'))}</p>`;

  container.innerHTML = `
    <div class="collab-chips" role="group" aria-label="${escapeHtml(t('collab.dag.filterAria'))}">${filterHtml}</div>

    <details class="collab-section" ${state.tasks.length === 0 ? 'open' : ''}>
      <summary class="collab-sec-title" style="cursor:pointer">${escapeHtml(t('collab.dag.createSummary'))}</summary>
      <form class="collab-form" id="collab-dag-create-form" style="margin-top:8px">
        <input type="text" id="dag-title" maxlength="140" placeholder="${escapeHtml(t('collab.dag.titlePlaceholder'))}" required />
        <div class="office-2d-row">
          <select id="dag-assignee">
            <option value="">${escapeHtml(t('collab.dag.noAssignee'))}</option>
            ${botOptions}
          </select>
          <select id="dag-reviewer">
            <option value="">${escapeHtml(t('collab.dag.noReviewer'))}</option>
            <option value="user">${escapeHtml(t('collab.dag.reviewerUser'))}</option>
            <option value="aria">${escapeHtml(t('collab.dag.reviewerAria'))}</option>
            ${botOptions}
          </select>
        </div>
        <div class="office-2d-row">
          <input type="text" id="dag-lock" maxlength="120" placeholder="${escapeHtml(t('collab.dag.lockPlaceholder'))}" />
          <select id="dag-room">${roomOptions}</select>
        </div>
        <div class="collab-sub-label">${escapeHtml(t('collab.dag.depsLabel'))}</div>
        ${depChecksHtml}
        <label class="office-2d-check">
          <input type="checkbox" id="dag-require-approval" />
          ${escapeHtml(t('collab.dag.requireApproval'))}
        </label>
        <button type="submit" class="btn btn-sm btn-primary">${escapeHtml(t('collab.dag.createBtn'))}</button>
      </form>
    </details>

    <div class="collab-section">
      <div class="collab-sec-title">${escapeHtml(t('collab.tabDag', { count: `${filtered.length}/${state.tasks.length}` }))}</div>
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
      showSpeech(t('collab.dag.created', { title: r.task?.title || title, status: r.task?.status || 'ready' }));
      await onRefreshDag();
    } else {
      showSpeech(r?.error || t('collab.dag.createFail'));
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
          ? t('collab.dag.unblocked', { status: r.task?.status || op, count: unblocked })
          : t('collab.dag.transitioned', { status: r.task?.status || op });
        showSpeech(msg);
        await onRefreshDag();
      } else {
        showSpeech(r?.error || t('collab.dag.opFail', { op }));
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
  const roomOptions = [`<option value="">${escapeHtml(t('collab.dag.noRoom'))}</option>`, ...state.rooms.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.topic)}</option>`)].join('');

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
            <span class="mini-chip">${escapeHtml(t('collab.art.author', { id: a.authorId }))}</span>
            ${a.parentId ? `<span class="mini-chip">↑ ${escapeHtml(a.parentId)}</span>` : ''}
            ${a.roomId ? `<span class="mini-chip">🏛️ ${escapeHtml(a.roomId)}</span>` : ''}
          </div>
          <details class="collab-art-details">
            <summary style="cursor:pointer;font-size:11.5px;color:var(--celadon)">${escapeHtml(t('collab.art.viewContent'))}</summary>
            <pre class="drawer-pre" style="margin-top:6px;max-height:160px;overflow:auto">${escapeHtml(a.content || '')}</pre>
          </details>
          <div class="collab-actions">
            <button type="button" class="cam-btn" data-art-new-version="${escapeHtml(a.id)}">${escapeHtml(t('collab.art.newVersionBtn'))}</button>
          </div>
        </div>
      `).join('')
    : `<p class="office-2d-note">${escapeHtml(t('collab.art.empty'))}</p>`;

  container.innerHTML = `
    <form class="collab-section collab-form" id="collab-artifact-form">
      <div class="collab-card-head">
        <div class="collab-sec-title">${escapeHtml(t('collab.art.formTitle'))}</div>
        ${parent ? `<button type="button" class="cam-btn" id="art-clear-parent">${escapeHtml(t('collab.art.clearParent', { id: parent.id }))}</button>` : ''}
      </div>
      ${parent ? `<p class="office-2d-note" style="margin:0">${escapeHtml(t('collab.art.nextVersionNote', { title: parent.title, version: Number(parent.version) || 1 }))}</p>` : ''}
      <input type="text" id="art-title" maxlength="120" value="${escapeHtml(parent?.title || '')}" placeholder="${escapeHtml(t('collab.art.titlePlaceholder'))}" required />
      <div class="office-2d-row">
        <select id="art-kind">${kindOptions}</select>
        <select id="art-room">${roomOptions}</select>
      </div>
      <textarea id="art-content" rows="3" placeholder="${escapeHtml(t('collab.art.contentPlaceholder'))}" required></textarea>
      <button type="submit" class="btn btn-sm btn-primary">${escapeHtml(parent ? t('collab.art.submitNewVersion') : t('collab.art.submitCreate'))}</button>
    </form>

    <div class="collab-section">
      <div class="collab-sec-title">${escapeHtml(t('collab.art.listHeading', { count: state.artifacts.length }))}</div>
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
      showSpeech(t('collab.art.published', { title: r.artifact?.title || title, version: r.artifact?.version || 1 }));
      onSetDraftParent(null);
      await onRefreshArtifacts();
    } else {
      showSpeech(r?.error || t('collab.art.publishFail'));
    }
  });
}
