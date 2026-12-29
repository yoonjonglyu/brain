// apps/yongyeon/src/renderers/web-play/work/task-board.js
// Unified WorkItem Board sub-tab (List / Kanban / DAG) with Brain ExecutionReceipt linking.
// Architectural invariant: MUST NOT import from ../play/.

import { t } from '../i18n.js';

const SOURCES = ['all', 'dag', 'quest', 'company_queue'];
const KANBAN_COLS = ['todo', 'in_progress', 'review', 'done'];

function sourceLabel(src) {
  if (src === 'quest') return t('work.board.sourceQuest');
  if (src === 'dag') return t('work.board.sourceDag');
  if (src === 'company_queue') return t('work.board.sourceQueue');
  return t('work.board.sourceAll');
}

function colLabel(col) {
  if (col === 'in_progress') return t('work.board.colInProgress');
  if (col === 'review') return t('work.board.colReview');
  if (col === 'done') return t('work.board.colDone');
  return t('work.board.colTodo');
}

function renderItemCard(item, escapeHtml) {
  const actions = [];
  if (item.status === 'open' || item.status === 'ready') {
    actions.push(`<button type="button" class="cam-btn" data-wi-id="${escapeHtml(item.id)}" data-wi-src="${escapeHtml(item.source)}" data-wi-op="start">${escapeHtml(t('collab.dag.start'))}</button>`);
  } else if (item.status === 'in_progress') {
    actions.push(`<button type="button" class="cam-btn" data-wi-id="${escapeHtml(item.id)}" data-wi-src="${escapeHtml(item.source)}" data-wi-op="complete">${escapeHtml(t('collab.dag.complete'))}</button>`);
    actions.push(`<button type="button" class="cam-btn" data-wi-id="${escapeHtml(item.id)}" data-wi-src="${escapeHtml(item.source)}" data-wi-op="fail">${escapeHtml(t('collab.dag.fail'))}</button>`);
  } else if (item.status === 'review') {
    actions.push(`<button type="button" class="cam-btn" data-wi-id="${escapeHtml(item.id)}" data-wi-src="${escapeHtml(item.source)}" data-wi-op="approve">${escapeHtml(t('collab.dag.approve'))}</button>`);
  } else if (item.status === 'failed' && item.source === 'dag') {
    actions.push(`<button type="button" class="cam-btn" data-wi-id="${escapeHtml(item.id)}" data-wi-src="${escapeHtml(item.source)}" data-wi-op="retry">${escapeHtml(t('collab.dag.retry'))}</button>`);
  }
  actions.push(`<button type="button" class="cam-btn" data-wi-receipt="${escapeHtml(item.id)}" data-wi-src="${escapeHtml(item.source)}">${escapeHtml(t('work.board.linkReceiptBtn'))}</button>`);

  const receiptHtml = item.executionReceiptRef
    ? `<span class="mini-chip work-receipt-chip">${escapeHtml(t('work.board.receiptChip', { ref: item.executionReceiptRef }))}</span>`
    : '';

  return `
    <div class="collab-card work-item-card">
      <div class="collab-card-head">
        <div>
          <strong>${escapeHtml(item.title)}</strong>
          <div class="collab-mono">${escapeHtml(item.id)}</div>
        </div>
        <span class="collab-badge collab-badge-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
      </div>
      <div class="collab-card-meta">
        <span class="mini-chip">${escapeHtml(sourceLabel(item.source))}</span>
        ${item.assigneeId ? `<span class="mini-chip">${escapeHtml(t('collab.dag.assignee', { id: item.assigneeId }))}</span>` : ''}
        ${receiptHtml}
      </div>
      <div class="collab-actions">${actions.join('')}</div>
    </div>
  `;
}

