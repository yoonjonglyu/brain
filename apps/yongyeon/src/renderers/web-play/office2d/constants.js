// apps/yongyeon/src/renderers/web-play/office2d/constants.js
// Layout constants, palette metadata, and pure geometry/text helpers for the 2D Company Office renderer.

export const LOGICAL_W = 1000;
export const LOGICAL_H = 640;

export const ROOM_META = {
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

export const ROLE_ICON = {
  builder: '⚒',
  researcher: '📜',
  architect: '🧭',
  visitor: '🎐',
  companion: '🐉',
};

export const STATUS_STYLE = {
  working: { color: '#10b981', label: '작업중' },
  collaborating: { color: '#f59e0b', label: '협업중' },
  waiting: { color: '#fb923c', label: '대기' },
  idle: { color: '#94a3b8', label: '휴식' },
};

export const COLLAB_KIND_LABEL = {
  chat: '대화',
  huddle: '모임',
  delegate: '할당',
  share: '공유',
  report: '보고',
  emote: '이모트',
};

export function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function truncateText(text, maxLen) {
  if (!text) return '';
  const str = String(text).replace(/\s+/g, ' ').trim();
  return str.length > maxLen ? `${str.slice(0, maxLen - 1)}…` : str;
}

export function provenanceTag(prov) {
  if (prov === 'brain-session') return { text: 'LIVE', bg: '#059669' };
  if (prov === 'brain-profile') return { text: 'BRAIN', bg: '#2563eb' };
  if (prov === 'external-peer') return { text: 'PEER', bg: '#d97706' };
  return { text: 'LOCAL', bg: '#64748b' };
}

export function getRoomRect(zone) {
  const meta = ROOM_META[zone?.id];
  if (meta?.rect) return meta.rect;
  const cx = zone?.layout?.x ?? 500;
  const cy = zone?.layout?.y ?? 315;
  const r = zone?.layout?.radius ?? 76;
  return { x: cx - r * 1.4, y: cy - r * 1.1, w: r * 2.8, h: r * 2.2 };
}

export function clampToRoom(x, y, zone) {
  const rect = getRoomRect(zone);
  const padX = 34;
  const padTop = 54;
  const padBottom = 30;
  return {
    x: Math.max(rect.x + padX, Math.min(rect.x + rect.w - padX, x)),
    y: Math.max(rect.y + padTop, Math.min(rect.y + rect.h - padBottom, y)),
  };
}
