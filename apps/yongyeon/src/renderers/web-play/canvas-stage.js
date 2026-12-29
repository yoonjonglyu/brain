// apps/yongyeon/src/renderers/web-play/canvas-stage.js
// 2D Company Collaboration Office renderer orchestrator delegating to office2d/ layers.
// Grounded strictly in live `world` state with honest provenance/worldLocal indicators and zero fabricated execution.

import { t } from './i18n.js';
import {
  LOGICAL_W,
  LOGICAL_H,
  getRoomRect,
  clampToRoom,
} from './office2d/constants.js';
import {
  drawCorridors,
  drawRoomsAndOverlays,
} from './office2d/floorplan-layer.js';
import {
  drawCollabBeams,
  drawOrbsAndVisitors,
  drawCompanyBots,
  drawAria,
  drawTelemetryRibbon,
} from './office2d/entities-hud-layer.js';

export function createCanvasStage(
  canvas,
  { onZoneClick, onOrbClick, onBotClick, onZoneHover, theme = 'light' } = {},
) {
  const ctx = canvas.getContext('2d');
  let world = null;
  let companyState = null;
  let curTheme = theme === 'night' ? 'night' : 'light';
  let rafId = null;
  let destroyed = false;
  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  const stickerCache = new Map();
  const entityPosMap = new Map();
  const collabBeams = [];
  let hoveredZoneId = null;
  let hoveredBotId = null;
  let hoveredOrbId = null;

  const getSticker = (expr) => {
    const key = expr || 'idle';
    if (!stickerCache.has(key)) {
      const img = new Image();
      img.src = `/api/assets/aria/${key}.png`;
      stickerCache.set(key, img);
    }
    return stickerCache.get(key);
  };

  let cssW = LOGICAL_W;
  let cssH = LOGICAL_H;
  let fitScale = 1;
  let fitOffsetX = 0;
  let fitOffsetY = 0;

  const resize = () => {
    const rect = canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect?.width || window.innerWidth || LOGICAL_W));
    const h = Math.max(200, Math.floor(rect?.height || 460));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cssW = w;
    cssH = h;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    fitScale = Math.min(w / LOGICAL_W, h / LOGICAL_H);
    fitOffsetX = (w - LOGICAL_W * fitScale) / 2;
    fitOffsetY = (h - LOGICAL_H * fitScale) / 2;
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
  resize();

  const toLogical = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - fitOffsetX) / Math.max(0.01, fitScale),
      y: (clientY - rect.top - fitOffsetY) / Math.max(0.01, fitScale),
    };
  };

  const getEntityRenderPos = (entity) => {
    if (!entity) return { x: 500, y: 295 };
    const cached = entityPosMap.get(entity.id);
    if (cached) return cached;
    const zone = world?.zones?.find((z) => z.id === entity.zoneId);
    const rawX = entity.pos?.x ?? zone?.layout?.x ?? 500;
    const rawY = entity.pos?.y ?? zone?.layout?.y ?? 295;
    return zone ? clampToRoom(rawX, rawY, zone) : { x: rawX, y: rawY };
  };

  const draw = (nowMs) => {
    if (destroyed) return;
    if (typeof document !== 'undefined' && document.hidden) {
      rafId = null;
      return;
    }
    const t = nowMs * 0.001;
    const isNight = curTheme === 'night';
    const dpr = canvas.width / Math.max(1, cssW);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Seamless outer letterbox
    ctx.fillStyle = isNight ? '#081016' : '#dfe8e5';
    ctx.fillRect(0, 0, cssW, cssH);

    ctx.save();
    ctx.translate(fitOffsetX, fitOffsetY);
    ctx.scale(fitScale, fitScale);

    // Architectural studio floor background
    const bg = ctx.createLinearGradient(0, 0, LOGICAL_W, LOGICAL_H);
    if (isNight) {
      bg.addColorStop(0, '#0a151c');
      bg.addColorStop(0.5, '#0d1d24');
      bg.addColorStop(1, '#081117');
    } else {
      bg.addColorStop(0, '#eef4f1');
      bg.addColorStop(0.5, '#e6efec');
      bg.addColorStop(1, '#dce7e3');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Subtle architectural floorplan grid (24px module)
    ctx.save();
    ctx.strokeStyle = isNight ? 'rgba(129, 230, 217, 0.045)' : 'rgba(15, 76, 92, 0.055)';
    ctx.lineWidth = 1;
    for (let gx = 24; gx < LOGICAL_W; gx += 24) {
      ctx.beginPath();
      ctx.moveTo(gx, 52);
      ctx.lineTo(gx, 590);
      ctx.stroke();
    }
    for (let gy = 56; gy < 590; gy += 24) {
      ctx.beginPath();
      ctx.moveTo(20, gy);
      ctx.lineTo(LOGICAL_W - 20, gy);
      ctx.stroke();
    }
    ctx.restore();

    if (!world) {
      ctx.fillStyle = isNight ? '#94b8b4' : '#3b5755';
      ctx.font = '600 15px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t('office.loading'), LOGICAL_W / 2, LOGICAL_H / 2);
      ctx.restore();
      rafId = requestAnimationFrame(draw);
      return;
    }

    const zones = world.zones || [];
    const entities = world.entities || [];
    const bots = entities.filter((e) => e.kind === 'agent_bot');
    const aria = entities.find((e) => e.id === 'aria');
    const visitors = entities.filter((e) => e.id !== 'aria' && e.kind !== 'agent_bot');
    const pendingCount = (world.pendingApprovals || []).filter((a) => a.status === 'needs_input').length;

    // 1. Corridors & Architectural Office Rooms + Mod Overlays
    drawCorridors(ctx, zones, isNight);
    canvas.__modHitRegions = drawRoomsAndOverlays(ctx, {
      world,
      zones,
      entities,
      aria,
      hoveredZoneId,
      isNight,
      t,
      reducedMotion,
    });

    // 2. Smoothly interpolate all entity positions (Aria + bots + visitors)
    for (const e of entities) {
      const zone = zones.find((z) => z.id === e.zoneId);
      const rawX = e.pos?.x ?? zone?.layout?.x ?? 500;
      const rawY = e.pos?.y ?? zone?.layout?.y ?? 295;
      const target = zone ? clampToRoom(rawX, rawY, zone) : { x: rawX, y: rawY };
      const prev = entityPosMap.get(e.id);
      if (!prev) {
        entityPosMap.set(e.id, { x: target.x, y: target.y });
      } else {
        const lerp = reducedMotion ? 1 : 0.14;
        prev.x += (target.x - prev.x) * lerp;
        prev.y += (target.y - prev.y) * lerp;
      }
    }

    // 3. Collaboration Beams, Orbs/Visitors, Company Bots, Aria, and Telemetry Ribbon
    drawCollabBeams(ctx, { world, entities, collabBeams, getEntityRenderPos, isNight, t, reducedMotion });
    drawOrbsAndVisitors(ctx, { world, zones, visitors, hoveredOrbId, getEntityRenderPos, isNight, t, reducedMotion });
    drawCompanyBots(ctx, { bots, companyState, hoveredBotId, getEntityRenderPos, isNight, t, reducedMotion });
    drawAria(ctx, { aria, getSticker, getEntityRenderPos, isNight, t, reducedMotion });
    drawTelemetryRibbon(ctx, { world, entities, bots, companyState, pendingCount, isNight });

    ctx.restore();
    rafId = requestAnimationFrame(draw);
  };

  // --- Hit testing (Orbs -> Bots -> Rooms) ---
  const hitTest = (x, y) => {
    if (!world) return { kind: null };

    if (world.miniGame?.kind === 'orb_hunt' && world.miniGame.active) {
      for (const orb of world.miniGame.orbs || []) {
        if (orb.collected) continue;
        const z = (world.zones || []).find((zz) => zz.id === orb.zoneId);
        if (!z) continue;
        const rect = getRoomRect(z);
        const ox = rect.x + rect.w - 30;
        const oy = rect.y + 52;
        if (Math.hypot(x - ox, y - oy) <= 22) {
          return { kind: 'orb', orbId: orb.id };
        }
      }
    }

    const bots = (world.entities || []).filter((e) => e.kind === 'agent_bot');
    for (let i = bots.length - 1; i >= 0; i--) {
      const bot = bots[i];
      const pos = getEntityRenderPos(bot);
      if (Math.hypot(x - pos.x, y - pos.y) <= 22) {
        return { kind: 'bot', bot };
      }
    }

    for (const z of world.zones || []) {
      const r = getRoomRect(z);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return { kind: 'zone', zoneId: z.id };
      }
    }

    return { kind: null };
  };

  const handleMouseMove = (ev) => {
    const { x, y } = toLogical(ev.clientX, ev.clientY);
    const hit = hitTest(x, y);
    const prevZone = hoveredZoneId;
    hoveredOrbId = hit.kind === 'orb' ? hit.orbId : null;
    hoveredBotId = hit.kind === 'bot' ? hit.bot.id : null;
    hoveredZoneId = hit.kind === 'zone' ? hit.zoneId : null;
    canvas.style.cursor = hit.kind ? 'pointer' : 'default';
    if (hoveredZoneId !== prevZone) {
      onZoneHover?.(hoveredZoneId);
    }
  };

  const handleMouseLeave = () => {
    const prevZone = hoveredZoneId;
    hoveredOrbId = null;
    hoveredBotId = null;
    hoveredZoneId = null;
    canvas.style.cursor = 'default';
    if (prevZone) onZoneHover?.(null);
  };

  const handleClick = (ev) => {
    if (!world) return;
    const { x, y } = toLogical(ev.clientX, ev.clientY);
    const modRegions = Array.isArray(canvas.__modHitRegions) ? canvas.__modHitRegions : [];
    for (let i = modRegions.length - 1; i >= 0; i -= 1) {
      const r = modRegions[i];
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        window.dispatchEvent(
          new CustomEvent('yongyeon:mod-interact', {
            detail: { zoneId: r.zoneId || null, targetId: r.targetId || null },
          })
        );
        return;
      }
    }
    const hit = hitTest(x, y);
    if (hit.kind === 'orb') {
      onOrbClick?.(hit.orbId);
      return;
    }
    if (hit.kind === 'bot') {
      if (onBotClick) {
        onBotClick(hit.bot);
      } else if (hit.bot.zoneId) {
        onZoneClick?.(hit.bot.zoneId);
      }
      return;
    }
    if (hit.kind === 'zone') {
      onZoneClick?.(hit.zoneId);
    }
  };

  canvas.addEventListener('mousemove', handleMouseMove);
  canvas.addEventListener('mouseleave', handleMouseLeave);
  canvas.addEventListener('click', handleClick);

  const onVisChange = () => {
    if (!document.hidden && !destroyed && rafId == null) {
      rafId = requestAnimationFrame(draw);
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisChange);
  }
  rafId = requestAnimationFrame(draw);

  return {
    mode: '2d',
    update(w) {
      world = w;
    },
    setCompanyState(c) {
      companyState = c || null;
    },
    resize,
    setTheme(next) {
      curTheme = next === 'night' ? 'night' : 'light';
    },
    setCameraPreset() {},
    triggerCollabBeam(fromId, toId, colorHex, label) {
      collabBeams.push({
        fromId,
        toId,
        color: colorHex || '#f59e0b',
        label: label || t('office.hud.collabDefault'),
        createdAt: performance.now(),
      });
    },
    destroy() {
      destroyed = true;
      if (rafId != null) cancelAnimationFrame(rafId);
      if (ro) ro.disconnect();
      canvas.removeEventListener('mousemove', handleMouseMove);
      canvas.removeEventListener('mouseleave', handleMouseLeave);
      canvas.removeEventListener('click', handleClick);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisChange);
      }
    },
  };
}
