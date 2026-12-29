// apps/yongyeon/src/renderers/web-play/ui/collab-hub.js
// Real-time Collaboration Hub overlay managing Rooms, Task DAG, Shared Artifact BlackBoard, and Runner Kill Switch.

import { t, onLangChange } from '../i18n.js';
import { renderCollabRoomsTab } from './collab-rooms-view.js';
import { renderCollabDagTab, renderCollabArtifactsTab } from './collab-dag-view.js';
import { renderWorkBoardTab } from '../work/task-board.js';

export function createCollabHubController({
  api,
  escapeHtml,
  getWorld,
  getStage,
  applyWorld,
  showSpeech,
  soundscape,
}) {
  const panelEl = document.getElementById('collab-hub-panel');

  const state = {
    activeTab: 'rooms',
    rooms: [],
    selectedRoomId: null,
    selectedRoomDetail: null,
    tasks: [],
    workItems: [],
    workBoard: null,
    boardView: 'kanban',
    boardSourceFilter: 'all',
    dagStatusFilter: 'all',
    artifacts: [],
    draftParentArtifact: null,
    runnerStatus: { paused: false, activeCount: 0, queuedCount: 0 },
  };

  function isOpen() {
    return Boolean(panelEl && !panelEl.hidden);
  }

  function close() {
    if (panelEl) panelEl.hidden = true;
  }

  async function refreshRooms() {
    const r = await api('/api/world/rooms').catch(() => null);
    if (r?.ok && Array.isArray(r.rooms)) {
      state.rooms = r.rooms;
      if (state.selectedRoomId && !state.rooms.some((rm) => rm.id === state.selectedRoomId)) {
        state.selectedRoomId = null;
        state.selectedRoomDetail = null;
      }
    }
    if (isOpen()) render();
  }

  async function selectRoom(roomId) {
    if (!roomId) {
      state.selectedRoomId = null;
      state.selectedRoomDetail = null;
      if (isOpen()) render();
      return;
    }
    state.selectedRoomId = roomId;
    const r = await api(`/api/world/rooms/${encodeURIComponent(roomId)}`).catch(() => null);
    if (r?.ok && r.room) {
      state.selectedRoomDetail = r.room;
    }
    if (isOpen()) render();
  }

  async function refreshDag() {
    const r = await api('/api/world/dag/tasks').catch(() => null);
    if (r?.ok && Array.isArray(r.tasks)) {
      state.tasks = r.tasks;
    }
    if (isOpen()) render();
  }

  async function refreshArtifacts() {
    const r = await api('/api/world/artifacts').catch(() => null);
    if (r?.ok && Array.isArray(r.artifacts)) {
      state.artifacts = r.artifacts;
    }
    if (isOpen()) render();
  }

  async function refreshRunner() {
    const r = await api('/api/world/peers/runner/status').catch(() => null);
    if (r?.ok && r.runner) {
      state.runnerStatus = r.runner;
    }
    if (isOpen()) render();
  }

  async function refreshWorkItems() {
    const r = await api('/api/work/items').catch(() => null);
    if (r?.ok && Array.isArray(r.items)) {
      state.workItems = r.items;
      state.workBoard = r.board || null;
    }
    if (isOpen()) render();
  }

  async function refreshAll() {
    await Promise.all([refreshRooms(), refreshDag(), refreshArtifacts(), refreshRunner(), refreshWorkItems()]);
    if (state.selectedRoomId) {
      await selectRoom(state.selectedRoomId);
    }
    if (isOpen()) render();
  }

  async function open(tab = null) {
    if (!panelEl) return;
    if (tab) state.activeTab = tab;
    panelEl.hidden = false;
    render();
    await refreshAll();
  }

  async function toggle(tab = null) {
    if (isOpen() && (!tab || state.activeTab === tab)) {
      close();
      return;
    }
    await open(tab);
  }

  function render() {
    if (!panelEl) return;
    const paused = Boolean(state.runnerStatus?.paused);
    const activeCount = Number(state.runnerStatus?.activeCount ?? state.runnerStatus?.running?.length ?? 0);
    const queuedCount = Number(state.runnerStatus?.queuedCount ?? state.runnerStatus?.queued ?? 0);
    const runnerPillText = paused
      ? t('collab.runnerPaused')
      : `${t('collab.runnerActive')}${activeCount || queuedCount ? ` (${activeCount}/${queuedCount})` : ''}`;

    panelEl.innerHTML = `
      <div class="office-2d-pop-head collab-hub-head">
        <div>
          <h4>${escapeHtml(t('collab.title'))}</h4>
          <div class="collab-runner-bar">
            <span class="mini-chip">${escapeHtml(runnerPillText)}</span>
            <button type="button" class="cam-btn" id="collab-runner-kill">${escapeHtml(paused ? t('collab.runnerResume') : t('collab.runnerPauseAll'))}</button>
          </div>
        </div>
        <div class="collab-actions">
          <button type="button" class="cam-btn" id="collab-hub-refresh" title="${escapeHtml(t('collab.refreshTitle'))}">↻</button>
          <button type="button" class="btn btn-ghost btn-sm" id="collab-hub-close" title="${escapeHtml(t('collab.closeTitle'))}">✕</button>
        </div>
      </div>

      <div class="collab-tabs" role="tablist" aria-label="${escapeHtml(t('collab.tabsAria'))}">
        <button type="button" class="cam-btn${state.activeTab === 'rooms' ? ' active' : ''}" data-collab-tab="rooms" role="tab">${escapeHtml(t('collab.tabRooms', { count: state.rooms.length }))}</button>
        <button type="button" class="cam-btn${state.activeTab === 'board' ? ' active' : ''}" data-collab-tab="board" role="tab">${escapeHtml(t('collab.tabBoard', { count: state.workItems.length }))}</button>
        <button type="button" class="cam-btn${state.activeTab === 'dag' ? ' active' : ''}" data-collab-tab="dag" role="tab">${escapeHtml(t('collab.tabDag', { count: state.tasks.length }))}</button>
        <button type="button" class="cam-btn${state.activeTab === 'artifacts' ? ' active' : ''}" data-collab-tab="artifacts" role="tab">${escapeHtml(t('collab.tabArtifacts', { count: state.artifacts.length }))}</button>
      </div>

      <div class="collab-tab-body" id="collab-tab-body"></div>
    `;

    panelEl.querySelector('#collab-hub-close')?.addEventListener('click', close);
    panelEl.querySelector('#collab-hub-refresh')?.addEventListener('click', () => {
      refreshAll().catch(() => {});
    });
    panelEl.querySelector('#collab-runner-kill')?.addEventListener('click', async () => {
      const action = paused ? 'resume' : 'pause';
      const r = await api('/api/world/peers/runner/kill', {
        method: 'POST',
        body: JSON.stringify({ action, reason: 'ui_kill_switch' }),
      });
      if (r?.ok && r.runner) {
        state.runnerStatus = r.runner;
        soundscape.playChime?.('jade');
        showSpeech(r.runner.paused ? t('collab.runnerPausedToast') : t('collab.runnerResumedToast'));
        render();
      } else {
        showSpeech(r?.error || t('collab.runnerFail'));
      }
    });

    panelEl.querySelectorAll('[data-collab-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.dataset.collabTab;
        render();
      });
    });

    const bodyEl = panelEl.querySelector('#collab-tab-body');
    if (!bodyEl) return;

    const helpers = {
      api,
      escapeHtml,
      getWorld,
      getStage,
      applyWorld,
      showSpeech,
      soundscape,
      onRefreshRooms: refreshRooms,
      onSelectRoom: selectRoom,
      onRefreshDag: refreshDag,
      onSetDagFilter: (val) => {
        state.dagStatusFilter = val;
        render();
      },
      onRefreshArtifacts: refreshArtifacts,
      onRefreshWorkItems: refreshWorkItems,
      onSetBoardView: (val) => {
        state.boardView = val;
        render();
      },
      onSetBoardSource: (val) => {
        state.boardSourceFilter = val;
        render();
      },
      onSetDraftParent: (art) => {
        state.draftParentArtifact = art;
        render();
      },
    };

    if (state.activeTab === 'rooms') {
      renderCollabRoomsTab({ container: bodyEl, state, helpers });
    } else if (state.activeTab === 'board') {
      renderWorkBoardTab({ container: bodyEl, state, helpers });
    } else if (state.activeTab === 'dag') {
      renderCollabDagTab({ container: bodyEl, state, helpers });
    } else {
      renderCollabArtifactsTab({ container: bodyEl, state, helpers });
    }
  }

  // Real-time SSE hooks invoked from ui/world-stream.js
  function upsertById(list, item) {
    if (!item?.id) return list;
    const idx = list.findIndex((x) => x.id === item.id);
    if (idx >= 0) {
      const copy = [...list];
      copy[idx] = { ...copy[idx], ...item };
      return copy;
    }
    return [item, ...list];
  }

  function onRoomState(data) {
    if (!data?.room) return;
    state.rooms = upsertById(state.rooms, data.room);
    if (state.selectedRoomId === data.room.id && state.selectedRoomDetail) {
      state.selectedRoomDetail = { ...state.selectedRoomDetail, ...data.room };
    }
    if (isOpen() && state.activeTab === 'rooms') render();
  }

  function onRoomMessage(data) {
    if (data?.room) {
      state.rooms = upsertById(state.rooms, data.room);
    }
    if (data?.room && data?.message && state.selectedRoomId === data.room.id) {
      const existing = state.selectedRoomDetail?.messages || [];
      const already = existing.some((m) => m.id === data.message.id);
      state.selectedRoomDetail = {
        ...(state.selectedRoomDetail || {}),
        ...data.room,
        messages: already ? existing : [...existing, data.message],
      };
    }
    if (isOpen() && state.activeTab === 'rooms') render();
  }

  function onDagTask(data) {
    if (!data?.task) return;
    state.tasks = upsertById(state.tasks, data.task);
    if (isOpen() && state.activeTab === 'dag') render();
  }

  function onArtifact(data) {
    if (!data?.artifact) return;
    state.artifacts = upsertById(state.artifacts, data.artifact);
    if (isOpen() && state.activeTab === 'artifacts') render();
  }

  function onWorkItem() {
    refreshWorkItems().catch(() => {});
  }

  function onRunnerState(data) {
    if (typeof data?.runnerPaused === 'boolean') {
      state.runnerStatus = { ...state.runnerStatus, paused: data.runnerPaused };
      if (isOpen()) render();
    }
  }

  function mount() {
    document.getElementById('btn-collab-hub')?.addEventListener('click', () => {
      toggle().catch(() => {});
    });
    document.getElementById('btn-hideout-rooms')?.addEventListener('click', () => {
      toggle('rooms').catch(() => {});
    });
    onLangChange(() => {
      if (isOpen()) render();
    });
  }

  return {
    mount,
    open,
    close,
    toggle,
    isOpen,
    refreshAll,
    onRoomState,
    onRoomMessage,
    onDagTask,
    onArtifact,
    onWorkItem,
    onRunnerState,
  };
}
