// apps/yongyeon/src/kernel/rules/helpers.js
// Shared secret sanitizer, deterministic math/lookup helpers, constants, and world invariants.

export const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{16,}/g,
  /AQ\.[0-9A-Za-z._-]{12,}/g,
  /sk-[0-9A-Za-z_-]{12,}/g,
  /nvapi-[0-9A-Za-z_-]{12,}/g,
  /gh[po]_[0-9A-Za-z]{16,}/g,
  /github_pat_[0-9A-Za-z_]{16,}/g,
  /xox[baprs]-[0-9A-Za-z-]{10,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /hf_[0-9A-Za-z]{16,}/g,
  /\d{8,12}:[A-Za-z0-9_-]{30,}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /Bearer\s+[0-9A-Za-z._-]{16,}/gi,
];

export function sanitizePublicText(text, maxLen = 240) {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim();
  for (const re of SECRET_PATTERNS) {
    s = s.replace(re, '[REDACTED]');
  }
  s = s.replace(/[A-Za-z]:\\[^\s]*\.env\b/gi, '[ENV_PATH]');
  s = s.replace(/\/[^\s]*\.env\b/gi, '[ENV_PATH]');
  if (s.length > maxLen) {
    s = `${s.slice(0, maxLen - 1)}…`;
  }
  return s;
}

export function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function round2(val) {
  return Math.round(val * 100) / 100;
}

export function getZone(state, zoneId) {
  return state.zones.find((z) => z.id === zoneId) || null;
}

export function getEntity(state, entityId) {
  return state.entities.find((e) => e.id === entityId) || null;
}

export function getObject(state, objectId) {
  return state.objects.find((o) => o.id === objectId) || null;
}

export function seededOffset(seed, seq, index, spread = 28) {
  const h = Math.sin((seed + seq * 131 + index * 977) * 0.137) * 10000;
  const frac = h - Math.floor(h);
  return Math.round((frac * 2 - 1) * spread);
}

export function computeZonePos(state, zone, entityId, seq) {
  const idx = state.entities.findIndex((e) => e.id === entityId);
  const dx = entityId === 'aria' ? 0 : seededOffset(state.seed, seq, idx + 1, Math.min(62, zone.layout.radius - 18));
  const dy = entityId === 'aria' ? -6 : seededOffset(state.seed + 7, seq, idx + 3, Math.min(44, zone.layout.radius - 20));
  return { x: zone.layout.x + dx, y: zone.layout.y + dy, z: 0 };
}

export function validateInvariants(state) {
  const violations = [];
  const zoneIds = new Set(state.zones.map((z) => z.id));

  if (state.atmosphere.pondClarity < 0 || state.atmosphere.pondClarity > 1) {
    violations.push('pondClarity out of [0,1]');
  }
  if (state.atmosphere.rippleIntensity < 0 || state.atmosphere.rippleIntensity > 1) {
    violations.push('rippleIntensity out of [0,1]');
  }

  for (const e of state.entities) {
    if (!zoneIds.has(e.zoneId)) {
      violations.push(`entity '${e.id}' references missing zone '${e.zoneId}'`);
    }
    if (e.kind === 'visitor' && e.zoneId !== 'courtyard') {
      violations.push(`visitor '${e.id}' violated courtyard boundary (zone='${e.zoneId}')`);
    }
    const en = e.state?.energy;
    if (typeof en === 'number' && (en < 0 || en > 100)) {
      violations.push(`entity '${e.id}' energy out of [0,100] (${en})`);
    }
  }

  for (const o of state.objects) {
    if (!zoneIds.has(o.zoneId)) {
      violations.push(`object '${o.id}' references missing zone '${o.zoneId}'`);
    }
  }

  return violations;
}

export const VISITOR_ALLOWED_VERBS = new Set(['inspect', 'sign', 'offer']);
export const VALID_WEATHERS = new Set(['clear', 'mist', 'rain', 'starlight', 'storm']);
export const VALID_EXPRESSIONS = new Set(['idle', 'working', 'observing', 'awaiting', 'sweating', 'success', 'resting']);
export const VALID_COLLAB_KINDS = new Set([
  'message',
  'help_requested',
  'task_proposed',
  'task_assigned',
  'artifact_shared',
  'result_reported',
  'acknowledge',
]);
export const VALID_BOT_PROVENANCES = new Set(['brain-session', 'brain-profile', 'brain-bot-role', 'external-peer', 'world-local']);
export const VALID_QUEST_STATUSES = new Set(['open', 'in_progress', 'review', 'done']);
export const VALID_QUEST_PRIORITIES = new Set(['low', 'normal', 'high']);
export const VALID_NOTE_COLORS = new Set(['jade', 'amber', 'ink', 'rose']);
