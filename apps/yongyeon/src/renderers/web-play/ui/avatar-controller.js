// apps/yongyeon/src/renderers/web-play/ui/avatar-controller.js
// Aria VRM/GLB upload & preset controls, drag-and-drop, GNM local face mirror, and motion clip preview.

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
      badge.textContent = `${(meta.format || 'vrm').toUpperCase()} 적용됨`;
      badge.className = 'status-badge badge-working';
      resetBtn.hidden = false;
      if (presetBtn) {
        presetBtn.hidden = meta.filename === 'aria-yongyeon-vrm.vrm';
      }
    } else {
      badge.textContent = '기본 아리아';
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
    showSpeech(`${stats.kind.toUpperCase()} 아바타 로드 완료! (${Math.round((stats.triangles || 0) / 1000)}k tris${stats.hasSpringBones ? ' · 물리 활성' : ''})`);
  }

  async function uploadAvatarFile(file) {
    if (!file) return;
    const lower = String(file.name || '').toLowerCase();
    if (!lower.endsWith('.vrm') && !lower.endsWith('.glb')) {
      showSpeech('.vrm 또는 .glb 파일만 업로드할 수 있어요.');
      return;
    }
    showSpeech(`'${file.name}' 업로드 중...`);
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
      showSpeech(`아바타 업로드 실패: ${data?.error || res.status}`);
      return;
    }
    renderAvatarStatus(data.avatar);
    if (state.activeTab !== 'sanctuary') switchTab('sanctuary');
    await ensureStageInitialized();
    try {
      await applyAvatarToStage(data.avatar);
      state.stage?.walkToAria?.();
    } catch (err) {
      showSpeech(`아바타 로드 오류: ${err?.message || err}`);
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
      const origText = btnPreset.textContent;
      btnPreset.disabled = true;
      btnPreset.textContent = '⏳ VRM 적용 중...';
      showSpeech('아리아 VRM 아바타를 준비하고 있습니다...');
      try {
        const res = await fetch('/api/world/avatar/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
        const data = await res.json().catch(() => ({}));
        if (!data?.ok) {
          showSpeech(`아리아 VRM 적용 실패: ${data?.error || res.status}`);
          return;
        }
        renderAvatarStatus(data.avatar);
        if (state.activeTab !== 'sanctuary') switchTab('sanctuary');
        await ensureStageInitialized();
        await applyAvatarToStage(data.avatar);
        state.stage?.walkToAria?.();
      } catch (err) {
        showSpeech(`아리아 VRM 적용 오류: ${err?.message || err}`);
      } finally {
        btnPreset.disabled = false;
        btnPreset.textContent = origText;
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
        showSpeech('기본 아리아 아바타로 복원했습니다.');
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

    const stopMirror = (notify = false) => {
      if (mirrorEs) {
        mirrorEs.close();
        mirrorEs = null;
      }
      state.stage?.setFaceTrackingFrame?.(null);
      if (btnMirror) {
        btnMirror.textContent = '🎭 표정 미러 OFF';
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
        showSpeech('표정 미러링을 종료하고 카메라를 해제했어요.');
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
          showSpeech('GNM 사이드카 연결이 끊겨 표정 미러링을 껐어요.');
        };
        btnMirror.textContent = '🎭 표정 미러 ON';
        btnMirror.classList.remove('btn-ghost');
        btnMirror.classList.add('btn-primary');
        showSpeech('로컬 표정 미러링이 켜졌어요! (원본 영상 미저장)');
      } catch {
        stopMirror(false);
        showSpeech('로컬 GNM 사이드카(127.0.0.1:3399)가 꺼져 있어요. plugins/gnm-perception/sidecar/server.py를 실행해 주세요.');
      } finally {
        btnMirror.disabled = false;
      }
    });
    window.addEventListener('beforeunload', () => stopMirror(true));

    // VRM motion clip preview selector (loads curated /motions/manifest.json)
    const motionSelect = document.getElementById('motion-clip-select');
    const btnMotionPlay = document.getElementById('btn-motion-play');
    const motionMeta = new Map();

    if (motionSelect) {
      fetch('/motions/manifest.json')
        .then((res) => (res.ok ? res.json() : null))
        .then((manifest) => {
          const list = Array.isArray(manifest?.clips) ? manifest.clips : [];
          for (const clip of list) {
            motionMeta.set(clip.id, clip);
            const opt = document.createElement('option');
            opt.value = clip.id;
            const badge = clip.category === 'idle' ? '대기' : '감정';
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
          showSpeech(`'${meta?.name || clipId}' 모션을 재생할게요.`);
        } else {
          showSpeech('아리아 VRM을 적용하면 리타게팅 모션 클립을 재생할 수 있어요.');
        }
      };

      motionSelect.addEventListener('change', triggerSelectedMotion);
      btnMotionPlay?.addEventListener('click', triggerSelectedMotion);
    }
  }

  return {
    mount,
    renderAvatarStatus,
    applyAvatarToStage,
    uploadAvatarFile,
  };
}
