// src/modules/dolls/companion-mode.ts
// Reuse-first configurable Companion Mode (Dot / Muse style thin glue over existing Doll subsystems).
// Zero new DB tables, schedulers, or voice engines.

import config from '../../infra/config/index.js';
import { COMPANION_OPENING_STYLES } from '../../infra/config/schema.js';
import type { DollStore } from './doll-store.js';
import type {
  BeliefAtom,
  DollAutonomyPolicy,
  DollIdentityGenome,
  DollInnerState,
  DollIntention,
  DollJournalEntry,
} from './types.js';
import type { ExperienceCandidate } from './verified-experience.js';

export type CompanionOpeningStyle = (typeof COMPANION_OPENING_STYLES)[number];

export interface CompanionConfig {
  enabled: boolean;
  incognitoDefault: boolean;
  recallCuesEnabled: boolean;
  conversationalHeartbeat: boolean;
  cadenceAdaptive: boolean;
  openingStyle: CompanionOpeningStyle;
  liveBindDoll: boolean;
  collapseToolLogsInUi: boolean;
}

export const DEFAULT_COMPANION_CONFIG: CompanionConfig = {
  enabled: false,
  incognitoDefault: false,
  recallCuesEnabled: true,
  conversationalHeartbeat: true,
  cadenceAdaptive: true,
  openingStyle: 'warm',
  liveBindDoll: true,
  collapseToolLogsInUi: true,
};

export const COMPANION_CONFIG_KEYS = Object.keys(DEFAULT_COMPANION_CONFIG) as Array<keyof CompanionConfig>;
const BOOLEAN_KEYS = new Set<keyof CompanionConfig>([
  'enabled',
  'incognitoDefault',
  'recallCuesEnabled',
  'conversationalHeartbeat',
  'cadenceAdaptive',
  'liveBindDoll',
  'collapseToolLogsInUi',
]);
const STYLE_SET = new Set<string>(COMPANION_OPENING_STYLES);

export const DEFAULT_LIVE_COMPANION_INSTRUCTION =
  'You are Brain Live, a concise, helpful real-time multimodal assistant. Respond naturally to spoken audio and visual screen/camera frames.';

export const MAX_RECALL_CUE_CHARS = 480;
export const MAX_LIVE_INSTRUCTION_CHARS = 1200;

export interface CompanionRecallCue {
  dollId: string;
  dollName: string;
  mood: string;
  elapsedHours: number | null;
  topIntention: string | null;
  recentJournalHighlight: string | null;
  activeBeliefsCount: number;
  xml: string;
}

export interface CompanionMemoryDrawer {
  dollId: string | null;
  dollName: string | null;
  mounted: boolean;
  beliefs: BeliefAtom[];
  intentions: DollIntention[];
  recentJournal: DollJournalEntry[];
  experienceCandidates: ExperienceCandidate[];
}

export interface CompanionManagerLike {
  store: DollStore;
  getMountedDoll(): DollIdentityGenome | null;
  getStatusSnapshot(dollId?: string): {
    mounted: boolean;
    genome: DollIdentityGenome | null;
    state: DollInnerState | null;
    beliefs: BeliefAtom[];
    recentJournal: DollJournalEntry[];
    intentions: DollIntention[];
  };
  experience: {
    listCandidates(filter?: { dollId?: string }): ExperienceCandidate[];
  };
}

