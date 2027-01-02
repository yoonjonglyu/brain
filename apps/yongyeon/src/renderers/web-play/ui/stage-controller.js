// apps/yongyeon/src/renderers/web-play/ui/stage-controller.js
// 3D/2D Stage lifecycle, camera HUD, agent VRM sync, graphics settings, emotes, proximity prompts, mobile walk pad, and atmosphere cycling.

import { createCanvasStage } from '../canvas-stage.js';
import { resolveAgentArchetype } from '../agent-avatars.js';

const ATMOSPHERE_CYCLE = [
  { mode: 'day', weather: 'clear', lightingOverride: 'day', label: '☀️', toast: '맑은 낮 분위기' },
  { mode: 'dusk', weather: 'mist', lightingOverride: 'dusk', label: '🌇', toast: '노을 황혼 분위기' },
  { mode: 'night', weather: 'clear', lightingOverride: 'night', label: '🌙', toast: '청옥 달밤 분위기' },
  { mode: 'rain', weather: 'rain', lightingOverride: 'night', label: '🌧️', toast: '안개비 신사 분위기' },
];

export function createStageController({
  state,
  api,
  t,
  soundscape,
  showSpeech,
  applyWorld,
  refreshBrief,
  renderTopHud,
  getApplyAvatarToStage,
  onToggleRendererShell = null,
}) {
  let fpsTimerId = null;
  let atmosphereIdx = 0;

  function replaceWorldCanvas() {
    const prev = document.getElementById('world-canvas');
    if (!prev) return null;
    const fresh = document.createElement('canvas');
    fresh.id = 'world-canvas';
    fresh.width = 1000;
    fresh.height = 640;
    prev.replaceWith(fresh);
    return fresh;
  }

  function getModAgentAvatarOverrides() {
    const map = {};
    for (const av of state.world?.modOverlay?.avatars || []) {
      if (!av?.archetype || !av?.assetUrl) continue;
      if (!map[av.archetype] || av.equipped) {
        map[av.archetype] = { url: av.assetUrl, format: av.format || 'vrm', source: 'mod', modId: av.modId, presetId: av.id };
      }
    }
    return map;
  }

  function syncAgentVrmsToStage() {
    if (state.stage?.mode !== '3d') return;
    try {
      const savedAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {};
      for (const [botId, av] of Object.entries(savedAv)) {
        if (av?.presetId) state.stage.setAgentPreset?.(botId, av.presetId);
      }
    } catch {}
    const nextIds = new Set();
    if (state.gameSettings.avatarPolicy === 'all_vrm' && typeof state.stage.loadAgentAvatar === 'function') {
      const modOverrides = getModAgentAvatarOverrides();
      let savedAv = {};
      try { savedAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}
      for (const bot of (state.world?.entities || []).filter((e) => e.kind === 'agent_bot')) {
        const archetype = resolveAgentArchetype(bot, savedAv[bot.id]?.presetId);
        const meta = state.agentVrmMap[bot.id] || modOverrides[archetype?.id] || state.agentPresetVrmMap[archetype?.id];
        if (!meta?.url) continue;
        nextIds.add(bot.id);
        state.stage.loadAgentAvatar(bot.id, meta.url, meta.format || 'vrm', {
          // Mod-authored avatars already contain their own signature accessories and proportions.
          preserveModelDesign: meta.source === 'mod' || (!state.agentVrmMap[bot.id] && archetype?.id === 'grok'),
          archetypeId: archetype?.id || null,
        }).catch(() => {});
      }
    }
    for (const botId of state.renderedAgentVrmIds) {
      if (!nextIds.has(botId)) state.stage.resetAgentAvatar?.(botId);
    }
    state.renderedAgentVrmIds = nextIds;
  }

  function applyGameSettingsToStage() {
    const fpsPill = document.getElementById('fps-hud-pill');
    if (fpsTimerId) {
      clearInterval(fpsTimerId);
      fpsTimerId = null;
    }
    if (fpsPill) {
      fpsPill.hidden = !(state.gameSettings.showFps && state.stage?.mode === '3d');
    }
    if (state.stage?.mode !== '3d') return;
    state.stage.applyGraphicsSettings?.({
      quality: state.gameSettings.quality,
      shadows: state.gameSettings.shadows,
      particles: state.gameSettings.particles,
    });
    if (state.gameSettings.avatarPolicy === 'chibi_only') {
      state.stage.resetDefaultAvatar?.();
    } else if (state.currentAvatarMeta?.url) {
      const applyAvatar = getApplyAvatarToStage?.();
      if (applyAvatar) applyAvatar(state.currentAvatarMeta).catch(() => {});
    }
    syncAgentVrmsToStage();
    if (state.gameSettings.showFps && fpsPill) {
      const tickFps = () => {
        const st = state.stage?.getRenderStats?.();
        if (st) fpsPill.textContent = `${st.fps} FPS · ${st.calls} draws`;
      };
      tickFps();
      fpsTimerId = setInterval(tickFps, 500);
    }
  }

  function updateCameraHud() {
    const hint = document.getElementById('stage-hint');
    const loc = document.getElementById('walk-location');
    const pad = document.getElementById('mobile-walk-pad');
    const camPills = document.getElementById('cam-pills');
    const officeBar = document.getElementById('office-2d-bar');
    const officePopover = document.getElementById('office-2d-popover');
    const stageContainer = document.getElementById('stage-container');
    const sanctuaryGrid = document.getElementById('sanctuary-grid');
    const stageChatInput = document.getElementById('stage-chat-input');
    const walkToAriaBtn = document.getElementById('btn-walk-to-aria');
    const mirrorBtn = document.getElementById('btn-mirror-mode');
    const broadcastBtn = document.getElementById('btn-inworld-broadcast');
    const modeBadge = document.getElementById('stage-mode-badge');
    const toggleBtn = document.getElementById('btn-toggle-render');
    const is3d = state.stage?.mode === '3d' || state.preferredRenderer === '3d';
    const isWalk = is3d && state.activeCamPreset === 'walk';
    if (stageContainer) stageContainer.dataset.stageMode = is3d ? '3d' : '2d';
    if (sanctuaryGrid) sanctuaryGrid.dataset.stageMode = is3d ? '3d' : '2d';
    if (modeBadge) modeBadge.textContent = is3d ? t('stage.viewSanctuary') : t('stage.viewOffice');
    if (toggleBtn) toggleBtn.textContent = is3d ? t('stage.viewOffice') : t('stage.viewSanctuary');
    if (loc) loc.hidden = !isWalk;
    if (pad) pad.classList.toggle('pad-hidden', !isWalk);
    if (camPills) camPills.hidden = !is3d;
    if (officeBar) officeBar.hidden = is3d;
    if (walkToAriaBtn) walkToAriaBtn.hidden = !is3d;
    if (mirrorBtn) mirrorBtn.hidden = !is3d;
    if (broadcastBtn) broadcastBtn.hidden = !is3d;
    if (is3d && officePopover) officePopover.hidden = true;
    if (stageChatInput) {
      stageChatInput.placeholder = is3d
        ? t('stage.chatPlaceholderSanctuary')
        : t('stage.chatPlaceholderOffice');
    }
    if (hint) {
      hint.textContent = !is3d
        ? t('stage.hintOffice')
        : isWalk
          ? t('stage.hintWalk')
          : t('stage.hintOrbit');
    }
  }

  async function triggerEmote(emote, text) {
    const res = await api('/api/world/emote', { method: 'POST', body: JSON.stringify({ emote, text }) });
    if (res?.ok) {
      applyWorld(res.world);
      const labelMap = {
        wave: '반갑게 손을 흔들어요!',
        focus: '청옥빛으로 마음을 모았어요.',
        tea: '따뜻한 차를 권해 드려요.',
        rest: '잠시 숨을 고르며 쉬어요.',
        celebrate: '축하하며 반짝여요!',
      };
      showSpeech(text || labelMap[emote] || 'Aria가 반응했어요.');
    }
  }

  async function collectOrb(orbId) {
    const res = await api('/api/world/minigame/orb-hunt/collect', {
      method: 'POST',
      body: JSON.stringify({ orbId }),
    });
    if (res?.ok) {
      applyWorld(res.world);
      soundscape.playChime(res.completed ? 'celebrate' : 'jade');
      showSpeech(
        res.completed
          ? '🎉 여의주 빛 5/5를 모두 모았어요! 에너지 +10 & 결정 유물 획득!'
          : `✨ 여의주 조각 수집! (${res.miniGame.score}/${res.miniGame.total})`
      );
    }
  }

  async function triggerProximityInteraction() {
    const prox = state.currentProximity;
    if (!prox) return;
    if (prox.kind === 'orb' && prox.orbId) {
      await collectOrb(prox.orbId);
      return;
    }
    if (prox.kind === 'mod' && (prox.targetId || prox.zoneId)) {
      soundscape.playChime('greet');
      window.dispatchEvent(
        new CustomEvent('yongyeon:mod-interact', {
          detail: { zoneId: prox.zoneId || null, targetId: prox.targetId || null },
        })
      );
      return;
    }
    if (prox.kind === 'aria') {
      await triggerEmote(prox.emote || 'wave', '반가워요, 잠시 이야기 나눠요.');
      return;
    }
    if (prox.kind === 'bot' && prox.botId) {
      const res = await api('/api/world/hideout/chat', {
        method: 'POST',
        body: JSON.stringify({ botId: prox.botId, message: '지금 어떤 작업을 진행 중인가요?' }),
      });
      if (res?.ok) {
        applyWorld(res.world);
        soundscape.playChime('greet');
        showSpeech(res.reply);
      }
      return;
    }
    if (prox.kind === 'object' && prox.objectId) {
      const res = await api('/api/world/act', {
        method: 'POST',
        body: JSON.stringify({
          type: 'interact',
          actorId: 'aria',
          objectId: prox.objectId,
          verb: prox.verb,
          autoMove: true,
        }),
      });
      if (res?.ok) {
        applyWorld(res.world);
        if (res.delta?.effects?.[0]) showSpeech(res.delta.effects[0]);
        refreshBrief();
      }
    }
  }

  async function ensureStageInitialized() {
    if (state.stage && state.stage.mode === state.preferredRenderer) return state.stage;
    if (state.stageInitPromise) return state.stageInitPromise;

    state.stageInitPromise = (async () => {
      if (state.stage) {
        state.stage.destroy();
        state.stage = null;
      }
      const handleClick = async (zoneId) => {
        state.selectedZoneId = zoneId;
        const res = await api('/api/world/act', {
          method: 'POST',
          body: JSON.stringify({ type: 'move', actorId: 'aria', toZoneId: zoneId, direct: true }),
        });
        if (res.ok) {
          applyWorld(res.world);
          const z = state.world.zones.find((x) => x.id === zoneId);
          showSpeech(`'${z?.name || zoneId}'(으)로 이동했어요!`);
        }
      };
      const handleHover = (zoneId) => {
        const lbl = document.getElementById('hover-label');
        if (!lbl) return;
        if (!zoneId || !state.world) {
          lbl.hidden = true;
          return;
        }
        const z = state.world.zones.find((x) => x.id === zoneId);
        lbl.textContent = z ? `${z.name} (${z.trustTier})` : zoneId;
        lbl.hidden = false;
      };
      const handleWalkZoneChange = (zoneId) => {
        const locEl = document.getElementById('walk-location');
        if (!locEl || !zoneId) return;
        const z = state.world?.zones?.find((x) => x.id === zoneId);
        locEl.textContent = z ? `산책 위치: ${z.name} (${z.trustTier})` : `산책 위치: ${zoneId}`;
      };
      const handleProximityPrompt = (prox) => {
        state.currentProximity = prox;
        const btn = document.getElementById('proximity-prompt');
        if (!btn) return;
        if (!prox) {
          btn.hidden = true;
          return;
        }
        btn.textContent = prox.label;
        btn.hidden = false;
      };
      const handleBotClick2D = async (bot) => {
        if (!bot?.id) return;
        state.stage?.triggerCollabBeam?.('aria', bot.id, bot.state?.accentColor || '#f59e0b', '대화');
        const res = await api('/api/world/hideout/chat', {
          method: 'POST',
          body: JSON.stringify({ botId: bot.id, message: '지금 어떤 작업을 진행 중인가요?' }),
        });
        if (res?.ok) {
          applyWorld(res.world);
          soundscape.playChime('greet');
          showSpeech(res.reply);
        }
      };

      if (state.preferredRenderer === '3d') {
        try {
          const probe = document.createElement('canvas');
          const gl = probe.getContext('webgl2') || probe.getContext('webgl') || probe.getContext('experimental-webgl');
          if (!gl) {
            throw new Error('WEBGL_UNAVAILABLE');
          }
          const mod = await import('../stage-3d.js');
          const canvas3d = replaceWorldCanvas();
          state.stage = await mod.createStage3D(canvas3d, {
            onZoneClick: handleClick,
            onZoneHover: handleHover,
            onWalkZoneChange: handleWalkZoneChange,
            onProximityPrompt: handleProximityPrompt,
            onAriaApproach: () => {
              const aria = state.world?.entities?.find((e) => e.id === 'aria');
              const zone = state.world?.zones?.find((z) => z.id === aria?.zoneId);
              state.stage?.playMotionClip?.('emote_greeting_bow', { once: true });
              soundscape.playChime('greet');
              showSpeech(`어서 오세요. 지금 '${zone?.name || '연못'}'에 머물고 있어요.`);
            },
            onFootstep: () => soundscape.playFootstep(),
            onBellRing: () => soundscape.playBell(),
            theme: state.theme,
          });
        } catch (err) {
          const reason = err?.message || String(err);
          console.warn('[Yongyeon] 3D Three.js stage unavailable, falling back to 2D ink-wash canvas:', reason);
          const canvas2d = replaceWorldCanvas();
          state.stage = createCanvasStage(canvas2d, {
            onZoneClick: handleClick,
            onOrbClick: collectOrb,
            onBotClick: handleBotClick2D,
            onZoneHover: handleHover,
            theme: state.theme,
          });
          state.preferredRenderer = '2d';
          if (reason === 'WEBGL_UNAVAILABLE') {
            showSpeech('이 브라우저에서는 WebGL이 비활성화되어 오피스 뷰로 표시됩니다.');
          } else {
            showSpeech(`신사 뷰를 불러오지 못해 오피스 뷰로 전환했습니다. (${reason.slice(0, 90)})`);
          }
        }
      } else {
        const canvas2d = replaceWorldCanvas();
        state.stage = createCanvasStage(canvas2d, {
          onZoneClick: handleClick,
          onOrbClick: collectOrb,
          onBotClick: handleBotClick2D,
          onZoneHover: handleHover,
          theme: state.theme,
        });
      }

      const modeBadge = document.getElementById('stage-mode-badge');
      const toggleBtn = document.getElementById('btn-toggle-render');
      if (modeBadge) modeBadge.textContent = state.stage.mode === '3d' ? t('stage.viewSanctuary') : t('stage.viewOffice');
      if (toggleBtn) toggleBtn.textContent = state.stage.mode === '3d' ? t('stage.viewOffice') : t('stage.viewSanctuary');
      state.stage.setCameraPreset(state.activeCamPreset);
      updateCameraHud();
      if (state.world) state.stage.update(state.world);
      if (state.stage.mode === '3d') {
        applyGameSettingsToStage();
      }
      return state.stage;
    })();

    try {
      return await state.stageInitPromise;
    } finally {
      state.stageInitPromise = null;
    }
  }

  function initMobileWalkPad() {
    const pad = document.getElementById('mobile-walk-pad');
    const knob = document.getElementById('mobile-walk-knob');
    if (!pad || !knob) return;
    let padPointerId = null;
    const maxRadius = 26;

    const updateKnob = (clientX, clientY) => {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      state.stage?.setVirtualMove?.(dx / maxRadius, -dy / maxRadius);
    };

    const resetKnob = () => {
      padPointerId = null;
      knob.style.transform = 'translate(0px, 0px)';
      state.stage?.setVirtualMove?.(0, 0);
    };

    pad.addEventListener('pointerdown', (ev) => {
      if (padPointerId !== null) return;
      ev.preventDefault();
      ev.stopPropagation();
      padPointerId = ev.pointerId;
      try { pad.setPointerCapture(ev.pointerId); } catch {}
      updateKnob(ev.clientX, ev.clientY);
    });
    pad.addEventListener('pointermove', (ev) => {
      if (padPointerId !== ev.pointerId) return;
      ev.preventDefault();
      ev.stopPropagation();
      updateKnob(ev.clientX, ev.clientY);
    });
    pad.addEventListener('pointerup', (ev) => {
      if (padPointerId !== ev.pointerId) return;
      ev.stopPropagation();
      resetKnob();
    });
    pad.addEventListener('pointercancel', (ev) => {
      if (padPointerId !== ev.pointerId) return;
      resetKnob();
    });
    window.addEventListener('blur', resetKnob);
  }

  function mount() {
    document.querySelectorAll('.cam-btn[data-cam]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeCamPreset = btn.dataset.cam;
        document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b === btn));
        state.stage?.setCameraPreset(state.activeCamPreset);
        updateCameraHud();
      });
    });

    document.getElementById('btn-toggle-render')?.addEventListener('click', async () => {
      if (typeof onToggleRendererShell === 'function') {
        onToggleRendererShell();
        return;
      }
      state.preferredRenderer = state.preferredRenderer === '3d' ? '2d' : '3d';
      await ensureStageInitialized();
    });

    document.getElementById('btn-sound-toggle')?.addEventListener('click', (ev) => {
      const on = soundscape.toggle();
      const btn = ev.currentTarget;
      btn.textContent = on ? '🔊' : '🔇';
      btn.setAttribute('aria-pressed', String(on));
      showSpeech(on ? '신사 환경음과 효과음이 켜졌어요.' : '성역 사운드를 껐어요.');
    });

    document.getElementById('btn-theme')?.addEventListener('click', () => {
      state.theme = state.theme === 'night' ? 'light' : 'night';
      const domTheme = state.theme === 'night' ? 'dark' : 'light';
      document.documentElement.dataset.theme = domTheme;
      try {
        localStorage.setItem('brain_theme', domTheme);
        localStorage.setItem('yongyeon-theme', state.theme);
      } catch {}
      state.stage?.setTheme(state.theme);
      renderTopHud();
    });

    document.querySelectorAll('.emote-btn').forEach((btn) => {
      btn.addEventListener('click', () => triggerEmote(btn.dataset.emote));
    });

    document.getElementById('proximity-prompt')?.addEventListener('click', triggerProximityInteraction);
    window.addEventListener('keydown', (ev) => {
      if (ev.code !== 'KeyE' || !((state.activeShell === 'play' || state.activeTab === 'sanctuary') && state.stage?.mode === '3d')) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      if (state.currentProximity) {
        ev.preventDefault();
        triggerProximityInteraction();
      }
    });

    document.getElementById('btn-walk-to-aria')?.addEventListener('click', async () => {
      await ensureStageInitialized();
      state.activeCamPreset = 'walk';
      document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
      state.stage?.walkToAria?.();
      updateCameraHud();
    });

    document.getElementById('btn-atmosphere-cycle')?.addEventListener('click', async () => {
      atmosphereIdx = (atmosphereIdx + 1) % ATMOSPHERE_CYCLE.length;
      const preset = ATMOSPHERE_CYCLE[atmosphereIdx];
      const btn = document.getElementById('btn-atmosphere-cycle');
      if (btn) btn.textContent = preset.label;
      state.stage?.setAtmospherePreset?.(preset.mode);
      soundscape.playChime?.('jade');
      showSpeech(`${preset.label} ${preset.toast}`);
      const res = await api('/api/world/atmosphere', {
        method: 'POST',
        body: JSON.stringify({ weather: preset.weather, lightingOverride: preset.lightingOverride }),
      }).catch(() => null);
      if (res?.ok && res.world) applyWorld(res.world);
    });

    document.addEventListener('click', (ev) => {
      document.querySelectorAll('details[data-auto-close][open]').forEach((d) => {
        if (!d.contains(ev.target)) d.removeAttribute('open');
      });
    });
    document.querySelectorAll('details[data-auto-close] button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = btn.closest('details[data-auto-close]');
        if (d && d.dataset.autoClose !== 'keep-select') d.removeAttribute('open');
      });
    });
    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        document.querySelectorAll('details[data-auto-close][open]').forEach((d) => d.removeAttribute('open'));
      }
    });

    initMobileWalkPad();
  }

  return {
    mount,
    ensureStageInitialized,
    syncAgentVrmsToStage,
    applyGameSettingsToStage,
    updateCameraHud,
    triggerEmote,
    collectOrb,
  };
}
