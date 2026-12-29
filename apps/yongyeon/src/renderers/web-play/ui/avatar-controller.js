// apps/yongyeon/src/renderers/web-play/ui/avatar-controller.js
// Aria VRM/GLB upload & preset controls, drag-and-drop, GNM local face mirror, and motion clip preview.

import { t, onLangChange } from '../i18n.js';

export function createAvatarController({
  state,
  showSpeech,
  renderOnboardingCard,
  switchTab,
  ensureStageInitialized,
}) {
  function renderAvatarStatus(meta) {
    state.currentAvatarMeta = meta || null;
    const badge = document.getElementById('avatar-status-badge');
    const resetBtn = document.getElementById('btn-avatar-reset');
    const presetBtn = document.getElementById('btn-avatar-preset');
    if (!badge || !resetBtn) return;
    if (meta?.url) {
      badge.textContent = t('avatar.applied', { format: (meta.format || 'vrm').toUpperCase() });
      badge.className = 'status-badge badge-working';
      resetBtn.hidden = false;
      if (presetBtn) {
        presetBtn.hidden = meta.filename === 'aria-yongyeon-vrm.vrm';
      }
    } else {
      badge.textContent = t('avatar.defaultAria');
      badge.className = 'status-badge badge-ready';
      resetBtn.hidden = true;
      if (presetBtn) presetBtn.hidden = false;
    }
    renderOnboardingCard();
  }

  async function applyAvatarToStage(meta) {
    if (!state.stage || state.stage.mode !== '3d') return;
    if (!meta?.url) {
      state.stage.resetDefaultAvatar?.();
      return;
    }
    const stats = await state.stage.loadCustomAvatar(meta.url, meta.format || 'vrm');
    showSpeech(t('avatar.loaded', {
      kind: stats.kind.toUpperCase(),
      tris: Math.round((stats.triangles || 0) / 1000),
      physics: stats.hasSpringBones ? t('avatar.physicsActive') : '',
    }));
  }

  async function uploadAvatarFile(file) {
    if (!file) return;
    const lower = String(file.name || '').toLowerCase();
    if (!lower.endsWith('.vrm') && !lower.endsWith('.glb')) {
      showSpeech(t('avatar.onlyVrmGlb'));
      return;
    }
    showSpeech(t('avatar.uploading', { name: file.name }));
    const res = await fetch('/api/world/avatar', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Avatar-Filename': encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!data?.ok) {
      showSpeech(t('avatar.uploadFail', { error: data?.error || res.status }));
      return;
    }
    renderAvatarStatus(data.avatar);
    if (state.activeTab !== 'sanctuary') switchTab('sanctuary');
    await ensureStageInitialized();
    try {
      await applyAvatarToStage(data.avatar);
      state.stage?.walkToAria?.();
    } catch (err) {
      showSpeech(t('avatar.loadErr', { error: err?.message || err }));
    }
  }

  function mount() {
    const btnUpload = document.getElementById('btn-avatar-upload');
    const btnPreset = document.getElementById('btn-avatar-preset');
    const fileInput = document.getElementById('avatar-file-input');
    const btnReset = document.getElementById('btn-avatar-reset');
    const dropzone = document.getElementById('avatar-dropzone');
    const stageBox = document.getElementById('stage-container');

    btnPreset?.addEventListener('click', async () => {
      btnPreset.disabled = true;
      btnPreset.textContent = t('avatar.presetApplying');
      showSpeech(t('avatar.presetPreparing'));
      try {
        const res = await fetch('/api/world/avatar/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
        const data = await res.json().catch(() => ({}));
        if (!data?.ok) {
          showSpeech(t('avatar.presetFail', { error: data?.error || res.status }));
          return;
        }
        renderAvatarStatus(data.avatar);
        if (state.activeTab !== 'sanctuary') switchTab('sanctuary');
        await ensureStageInitialized();
        await applyAvatarToStage(data.avatar);
        state.stage?.walkToAria?.();
      } catch (err) {
        showSpeech(t('avatar.presetErr', { error: err?.message || err }));
      } finally {
        btnPreset.disabled = false;
        btnPreset.textContent = t('rail.avatarPreset');
      }
    });

    btnUpload?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', (ev) => {
      const f = ev.target?.files?.[0];
      if (f) uploadAvatarFile(f);
      ev.target.value = '';
    });
    btnReset?.addEventListener('click', async () => {
      const res = await fetch('/api/world/avatar', { method: 'DELETE', headers: { 'Content-Type': 'application/json' } });
      const data = await res.json().catch(() => ({}));
      if (data?.ok) {
        renderAvatarStatus(null);
        state.stage?.resetDefaultAvatar?.();
        showSpeech(t('avatar.resetDone'));
      }
    });

    const bindDropTarget = (el) => {
      if (!el) return;
      el.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        dropzone?.classList.add('drag-over');
      });
      el.addEventListener('dragleave', () => dropzone?.classList.remove('drag-over'));
      el.addEventListener('drop', (ev) => {
        ev.preventDefault();
        dropzone?.classList.remove('drag-over');
        const f = ev.dataTransfer?.files?.[0];
        if (f) uploadAvatarFile(f);
      });
    };
    bindDropTarget(dropzone);
    bindDropTarget(stageBox);

    // Opt-in local-only GNM Perception face mirror (OFF by default, 127.0.0.1:3399)
    const btnMirror = document.getElementById('btn-face-mirror');
    const GNM_ORIGIN = 'http://127.0.0.1:3399';
    let mirrorEs = null;

    const syncMirrorBtnLabel = () => {
      if (!btnMirror) return;
      btnMirror.textContent = mirrorEs ? t('avatar.mirrorOn') : t('avatar.mirrorOff');
    };

    const stopMirror = (notify = false) => {
      if (mirrorEs) {
        mirrorEs.close();
        mirrorEs = null;
      }
      state.stage?.setFaceTrackingFrame?.(null);
      if (btnMirror) {
        btnMirror.textContent = t('avatar.mirrorOff');
        btnMirror.classList.remove('btn-primary');
        btnMirror.classList.add('btn-ghost');
      }
      if (notify) {
        fetch(`${GNM_ORIGIN}/api/capture/stop`, { method: 'POST', body: '{}' }).catch(() => {});
      }
    };

    btnMirror?.addEventListener('click', async () => {
      if (mirrorEs) {
        stopMirror(true);
        showSpeech(t('avatar.mirrorStopped'));
        return;
      }
      btnMirror.disabled = true;
      try {
        const healthRes = await fetch(`${GNM_ORIGIN}/health`, { signal: AbortSignal.timeout(2000) });
        if (!healthRes.ok) throw new Error('sidecar unavailable');
        await fetch(`${GNM_ORIGIN}/api/capture/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'auto', fps: 12 }),
        });
        if (state.activeTab !== 'sanctuary') switchTab('sanctuary');
        await ensureStageInitialized();

        mirrorEs = new EventSource(`${GNM_ORIGIN}/api/stream`);
        mirrorEs.addEventListener('frame', (ev) => {
          try {
            state.stage?.setFaceTrackingFrame?.(JSON.parse(ev.data));
          } catch {}
        });
        mirrorEs.onerror = () => {
          stopMirror(false);
          showSpeech(t('avatar.mirrorDisconnected'));
        };
        btnMirror.textContent = t('avatar.mirrorOn');
        btnMirror.classList.remove('btn-ghost');
        btnMirror.classList.add('btn-primary');
        showSpeech(t('avatar.mirrorEnabled'));
      } catch {
        stopMirror(false);
        showSpeech(t('avatar.mirrorSidecarOff'));
      } finally {
        btnMirror.disabled = false;
      }
    });
    window.addEventListener('beforeunload', () => stopMirror(true));

    // VRM motion clip preview selector (loads curated /motions/manifest.json)
    const motionSelect = document.getElementById('motion-clip-select');
    const btnMotionPlay = document.getElementById('btn-motion-play');
    const motionMeta = new Map();

    const refreshMotionOptionLabels = () => {
      if (!motionSelect) return;
      for (const opt of motionSelect.options) {
        const clip = motionMeta.get(opt.value);
        if (!clip) continue;
        const badge = clip.category === 'idle' ? t('avatar.motionIdleBadge') : t('avatar.motionEmoteBadge');
        opt.textContent = `[${badge}] ${clip.name || clip.id}`;
      }
    };

    if (motionSelect) {
      fetch('/motions/manifest.json')
        .then((res) => (res.ok ? res.json() : null))
        .then((manifest) => {
          const list = Array.isArray(manifest?.clips) ? manifest.clips : [];
          for (const clip of list) {
            motionMeta.set(clip.id, clip);
            const opt = document.createElement('option');
            opt.value = clip.id;
            const badge = clip.category === 'idle' ? t('avatar.motionIdleBadge') : t('avatar.motionEmoteBadge');
            opt.textContent = `[${badge}] ${clip.name || clip.id}`;
            motionSelect.appendChild(opt);
          }
        })
        .catch(() => {});

      const triggerSelectedMotion = () => {
        const clipId = motionSelect.value;
        if (!clipId) return;
        const meta = motionMeta.get(clipId);
        const ok = state.stage?.playMotionClip?.(clipId, { once: meta?.category === 'emote' });
        if (ok) {
          showSpeech(t('avatar.motionPlaying', { name: meta?.name || clipId }));
        } else {
          showSpeech(t('avatar.motionRequiresVrm'));
        }
      };

      motionSelect.addEventListener('change', triggerSelectedMotion);
      btnMotionPlay?.addEventListener('click', triggerSelectedMotion);
    }

    onLangChange(() => {
      renderAvatarStatus(state.currentAvatarMeta);
      syncMirrorBtnLabel();
      refreshMotionOptionLabels();
    });
  }

  return {
    mount,
    renderAvatarStatus,
    applyAvatarToStage,
    uploadAvatarFile,
  };
}
