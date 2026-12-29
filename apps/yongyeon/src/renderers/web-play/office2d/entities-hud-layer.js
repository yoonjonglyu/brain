// apps/yongyeon/src/renderers/web-play/office2d/entities-hud-layer.js
// Entity, speech bubble, collaboration beam, mini-game orb, Aria, and telemetry ribbon painters for 2D Office.

import { t as translate } from '../i18n.js';
import {
  LOGICAL_W,
  ROLE_ICON,
  STATUS_STYLE,
  getStatusLabel,
  getCollabKindLabel,
  roundRectPath,
  truncateText,
  provenanceTag,
  getRoomRect,
} from './constants.js';

export function drawBubble(ctx, x, y, text, accentColor, isNight) {
  const label = truncateText(text, 22);
  if (!label) return;
  ctx.save();
  ctx.font = '600 10.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  const textW = ctx.measureText(label).width;
  const bw = Math.max(54, textW + 18);
  const bh = 22;
  const bx = Math.max(16, Math.min(LOGICAL_W - bw - 16, x - bw / 2));
  const by = Math.max(54, y - bh);

  ctx.fillStyle = isNight ? 'rgba(11, 20, 26, 0.94)' : 'rgba(255, 255, 255, 0.96)';
  ctx.strokeStyle = accentColor || (isNight ? '#5eead4' : '#0f766e');
  ctx.lineWidth = 1.4;
  roundRectPath(ctx, bx, by, bw, bh, 8);
  ctx.fill();
  ctx.stroke();

  const tailX = Math.max(bx + 10, Math.min(bx + bw - 10, x));
  ctx.beginPath();
  ctx.moveTo(tailX - 4, by + bh);
  ctx.lineTo(tailX + 4, by + bh);
  ctx.lineTo(tailX, by + bh + 5);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = isNight ? '#e6f7f4' : '#132426';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
  ctx.restore();
}

export function drawCollabBeams(ctx, { world, entities, collabBeams, getEntityRenderPos, isNight, t, reducedMotion }) {
  const recentLogs = (world.collabLog || []).slice(0, 3);
  const nowWall = Date.now();
  for (const log of recentLogs) {
    const logTime = log.at ? Date.parse(log.at) : 0;
    if (!logTime || nowWall - logTime > 15000) continue;
    if (!log.fromId || !log.toId || log.fromId === log.toId) continue;
    const fromE = entities.find((e) => e.id === log.fromId);
    const toE = entities.find((e) => e.id === log.toId);
    if (!fromE || !toE) continue;
    const p1 = getEntityRenderPos(fromE);
    const p2 = getEntityRenderPos(toE);
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2 - 28;
    ctx.save();
    ctx.setLineDash([4, 6]);
    ctx.lineDashOffset = reducedMotion ? 0 : -t * 18;
    ctx.strokeStyle = isNight ? 'rgba(246, 200, 108, 0.35)' : 'rgba(183, 121, 31, 0.32)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.quadraticCurveTo(mx, my, p2.x, p2.y);
    ctx.stroke();
    ctx.restore();
  }

  const nowBeam = performance.now();
  for (let i = collabBeams.length - 1; i >= 0; i--) {
    const b = collabBeams[i];
    const elapsed = (nowBeam - b.createdAt) / 1000;
    if (elapsed > 3.2) {
      collabBeams.splice(i, 1);
      continue;
    }
    const fromE = entities.find((e) => e.id === b.fromId);
    const toE = entities.find((e) => e.id === b.toId);
    if (!fromE || !toE) continue;
    const p1 = getEntityRenderPos(fromE);
    const p2 = getEntityRenderPos(toE);
    const fade = elapsed < 2.2 ? 1 : Math.max(0, 1 - (elapsed - 2.2));
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2 - 42;

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.strokeStyle = b.color || '#f59e0b';
    ctx.lineWidth = 2.6;
    ctx.setLineDash([7, 5]);
    ctx.lineDashOffset = reducedMotion ? 0 : -t * 38;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.quadraticCurveTo(mx, my, p2.x, p2.y);
    ctx.stroke();
    ctx.setLineDash([]);

    const u = (elapsed * 0.85) % 1;
    const inv = 1 - u;
    const px = inv * inv * p1.x + 2 * inv * u * mx + u * u * p2.x;
    const py = inv * inv * p1.y + 2 * inv * u * my + u * u * p2.y;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = b.color || '#f59e0b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const tag = b.label || translate('office.hud.collabDefault');
    ctx.font = '700 9.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    const tw = ctx.measureText(tag).width + 12;
    roundRectPath(ctx, mx - tw / 2, my - 9, tw, 18, 9);
    ctx.fillStyle = b.color || '#d97706';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, mx, my);
    ctx.restore();
  }
}

