// apps/yongyeon/src/bridge/doll-normalizer.js
// Sanitization and normalization helpers for DOLL profiles, energy values, and sticker asset paths.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizePublicText } from '../kernel/rules.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const VALID_STICKERS = new Set(['idle', 'working', 'observing', 'awaiting', 'sweating', 'success', 'resting']);

export function resolveAriaStickerPath(stateName) {
  const clean = VALID_STICKERS.has(stateName) ? stateName : 'idle';
  const repoRoot = path.resolve(MODULE_DIR, '..', '..', '..', '..');
  const candidates = [
    path.join(repoRoot, 'harness', 'brain', 'assets', 'dolls', 'stickers', `${clean}.png`),
    path.join(repoRoot, 'harness', 'brain', 'src', 'server', 'web', 'stickers', `${clean}.png`),
    // Bundled inside ryuis-brain dist/bundled-apps/yongyeon/src/bridge/
    path.resolve(MODULE_DIR, '..', '..', '..', '..', '..', 'assets', 'dolls', 'stickers', `${clean}.png`),
    path.resolve(MODULE_DIR, '..', '..', '..', '..', '..', 'dist', 'src', 'server', 'web', 'stickers', `${clean}.png`),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Normalize DOLL energy across live dolls.db (0..1 float, e.g. 0.95 -> 95) and API/UI (0..100).
 */
export function normalizeDollEnergy(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 80;
  if (raw >= 0 && raw <= 1) return Math.round(raw * 100);
  return Math.max(0, Math.min(100, Math.round(raw)));
}

function normalizeUnitPercent(raw, fallback = 50) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  if (raw >= 0 && raw <= 1) return Math.round(raw * 100);
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * Produce a strictly sanitized, uniform dollProfile from either live /v1/dolls/status
 * or read-only dolls.db mirror snapshots. Never exposes secrets, tokens, or local paths.
 */
export function normalizeDollSnapshot(dollStatus) {
  if (!dollStatus || (!dollStatus.state && !dollStatus.genome)) return null;
  const genome = dollStatus.genome || null;
  const st = dollStatus.state || {};
  const anchor = genome?.anchor || {};
  const traits = genome?.traits && typeof genome.traits === 'object' ? genome.traits : null;
  const rawDrives = genome?.drives && typeof genome.drives === 'object' ? genome.drives : null;
  const autonomy = genome?.autonomy && typeof genome.autonomy === 'object' ? genome.autonomy : null;

  const drives = rawDrives
    ? Object.entries(rawDrives).map(([id, cfg]) => ({
        id: sanitizePublicText(id, 24),
        enabled: cfg?.enabled !== false,
        weight: typeof cfg?.weight === 'number' && Number.isFinite(cfg.weight) ? Number(cfg.weight.toFixed(2)) : 0.5,
        cooldownMinutes: typeof cfg?.cooldownMinutes === 'number' ? cfg.cooldownMinutes : null,
        lastTriggeredAt: cfg?.lastTriggeredAt || null,
      }))
    : [];

  const beliefs = Array.isArray(dollStatus.beliefs)
    ? dollStatus.beliefs.slice(0, 8).map((b) => ({
        id: sanitizePublicText(String(b.id || ''), 48),
        category: sanitizePublicText(String(b.category || 'value'), 24),
        statement: sanitizePublicText(String(b.statement || ''), 180),
        confidence: typeof b.confidence === 'number' && Number.isFinite(b.confidence) ? Number(b.confidence.toFixed(2)) : 0.5,
        evidenceCount: typeof b.evidenceCount === 'number' ? b.evidenceCount : (typeof b.evidence_count === 'number' ? b.evidence_count : 1),
        origin: sanitizePublicText(String(b.origin || 'seed'), 16),
        status: sanitizePublicText(String(b.status || 'active'), 24),
      }))
    : [];

  const intentions = Array.isArray(dollStatus.intentions)
    ? dollStatus.intentions.slice(0, 8).map((i) => ({
        id: sanitizePublicText(String(i.id || ''), 64),
        driveId: sanitizePublicText(String(i.driveId || i.drive_id || 'curiosity'), 24),
        status: sanitizePublicText(String(i.status || 'active'), 24),
        focus: sanitizePublicText(String(i.focus || ''), 140),
        checkpoint: sanitizePublicText(String(i.checkpoint || ''), 200),
        nextAction: sanitizePublicText(String(i.nextAction || ''), 140),
        lastAttemptSummary: sanitizePublicText(String(i.lastAttemptSummary || ''), 140),
        attempts: typeof i.attempts === 'number' ? i.attempts : 0,
        updatedAt: i.updatedAt || i.updated_at || null,
      }))
    : [];

  const recentJournal = Array.isArray(dollStatus.recentJournal)
    ? dollStatus.recentJournal.slice(0, 8).map((j) => ({
        id: sanitizePublicText(String(j.id || ''), 64),
        driveId: sanitizePublicText(String(j.driveId || j.drive_id || ''), 24),
        kind: sanitizePublicText(String(j.kind || 'reflection'), 24),
        summary: sanitizePublicText(String(j.summary || ''), 220),
        sharedWithUser: Boolean(j.sharedWithUser ?? j.shared_with_user),
        createdAt: j.createdAt || j.created_at || null,
      }))
    : [];

  const energy = normalizeDollEnergy(st.energy);
  const curiosity = normalizeUnitPercent(st.curiosityLevel ?? st.curiosity_level, 50);
  const attachment = normalizeUnitPercent(st.attachment, 50);

  return {
    id: sanitizePublicText(String(genome?.id || st.dollId || st.doll_id || 'aria'), 32),
    version: typeof genome?.version === 'number' ? genome.version : 1,
    mounted: dollStatus.mounted !== false && genome?.enabled !== false,
    name: sanitizePublicText(String(anchor.name || 'Aria'), 40),
    archetype: sanitizePublicText(String(anchor.archetype || 'Azure Dragon guardian spirit'), 120),
    userRelation: sanitizePublicText(String(anchor.userRelation || 'companion'), 80),
    traits: traits
      ? Object.fromEntries(
          Object.entries(traits)
            .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
            .map(([k, v]) => [sanitizePublicText(k, 24), Number(v.toFixed(2))])
        )
      : null,
    drives,
    state: {
      activity: sanitizePublicText(String(st.activity || 'observing'), 32),
      mood: sanitizePublicText(String(st.mood || '평온함'), 40),
      energy,
      curiosity,
      attachment,
      currentFocus: st.currentFocus || st.current_focus
        ? sanitizePublicText(String(st.currentFocus || st.current_focus), 140)
        : null,
      unansweredPingCount: Number(st.unansweredPingCount ?? st.unanswered_ping_count ?? 0),
      dailyRunsUsed: Number(st.dailyRunsUsed ?? st.daily_runs_used ?? 0),
      dailyTokensUsed: Number(st.dailyTokensUsed ?? st.daily_tokens_used ?? 0),
      lastHeartbeatAt: st.lastHeartbeatAt || st.last_heartbeat_at || null,
      lastInteractionAt: st.lastInteractionAt || st.last_interaction_at || null,
    },
    autonomy: {
      maxDailyAutonomousRuns: typeof autonomy?.maxDailyAutonomousRuns === 'number' ? autonomy.maxDailyAutonomousRuns : null,
      dailyTokenBudget: typeof autonomy?.dailyTokenBudget === 'number' ? autonomy.dailyTokenBudget : null,
      heartbeatIntervalMinutes: typeof autonomy?.heartbeatIntervalMinutes === 'number' ? autonomy.heartbeatIntervalMinutes : null,
    },
    beliefs,
    intentions,
    recentJournal,
  };
}
