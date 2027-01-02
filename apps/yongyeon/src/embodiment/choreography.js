// apps/yongyeon/src/embodiment/choreography.js
// Pure-ESM structured embodied choreography parser for Yongyeon Aria (<aria_act ... />).
// Allows Brain LLM responses in Yongyeon-only chat sessions to drive multi-step zone movement,
// object interactions, emotes, VRM motion clips, and expressions without leaking tags to the user.

export const VALID_ZONES = new Set(['pond', 'nest', 'archive', 'craft', 'observatory', 'courtyard']);
export const VALID_OBJECTS = new Set([
  'pond_lotus',
  'pond_mirror',
  'nest_cushion',
  'archive_scrolls',
  'craft_workbench',
  'obs_cron_bell',
  'courtyard_tea',
]);
export const VALID_VERBS = new Set(['tend', 'rest', 'craft', 'ring', 'inspect', 'tidy']);
export const VALID_EMOTES = new Set(['wave', 'focus', 'tea', 'rest', 'celebrate', 'sparkle', 'observe']);
export const VALID_MOTIONS = new Set([
  'idle_breathe_sway',
  'idle_orb_communion',
  'idle_sanctuary_look',
  'emote_greeting_bow',
  'emote_tea_ceremony',
  'emote_celebrate_twirl',
]);
export const VALID_EXPRESSIONS = new Set([
  'idle',
  'working',
  'observing',
  'awaiting',
  'sweating',
  'success',
  'resting',
]);

export const EMOTE_TO_MOTION_CLIP = {
  wave: 'emote_greeting_bow',
  tea: 'emote_tea_ceremony',
  celebrate: 'emote_celebrate_twirl',
  sparkle: 'emote_celebrate_twirl',
  observe: 'idle_sanctuary_look',
  focus: 'idle_orb_communion',
  rest: 'idle_breathe_sway',
};

export const SANCTUARY_ACTION_GUIDE =
  '[용연 연출] 원하면 답변 끝에 <aria_act zone="pond|nest|archive|craft|observatory|courtyard" ' +
  'object="pond_lotus|pond_mirror|nest_cushion|archive_scrolls|craft_workbench|obs_cron_bell|courtyard_tea" ' +
  'verb="tend|rest|craft|ring|inspect|tidy" emote="wave|focus|tea|rest|celebrate|sparkle|observe" ' +
  'motion="idle_breathe_sway|idle_orb_communion|idle_sanctuary_look|emote_greeting_bow|emote_tea_ceremony|emote_celebrate_twirl" ' +
  'expr="idle|working|observing|awaiting|sweating|success|resting" /> 태그를 한 줄로 붙일 수 있어요(사용자에게는 숨겨집니다).';

const TAG_RE = /<aria_act\s+([^>]+?)\s*\/?>(?:<\/aria_act>)?/gi;
const ATTR_RE = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseAttrs(attrText) {
  const out = {};
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(attrText)) !== null) {
    const key = m[1].toLowerCase();
    const val = (m[2] ?? m[3] ?? '').trim();
    if (val) out[key] = val;
  }
  return out;
}

/**
 * Strips `<aria_act ... />` tags from an LLM reply and returns validated, bounded sanctuary actions.
 * Falls back cleanly to `fallbackInferFn(userMessage, cleanReply)` when no tag is present.
 */
export function parseAriaChoreography(rawReply, userMessage = '', fallbackInferFn = null) {
  const sourceText = String(rawReply ?? '');
  const matchedAttrs = [];
  let m;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(sourceText)) !== null) {
    matchedAttrs.push(parseAttrs(m[1]));
  }

  const cleanReply = sourceText.replace(TAG_RE, '').replace(/\n{3,}/g, '\n\n').trim();

  if (matchedAttrs.length === 0) {
    const fb = typeof fallbackInferFn === 'function' ? fallbackInferFn(userMessage, cleanReply) : null;
    const fbAction = fb?.suggestedAction || null;
    const fbEmote = fbAction?.type === 'emote' && VALID_EMOTES.has(fbAction.emote) ? fbAction.emote : null;
    const fbMotion =
      (fb?.motionClip && VALID_MOTIONS.has(fb.motionClip) ? fb.motionClip : null) ||
      (fbEmote ? EMOTE_TO_MOTION_CLIP[fbEmote] || null : null) ||
      (fbAction?.verb === 'craft' ? 'emote_celebrate_twirl' : fbAction?.verb === 'tend' ? 'idle_orb_communion' : null);
    return {
      cleanReply,
      hasTag: false,
      expression: fb?.expression && VALID_EXPRESSIONS.has(fb.expression) ? fb.expression : 'idle',
      motionClip: fbMotion,
      emote: fbEmote,
      zoneId: fbAction?.toZoneId && VALID_ZONES.has(fbAction.toZoneId) ? fbAction.toZoneId : null,
      actions: fbAction ? [fbAction] : [],
    };
  }

  const actions = [];
  let expression = null;
  let motionClip = null;
  let emote = null;
  let zoneId = null;

  for (const attrs of matchedAttrs) {
    if (actions.length >= 3) break;
    const z = attrs.zone?.toLowerCase();
    const obj = attrs.object?.toLowerCase();
    const verb = attrs.verb?.toLowerCase();
    const em = attrs.emote?.toLowerCase();
    const mo = attrs.motion?.toLowerCase();
    const ex = attrs.expr?.toLowerCase();

    if (ex && VALID_EXPRESSIONS.has(ex)) expression = ex;
    if (mo && VALID_MOTIONS.has(mo)) motionClip = mo;
    if (z && VALID_ZONES.has(z)) zoneId = z;

    if (obj && verb && VALID_OBJECTS.has(obj) && VALID_VERBS.has(verb)) {
      actions.push({
        type: 'interact',
        actorId: 'aria',
        objectId: obj,
        verb,
        autoMove: true,
        ...(attrs.title ? { title: attrs.title.slice(0, 48) } : {}),
      });
    } else if (z && VALID_ZONES.has(z)) {
      actions.push({
        type: 'move',
        actorId: 'aria',
        toZoneId: z,
        direct: true,
      });
    }

    if (em && VALID_EMOTES.has(em) && actions.length < 3) {
      emote = em;
      actions.push({ type: 'emote', actorId: 'aria', emote: em });
    }
  }

  if (!motionClip && emote) {
    motionClip = EMOTE_TO_MOTION_CLIP[emote] || null;
  }
  if (!expression) {
    expression =
      emote === 'celebrate' || emote === 'sparkle'
        ? 'success'
        : emote === 'rest'
        ? 'resting'
        : emote === 'focus'
        ? 'working'
        : emote === 'observe'
        ? 'observing'
        : 'idle';
  }

  return {
    cleanReply,
    hasTag: true,
    expression,
    motionClip,
    emote,
    zoneId,
    actions: actions.slice(0, 3),
  };
}

