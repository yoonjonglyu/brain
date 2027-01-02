// apps/yongyeon/src/renderers/web-play/office2d/constants.js
// Layout constants, palette metadata, and pure geometry/text helpers for the 2D Company Office renderer.

import { t } from '../i18n.js';

export const LOGICAL_W = 1000;
export const LOGICAL_H = 640;

export const ROOM_META = {
  nest: {
    nameKey: 'office.room.nest',
    enTag: 'REST LOUNGE',
    rect: { x: 38, y: 94, w: 288, h: 192 },
    badge: 'PRIVATE',
    accentLight: '#2b6cb0',
    accentNight: '#63b3ed',
  },
  archive: {
    nameKey: 'office.room.archive',
    enTag: 'RESEARCH ARCHIVE',
    rect: { x: 674, y: 94, w: 288, h: 192 },
    badge: 'PRIVATE',
    accentLight: '#5b46a6',
    accentNight: '#b794f4',
  },
  pond: {
    nameKey: 'office.room.pond',
    enTag: 'STANDUP ATRIUM',
    rect: { x: 356, y: 112, w: 288, h: 286 },
    badge: 'COMMONS',
    accentLight: '#0f6b64',
    accentNight: '#4fd1c5',
  },
  craft: {
    nameKey: 'office.room.craft',
    enTag: 'DEV STUDIO',
    rect: { x: 38, y: 334, w: 288, h: 214 },
    badge: 'PRIVATE',
    accentLight: '#b7791f',
    accentNight: '#f6ad55',
  },
  observatory: {
    nameKey: 'office.room.observatory',
    enTag: 'OPS & STRATEGY',
    rect: { x: 674, y: 334, w: 288, h: 214 },
    badge: 'PRIVATE',
    accentLight: '#2c7a7b',
    accentNight: '#81e6d9',
  },
  courtyard: {
    nameKey: 'office.room.courtyard',
    enTag: 'GUEST RECEPTION',
    rect: { x: 368, y: 422, w: 264, h: 126 },
    badge: 'PUBLIC',
    badgeKey: 'office.badge.courtyard',
    accentLight: '#2f855a',
    accentNight: '#68d391',
  },
};

export const ROLE_ICON = {
  builder: '⚒',
  researcher: '📜',
  architect: '🧭',
  operator: '🛡️',
  visitor: '🎐',
  companion: '🐉',
};

export const STATUS_STYLE = {
  working: { color: '#10b981', labelKey: 'office.status.working' },
  collaborating: { color: '#f59e0b', labelKey: 'office.status.collaborating' },
  waiting: { color: '#fb923c', labelKey: 'office.status.waiting' },
  paused: { color: '#eab308', labelKey: 'office.status.paused' },
  offline: { color: '#64748b', labelKey: 'office.status.offline' },
  idle: { color: '#94a3b8', labelKey: 'office.status.idle' },
};

export function getStatusLabel(statusKey) {
  const entry = STATUS_STYLE[statusKey] || STATUS_STYLE.idle;
  return t(entry.labelKey);
}

const COLLAB_KIND_KEYS = {
  chat: 'office.collabKind.chat',
  huddle: 'office.collabKind.huddle',
  delegate: 'office.collabKind.delegate',
  share: 'office.collabKind.share',
  report: 'office.collabKind.report',
  emote: 'office.collabKind.emote',
};

export function getCollabKindLabel(kind) {
  const key = COLLAB_KIND_KEYS[kind];
  return key ? t(key) : (kind || t('office.hud.collabDefault'));
}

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
  if (prov === 'brain-bot-role') return { text: 'BOT', bg: '#7c3aed' };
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
