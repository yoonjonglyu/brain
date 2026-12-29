// apps/yongyeon/src/kernel/rules.js
// Pure deterministic transition dispatcher, re-exporting shared rule helpers and domain action handlers.

import { computeLightingFromIso } from './seed.js';
import {
  sanitizePublicText,
  validateInvariants,
} from './rules/helpers.js';
import { WORLD_ACTION_HANDLERS } from './rules/world-actions.js';
import { ENTITIES_CARDS_ACTION_HANDLERS } from './rules/entities-cards-actions.js';
import { HIDEOUT_COLLAB_ACTION_HANDLERS } from './rules/hideout-collab-actions.js';
import { PLAY_GAMES_ACTION_HANDLERS } from '../domains/play/world/orb-hunt-actions.js';
import { WORK_QUEST_ACTION_HANDLERS } from '../domains/work/tasks/quest-actions.js';

export {
  SECRET_PATTERNS,
  sanitizePublicText,
  clamp,
  round2,
  getZone,
  getEntity,
  getObject,
  validateInvariants,
  VALID_COLLAB_KINDS,
  VALID_BOT_PROVENANCES,
  VALID_QUEST_STATUSES,
  VALID_QUEST_PRIORITIES,
  VALID_NOTE_COLORS,
} from './rules/helpers.js';

const ACTION_HANDLERS = {
  ...WORLD_ACTION_HANDLERS,
  ...ENTITIES_CARDS_ACTION_HANDLERS,
  ...HIDEOUT_COLLAB_ACTION_HANDLERS,
  ...PLAY_GAMES_ACTION_HANDLERS,
  ...WORK_QUEST_ACTION_HANDLERS,
};

export function transition(state, action, ctx = {}) {
  const next = structuredClone(state);
  const nowIso = ctx.nowIso || action?.nowIso || new Date().toISOString();
  const nextSeq = (next.clock?.tickSeq || 0) + 1;
  next.clock = {
    ...next.clock,
    tickSeq: nextSeq,
    nowIso,
  };
  next.atmosphere.lighting = next.atmosphere.lightingOverride && next.atmosphere.lightingOverride !== 'auto'
    ? next.atmosphere.lightingOverride
    : computeLightingFromIso(nowIso);

  const events = [];
  const effects = [];
  const violations = [];
  const actorId = action?.actorId || 'aria';
  const emit = (type, summary, payload = {}) => {
    events.push({
      seq: nextSeq,
      ts: nowIso,
      actorId,
      actionType: type,
      summary: sanitizePublicText(summary, 200),
      payload,
    });
    effects.push(sanitizePublicText(summary, 160));
  };

  const handler = Object.prototype.hasOwnProperty.call(ACTION_HANDLERS, action?.type)
    ? ACTION_HANDLERS[action.type]
    : null;
  if (handler) {
    handler({ next, action, actorId, nowIso, nextSeq, violations, emit });
  } else {
    violations.push(`Unsupported action type '${String(action?.type || '')}'`);
  }

  const invViolations = validateInvariants(next);
  violations.push(...invViolations);

  if (violations.length > 0) {
    return {
      ok: false,
      nextState: state,
      events: [],
      delta: { changed: false, effects: [] },
      violations,
    };
  }

  const delta = {
    changed: true,
    tickSeq: nextSeq,
    lighting: next.atmosphere.lighting,
    weather: next.atmosphere.weather,
    pondClarity: next.atmosphere.pondClarity,
    rippleIntensity: next.atmosphere.rippleIntensity,
    effects,
  };

  return { ok: true, nextState: next, events, delta, violations: [] };
}
