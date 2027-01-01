// apps/yongyeon/src/renderers/web-play/ui/broadcast-booth.js
// VRChat Radial Action Wheel, In-World Mirror Mode, Photo Booth, 3D Broadcast Booth,
// In-Game Graphics/Avatar Policy/Wardrobe Settings, and Sanctuary keyboard shortcuts.

import { AGENT_ARCHETYPES, resolveAgentArchetype } from '../agent-avatars.js';
import { createSpeechInputController, cancelActiveSpeechInput } from '../speech-input.js';

const PHOTO_FILTER_CSS = {
  clean: 'none',
  ink: 'grayscale(0.55) contrast(1.16) sepia(0.18)',
  dreamy: 'brightness(1.08) contrast(0.95) saturate(1.24) hue-rotate(-6deg)',
  film: 'sepia(0.28) contrast(1.06) saturate(1.12) brightness(0.98)',
  neon: 'contrast(1.22) saturate(1.42) hue-rotate(12deg) brightness(0.94)',
  aurora: 'saturate(1.38) contrast(1.1) hue-rotate(-22deg) brightness(1.06)',
};

const RADIAL_MOTION_MAP = {
  wave: 'emote_warm_wave',
  focus: 'emote_keyboard_craft',
  tea: 'emote_tea_ceremony',
  celebrate: 'emote_celebrate_twirl',
  rest: 'idle_pond_sit',
};

const BOOTH_CHEER_MAP = {
  sparkle: { icons: ['✨', '💖', '⭐'], emote: 'wave', msgKo: '방송 부스 응원 고마워요! 반짝반짝 빛나요!', msgEn: 'Thanks for the stream cheer!' },
  tea: { icons: ['🍵', '🌿', '✨'], emote: 'tea', msgKo: '따뜻한 차 선물 고마워요. 방송 중에도 여유롭게!', msgEn: 'Thanks for the tea gift!' },
  celebrate: { icons: ['🎉', '🎆', '💎'], emote: 'celebrate', msgKo: '와아! 방송 부스 축포가 터졌어요!', msgEn: 'Stream celebration burst!' },
};

const CAM_SHORTCUTS = ['walk', 'overview', 'follow', 'pond', 'courtyard'];