export function renderWorkBoardTab({ container, state, helpers }) {
  const { api, escapeHtml, getWorld, showSpeech, soundscape, onRefreshWorkItems, onSetBoardView, onSetBoardSource } = helpers;
  const view = state.boardView || 'kanban';
  const sourceFilter = state.boardSourceFilter || 'all';
  const allItems = Array.isArray(state.workItems) ? state.workItems : [];
  const items = sourceFilter === 'all' ? allItems : allItems.filter((i) => i.source === sourceFilter);
  const bots = (getWorld()?.entities || []).filter((e) => e.kind === 'agent_bot');
  const botOptions = bots.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name || b.id)}</option>`).join('');

  const viewButtons = [
    ['list', t('work.board.viewList')],
    ['kanban', t('work.board.viewKanban')],
    ['dag', t('work.board.viewDag')],
  ].map(([id, label]) => `<button type="button" class="cam-btn${view === id ? ' active' : ''}" data-board-view="${id}">${escapeHtml(label)}</button>`).join('');

  const srcButtons = SOURCES.map((src) => `<button type="button" class="cam-btn${sourceFilter === src ? ' active' : ''}" data-board-src="${src}">${escapeHtml(sourceLabel(src))}</button>`).join('');

  let bodyHtml = '';
  if (items.length === 0) {
    bodyHtml = `<p class="office-2d-note">${escapeHtml(t('work.board.empty'))}</p>`;
  } else if (view === 'list') {
    bodyHtml = `<div class="collab-list">${items.map((item) => renderItemCard(item, escapeHtml)).join('')}</div>`;
  } else if (view === 'kanban') {
    const grouped = { todo: [], in_progress: [], review: [], done: [] };
    for (const item of items) {
      (grouped[item.kanbanColumn] || grouped.todo).push(item);
    }
    bodyHtml = `
      <div class="work-kanban-grid">
        ${KANBAN_COLS.map((col) => `
          <div class="work-kanban-col">
            <div class="work-kanban-col-head">
              <strong>${escapeHtml(colLabel(col))}</strong>
              <span class="mini-chip">${grouped[col].length}</span>
            </div>
            <div class="collab-list">
              ${grouped[col].map((item) => renderItemCard(item, escapeHtml)).join('') || `<p class="office-2d-note">-</p>`}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  } else {
    const edges = [];
    for (const item of items) {
      for (const depId of item.dependsOn || []) {
        edges.push({ from: depId, to: item.id });
      }
    }
    const edgesHtml = edges.length
      ? edges.map((e) => `<span class="mini-chip">${escapeHtml(e.from)} → ${escapeHtml(e.to)}</span>`).join('')
      : `<p class="office-2d-note">${escapeHtml(t('work.board.dagEdgesEmpty'))}</p>`;
    bodyHtml = `
      <div class="collab-chips">${edgesHtml}</div>
      <div class="collab-list" style="margin-top:8px">${items.map((item) => renderItemCard(item, escapeHtml)).join('')}</div>
    `;
  }

  container.innerHTML = `
    <div class="work-board-toolbar">
      <div class="collab-chips">${viewButtons}</div>
      <div class="collab-chips">${srcButtons}</div>
    </div>

    <details class="collab-section" ${allItems.length === 0 ? 'open' : ''}>
      <summary class="collab-sec-title" style="cursor:pointer">${escapeHtml(t('work.board.createSummary'))}</summary>
      <form class="collab-form" id="work-item-create-form" style="margin-top:8px">
        <div class="office-2d-row">
          <select id="wi-source">
            <option value="dag">${escapeHtml(sourceLabel('dag'))}</option>
            <option value="quest">${escapeHtml(sourceLabel('quest'))}</option>
            <option value="company_queue">${escapeHtml(sourceLabel('company_queue'))}</option>
          </select>
          <select id="wi-assignee">
            <option value="">${escapeHtml(t('collab.dag.noAssignee'))}</option>
            ${botOptions}
          </select>
        </div>
        <input type="text" id="wi-title" maxlength="160" placeholder="${escapeHtml(t('work.board.titlePlaceholder'))}" required />
        <input type="text" id="wi-receipt" maxlength="120" placeholder="${escapeHtml(t('work.board.receiptPlaceholder'))}" />
        <button type="submit" class="btn btn-sm btn-primary">${escapeHtml(t('work.board.createBtn'))}</button>
      </form>
    </details>

    <div class="collab-section">${bodyHtml}</div>
  `;

  container.querySelectorAll('[data-board-view]').forEach((btn) => {
    btn.addEventListener('click', () => onSetBoardView(btn.dataset.boardView));
  });
  container.querySelectorAll('[data-board-src]').forEach((btn) => {
    btn.addEventListener('click', () => onSetBoardSource(btn.dataset.boardSrc));
  });

  container.querySelector('#work-item-create-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const source = container.querySelector('#wi-source')?.value || 'dag';
    const assigneeId = container.querySelector('#wi-assignee')?.value || null;
    const title = container.querySelector('#wi-title')?.value?.trim() || '';
    const executionReceiptRef = container.querySelector('#wi-receipt')?.value?.trim() || '';
    if (!title) return;
    const res = await api('/api/work/items', {
      method: 'POST',
      body: JSON.stringify({
        source,
        title,
        assigneeId: assigneeId || undefined,
        executionReceiptRef: executionReceiptRef || undefined,
      }),
    });
    if (res?.ok) {
      soundscape.playChime?.('jade');
      showSpeech(t('work.board.created', { title: res.item.title, source: sourceLabel(res.item.source) }));
      await onRefreshWorkItems();
    } else {
      showSpeech(res?.error || t('work.board.createFail'));
    }
  });

  container.querySelectorAll('[data-wi-op]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.wiId;
      const source = btn.dataset.wiSrc;
      const action = btn.dataset.wiOp;
      const res = await api(`/api/work/items/${encodeURIComponent(id)}/transition`, {
        method: 'POST',
        body: JSON.stringify({ action, source, actorId: 'user' }),
      });
      if (res?.ok) {
        soundscape.playChime?.('jade');
        showSpeech(t('work.board.transitioned', { status: res.item.status }));
        await onRefreshWorkItems();
      } else {
        showSpeech(res?.error || t('work.board.transitionFail'));
      }
    });
  });

  container.querySelectorAll('[data-wi-receipt]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.wiReceipt;
      const source = btn.dataset.wiSrc;
      const ref = typeof window !== 'undefined' ? window.prompt(t('work.board.receiptPrompt')) : '';
      if (!ref || !ref.trim()) return;
      const res = await api(`/api/work/items/${encodeURIComponent(id)}/receipt`, {
        method: 'POST',
        body: JSON.stringify({ executionReceiptRef: ref.trim(), source, linkedBy: 'user' }),
      });
      if (res?.ok) {
        soundscape.playChime?.('jade');
        showSpeech(t('work.board.receiptLinked', { ref: ref.trim() }));
        await onRefreshWorkItems();
      } else {
        showSpeech(res?.error || t('work.board.receiptFail'));
      }
    });
  });
}
