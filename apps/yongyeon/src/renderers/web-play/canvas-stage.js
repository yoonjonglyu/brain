// apps/yongyeon/src/renderers/web-play/canvas-stage.js
// 2D Company Collaboration Office renderer (Gather-style architectural floorplan harmonized with
// Yongyeon's East Asian Ink-Wash × Jade aesthetic). Grounded strictly in live `world` state with
// honest provenance/worldLocal indicators and zero fabricated execution.

import { t as translate } from './i18n.js';

const LOGICAL_W = 1000;
const LOGICAL_H = 640;

const ROOM_META = {
  nest: {
    officeName: '휴게 라운지',
    enTag: 'REST LOUNGE',
    rect: { x: 38, y: 94, w: 288, h: 192 },
    badge: 'PRIVATE',
    accentLight: '#2b6cb0',
    accentNight: '#63b3ed',
  },
  archive: {
    officeName: '리서치·문서 서고',
    enTag: 'RESEARCH ARCHIVE',
    rect: { x: 674, y: 94, w: 288, h: 192 },
    badge: 'PRIVATE',
    accentLight: '#5b46a6',
    accentNight: '#b794f4',
  },
  pond: {
    officeName: '중앙 스탠드업 광장',
    enTag: 'STANDUP ATRIUM',
    rect: { x: 356, y: 112, w: 288, h: 286 },
    badge: 'COMMONS',
    accentLight: '#0f6b64',
    accentNight: '#4fd1c5',
  },
  craft: {
    officeName: '개발·제작 스튜디오',
    enTag: 'DEV STUDIO',
    rect: { x: 38, y: 334, w: 288, h: 214 },
    badge: 'PRIVATE',
    accentLight: '#b7791f',
    accentNight: '#f6ad55',
  },
  observatory: {
    officeName: '전략·관제 데스크',
    enTag: 'OPS & STRATEGY',
    rect: { x: 674, y: 334, w: 288, h: 214 },
    badge: 'PRIVATE',
    accentLight: '#2c7a7b',
    accentNight: '#81e6d9',
  },
  courtyard: {
    officeName: '외부 게스트 객청',
    enTag: 'GUEST RECEPTION',
    rect: { x: 368, y: 422, w: 264, h: 126 },
    badge: 'PUBLIC · 격리',
    accentLight: '#2f855a',
    accentNight: '#68d391',
  },
};

const ROLE_ICON = {
  builder: '⚒',
  researcher: '📜',
  architect: '🧭',
  visitor: '🎐',
  companion: '🐉',
};

const STATUS_STYLE = {
  working: { color: '#10b981', label: '작업중' },
  collaborating: { color: '#f59e0b', label: '협업중' },
  waiting: { color: '#fb923c', label: '대기' },
  idle: { color: '#94a3b8', label: '휴식' },
};

const COLLAB_KIND_LABEL = {
  chat: '대화',
  huddle: '모임',
  delegate: '할당',
  share: '공유',
  report: '보고',
  emote: '이모트',
};

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function truncateText(text, maxLen) {
  if (!text) return '';
  const str = String(text).replace(/\s+/g, ' ').trim();
  return str.length > maxLen ? `${str.slice(0, maxLen - 1)}…` : str;
}

function provenanceTag(prov) {
  if (prov === 'brain-session') return { text: 'LIVE', bg: '#059669' };
  if (prov === 'brain-profile') return { text: 'BRAIN', bg: '#2563eb' };
  if (prov === 'external-peer') return { text: 'PEER', bg: '#d97706' };
  return { text: 'LOCAL', bg: '#64748b' };
}

function getRoomRect(zone) {
  const meta = ROOM_META[zone?.id];
  if (meta?.rect) return meta.rect;
  const cx = zone?.layout?.x ?? 500;
  const cy = zone?.layout?.y ?? 315;
  const r = zone?.layout?.radius ?? 76;
  return { x: cx - r * 1.4, y: cy - r * 1.1, w: r * 2.8, h: r * 2.2 };
}