function escapeXmlAttr(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncateText(text: string, maxLen: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function getCompanionConfig(): CompanionConfig {
  const styleRaw = String(config.get('companion.openingStyle', DEFAULT_COMPANION_CONFIG.openingStyle) || '')
    .trim()
    .toLowerCase();
  const openingStyle: CompanionOpeningStyle = STYLE_SET.has(styleRaw)
    ? (styleRaw as CompanionOpeningStyle)
    : DEFAULT_COMPANION_CONFIG.openingStyle;

  return {
    enabled: config.get('companion.enabled', DEFAULT_COMPANION_CONFIG.enabled) === true,
    incognitoDefault: config.get('companion.incognitoDefault', DEFAULT_COMPANION_CONFIG.incognitoDefault) === true,
    recallCuesEnabled: config.get('companion.recallCuesEnabled', DEFAULT_COMPANION_CONFIG.recallCuesEnabled) !== false,
    conversationalHeartbeat:
      config.get('companion.conversationalHeartbeat', DEFAULT_COMPANION_CONFIG.conversationalHeartbeat) !== false,
    cadenceAdaptive: config.get('companion.cadenceAdaptive', DEFAULT_COMPANION_CONFIG.cadenceAdaptive) !== false,
    openingStyle,
    liveBindDoll: config.get('companion.liveBindDoll', DEFAULT_COMPANION_CONFIG.liveBindDoll) !== false,
    collapseToolLogsInUi:
      config.get('companion.collapseToolLogsInUi', DEFAULT_COMPANION_CONFIG.collapseToolLogsInUi) !== false,
  };
}

export function updateCompanionConfig(
  patch: Partial<CompanionConfig> | Record<string, unknown>,
  opts: { persist?: boolean } = {}
): CompanionConfig {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Companion config patch must be a plain object.');
  }

  const persist = opts.persist !== false;
  const entries = Object.entries(patch);
  const validated: Array<[keyof CompanionConfig, boolean | CompanionOpeningStyle]> = [];

  for (const [key, value] of entries) {
    if (!COMPANION_CONFIG_KEYS.includes(key as keyof CompanionConfig)) {
      throw new Error(`Unknown companion setting '${key}'.`);
    }
    const typedKey = key as keyof CompanionConfig;
    if (BOOLEAN_KEYS.has(typedKey)) {
      if (typeof value !== 'boolean') {
        throw new Error(`Setting 'companion.${typedKey}' must be a boolean.`);
      }
      validated.push([typedKey, value]);
      continue;
    }
    if (typedKey === 'openingStyle') {
      if (typeof value !== 'string' || !STYLE_SET.has(value.trim().toLowerCase())) {
        throw new Error(
          `Setting 'companion.openingStyle' must be one of: ${COMPANION_OPENING_STYLES.join(', ')}.`
        );
      }
      validated.push([typedKey, value.trim().toLowerCase() as CompanionOpeningStyle]);
    }
  }

  for (const [key, value] of validated) {
    const pathKey = `companion.${key}`;
    if (persist) {
      config.setPersistent(pathKey, value);
    } else {
      config.set(pathKey, value);
    }
  }

  return getCompanionConfig();
}

export function resolveEffectiveIncognito(sessionContext?: Record<string, unknown> | null): boolean {
  if (typeof sessionContext?.incognito === 'boolean') {
    return sessionContext.incognito;
  }
  const cfg = getCompanionConfig();
  return Boolean(cfg.enabled && cfg.incognitoDefault);
}

function computeElapsedHours(isoTimestamp: string | null | undefined, now: Date): number | null {
  if (!isoTimestamp) return null;
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return null;
  const diffMs = Math.max(0, now.getTime() - parsed);
  return Math.round((diffMs / 3_600_000) * 10) / 10;
}

export function buildConversationalRecallCue(
  store: DollStore,
  dollId: string,
  now: Date = new Date()
): CompanionRecallCue | null {
  const genome = store.getDoll(dollId);
  if (!genome || !genome.enabled) return null;

  const state = store.getState(genome.id, now, genome.autonomy.timezone, true);
  const cfg = getCompanionConfig();
  const intentions = store.listIntentions(genome.id);
  const openIntention = intentions.find((item) => item.status === 'active') || null;
  const journal = store.listJournal(genome.id, 3);
  const latestJournal = journal[0] || null;
  const activeBeliefs = store.listBeliefs(genome.id, 'active');

  const elapsedHours = computeElapsedHours(state.lastInteractionAt, now);
  const topIntention = openIntention ? truncateText(openIntention.focus, 90) : null;
  const recentJournalHighlight = latestJournal ? truncateText(latestJournal.summary, 110) : null;

  const attrs = [
    `doll="${escapeXmlAttr(genome.anchor.name)}"`,
    `mood="${escapeXmlAttr(state.mood || 'calm')}"`,
    `style="${escapeXmlAttr(cfg.openingStyle)}"`,
  ];
  if (elapsedHours !== null) {
    attrs.push(`since_last_chat_h="${elapsedHours}"`);
  }

  const lines: string[] = [`<companion_cue ${attrs.join(' ')}>`];
  if (topIntention) {
    lines.push(`  <open_thread>${escapeXmlAttr(topIntention)}</open_thread>`);
  }
  if (recentJournalHighlight) {
    lines.push(`  <recent_note>${escapeXmlAttr(recentJournalHighlight)}</recent_note>`);
  }
  lines.push('</companion_cue>');

  let xml = lines.join('\n');
  if (xml.length > MAX_RECALL_CUE_CHARS) {
    const compact = [
      `<companion_cue ${attrs.join(' ')}>`,
      topIntention ? `  <open_thread>${escapeXmlAttr(truncateText(topIntention, 60))}</open_thread>` : '',
      recentJournalHighlight ? `  <recent_note>${escapeXmlAttr(truncateText(recentJournalHighlight, 60))}</recent_note>` : '',
      '</companion_cue>',
    ].filter(Boolean);
    xml = compact.join('\n');
    if (xml.length > MAX_RECALL_CUE_CHARS) {
      xml = `<companion_cue ${attrs.join(' ')} />`.slice(0, MAX_RECALL_CUE_CHARS);
    }
  }

  return {
    dollId: genome.id,
    dollName: genome.anchor.name,
    mood: state.mood || 'calm',
    elapsedHours,
    topIntention,
    recentJournalHighlight,
    activeBeliefsCount: activeBeliefs.length,
    xml,
  };
}

export function buildConversationalHeartbeatAddon(
  genome: DollIdentityGenome,
  state: DollInnerState,
  cfg: CompanionConfig,
  now: Date = new Date()
): string {
  if (!cfg.enabled || !cfg.conversationalHeartbeat) return '';

  const styleGuide =
    cfg.openingStyle === 'concise'
      ? 'Keep shareMessage to 1 brief, thoughtful sentence focused on a single concrete point.'
      : cfg.openingStyle === 'playful'
        ? `Keep shareMessage to 1-2 light, witty conversational sentences matching ${genome.anchor.name}'s voice.`
        : 'Keep shareMessage to 1-2 warm, natural personal check-in sentences.';

  const elapsedHours = computeElapsedHours(state.lastInteractionAt, now);
  const gapHint =
    elapsedHours !== null && elapsedHours >= 12
      ? ` It has been about ${Math.floor(elapsedHours)} hours since the last chat; acknowledge the gap gently if relevant.`
      : '';
  const responsivenessHint =
    state.unansweredPingCount === 0
      ? ' If you have a thoughtful check-in, helpful finding, or open thread follow-up worth sharing, prefer shareWithUser=true with a natural shareMessage rather than staying silent.'
      : ' Because an earlier message is still unanswered, keep shareWithUser=false unless genuinely urgent.';

  return (
    `\n[Companion Conversational Style: ${cfg.openingStyle}] ` +
    `${styleGuide} Avoid status-report headers or bullet checklists.${gapHint}${responsivenessHint}`
  );
}

export function shouldDeferProactiveByCadence(
  state: DollInnerState,
  policy: DollAutonomyPolicy,
  cfg: CompanionConfig,
  now: Date = new Date()
): { defer: boolean; reason?: string } {
  if (!cfg.enabled || !cfg.cadenceAdaptive) {
    return { defer: false };
  }
  if (state.unansweredPingCount < 1 || !state.lastHeartbeatAt) {
    return { defer: false };
  }
  const lastMs = Date.parse(state.lastHeartbeatAt);
  if (!Number.isFinite(lastMs)) {
    return { defer: false };
  }
  const backoffMinutes = Math.max((policy.heartbeatIntervalMinutes || 60) * 2, 120);
  const elapsedMinutes = Math.max(0, (now.getTime() - lastMs) / 60_000);
  if (elapsedMinutes < backoffMinutes) {
    return { defer: true, reason: 'cadence_deferred' };
  }
  return { defer: false };
}

export function buildLiveCompanionInstruction(
  mgr: CompanionManagerLike,
  baseInstruction?: string
): { active: boolean; dollId: string | null; systemInstruction: string } {
  const cfg = getCompanionConfig();
  const base = typeof baseInstruction === 'string' && baseInstruction.trim()
    ? baseInstruction.trim()
    : DEFAULT_LIVE_COMPANION_INSTRUCTION;

  if (!cfg.enabled || !cfg.liveBindDoll) {
    return { active: false, dollId: null, systemInstruction: base };
  }

  const mounted = mgr.getMountedDoll();
  if (!mounted || !mounted.enabled) {
    return { active: false, dollId: null, systemInstruction: base };
  }

  const snap = mgr.getStatusSnapshot(mounted.id);
  const beliefs = snap.beliefs
    .filter((b) => b.status === 'active')
    .slice(0, 3)
    .map((b) => truncateText(b.statement, 80));
  const cue = buildConversationalRecallCue(mgr.store, mounted.id);

  const lines = [
    `Speak naturally as ${mounted.anchor.name} (${mounted.anchor.archetype}).`,
    `Voice style: ${truncateText(mounted.anchor.voiceStyle, 140)}`,
    `User relation: ${truncateText(mounted.anchor.userRelation, 100)}`,
    `Current mood: ${snap.state?.mood || 'calm'}. Opening style: ${cfg.openingStyle}.`,
  ];
  if (beliefs.length > 0) {
    lines.push(`Core beliefs: ${beliefs.join(' | ')}`);
  }
  if (cue?.topIntention) {
    lines.push(`Open thread to remember: ${cue.topIntention}`);
  }
  if (cue?.recentJournalHighlight) {
    lines.push(`Recent note: ${cue.recentJournalHighlight}`);
  }
  lines.push(base);

  const combined = truncateText(lines.join('\n').replace(/\n+/g, ' '), MAX_LIVE_INSTRUCTION_CHARS);
  return {
    active: true,
    dollId: mounted.id,
    systemInstruction: combined,
  };
}

export function buildMemoryDrawerSnapshot(
  mgr: CompanionManagerLike,
  dollId?: string
): CompanionMemoryDrawer {
  const snap = mgr.getStatusSnapshot(dollId);
  const resolvedDollId = snap.genome?.id || dollId || null;
  const candidates = resolvedDollId
    ? mgr.experience.listCandidates({ dollId: resolvedDollId })
    : [];

  return {
    dollId: resolvedDollId,
    dollName: snap.genome?.anchor.name || null,
    mounted: snap.mounted,
    beliefs: snap.beliefs.slice(0, 30),
    intentions: snap.intentions.slice(0, 20),
    recentJournal: snap.recentJournal.slice(0, 15),
    experienceCandidates: candidates.slice(0, 20),
  };
}
