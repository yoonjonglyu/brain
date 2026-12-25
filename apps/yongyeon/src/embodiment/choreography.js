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
