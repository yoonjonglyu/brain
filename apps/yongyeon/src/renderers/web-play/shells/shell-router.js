// apps/yongyeon/src/renderers/web-play/shells/shell-router.js
// 4-Shell navigation router (Play / Work / Live / Lab & Mods) with automatic last-tab persistence.

import { cancelActiveSpeechInput } from '../speech-input.js';

export const SHELL_STORAGE_KEY = 'yongyeon_active_shell_v2';
export const VALID_SHELLS = Object.freeze(['play', 'work', 'live', 'lab']);

export function normalizeShellId(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'play' || value === 'sanctuary') {
    return { shell: 'play', subview: null };
  }
  if (value === 'work' || value === 'office') {
    return { shell: 'work', subview: 'office' };
  }
  if (value === 'feed') {
    return { shell: 'work', subview: 'feed' };
  }
  if (value === 'live') {
    return { shell: 'live', subview: null };
  }
  if (value === 'lab' || value === 'make') {
    return { shell: 'lab', subview: 'lab' };
  }
  if (value === 'mods') {
    return { shell: 'lab', subview: 'mods' };
  }
  return { shell: 'play', subview: null };
}

export function loadSavedShell(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(SHELL_STORAGE_KEY);
    return normalizeShellId(raw).shell;
  } catch {
    return 'play';
  }
}

export function saveShell(shellId, storage = globalThis.localStorage) {
  const normalized = normalizeShellId(shellId).shell;
  try {
    storage?.setItem?.(SHELL_STORAGE_KEY, normalized);
  } catch {}
  return normalized;
}

export function createShellRouter({
  state,
  stageCtrl,
  modsPanel,
  onProjectionRefresh,
}) {
  let workSubview = 'office';
  let labSubview = 'lab';

  function syncSubnavUi(shell) {
    const workBar = document.getElementById('work-subnav-bar');
    const labBar = document.getElementById('lab-subnav-bar');
    if (workBar) workBar.hidden = shell !== 'work';
    if (labBar) labBar.hidden = shell !== 'lab';

    document.querySelectorAll('[data-work-subview]').forEach((btn) => {
      const active = shell === 'work' && btn.dataset.workSubview === workSubview;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('[data-lab-subview]').forEach((btn) => {
      const active = shell === 'lab' && btn.dataset.labSubview === labSubview;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  function switchTab(target, opts = {}) {
    const resolved = normalizeShellId(target);
    const shell = resolved.shell;
    const requestedSubview = opts.subview || resolved.subview;
    if (shell === 'work' && (requestedSubview === 'office' || requestedSubview === 'feed')) {
      workSubview = requestedSubview;
    } else if (shell === 'lab' && (requestedSubview === 'lab' || requestedSubview === 'mods')) {
      labSubview = requestedSubview;
    }

    const previousTab = state.activeTab;
    saveShell(shell);
    state.activeShell = shell;
    if (shell === 'work' && workSubview === 'feed') state.activeTab = 'feed';
    else if (shell === 'lab' && labSubview === 'mods') state.activeTab = 'mods';
    else state.activeTab = shell;
    if (previousTab !== state.activeTab) cancelActiveSpeechInput();

    const appShellEl = document.querySelector('.app-shell');
    const sanctuaryEl = document.getElementById('view-sanctuary');
    if (appShellEl) appShellEl.dataset.activeShell = shell;
    if (sanctuaryEl) sanctuaryEl.dataset.activeShell = shell;

    document.querySelectorAll('.nav-tab[data-shell]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.shell === shell);
    });
    syncSubnavUi(shell);

    let activeViewId = 'view-sanctuary';
    if (shell === 'work' && workSubview === 'feed') activeViewId = 'view-feed';
    else if (shell === 'live') activeViewId = 'view-live';
    else if (shell === 'lab' && labSubview === 'lab') activeViewId = 'view-make';
    else if (shell === 'lab' && labSubview === 'mods') activeViewId = 'view-mods';

    document.querySelectorAll('.view').forEach((v) => {
      v.classList.toggle('active', v.id === activeViewId);
    });

    if (shell === 'play') {
      state.preferredRenderer = '3d';
      stageCtrl.ensureStageInitialized().then(() => {
        requestAnimationFrame(() => {
          state.stage?.resize?.();
          state.stage?.update?.(state.world);
          stageCtrl.updateCameraHud?.();
        });
      });
    } else if (shell === 'work' && workSubview === 'office') {
      state.preferredRenderer = '2d';
      stageCtrl.ensureStageInitialized().then(() => {
        requestAnimationFrame(() => {
          state.stage?.resize?.();
          state.stage?.update?.(state.world);
          stageCtrl.updateCameraHud?.();
        });
      });
    } else if (shell === 'live') {
      const iframe = document.getElementById('live-studio-iframe');
      if (iframe && iframe.getAttribute('src') === 'about:blank' && iframe.dataset.src) {
        iframe.setAttribute('src', iframe.dataset.src);
      }
    } else if (shell === 'lab' && labSubview === 'lab') {
      onProjectionRefresh?.();
    } else if (shell === 'lab' && labSubview === 'mods') {
      modsPanel.init();
      modsPanel.refresh().catch(() => {});
    }

    if (shell !== 'live') {
      const iframe = document.getElementById('live-studio-iframe');
      if (iframe && iframe.getAttribute('src') !== 'about:blank') {
        iframe.setAttribute('src', 'about:blank');
      }
    }
  }

  function mount() {
    document.querySelectorAll('.nav-tab[data-shell]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.shell));
    });
    document.querySelectorAll('[data-work-subview]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab('work', { subview: btn.dataset.workSubview }));
    });
    document.querySelectorAll('[data-lab-subview]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab('lab', { subview: btn.dataset.labSubview }));
    });
  }

  function restoreInitialShell() {
    switchTab(loadSavedShell());
  }

  return {
    mount,
    switchTab,
    restoreInitialShell,
    getCurrentShell: () => state.activeShell || 'play',
  };
}