export function createBroadcastBoothController({
  api,
  escapeHtml,
  t,
  getLang,
  getWorld,
  getStage,
  getActiveTab,
  getChatTarget = () => '',
  getPreferredRenderer,
  setPreferredRenderer,
  setActiveCamPreset,
  ensureStageInitialized,
  updateCameraHud,
  getVoiceReplyEnabled,
  showSpeech,
  soundscape,
  triggerEmote,
  metaverseHud,
  gameSettings,
  saveGameSettings,
  applyGameSettingsToStage,
  syncAgentVrmsToStage,
  renderSpiritsRail,
}) {
  const stageBoxEl = document.getElementById('stage-container');
  const radialWheelEl = document.getElementById('radial-wheel');
  const mirrorBannerEl = document.getElementById('mirror-banner');
  const photoBoothEl = document.getElementById('photo-booth-bar');
  const shutterFlashEl = document.getElementById('shutter-flash');
  const btnPhoto = document.getElementById('btn-photo-mode');
  const btnMirrorHud = document.getElementById('btn-mirror-mode');
  const boothHudEl = document.getElementById('inworld-booth-hud');
  const btnBroadcastHud = document.getElementById('btn-inworld-broadcast');
  const btnBoothVoice = document.getElementById('btn-booth-voice');
  const btnBoothMic = document.getElementById('btn-booth-mic');
  const gameSettingsPanel = document.getElementById('game-settings-panel');

  let activePhotoFilter = 'clean';
  let mirrorActive = false;
  let broadcastBoothActive = false;

  const setRadialWheel = (open) => {
    if (!radialWheelEl) return;
    radialWheelEl.hidden = !open;
  };

  const setMirrorMode = async (enabled) => {
    mirrorActive = Boolean(enabled);
    if (stageBoxEl) {
      if (mirrorActive) stageBoxEl.dataset.mirrorMode = 'true';
      else delete stageBoxEl.dataset.mirrorMode;
    }
    if (mirrorBannerEl) mirrorBannerEl.hidden = !mirrorActive;
    if (btnMirrorHud) btnMirrorHud.classList.toggle('active', mirrorActive);
    if (mirrorActive) {
      if (getPreferredRenderer() !== '3d') {
        setPreferredRenderer('3d');
        await ensureStageInitialized();
      }
      setActiveCamPreset('walk');
      document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
      getStage()?.walkToAria?.();
      updateCameraHud();
      soundscape.playChime('jade');
      showSpeech(getLang() === 'en' ? 'Mirror Mode on — try expressions or poses face-to-face!' : '거울 모드가 켜졌어요 — 아리아와 마주 보고 표정·모션을 맞춰보세요!');
    }
  };

  const applyPhotoFilter = (name) => {
    activePhotoFilter = PHOTO_FILTER_CSS[name] ? name : 'clean';
    if (stageBoxEl) {
      if (activePhotoFilter === 'clean') delete stageBoxEl.dataset.photoFilter;
      else stageBoxEl.dataset.photoFilter = activePhotoFilter;
    }
    document.querySelectorAll('[data-photo-filter]').forEach((b) => {
      b.classList.toggle('active', b.dataset.photoFilter === activePhotoFilter);
    });
  };

  const captureFilteredPhoto = () => {
    const rawUrl = getStage()?.captureScreenshot?.() || document.getElementById('world-canvas')?.toDataURL?.('image/png');
    if (!rawUrl || !rawUrl.startsWith('data:image/png')) return;
    if (shutterFlashEl) {
      shutterFlashEl.classList.add('flash');
      requestAnimationFrame(() => setTimeout(() => shutterFlashEl.classList.remove('flash'), 60));
    }
    soundscape.playChime('celebrate');
    const filterCss = PHOTO_FILTER_CSS[activePhotoFilter] || 'none';
    const downloadUrl = (href) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = `yongyeon-${activePhotoFilter}-${Date.now()}.png`;
      a.click();
      api('/api/play/photos', {
        method: 'POST',
        body: JSON.stringify({
          dataUrl: href,
          filter: activePhotoFilter,
          caption: `Photo Booth (${activePhotoFilter})`,
          zoneId: getWorld()?.entities?.find((e) => e.id === 'aria')?.zoneId || 'pond',
        }),
      }).catch(() => {});
      metaverseHud.awardJade(5, getLang() === 'en' ? 'Photo Booth snap' : '포토부스 촬영');
      showSpeech(getLang() === 'en' ? 'Snapshot saved from Photo Booth! (+5 Jade)' : '포토부스 스냅샷을 저장했어요! (+5 청옥)');
    };
    if (filterCss === 'none') {
      downloadUrl(rawUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.filter = filterCss;
        ctx.drawImage(img, 0, 0);
        downloadUrl(c.toDataURL('image/png'));
      } else {
        downloadUrl(rawUrl);
      }
    };
    img.onerror = () => downloadUrl(rawUrl);
    img.src = rawUrl;
  };

  const setPhotoMode = (enabled) => {
    if (enabled) {
      setRadialWheel(false);
      document.body.dataset.photoMode = 'true';
      if (photoBoothEl) photoBoothEl.hidden = false;
      if (btnPhoto) btnPhoto.textContent = '📸';
      showSpeech(getLang() === 'en' ? 'Photo Booth ready — pick a filter & pose, then Snap!' : '포토부스 열림 — 필터와 포즈를 고르고 촬영해 보세요!');
    } else {
      delete document.body.dataset.photoMode;
      if (photoBoothEl) photoBoothEl.hidden = true;
      if (btnPhoto) btnPhoto.textContent = '📷';
      applyPhotoFilter('clean');
    }
    setTimeout(() => getStage()?.resize?.(), 60);
  };

  const syncBoothVoiceUi = () => {
    if (!btnBoothVoice) return;
    const enabled = getVoiceReplyEnabled();
    btnBoothVoice.textContent = enabled ? '🔊' : '🔇';
    btnBoothVoice.classList.toggle('active', enabled);
  };

  async function setInworldBroadcastBooth(enabled) {
    cancelActiveSpeechInput();
    broadcastBoothActive = Boolean(enabled);
    if (broadcastBoothActive) {
      setRadialWheel(false);
      if (document.body.dataset.photoMode === 'true') setPhotoMode(false);
      if (mirrorActive) await setMirrorMode(false);
      if (getPreferredRenderer() !== '3d') {
        setPreferredRenderer('3d');
        await ensureStageInitialized();
      }
      setActiveCamPreset('walk');
      document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'walk'));
      getStage()?.walkToAria?.();
      updateCameraHud();
      if (stageBoxEl) stageBoxEl.dataset.broadcastBooth = 'true';
      if (boothHudEl) boothHudEl.hidden = false;
      if (btnBroadcastHud) btnBroadcastHud.classList.add('active');
      metaverseHud.syncProgressUi();
      syncBoothVoiceUi();
      soundscape.playChime('jade');
      showSpeech(getLang() === 'en'
        ? 'Broadcast Booth ON AIR — Aria is framed close-up with live lip-sync & cheers!'
        : '신사 내 방송 부스 ON AIR — 아리아 클로즈업과 실시간 립싱크·응원이 준비됐어요!');
    } else {
      if (stageBoxEl) delete stageBoxEl.dataset.broadcastBooth;
      if (boothHudEl) boothHudEl.hidden = true;
      if (btnBroadcastHud) btnBroadcastHud.classList.remove('active');
    }
    setTimeout(() => getStage()?.resize?.(), 60);
  }

  const renderGameSettingsPanel = () => {
    if (!gameSettingsPanel) return;
    const isEn = getLang() === 'en';
    const world = getWorld();
    const bots = (world?.entities || []).filter((e) => e.kind === 'agent_bot');
    let savedAv = {};
    try { savedAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}

    const qualityBtns = [
      ['low', t('settings.low')],
      ['balanced', t('settings.balanced')],
      ['high', t('settings.high')],
      ['ultra', t('settings.ultra')],
    ]
      .map(([id, label]) => `<button type="button" class="cam-btn${gameSettings.quality === id ? ' active' : ''}" data-gs-quality="${id}">${escapeHtml(label)}</button>`)
      .join('');

    const policyBtns = [
      ['all_vrm', t('settings.policyAllVrm')],
      ['aria_vrm_only', t('settings.policyAriaOnly')],
      ['chibi_only', t('settings.policyChibi')],
    ]
      .map(([id, label]) => `<button type="button" class="cam-btn${gameSettings.avatarPolicy === id ? ' active' : ''}" data-gs-policy="${id}">${escapeHtml(label)}</button>`)
      .join('');

    const wardrobeHtml = bots.length
      ? bots.map((b) => {
          const curArch = resolveAgentArchetype(b, savedAv[b.id]?.presetId);
          const chips = AGENT_ARCHETYPES.map((a) => {
            const label = `${a.icon} ${isEn ? a.en.split(' ')[0] : a.ko.split(' ')[0]}`;
            return `<button type="button" class="wardrobe-chip${curArch.id === a.id ? ' active' : ''}" data-wardrobe-bot="${escapeHtml(b.id)}" data-wardrobe-arch="${a.id}">${escapeHtml(label)}</button>`;
          }).join('');
          return `
            <div class="wardrobe-bot-block">
              <div class="wardrobe-bot-head">
                <strong>${escapeHtml(b.name)}</strong>
                <span class="mini-chip">${escapeHtml(isEn ? curArch.en : curArch.ko)}</span>
              </div>
              <div class="wardrobe-chip-grid">${chips}</div>
            </div>
          `;
        }).join('')
      : `<p class="office-2d-note">${isEn ? 'No crew bots in sanctuary yet.' : '아직 소환된 팀원이 없어요. 우측에서 팀원을 소환해 보세요.'}</p>`;

    gameSettingsPanel.innerHTML = `
      <div class="office-2d-pop-head">
        <h4>${escapeHtml(t('settings.title'))}</h4>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-gs-close">✕</button>
      </div>
      <div>
        <div class="settings-section-label">${escapeHtml(t('settings.graphics'))}</div>
        <div class="settings-pill-row">${qualityBtns}</div>
      </div>
      <div class="settings-toggle-list">
        <label class="settings-toggle-row">
          <span>${escapeHtml(t('settings.shadows'))}</span>
          <input type="checkbox" id="gs-toggle-shadows"${gameSettings.shadows ? ' checked' : ''} />
        </label>
        <label class="settings-toggle-row">
          <span>${escapeHtml(t('settings.particles'))}</span>
          <input type="checkbox" id="gs-toggle-particles"${gameSettings.particles ? ' checked' : ''} />
        </label>
        <label class="settings-toggle-row">
          <span>${escapeHtml(t('settings.fps'))}</span>
          <input type="checkbox" id="gs-toggle-fps"${gameSettings.showFps ? ' checked' : ''} />
        </label>
      </div>
      <div>
        <div class="settings-section-label">${escapeHtml(t('settings.avatarPolicy'))}</div>
        <div class="settings-pill-row">${policyBtns}</div>
      </div>
      <div>
        <div class="settings-section-label">${escapeHtml(t('settings.wardrobe'))}</div>
        <div class="settings-toggle-list">${wardrobeHtml}</div>
      </div>
    `;

    gameSettingsPanel.querySelector('#btn-gs-close')?.addEventListener('click', () => {
      gameSettingsPanel.hidden = true;
    });
    gameSettingsPanel.querySelectorAll('[data-gs-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        gameSettings.quality = btn.dataset.gsQuality;
        saveGameSettings();
        applyGameSettingsToStage();
        renderGameSettingsPanel();
      });
    });
    gameSettingsPanel.querySelectorAll('[data-gs-policy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        gameSettings.avatarPolicy = btn.dataset.gsPolicy;
        saveGameSettings();
        applyGameSettingsToStage();
        renderGameSettingsPanel();
        soundscape.playChime('jade');
      });
    });
    gameSettingsPanel.querySelector('#gs-toggle-shadows')?.addEventListener('change', (ev) => {
      gameSettings.shadows = Boolean(ev.currentTarget.checked);
      saveGameSettings();
      applyGameSettingsToStage();
    });
    gameSettingsPanel.querySelector('#gs-toggle-particles')?.addEventListener('change', (ev) => {
      gameSettings.particles = Boolean(ev.currentTarget.checked);
      saveGameSettings();
      applyGameSettingsToStage();
    });
    gameSettingsPanel.querySelector('#gs-toggle-fps')?.addEventListener('change', (ev) => {
      gameSettings.showFps = Boolean(ev.currentTarget.checked);
      saveGameSettings();
      applyGameSettingsToStage();
    });
    gameSettingsPanel.querySelectorAll('[data-wardrobe-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const botId = btn.dataset.wardrobeBot;
        const archId = btn.dataset.wardrobeArch;
        const arch = AGENT_ARCHETYPES.find((a) => a.id === archId);
        if (!botId || !arch) return;
        let curAv = {};
        try { curAv = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {}; } catch {}
        curAv[botId] = { icon: arch.icon, color: arch.color, presetId: arch.id };
        try { localStorage.setItem('yongyeon_agent_avatars_v1', JSON.stringify(curAv)); } catch {}
        api('/api/world/metaverse', { method: 'POST', body: JSON.stringify({ agentAvatars: curAv }) }).catch(() => {});
        const stg = getStage();
        stg?.setAgentPreset?.(botId, arch.id);
        syncAgentVrmsToStage();
        renderSpiritsRail();
        stg?.update?.(getWorld());
        renderGameSettingsPanel();
        soundscape.playChime('jade');
      });
    });
  };

  function mount() {
    syncBoothVoiceUi();

    document.getElementById('btn-radial-wheel')?.addEventListener('click', () => {
      setRadialWheel(radialWheelEl?.hidden !== false);
    });
    document.getElementById('btn-radial-close')?.addEventListener('click', () => setRadialWheel(false));
    radialWheelEl?.addEventListener('click', (ev) => {
      if (ev.target === radialWheelEl) setRadialWheel(false);
    });
    document.querySelectorAll('.radial-slice[data-radial]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.dataset.radial;
        setRadialWheel(false);
        if (act === 'mirror') {
          await setMirrorMode(!mirrorActive);
        } else if (act === 'photo') {
          setPhotoMode(true);
        } else if (act === 'live') {
          await setInworldBroadcastBooth(!broadcastBoothActive);
        } else if (act) {
          const clip = RADIAL_MOTION_MAP[act];
          const stg = getStage();
          if (clip && stg?.mode === '3d') stg.playMotionClip?.(clip, { once: true });
          await triggerEmote(act);
        }
      });
    });

    btnMirrorHud?.addEventListener('click', () => setMirrorMode(!mirrorActive));
    document.getElementById('btn-mirror-exit')?.addEventListener('click', () => setMirrorMode(false));
    document.getElementById('btn-mirror-face')?.addEventListener('click', () => {
      document.getElementById('btn-face-mirror')?.click();
    });

    btnPhoto?.addEventListener('click', () => {
      setPhotoMode(document.body.dataset.photoMode !== 'true');
    });
    document.getElementById('btn-photo-shutter')?.addEventListener('click', captureFilteredPhoto);
    document.getElementById('btn-photo-close')?.addEventListener('click', () => setPhotoMode(false));
    document.querySelectorAll('[data-photo-filter]').forEach((btn) => {
      btn.addEventListener('click', () => applyPhotoFilter(btn.dataset.photoFilter));
    });
    document.querySelectorAll('[data-booth-emote]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const em = btn.dataset.boothEmote;
        const clip = RADIAL_MOTION_MAP[em];
        const stg = getStage();
        if (clip && stg?.mode === '3d') stg.playMotionClip?.(clip, { once: true });
        triggerEmote(em);
      });
    });

    btnBroadcastHud?.addEventListener('click', () => setInworldBroadcastBooth(!broadcastBoothActive));
    document.getElementById('btn-booth-exit')?.addEventListener('click', () => setInworldBroadcastBooth(false));
    btnBoothVoice?.addEventListener('click', () => {
      document.getElementById('btn-voice')?.click();
      syncBoothVoiceUi();
    });
    document.getElementById('btn-voice')?.addEventListener('click', () => {
      setTimeout(syncBoothVoiceUi, 0);
    });

    const boothSpeechInput = createSpeechInputController({
      getContext: () => broadcastBoothActive ? JSON.stringify([getActiveTab(),
        getChatTarget(), getLang(), document.getElementById('stage-chat-input')?.value || '']) : null,
      onTranscript: (transcript) => {
        const inp = document.getElementById('stage-chat-input');
        const form = document.getElementById('stage-chat-form');
        if (inp && form) {
          inp.value = transcript;
          form.requestSubmit();
        }
      },
      onStateChange: (active) => {
        btnBoothMic?.classList.toggle('listening', active);
        if (btnBoothMic) btnBoothMic.textContent = t(active ? 'booth.micListening' : 'booth.mic');
        btnBoothMic?.setAttribute('aria-pressed', String(active));
      },
      onUnsupported: () => showSpeech(t('chat.micUnsupported')),
    });
    btnBoothMic?.addEventListener('click', () => boothSpeechInput.toggle(getLang() === 'en' ? 'en-US' : 'ko-KR'));

    document.querySelectorAll('[data-booth-cheer]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cfg = BOOTH_CHEER_MAP[btn.dataset.boothCheer];
        if (!cfg) return;
        metaverseHud.spawnCheerParticles(cfg.icons, 16);
        soundscape.playChime(cfg.emote === 'celebrate' ? 'celebrate' : 'greet');
        const clip = RADIAL_MOTION_MAP[cfg.emote];
        const stg = getStage();
        if (clip && stg?.mode === '3d') stg.playMotionClip?.(clip, { once: true });
        await triggerEmote(cfg.emote);
        metaverseHud.awardJade(5, 'booth_cheer');
        showSpeech(getLang() === 'en' ? cfg.msgEn : cfg.msgKo);
      });
    });

    document.getElementById('btn-game-settings')?.addEventListener('click', () => {
      if (!gameSettingsPanel) return;
      const willOpen = gameSettingsPanel.hidden;
      gameSettingsPanel.hidden = !willOpen;
      if (willOpen) renderGameSettingsPanel();
    });

    window.addEventListener('keydown', (ev) => {
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (ev.key === 'Escape') {
        if (radialWheelEl && !radialWheelEl.hidden) { setRadialWheel(false); return; }
        if (gameSettingsPanel && !gameSettingsPanel.hidden) { gameSettingsPanel.hidden = true; return; }
        if (metaverseHud.closePopoversIfOpen()) return;
        if (document.body.dataset.photoMode === 'true') { setPhotoMode(false); return; }
        if (broadcastBoothActive) { setInworldBroadcastBooth(false); return; }
        if (mirrorActive) { setMirrorMode(false); return; }
      }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key >= '1' && ev.key <= '5' && (getActiveTab() === 'play' || getActiveTab() === 'sanctuary')) {
        const preset = CAM_SHORTCUTS[Number(ev.key) - 1];
        setActiveCamPreset(preset);
        document.querySelectorAll('.cam-btn[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === preset));
        getStage()?.setCameraPreset?.(preset);
        updateCameraHud();
      } else if ((ev.key === 'r' || ev.key === 'R') && (getActiveTab() === 'play' || getActiveTab() === 'sanctuary')) {
        if (document.body.dataset.photoMode !== 'true') setRadialWheel(radialWheelEl?.hidden !== false);
      } else if (ev.key === 'p' || ev.key === 'P') {
        if (getActiveTab() === 'play' || getActiveTab() === 'sanctuary') setPhotoMode(document.body.dataset.photoMode !== 'true');
      } else if (ev.key === 'h' || ev.key === 'H') {
        document.getElementById('btn-hideout-huddle')?.click();
      } else if (ev.key === 'm' || ev.key === 'M') {
        document.getElementById('btn-sound-toggle')?.click();
      }
    });
  }

  return {
    mount,
    openAuroraFilter: () => {
      setPhotoMode(true);
      applyPhotoFilter('aurora');
    },
  };
}
