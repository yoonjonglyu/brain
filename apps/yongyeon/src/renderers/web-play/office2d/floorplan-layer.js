// apps/yongyeon/src/renderers/web-play/office2d/floorplan-layer.js
// Architectural floorplan painters: corridors, rooms, top-down furniture, and declarative mod overlays.

import { t as translate } from '../i18n.js';
import {
  LOGICAL_W,
  LOGICAL_H,
  ROOM_META,
  roundRectPath,
  truncateText,
  getRoomRect,
} from './constants.js';

export function drawRoomFurniture(ctx, zoneId, rect, isNight, t, reducedMotion) {
  const { x, y, w, h } = rect;
  const wood = isNight ? 'rgba(148, 125, 96, 0.22)' : 'rgba(138, 108, 72, 0.22)';
  const desk = isNight ? 'rgba(30, 48, 56, 0.85)' : 'rgba(229, 237, 234, 0.92)';
  const deskStroke = isNight ? 'rgba(116, 178, 172, 0.3)' : 'rgba(42, 74, 72, 0.24)';
  const screenGlow = isNight ? 'rgba(94, 234, 212, 0.72)' : 'rgba(15, 118, 110, 0.65)';

  ctx.save();
  if (zoneId === 'pond') {
    const cx = x + w / 2;
    const cy = y + h / 2 + 12;

    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3 + Math.PI / 6;
      const sx = cx + Math.cos(ang) * 76;
      const sy = cy + Math.sin(ang) * 76;
      ctx.fillStyle = desk;
      ctx.strokeStyle = deskStroke;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(sx, sy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    const pondGrad = ctx.createRadialGradient(cx, cy - 8, 8, cx, cy, 58);
    if (isNight) {
      pondGrad.addColorStop(0, 'rgba(56, 178, 172, 0.45)');
      pondGrad.addColorStop(0.65, 'rgba(18, 74, 72, 0.78)');
      pondGrad.addColorStop(1, 'rgba(12, 34, 38, 0.92)');
    } else {
      pondGrad.addColorStop(0, 'rgba(94, 234, 212, 0.35)');
      pondGrad.addColorStop(0.65, 'rgba(45, 140, 134, 0.34)');
      pondGrad.addColorStop(1, 'rgba(20, 82, 80, 0.22)');
    }
    ctx.fillStyle = pondGrad;
    ctx.strokeStyle = isNight ? 'rgba(94, 234, 212, 0.45)' : 'rgba(15, 118, 110, 0.4)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const rip = reducedMotion ? 26 : 16 + ((t * 14) % 34);
    ctx.strokeStyle = isNight
      ? `rgba(129, 230, 217, ${(1 - rip / 52) * 0.4})`
      : `rgba(15, 118, 110, ${(1 - rip / 52) * 0.32})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, rip, 0, Math.PI * 2);
    ctx.stroke();
  } else if (zoneId === 'craft') {
    for (const [dx, dy] of [
      [x + 22, y + 60],
      [x + 158, y + 60],
    ]) {
      roundRectPath(ctx, dx, dy, 106, 44, 6);
      ctx.fillStyle = desk;
      ctx.fill();
      ctx.strokeStyle = deskStroke;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = screenGlow;
      ctx.fillRect(dx + 14, dy + 7, 34, 7);
      ctx.fillRect(dx + 56, dy + 7, 34, 7);
      ctx.fillStyle = wood;
      ctx.fillRect(dx + 32, dy + 24, 42, 8);
    }
    roundRectPath(ctx, x + 12, y + 126, 8, 66, 3);
    ctx.fillStyle = isNight ? 'rgba(246, 173, 85, 0.45)' : 'rgba(183, 121, 31, 0.35)';
    ctx.fill();
  } else if (zoneId === 'archive') {
    for (let i = 0; i < 3; i++) {
      const bx = x + 24 + i * 84;
      roundRectPath(ctx, bx, y + 52, 70, 20, 4);
      ctx.fillStyle = wood;
      ctx.fill();
      ctx.strokeStyle = deskStroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    roundRectPath(ctx, x + 68, y + 114, 150, 46, 8);
    ctx.fillStyle = desk;
    ctx.fill();
    ctx.strokeStyle = deskStroke;
    ctx.stroke();
    ctx.fillStyle = isNight ? 'rgba(226, 232, 240, 0.35)' : 'rgba(255, 255, 255, 0.85)';
    ctx.fillRect(x + 92, y + 125, 34, 24);
    ctx.fillRect(x + 156, y + 127, 40, 20);
  } else if (zoneId === 'observatory') {
    roundRectPath(ctx, x + 36, y + 56, 214, 46, 10);
    ctx.fillStyle = desk;
    ctx.fill();
    ctx.strokeStyle = deskStroke;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const mx = x + 52 + i * 64;
      ctx.fillStyle = isNight ? 'rgba(129, 230, 217, 0.22)' : 'rgba(44, 122, 123, 0.18)';
      ctx.fillRect(mx, y + 63, 52, 16);
      ctx.strokeStyle = screenGlow;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(mx + 4, y + 75);
      ctx.lineTo(mx + 18, y + 68);
      ctx.lineTo(mx + 32, y + 73);
      ctx.lineTo(mx + 48, y + 65);
      ctx.stroke();
    }
  } else if (zoneId === 'nest') {
    roundRectPath(ctx, x + 46, y + 64, 194, 102, 18);
    ctx.fillStyle = isNight ? 'rgba(43, 108, 176, 0.14)' : 'rgba(43, 108, 176, 0.08)';
    ctx.fill();
    roundRectPath(ctx, x + 104, y + 96, 78, 40, 10);
    ctx.fillStyle = wood;
    ctx.fill();
    ctx.strokeStyle = deskStroke;
    ctx.stroke();
    ctx.fillStyle = screenGlow;
    ctx.beginPath();
    ctx.arc(x + 126, y + 116, 4.5, 0, Math.PI * 2);
    ctx.arc(x + 160, y + 116, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (zoneId === 'courtyard') {
    roundRectPath(ctx, x + 64, y + 52, 136, 26, 6);
    ctx.fillStyle = desk;
    ctx.fill();
    ctx.strokeStyle = deskStroke;
    ctx.stroke();
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = isNight ? 'rgba(104, 211, 145, 0.45)' : 'rgba(47, 133, 90, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 18, y + 42);
    ctx.lineTo(x + w - 18, y + 42);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

export function drawCorridors(ctx, zones, isNight) {
  const drawn = new Set();
  ctx.save();
  for (const z of zones) {
    const r1 = getRoomRect(z);
    const c1 = { x: r1.x + r1.w / 2, y: r1.y + r1.h / 2 };
    for (const adjId of z.adjacent || []) {
      const key = [z.id, adjId].sort().join(':');
      if (drawn.has(key)) continue;
      drawn.add(key);
      const adj = zones.find((zz) => zz.id === adjId);
      if (!adj) continue;
      const r2 = getRoomRect(adj);
      const c2 = { x: r2.x + r2.w / 2, y: r2.y + r2.h / 2 };

      ctx.strokeStyle = isNight ? 'rgba(30, 56, 62, 0.72)' : 'rgba(210, 224, 220, 0.85)';
      ctx.lineWidth = 22;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(c1.x, c1.y);
      ctx.lineTo(c2.x, c2.y);
      ctx.stroke();

      ctx.setLineDash([6, 8]);
      ctx.strokeStyle = isNight ? 'rgba(129, 230, 217, 0.24)' : 'rgba(45, 92, 88, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(c1.x, c1.y);
      ctx.lineTo(c2.x, c2.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

export function drawRoomsAndOverlays(ctx, { world, zones, entities, aria, hoveredZoneId, isNight, t, reducedMotion }) {
  for (const z of zones) {
    const meta = ROOM_META[z.id] || {
      officeName: z.name,
      enTag: z.enName || z.id.toUpperCase(),
      badge: (z.trustTier || 'private').toUpperCase(),
      accentLight: '#0f6b64',
      accentNight: '#4fd1c5',
    };
    const rect = getRoomRect(z);
    const accent = isNight ? meta.accentNight : meta.accentLight;
    const isHovered = hoveredZoneId === z.id;
    const isAriaHere = aria?.zoneId === z.id;
    const occupants = entities.filter((e) => e.zoneId === z.id);
    const relicsHere = (world.objects || []).filter((o) => o.zoneId === z.id && o.kind === 'relic').length;

    ctx.save();
    roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 16);
    ctx.fillStyle = isNight
      ? isHovered
        ? 'rgba(20, 40, 48, 0.94)'
        : 'rgba(14, 27, 34, 0.88)'
      : isHovered
        ? 'rgba(255, 255, 255, 0.97)'
        : 'rgba(249, 252, 250, 0.92)';
    ctx.fill();

    ctx.lineWidth = isHovered ? 2.6 : isAriaHere ? 2.2 : 1.5;
    ctx.strokeStyle = isHovered
      ? accent
      : isAriaHere
        ? accent
        : isNight
          ? 'rgba(129, 230, 217, 0.22)'
          : 'rgba(30, 74, 72, 0.2)';
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    roundRectPath(ctx, rect.x, rect.y, rect.w, 32, 16);
    ctx.fillStyle = isNight ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 76, 92, 0.05)';
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(rect.x + 16, rect.y + 16, 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '700 12px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.fillStyle = isNight ? '#e6f7f4' : '#13282a';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const roomTitle = ROOM_META[z.id] ? translate(`office.room.${z.id}`) : meta.officeName;
    ctx.fillText(roomTitle, rect.x + 26, rect.y + 16);

    const badgeBase = meta.badgeKey ? translate(meta.badgeKey) : meta.badge;
    const badgeText = `${badgeBase}${occupants.length > 0 ? ` · ${occupants.length}` : ''}`;
    ctx.font = '600 9.5px "Pretendard", system-ui, sans-serif';
    const badgeW = ctx.measureText(badgeText).width + 12;
    roundRectPath(ctx, rect.x + rect.w - badgeW - 10, rect.y + 8, badgeW, 17, 8);
    ctx.fillStyle =
      z.trustTier === 'public'
        ? isNight
          ? 'rgba(104, 211, 145, 0.2)'
          : 'rgba(47, 133, 90, 0.14)'
        : isNight
          ? 'rgba(148, 163, 184, 0.16)'
          : 'rgba(15, 76, 92, 0.09)';
    ctx.fill();
    ctx.fillStyle =
      z.trustTier === 'public'
        ? isNight
          ? '#68d391'
          : '#22543d'
        : isNight
          ? '#a3c6c2'
          : '#385856';
    ctx.textAlign = 'center';
    ctx.fillText(badgeText, rect.x + rect.w - badgeW / 2 - 10, rect.y + 16.5);

    ctx.font = '500 9.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.fillStyle = isNight ? 'rgba(163, 198, 194, 0.65)' : 'rgba(56, 88, 86, 0.68)';
    ctx.textAlign = 'left';
    const footerLeft = relicsHere > 0 ? `${z.name} · ✦${relicsHere}` : z.name;
    ctx.fillText(footerLeft, rect.x + 12, rect.y + rect.h - 11);

    if (isHovered) {
      ctx.textAlign = 'right';
      ctx.fillStyle = accent;
      ctx.font = '600 9.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
      ctx.fillText(translate('office.clickMove'), rect.x + rect.w - 12, rect.y + rect.h - 11);
    }

    ctx.restore();
    drawRoomFurniture(ctx, z.id, rect, isNight, t, reducedMotion);
  }

  // Declarative Mod Overlays (P2: active mod zones, NPCs, objects & disabled placeholders)
  const modHits = [];
  const modOverlay = world?.modOverlay;
  if (modOverlay) {
    const modZones = Array.isArray(modOverlay.zones) ? modOverlay.zones : [];
    const modNpcs = Array.isArray(modOverlay.npcs) ? modOverlay.npcs : [];
    const modObjs = Array.isArray(modOverlay.objects) ? modOverlay.objects : [];
    const placeholders = Array.isArray(modOverlay.disabledPlaceholders) ? modOverlay.disabledPlaceholders : [];

    modZones.forEach((mz, idx) => {
      const w = 204;
      const h = 92;
      const x = Math.max(24, LOGICAL_W - w - 24 - idx * (w + 14));
      const y = LOGICAL_H - h - 22;
      const pulse = 0.55 + 0.35 * Math.sin(t * 2.2 + idx);

      ctx.save();
      roundRectPath(ctx, x, y, w, h, 14);
      ctx.fillStyle = isNight ? 'rgba(18, 44, 48, 0.86)' : 'rgba(232, 248, 244, 0.90)';
      ctx.fill();
      ctx.strokeStyle = `rgba(94, 234, 212, ${pulse.toFixed(2)})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      const zoneLabel = typeof mz.name === 'string' ? mz.name : (mz.name?.ko || mz.name?.en || mz.id);
      ctx.font = '600 11px "Pretendard", system-ui, sans-serif';
      ctx.fillStyle = isNight ? '#ccfbf1' : '#0f766e';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`🏮 ${truncateText(zoneLabel, 18)}${mz.visited ? ' ✓' : ''}`, x + 12, y + 10);

      modHits.push({ x, y, w, h, zoneId: mz.id, targetId: null });

      const zoneNpcs = modNpcs.filter((n) => n.zoneId === mz.id);
      const zoneObjs = modObjs.filter((o) => o.zoneId === mz.id);
      const nodes = [
        ...zoneNpcs.map((n) => ({
          id: n.id,
          icon: '💬',
          label: typeof n.name === 'string' ? n.name : (n.name?.ko || n.name?.en || n.id),
          lit: true,
        })),
        ...zoneObjs.map((o) => ({
          id: o.id,
          icon: o.state?.lit ? '✨' : '🕯️',
          label: typeof o.title === 'string' ? o.title : (o.title?.ko || o.title?.en || o.id),
          lit: Boolean(o.state?.lit),
        })),
      ];

      nodes.slice(0, 3).forEach((nd, nIdx) => {
        const nw = Math.floor((w - 24 - 6) / Math.min(2, Math.max(1, nodes.length)));
        const nh = 34;
        const nx = x + 12 + (nIdx % 2) * (nw + 6);
        const ny = y + 34 + Math.floor(nIdx / 2) * (nh + 4);
        roundRectPath(ctx, nx, ny, nw, nh, 9);
        ctx.fillStyle = nd.lit
          ? (isNight ? 'rgba(45, 212, 191, 0.24)' : 'rgba(20, 184, 166, 0.16)')
          : (isNight ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.12)');
        ctx.fill();
        ctx.strokeStyle = nd.lit ? 'rgba(94, 234, 212, 0.72)' : 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.font = '500 10.5px "Pretendard", system-ui, sans-serif';
        ctx.fillStyle = isNight ? '#f0fdfa' : '#134e4a';
        ctx.fillText(`${nd.icon} ${truncateText(nd.label, 10)}`, nx + 7, ny + 10);
        modHits.push({ x: nx, y: ny, w: nw, h: nh, zoneId: mz.id, targetId: nd.id });
      });
      ctx.restore();
    });

    placeholders.slice(0, 2).forEach((ph, idx) => {
      const w = 180;
      const h = 40;
      const x = 24 + idx * (w + 10);
      const y = LOGICAL_H - h - 22;
      ctx.save();
      roundRectPath(ctx, x, y, w, h, 10);
      ctx.fillStyle = isNight ? 'rgba(30, 41, 59, 0.78)' : 'rgba(241, 245, 249, 0.88)';
      ctx.fill();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);
      const title = typeof ph.title === 'string' ? ph.title : (ph.title?.ko || ph.title?.en || ph.modId);
      ctx.font = '500 10.5px "Pretendard", system-ui, sans-serif';
      ctx.fillStyle = isNight ? '#cbd5e1' : '#475569';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`⏸️ ${truncateText(title, 18)}`, x + 10, y + h / 2);
      ctx.restore();
    });
  }
  return modHits;
}