const DRIVE_TO_ZONE = {
  craft: 'craft',
  curiosity: 'archive',
  order: 'observatory',
  care: 'pond',
};

function sanitizeShortBubble(val, maxLen = 80) {
  if (val === null || val === undefined) return null;
  const s = String(val).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

/**
 * Deterministic zero-LLM choreography mapper for live Brain Doll/Bot events.
 * Maps doll_activity, bot_proactive, and agent_activity payloads into bounded zone moves,
 * expressions, motion clips, emotes, speech bubbles (suppressed when incognito), and collab beams.
 */
export function resolveDollEventChoreography(eventType, payload = {}) {
  const type = String(eventType || payload?.type || '').trim().toLowerCase();
  const isIncognito = payload?.incognito === true;
  const rawSummary = payload?.summary || payload?.message || '';
  const bubbleText = isIncognito ? null : sanitizeShortBubble(rawSummary, 80);

  if (type === 'doll_activity' || type === 'doll:activity') {
    const evName = String(payload?.event || payload?.kind || '').trim().toLowerCase();
    if (evName === 'heartbeat_failed') {
      return {
        targetZoneId: 'nest',
        expression: 'resting',
        motionClip: 'idle_breathe_sway',
        emote: 'rest',
        bubbleText: null,
        collabBeam: null,
        targetBotId: null,
      };
    }
    const driveZone = payload?.driveId ? (DRIVE_TO_ZONE[String(payload.driveId).toLowerCase()] || null) : null;
    if (evName === 'heartbeat_completed' || driveZone) {
      const shared = Boolean(payload?.sharedWithUser);
      return {
        targetZoneId: driveZone,
        expression: shared ? 'success' : 'observing',
        motionClip: shared ? 'emote_celebrate_twirl' : 'idle_sanctuary_look',
        emote: shared ? 'sparkle' : 'observe',
        bubbleText,
        collabBeam: null,
        targetBotId: null,
      };
    }
    return {
      targetZoneId: null,
      expression: 'observing',
      motionClip: 'idle_sanctuary_look',
      emote: null,
      bubbleText,
      collabBeam: null,
      targetBotId: null,
    };
  }

  if (type === 'bot_proactive' || type === 'bot:proactive') {
    const botId = String(payload?.botId || '').trim();
    const isOtherBot = Boolean(botId && botId !== 'aria');
    if (isOtherBot) {
      return {
        targetZoneId: null,
        expression: 'success',
        motionClip: 'emote_celebrate_twirl',
        emote: 'sparkle',
        bubbleText,
        collabBeam: { fromId: botId, toId: 'aria', kind: 'result_reported' },
        targetBotId: botId,
      };
    }
    return {
      targetZoneId: null,
      expression: 'idle',
      motionClip: 'emote_greeting_bow',
      emote: 'wave',
      bubbleText,
      collabBeam: null,
      targetBotId: null,
    };
  }

  if (type === 'agent_activity' || type === 'agent:activity') {
    const st = String(payload?.state || '').trim().toLowerCase();
    const botId = String(payload?.botId || '').trim();
    const targetBotId = botId && botId !== 'aria' ? botId : null;
    if (st === 'working') {
      return {
        targetZoneId: 'craft',
        expression: 'working',
        motionClip: 'idle_breathe_sway',
        emote: 'focus',
        bubbleText,
        collabBeam: null,
        targetBotId,
      };
    }
    if (st === 'success') {
      return {
        targetZoneId: null,
        expression: 'success',
        motionClip: 'emote_celebrate_twirl',
        emote: 'celebrate',
        bubbleText,
        collabBeam: null,
        targetBotId,
      };
    }
    if (st === 'awaiting') {
      return {
        targetZoneId: null,
        expression: 'awaiting',
        motionClip: 'idle_sanctuary_look',
        emote: 'observe',
        bubbleText,
        collabBeam: null,
        targetBotId,
      };
    }
  }

  if (type === 'turn_completed' && payload?.isSuccess) {
    return {
      targetZoneId: null,
      expression: 'success',
      motionClip: 'emote_celebrate_twirl',
      emote: 'sparkle',
      bubbleText,
      collabBeam: null,
      targetBotId: null,
    };
  }

  return {
    targetZoneId: null,
    expression: null,
    motionClip: null,
    emote: null,
    bubbleText: null,
    collabBeam: null,
    targetBotId: null,
  };
}