function clampToRoom(x, y, zone) {
  const rect = getRoomRect(zone);
  const padX = 34;
  const padTop = 54;
  const padBottom = 30;
  return {
    x: Math.max(rect.x + padX, Math.min(rect.x + rect.w - padX, x)),
    y: Math.max(rect.y + padTop, Math.min(rect.y + rect.h - padBottom, y)),
  };
}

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

  // --- Room furniture painters (clean architectural top-down silhouettes) ---
  const drawRoomFurniture = (zoneId, rect, isNight, t) => {
    const { x, y, w, h } = rect;
    const wood = isNight ? 'rgba(148, 125, 96, 0.22)' : 'rgba(138, 108, 72, 0.22)';
    const desk = isNight ? 'rgba(30, 48, 56, 0.85)' : 'rgba(229, 237, 234, 0.92)';
    const deskStroke = isNight ? 'rgba(116, 178, 172, 0.3)' : 'rgba(42, 74, 72, 0.24)';
    const screenGlow = isNight ? 'rgba(94, 234, 212, 0.72)' : 'rgba(15, 118, 110, 0.65)';

    ctx.save();
    if (zoneId === 'pond') {
      // Central Jade Standup Conference Table + water-mirror centerpiece
      const cx = x + w / 2;
      const cy = y + h / 2 + 12;

      // Subtle conference stools around the round table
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

      // Jade-glass conference table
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

      // Gentle concentric water ripple inside the glass table
      const rip = reducedMotion ? 26 : 16 + ((t * 14) % 34);
      ctx.strokeStyle = isNight
        ? `rgba(129, 230, 217, ${(1 - rip / 52) * 0.4})`
        : `rgba(15, 118, 110, ${(1 - rip / 52) * 0.32})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, rip, 0, Math.PI * 2);
      ctx.stroke();
    } else if (zoneId === 'craft') {
      // Dev & Build Studio: 2 workstation desks with dual monitors + blueprint board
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
        // Dual monitors
        ctx.fillStyle = screenGlow;
        ctx.fillRect(dx + 14, dy + 7, 34, 7);
        ctx.fillRect(dx + 56, dy + 7, 34, 7);
        // Keyboard bar
        ctx.fillStyle = wood;
        ctx.fillRect(dx + 32, dy + 24, 42, 8);
      }
      // Left wall whiteboard strip
      roundRectPath(ctx, x + 12, y + 126, 8, 66, 3);
      ctx.fillStyle = isNight ? 'rgba(246, 173, 85, 0.45)' : 'rgba(183, 121, 31, 0.35)';
      ctx.fill();
    } else if (zoneId === 'archive') {
      // Research Archive: 3 bookshelf/scroll racks along north wall + reading desk
      for (let i = 0; i < 3; i++) {
        const bx = x + 24 + i * 84;
        roundRectPath(ctx, bx, y + 52, 70, 20, 4);
        ctx.fillStyle = wood;
        ctx.fill();
        ctx.strokeStyle = deskStroke;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      // Central research table
      roundRectPath(ctx, x + 68, y + 114, 150, 46, 8);
      ctx.fillStyle = desk;
      ctx.fill();
      ctx.strokeStyle = deskStroke;
      ctx.stroke();
      // Open manuscript pages
      ctx.fillStyle = isNight ? 'rgba(226, 232, 240, 0.35)' : 'rgba(255, 255, 255, 0.85)';
      ctx.fillRect(x + 92, y + 125, 34, 24);
      ctx.fillRect(x + 156, y + 127, 40, 20);
    } else if (zoneId === 'observatory') {
      // Strategy & Ops Desk: wide mission-control console with 3 telemetry screens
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
        // Mini sparkline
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
      // Rest Lounge: warm carpet + low tea table + 2 cushions
      roundRectPath(ctx, x + 46, y + 64, 194, 102, 18);
      ctx.fillStyle = isNight ? 'rgba(43, 108, 176, 0.14)' : 'rgba(43, 108, 176, 0.08)';
      ctx.fill();
      // Low tea table
      roundRectPath(ctx, x + 104, y + 96, 78, 40, 10);
      ctx.fillStyle = wood;
      ctx.fill();
      ctx.strokeStyle = deskStroke;
      ctx.stroke();
      // Tea cups
      ctx.fillStyle = screenGlow;
      ctx.beginPath();
      ctx.arc(x + 126, y + 116, 4.5, 0, Math.PI * 2);
      ctx.arc(x + 160, y + 116, 4.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (zoneId === 'courtyard') {
      // Guest Reception: reception counter + dashed isolation line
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
  };

  // --- Corridor walkways between adjacent rooms ---
  const drawCorridors = (zones, isNight) => {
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

        // Wide architectural walkway
        ctx.strokeStyle = isNight ? 'rgba(30, 56, 62, 0.72)' : 'rgba(210, 224, 220, 0.85)';
        ctx.lineWidth = 22;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(c1.x, c1.y);
        ctx.lineTo(c2.x, c2.y);
        ctx.stroke();

        // Center guide line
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
  };

  // --- Speech / Task bubble helper ---
  const drawBubble = (x, y, text, accentColor, isNight) => {
    const label = truncateText(text, 22);
    if (!label) return;
    ctx.save();
    ctx.font = '600 10.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    const textW = ctx.measureText(label).width;
    const bw = Math.max(54, textW + 18);
    const bh = 22;
    const bx = Math.max(16, Math.min(LOGICAL_W - bw - 16, x - bw / 2));
    const by = Math.max(54, y - bh);

    // Shadow + card
    ctx.fillStyle = isNight ? 'rgba(11, 20, 26, 0.94)' : 'rgba(255, 255, 255, 0.96)';
    ctx.strokeStyle = accentColor || (isNight ? '#5eead4' : '#0f766e');
    ctx.lineWidth = 1.4;
    roundRectPath(ctx, bx, by, bw, bh, 8);
    ctx.fill();
    ctx.stroke();

    // Pointer tail
    const tailX = Math.max(bx + 10, Math.min(bx + bw - 10, x));
    ctx.beginPath();
    ctx.moveTo(tailX - 4, by + bh);
    ctx.lineTo(tailX + 4, by + bh);
    ctx.lineTo(tailX, by + bh + 5);
    ctx.closePath();
    ctx.fill();

    // Text
    ctx.fillStyle = isNight ? '#e6f7f4' : '#132426';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
    ctx.restore();
  };

  // --- Main render loop ---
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
      ctx.fillText('용연 2D 컴퍼니 오피스를 불러오는 중…', LOGICAL_W / 2, LOGICAL_H / 2);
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

    // 1. Corridors connecting rooms
    drawCorridors(zones, isNight);

    // 2. Architectural Office Rooms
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
      // Room floor surface
      roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 16);
      ctx.fillStyle = isNight
        ? isHovered
          ? 'rgba(20, 40, 48, 0.94)'
          : 'rgba(14, 27, 34, 0.88)'
        : isHovered
          ? 'rgba(255, 255, 255, 0.97)'
          : 'rgba(249, 252, 250, 0.92)';
      ctx.fill();

      // Room architectural walls / border
      ctx.lineWidth = isHovered ? 2.6 : isAriaHere ? 2.2 : 1.5;
      ctx.strokeStyle = isHovered
        ? accent
        : isAriaHere
          ? accent
          : isNight
            ? 'rgba(129, 230, 217, 0.22)'
            : 'rgba(30, 74, 72, 0.2)';
      ctx.stroke();

      // Room header bar
      ctx.save();
      ctx.beginPath();
      roundRectPath(ctx, rect.x, rect.y, rect.w, 32, 16);
      ctx.fillStyle = isNight ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 76, 92, 0.05)';
      ctx.fill();
      ctx.restore();

      // Left accent pill dot in room header
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(rect.x + 16, rect.y + 16, 4.5, 0, Math.PI * 2);
      ctx.fill();

      // Room title (localized KO/EN)
      ctx.font = '700 12px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
      ctx.fillStyle = isNight ? '#e6f7f4' : '#13282a';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const roomTitle = ROOM_META[z.id] ? translate(`office.room.${z.id}`) : meta.officeName;
      ctx.fillText(roomTitle, rect.x + 26, rect.y + 16);

      // Trust tier + occupant count badge on right of room header
      const badgeText = `${meta.badge}${occupants.length > 0 ? ` · ${occupants.length}` : ''}`;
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

      // Subtle original sanctuary subtitle + relics tag at bottom-left of room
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

      // Architectural furniture inside each room
      drawRoomFurniture(z.id, rect, isNight, t);
    }

    // 2.5. Declarative Mod Overlays (P2: active mod zones, NPCs, objects & disabled placeholders)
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
    canvas.__modHitRegions = modHits;

    // 3. Smoothly interpolate all entity positions (Aria + bots + visitors)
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

    // 4. Ambient recent collaboration arcs (from live world.collabLog within last 15s)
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

    // 5. Active triggered Collaboration Beams (packets traveling across rooms)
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

      // Traveling luminous data packet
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

      // Floating beam label pill
      const tag = b.label || '협업';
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

    // 6. Mini-game: Collectible Jade Orbs (preserved 100%)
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

    // 7. Visitors / Spirits (e.g., Courtyard guests)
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

    // 8. Company Agent Bots (Gather-style team avatars with status, provenance & bubbles)
    let customAgentAvatars = {};
    try {
      customAgentAvatars = JSON.parse(localStorage.getItem('yongyeon_agent_avatars_v1') || '{}') || {};
    } catch {}
    for (const bot of bots) {
      const pos = getEntityRenderPos(bot);
      const bob = reducedMotion ? 0 : Math.sin(t * 2.1 + pos.x * 0.05) * 2;
      const bx = pos.x;
      const by = pos.y + bob;
      const customAv = customAgentAvatars[bot.id] || null;
      const accent = customAv?.color || bot.state?.accentColor || '#4fd1c5';
      const statusKey = bot.state?.status || 'idle';
      const statusInfo = STATUS_STYLE[statusKey] || STATUS_STYLE.idle;
      const isHovered = hoveredBotId === bot.id;
      const prov = provenanceTag(bot.provenance);
      const roleIcon = customAv?.icon || ROLE_ICON[bot.state?.role] || '✦';

      ctx.save();
      // Active working/collaborating pulse ring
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

      // Hover focus ring
      if (isHovered) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(bx, by, 24, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Avatar circular medallion
      ctx.fillStyle = isNight ? '#13262e' : '#ffffff';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(bx, by, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Role emblem inside avatar
      ctx.font = '15px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(roleIcon, bx, by + 1);

      // Live status indicator dot (bottom-right of avatar)
      ctx.fillStyle = statusInfo.color;
      ctx.strokeStyle = isNight ? '#0d1d24' : '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(bx + 12, by + 12, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Nameplate pill below avatar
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

      // Provenance mini pill inside nameplate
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

      // Phase 5 P0: Aside 3-Tier Permission Badge + OpenBot Queue Summary Pill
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

      // Phase 5 P2: Login/2FA/CAPTCHA Handover Badge (control_requested)
      const activeHandover = companyState?.activeHandoversByBot?.[bot.id] || null;
      if (activeHandover) {
        const hLabel = activeHandover.reason === '2fa'
          ? '✋ 2FA'
          : activeHandover.reason === 'captcha'
            ? '🧩 CAPTCHA'
            : activeHandover.reason === 'login'
              ? '🔑 LOGIN'
              : '✋ 제어 요청';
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
        // Floating task/speech bubble when hovered, active, or recently spoke
        const bubbleText =
          bot.state?.lastSpeech ||
          bot.state?.currentTask ||
          (isHovered ? `${statusInfo.label} · 클릭해서 대화` : '');
        if (bubbleText && (isHovered || statusKey === 'working' || statusKey === 'collaborating' || bot.state?.lastSpeech)) {
          drawBubble(bx, by - 24, bubbleText, accent, isNight);
        }
      }

      ctx.restore();
    }

    // 9. Aria (Lead Companion Avatar)
    if (aria) {
      const pos = getEntityRenderPos(aria);
      const bob = reducedMotion ? 0 : Math.sin(t * 2.4) * 2.5;
      const ax = pos.x;
      const ay = pos.y + bob;

      ctx.save();
      // Jade aura halo
      const halo = ctx.createRadialGradient(ax, ay, 8, ax, ay, 34);
      halo.addColorStop(0, isNight ? 'rgba(94, 234, 212, 0.36)' : 'rgba(15, 118, 110, 0.22)');
      halo.addColorStop(1, 'rgba(94, 234, 212, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(ax, ay, 34, 0, Math.PI * 2);
      ctx.fill();

      // Sticker avatar (circular clip with jade ring)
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

      // Online emerald dot
      ctx.fillStyle = '#10b981';
      ctx.strokeStyle = isNight ? '#0d1d24' : '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ax + 16, ay + 15, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Aria nameplate
      const ariaTag = `Aria · ${aria.state?.mood || '평온'}`;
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
        drawBubble(ax, ay - 28, aria.state.activity, '#0f766e', isNight);
      }
      ctx.restore();
    }

    // 10. Unified Live Telemetry & Collaboration Ribbon (sits cleanly below HTML .stage-hud-top)
    ctx.save();
    roundRectPath(ctx, 24, 52, LOGICAL_W - 48, 30, 10);
    ctx.fillStyle = isNight ? 'rgba(12, 24, 31, 0.9)' : 'rgba(255, 255, 255, 0.92)';
    ctx.fill();
    ctx.strokeStyle = isNight ? 'rgba(129, 230, 217, 0.22)' : 'rgba(15, 76, 92, 0.15)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Left: Latest live collaboration feed ticker
    const latestLog = (world.collabLog || [])[0];
    if (latestLog) {
      const kindText = COLLAB_KIND_LABEL[latestLog.kind] || latestLog.kind || '협업';
      const isLocal = latestLog.worldLocal !== false;
      roundRectPath(ctx, 32, 58, 44, 18, 6);
      ctx.fillStyle = isLocal ? '#64748b' : '#059669';
      ctx.fill();
      ctx.font = '700 8.5px system-ui, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isLocal ? 'LOCAL' : 'LIVE', 54, 67.5);

      const fromName = entities.find((e) => e.id === latestLog.fromId)?.name || latestLog.fromId || '팀원';
      const toName = latestLog.toId
        ? entities.find((e) => e.id === latestLog.toId)?.name || latestLog.toId
        : '';
      const route = toName ? `[${kindText}] ${fromName} → ${toName}: ` : `[${kindText}] ${fromName}: `;
      const summary = truncateText(latestLog.summary || '협업 활동이 기록되었습니다.', 42);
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

    // Right: Team metrics pills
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
        text: `✋ 핸드오버 ${activeHandoverCount}`,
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

    ctx.restore();
    rafId = requestAnimationFrame(draw);
  };

  // --- Hit testing (Orbs -> Bots -> Rooms) ---
  const hitTest = (x, y) => {
    if (!world) return { kind: null };

    // 1. Orbs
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

    // 2. Agent bots
    const bots = (world.entities || []).filter((e) => e.kind === 'agent_bot');
    for (let i = bots.length - 1; i >= 0; i--) {
      const bot = bots[i];
      const pos = getEntityRenderPos(bot);
      if (Math.hypot(x - pos.x, y - pos.y) <= 22) {
        return { kind: 'bot', bot };
      }
    }

    // 3. Rooms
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
        label: label || '협업',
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