export function drawOrbsAndVisitors(ctx, { world, zones, visitors, hoveredOrbId, getEntityRenderPos, isNight, t, reducedMotion }) {
  if (world.miniGame?.kind === 'orb_hunt' && world.miniGame.active) {
    for (const orb of world.miniGame.orbs || []) {
      if (orb.collected) continue;
      const z = zones.find((zz) => zz.id === orb.zoneId);
      if (!z) continue;
      const rect = getRoomRect(z);
      const ox = rect.x + rect.w - 30;
      const oy = rect.y + 52 + (reducedMotion ? 0 : Math.sin(t * 2.6 + ox) * 4);
      const isOrbHover = hoveredOrbId === orb.id;
      ctx.save();
      const og = ctx.createRadialGradient(ox, oy, 2, ox, oy, isOrbHover ? 20 : 16);
      og.addColorStop(0, '#fff7d6');
      og.addColorStop(0.55, '#56cfe1');
      og.addColorStop(1, 'rgba(86,207,225,0)');
      ctx.fillStyle = og;
      ctx.beginPath();
      ctx.arc(ox, oy, isOrbHover ? 20 : 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ox, oy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  for (const e of visitors) {
    const pos = getEntityRenderPos(e);
    const bob = reducedMotion ? 0 : Math.sin(t * 2.2 + pos.x) * 2.5;
    const ex = pos.x;
    const ey = pos.y + bob;
    ctx.save();
    ctx.fillStyle = e.state?.pendingApproval ? '#f59e0b' : '#38b2ac';
    ctx.beginPath();
    ctx.arc(ex, ey, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ROLE_ICON.visitor, ex, ey + 1);

    ctx.font = '600 10px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.fillStyle = isNight ? '#e6f7f4' : '#13282a';
    ctx.fillText(e.name, ex, ey + 24);
    ctx.restore();
  }
}

export function drawCompanyBots(ctx, { bots, companyState, hoveredBotId, getEntityRenderPos, isNight, t, reducedMotion }) {
  let customAgentAvatars = {};
  try {
    customAgentAvatars = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {};
  } catch {}
  const providerVisuals = typeof window !== 'undefined' && window.__yongyeonAgentVisuals ? window.__yongyeonAgentVisuals : {};

  for (const bot of bots) {
    const pos = getEntityRenderPos(bot);
    const bob = reducedMotion ? 0 : Math.sin(t * 2.1 + pos.x * 0.05) * 2;
    const bx = pos.x;
    const by = pos.y + bob;
    const provVisual = providerVisuals[bot.id] || null;
    const customAv = customAgentAvatars[bot.id] || null;
    const accent = provVisual?.accentColor || customAv?.color || bot.state?.accentColor || '#4fd1c5';
    const statusKey = bot.state?.status || 'idle';
    const statusInfo = STATUS_STYLE[statusKey] || STATUS_STYLE.idle;
    const isHovered = hoveredBotId === bot.id;
    const prov = provenanceTag(bot.provenance);
    const roleIcon = (provVisual && provVisual.source !== 'default' ? provVisual.icon : null) || customAv?.icon || provVisual?.icon || ROLE_ICON[bot.state?.role] || '✦';

    ctx.save();
    if (statusKey === 'working' || statusKey === 'collaborating') {
      const pulse = reducedMotion ? 24 : 21 + Math.sin(t * 4) * 3.5;
      ctx.strokeStyle = statusInfo.color;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(bx, by, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (isHovered) {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(bx, by, 24, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = isNight ? '#13262e' : '#ffffff';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(bx, by, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.font = '15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(roleIcon, bx, by + 1);

    ctx.fillStyle = statusInfo.color;
    ctx.strokeStyle = isNight ? '#0d1d24' : '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bx + 12, by + 12, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const nameText = bot.name || bot.id;
    ctx.font = '700 10.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    const nw = ctx.measureText(nameText).width + 38;
    const nx = bx - nw / 2;
    const ny = by + 20;
    roundRectPath(ctx, nx, ny, nw, 17, 8);
    ctx.fillStyle = isNight ? 'rgba(9, 18, 24, 0.88)' : 'rgba(255, 255, 255, 0.92)';
    ctx.fill();
    ctx.strokeStyle = isNight ? 'rgba(129, 230, 217, 0.25)' : 'rgba(15, 76, 92, 0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    roundRectPath(ctx, nx + 3, ny + 3, 28, 11, 5);
    ctx.fillStyle = prov.bg;
    ctx.fill();
    ctx.font = '700 7.5px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(prov.text, nx + 17, ny + 9);

    ctx.font = '700 10px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.fillStyle = isNight ? '#e6f7f4' : '#13282a';
    ctx.textAlign = 'left';
    ctx.fillText(nameText, nx + 34, ny + 9);

    const botPerm = companyState?.permissionsByBot?.[bot.id]?.tier || 'guard';
    const permMeta =
      botPerm === 'read_only'
        ? { label: 'READ', bg: isNight ? 'rgba(100,116,139,0.88)' : '#475569' }
        : botPerm === 'full_access'
          ? { label: 'FULL', bg: isNight ? 'rgba(5,150,105,0.92)' : '#059669' }
          : { label: 'GUARD', bg: isNight ? 'rgba(217,119,6,0.92)' : '#d97706' };
    const qSum = companyState?.queueSummaryByBot?.[bot.id] || null;
    const qLabel = qSum && qSum.totalActive > 0
      ? (qSum.needsApproval > 0 ? `⏳${qSum.needsApproval}` : qSum.running > 0 ? `▶${qSum.running}` : `Q:${qSum.totalActive}`)
      : '';
    ctx.font = '700 7.5px system-ui, sans-serif';
    const permW = ctx.measureText(permMeta.label).width + 10;
    const qW = qLabel ? ctx.measureText(qLabel).width + 10 : 0;
    const badgeTotalW = permW + (qW ? qW + 4 : 0);
    const bStartX = bx - badgeTotalW / 2;
    const bY = ny + 19;
    roundRectPath(ctx, bStartX, bY, permW, 12, 5);
    ctx.fillStyle = permMeta.bg;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(permMeta.label, bStartX + permW / 2, bY + 6.5);
    if (qLabel) {
      const qx = bStartX + permW + 4;
      roundRectPath(ctx, qx, bY, qW, 12, 5);
      ctx.fillStyle = qSum.needsApproval > 0 ? '#dc2626' : '#0f766e';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(qLabel, qx + qW / 2, bY + 6.5);
    }
    if (provVisual && (provVisual.source === 'custom-vrm' || provVisual.source === 'mod-preset')) {
      const vLabel = provVisual.source === 'mod-preset' ? 'MOD' : 'VRM';
      ctx.font = '700 7px system-ui, sans-serif';
      const vw = ctx.measureText(vLabel).width + 8;
      const vx = bx - vw / 2;
      const vy = bY + 14;
      roundRectPath(ctx, vx, vy, vw, 11, 5);
      ctx.fillStyle = provVisual.source === 'mod-preset' ? '#7c3aed' : '#0284c7';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(vLabel, vx + vw / 2, vy + 6);
    }

    const activeHandover = companyState?.activeHandoversByBot?.[bot.id] || null;
    if (activeHandover) {
      const hLabel = activeHandover.reason === '2fa'
        ? '✋ 2FA'
        : activeHandover.reason === 'captcha'
          ? '🧩 CAPTCHA'
          : activeHandover.reason === 'login'
            ? '🔑 LOGIN'
            : translate('office.hud.controlReq');
      ctx.font = '700 8.5px system-ui, sans-serif';
      const hw = ctx.measureText(hLabel).width + 12;
      const hx = bx - hw / 2;
      const hy = by - 34;
      roundRectPath(ctx, hx, hy, hw, 15, 7);
      ctx.fillStyle = '#dc2626';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(hLabel, bx, hy + 8);
    } else {
      const bubbleText =
        bot.state?.lastSpeech ||
        bot.state?.currentTask ||
        (isHovered ? translate('office.hud.clickToChat', { status: getStatusLabel(statusKey) }) : '');
      if (bubbleText && (isHovered || statusKey === 'working' || statusKey === 'collaborating' || bot.state?.lastSpeech)) {
        drawBubble(ctx, bx, by - 24, bubbleText, accent, isNight);
      }
    }

    ctx.restore();
  }
}

export function drawAria(ctx, { aria, getSticker, getEntityRenderPos, isNight, t, reducedMotion }) {
  if (!aria) return;
  const pos = getEntityRenderPos(aria);
  const bob = reducedMotion ? 0 : Math.sin(t * 2.4) * 2.5;
  const ax = pos.x;
  const ay = pos.y + bob;

  ctx.save();
  const halo = ctx.createRadialGradient(ax, ay, 8, ax, ay, 34);
  halo.addColorStop(0, isNight ? 'rgba(94, 234, 212, 0.36)' : 'rgba(15, 118, 110, 0.22)');
  halo.addColorStop(1, 'rgba(94, 234, 212, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(ax, ay, 34, 0, Math.PI * 2);
  ctx.fill();

  const img = getSticker(aria.state?.expression);
  ctx.save();
  ctx.beginPath();
  ctx.arc(ax, ay, 22, 0, Math.PI * 2);
  ctx.fillStyle = isNight ? '#102a30' : '#ffffff';
  ctx.fill();
  ctx.clip();
  if (img.complete && img.naturalWidth > 0) {
    ctx.drawImage(img, ax - 24, ay - 24, 48, 48);
  } else {
    ctx.font = '20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🐉', ax, ay + 1);
  }
  ctx.restore();

  ctx.strokeStyle = isNight ? '#5eead4' : '#0f766e';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(ax, ay, 22, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#10b981';
  ctx.strokeStyle = isNight ? '#0d1d24' : '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(ax + 16, ay + 15, 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const ariaTag = translate('office.hud.ariaTag', { mood: aria.state?.mood || translate('office.hud.defaultMood') });
  ctx.font = '700 10.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  const aw = ctx.measureText(ariaTag).width + 16;
  roundRectPath(ctx, ax - aw / 2, ay + 25, aw, 18, 9);
  ctx.fillStyle = isNight ? 'rgba(15, 118, 110, 0.92)' : 'rgba(15, 107, 100, 0.92)';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ariaTag, ax, ay + 34.5);

  if (aria.state?.activity && aria.state.activity !== 'idle') {
    drawBubble(ctx, ax, ay - 28, aria.state.activity, '#0f766e', isNight);
  }
  ctx.restore();
}

export function drawTelemetryRibbon(ctx, { world, entities, bots, companyState, pendingCount, isNight }) {
  ctx.save();
  roundRectPath(ctx, 24, 52, LOGICAL_W - 48, 30, 10);
  ctx.fillStyle = isNight ? 'rgba(12, 24, 31, 0.9)' : 'rgba(255, 255, 255, 0.92)';
  ctx.fill();
  ctx.strokeStyle = isNight ? 'rgba(129, 230, 217, 0.22)' : 'rgba(15, 76, 92, 0.15)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const latestLog = (world.collabLog || [])[0];
  if (latestLog) {
    const kindText = getCollabKindLabel(latestLog.kind);
    const isLocal = latestLog.worldLocal !== false;
    roundRectPath(ctx, 32, 58, 44, 18, 6);
    ctx.fillStyle = isLocal ? '#64748b' : '#059669';
    ctx.fill();
    ctx.font = '700 8.5px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isLocal ? 'LOCAL' : 'LIVE', 54, 67.5);

    const fromName = entities.find((e) => e.id === latestLog.fromId)?.name || latestLog.fromId || translate('office.hud.defaultMember');
    const toName = latestLog.toId
      ? entities.find((e) => e.id === latestLog.toId)?.name || latestLog.toId
      : '';
    const route = toName ? `[${kindText}] ${fromName} → ${toName}: ` : `[${kindText}] ${fromName}: `;
    const summary = truncateText(latestLog.summary || translate('office.hud.defaultSummary'), 42);
    ctx.font = '600 10.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.fillStyle = isNight ? '#d9f0ec' : '#1b3436';
    ctx.textAlign = 'left';
    ctx.fillText(`${route}${summary}`, 84, 67.5);
  } else {
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(39, 67, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '500 10.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.fillStyle = isNight ? '#9cc0bc' : '#3d5e5c';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(translate('office.tickerEmpty'), 50, 67.5);
  }

  const workingCount = bots.filter((b) => b.state?.status === 'working').length;
  const collabCount = bots.filter((b) => b.state?.status === 'collaborating').length;
  const pills = [
    { text: `${translate('office.metricTeam')} ${1 + bots.length}`, bg: isNight ? 'rgba(94,234,212,0.16)' : 'rgba(15,118,110,0.1)', fg: isNight ? '#5eead4' : '#0f766e' },
    { text: `${translate('office.metricWorking')} ${workingCount}`, bg: isNight ? 'rgba(16,185,129,0.18)' : 'rgba(16,185,129,0.12)', fg: isNight ? '#6ee7b7' : '#047857' },
    { text: `${translate('office.metricCollab')} ${collabCount}`, bg: isNight ? 'rgba(245,158,11,0.18)' : 'rgba(245,158,11,0.14)', fg: isNight ? '#fcd34d' : '#b45309' },
  ];
  if (pendingCount > 0) {
    pills.push({
      text: `${translate('office.metricPending')} ${pendingCount}`,
      bg: 'rgba(239, 68, 68, 0.18)',
      fg: isNight ? '#fca5a5' : '#b91c1c',
    });
  }
  const activeHandoverCount = Object.keys(companyState?.activeHandoversByBot || {}).length;
  if (activeHandoverCount > 0) {
    pills.push({
      text: translate('office.hud.handoverPill', { count: activeHandoverCount }),
      bg: 'rgba(220, 38, 38, 0.22)',
      fg: isNight ? '#fca5a5' : '#b91c1c',
    });
  }
  const latestSwitch = companyState?.modelSwitches?.[0];
  if (latestSwitch) {
    pills.push({
      text: `⚡ ${truncateText(latestSwitch.fromModel, 10)}→${truncateText(latestSwitch.toModel, 10)}`,
      bg: isNight ? 'rgba(139, 92, 246, 0.22)' : 'rgba(109, 40, 217, 0.12)',
      fg: isNight ? '#c4b5fd' : '#6d28d9',
    });
  }

  let rx = LOGICAL_W - 32;
  ctx.font = '600 10px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  for (let i = pills.length - 1; i >= 0; i--) {
    const p = pills[i];
    const pw = ctx.measureText(p.text).width + 14;
    rx -= pw;
    roundRectPath(ctx, rx, 58, pw, 18, 9);
    ctx.fillStyle = p.bg;
    ctx.fill();
    ctx.fillStyle = p.fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.text, rx + pw / 2, 67.5);
    rx -= 6;
  }
  ctx.restore();
}
