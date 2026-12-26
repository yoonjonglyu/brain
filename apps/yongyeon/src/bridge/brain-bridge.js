// apps/yongyeon/src/bridge/brain-bridge.js
// Connects Yongyeon to Brain HTTP API (with deep read-only local SQLite mirror fallback & offline sanctuary replies).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { resolveBrainDataDir } from '../store/sqlite-store.js';
import { getEntity, getZone, sanitizePublicText } from '../kernel/rules.js';
import { projectBrainSnapshotToActions } from '../embodiment/mapper.js';
import { SANCTUARY_ACTION_GUIDE, parseAriaChoreography } from '../embodiment/choreography.js';
import {
  buildLiveStudioPrompt,
  buildLocalLiveReply,
  buildIdleMonologue,
  parseLiveStudioReply,
} from '../embodiment/live-studio.js';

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

function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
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

function resolveBrainHome() {
  return process.env.BRAIN_HOME && process.env.BRAIN_HOME.trim()
    ? path.resolve(process.env.BRAIN_HOME.trim())
    : path.join(os.homedir(), '.brain');
}

function readServerToken() {
  if (process.env.BRAIN_SERVER_TOKEN && process.env.BRAIN_SERVER_TOKEN.trim()) {
    return process.env.BRAIN_SERVER_TOKEN.trim();
  }
  try {
    const tokenPath = path.join(resolveBrainHome(), 'server.token');
    if (fs.existsSync(tokenPath)) {
      return fs.readFileSync(tokenPath, 'utf8').trim();
    }
  } catch {}
  return '';
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLocalSetupMetadata(dataDir = resolveBrainDataDir(), homeDir = resolveBrainHome()) {
  const meta = {
    gateway: null,
    models: null,
    dollsDbPresent: fs.existsSync(path.join(dataDir, 'dolls', 'dolls.db')),
    tasksDbPresent: fs.existsSync(path.join(dataDir, 'tasks', 'tasks.db')),
  };
  try {
    const hbPath = path.join(dataDir, 'gateway', 'heartbeat.json');
    if (fs.existsSync(hbPath)) {
      const hb = JSON.parse(fs.readFileSync(hbPath, 'utf8'));
      meta.gateway = {
        pid: typeof hb.pid === 'number' ? hb.pid : null,
        alive: typeof hb.pid === 'number' ? isPidAlive(hb.pid) : false,
        version: hb.buildStamp?.version || null,
        commit: hb.buildStamp?.commit || null,
        telegram: Boolean(hb.telegram),
        platforms: Array.isArray(hb.platforms) ? hb.platforms : [],
      };
    }
  } catch {}
  try {
    const modelsPath = path.join(homeDir, 'config', 'models.json');
    if (fs.existsSync(modelsPath)) {
      const m = JSON.parse(fs.readFileSync(modelsPath, 'utf8'));
      // Expose strictly non-secret model names only
      meta.models = {
        defaultModel: typeof m.default === 'string' ? m.default : null,
        stages: m.stages && typeof m.stages === 'object' ? {
          planner: m.stages.planner || null,
          worker: m.stages.worker || null,
          verifier: m.stages.verifier || null,
        } : null,
      };
    }
  } catch {}
  return meta;
}

export function readLocalBrainMirror(dataDir = resolveBrainDataDir()) {
  const result = { overview: { assistant: { crons: [], tasks: [] } }, dollStatus: null, foundAny: false };

  const dollsDbPath = path.join(dataDir, 'dolls', 'dolls.db');
  if (fs.existsSync(dollsDbPath)) {
    let db;
    try {
      db = new DatabaseSync(dollsDbPath, { readOnly: true });
      const tables = new Set(
        db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
      );

      let genome = null;
      if (tables.has('dolls')) {
        const dollRow = db.prepare('SELECT id, version, enabled, genome_json FROM dolls LIMIT 1').get();
        if (dollRow) {
          const parsed = safeJsonParse(dollRow.genome_json, {});
          genome = {
            ...parsed,
            id: dollRow.id || parsed?.id || 'aria',
            version: dollRow.version ?? parsed?.version ?? 1,
            enabled: dollRow.enabled !== 0,
          };
        }
      }

      const stateRow = tables.has('doll_state')
        ? db.prepare('SELECT * FROM doll_state LIMIT 1').get()
        : null;

      let intentions = [];
      if (tables.has('doll_intentions')) {
        try {
          const cols = new Set(db.prepare('PRAGMA table_info("doll_intentions")').all().map((c) => c.name));
          if (cols.has('intention_json')) {
            const rows = db
              .prepare('SELECT id, drive_id, status, intention_json, updated_at FROM doll_intentions ORDER BY updated_at DESC LIMIT 8')
              .all();
            intentions = rows.map((r) => {
              const p = safeJsonParse(r.intention_json, {}) || {};
              return {
                id: r.id,
                driveId: r.drive_id || p.driveId || 'curiosity',
                status: r.status || p.status || 'active',
                focus: p.focus || '',
                checkpoint: p.checkpoint || '',
                nextAction: p.nextAction || '',
                attempts: typeof p.attempts === 'number' ? p.attempts : 0,
                lastAttemptSummary: p.lastAttemptSummary || '',
                updatedAt: r.updated_at || p.updatedAt || null,
              };
            });
          } else {
            intentions = db
              .prepare("SELECT id, drive_id AS driveId, focus, status, checkpoint, next_action AS nextAction, updated_at AS updatedAt FROM doll_intentions WHERE status IN ('active','blocked') ORDER BY updated_at DESC LIMIT 8")
              .all();
          }
        } catch {}
      }

      let beliefs = [];
      if (tables.has('doll_beliefs')) {
        try {
          beliefs = db
            .prepare('SELECT id, category, statement, confidence, evidence_count AS evidenceCount, origin, status FROM doll_beliefs ORDER BY confidence DESC LIMIT 8')
            .all();
        } catch {}
      }

      let recentJournal = [];
      if (tables.has('doll_journal')) {
        try {
          recentJournal = db
            .prepare('SELECT id, drive_id AS driveId, kind, summary, shared_with_user AS sharedWithUser, created_at AS createdAt FROM doll_journal ORDER BY created_at DESC LIMIT 8')
            .all();
        } catch {}
      }

      if (stateRow || genome) {
        result.foundAny = true;
        result.dollStatus = {
          mounted: genome ? genome.enabled !== false : true,
          genome,
          state: stateRow
            ? {
                dollId: stateRow.doll_id || genome?.id || 'aria',
                activity: stateRow.activity || 'observing',
                mood: stateRow.mood || '평온함',
                energy: typeof stateRow.energy === 'number' ? stateRow.energy : 0.8,
                curiosityLevel: stateRow.curiosity_level ?? 0.5,
                attachment: stateRow.attachment ?? 50,
                currentFocus: stateRow.current_focus || null,
                unansweredPingCount: stateRow.unanswered_ping_count || 0,
                dailyRunsUsed: stateRow.daily_runs_used || 0,
                dailyTokensUsed: stateRow.daily_tokens_used || 0,
                lastHeartbeatAt: stateRow.last_heartbeat_at || null,
                lastInteractionAt: stateRow.last_interaction_at || null,
              }
            : null,
          beliefs,
          intentions,
          recentJournal,
        };
      }
    } catch {
      // Ignore schema differences or locked DB
    } finally {
      try { db?.close(); } catch {}
    }
  }

  const tasksDbPath = path.join(dataDir, 'tasks', 'tasks.db');
  if (fs.existsSync(tasksDbPath)) {
    let db;
    try {
      db = new DatabaseSync(tasksDbPath, { readOnly: true });
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
      if (tables.includes('cron_jobs')) {
        const crons = db.prepare('SELECT id, name, schedule, status FROM cron_jobs LIMIT 10').all();
        result.overview.assistant.crons = crons.filter((c) => c.status !== 'paused' && c.status !== 'deleted');
        result.foundAny = true;
      } else if (tables.includes('crons')) {
        const crons = db.prepare('SELECT * FROM crons LIMIT 10').all();
        result.overview.assistant.crons = crons.filter((c) => c.enabled !== 0 && c.status !== 'paused');
        result.foundAny = true;
      }
      if (tables.includes('tasks')) {
        const tasks = db.prepare('SELECT id, title, status FROM tasks LIMIT 10').all();
        result.overview.assistant.tasks = tasks;
        result.foundAny = true;
      }
    } catch {
      // Ignore read errors
    } finally {
      try { db?.close(); } catch {}
    }
  }

  return result;
}

export function inferSanctuaryAction(message = '', reply = '') {
  const text = `${String(message || '')} ${String(reply || '')}`.toLowerCase();
  if (/쉬어|휴식|잠깐\s*쉬|피곤|nest|둥지/.test(text)) {
    return {
      expression: 'resting',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'nest_cushion', verb: 'rest', autoMove: true },
    };
  }
  if (/유물|만들|제작|공방|craft|relic/.test(text)) {
    return {
      expression: 'success',
      suggestedAction: {
        type: 'interact',
        actorId: 'aria',
        objectId: 'craft_workbench',
        verb: 'craft',
        autoMove: true,
        title: '용연의 청옥 쪽지',
        note: String(message || '').slice(0, 60),
      },
    };
  }
  if (/연못|물빛|수면|청소|정화|돌봐|pond|lotus/.test(text)) {
    return {
      expression: 'observing',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'pond_lotus', verb: 'tend', autoMove: true },
    };
  }
  if (/종|크론|별|관측|bell|ring|시뮬/.test(text)) {
    return {
      expression: 'observing',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'obs_cron_bell', verb: 'ring', autoMove: true },
    };
  }
  if (/안녕|반가|인사|hi\b|hello\b/.test(text)) {
    return {
      expression: 'idle',
      suggestedAction: { type: 'emote', actorId: 'aria', emote: 'wave' },
    };
  }
  return { expression: 'idle', suggestedAction: null };
}

export class BrainBridgeClient {
  constructor({
    apiUrl = process.env.BRAIN_API_URL || 'http://127.0.0.1:3199',
    dataDir = resolveBrainDataDir(),
    token,
    enableLocalMirror = true,
    enableApi = true,
    interactCooldownMs = 10_000,
  } = {}) {
    this.apiUrl = apiUrl.replace(/\/+$/, '');
    this.dataDir = dataDir;
    this.enableApi = enableApi;
    this.token = enableApi ? (token ?? readServerToken()) : null;
    this.enableLocalMirror = enableLocalMirror;
    this.interactCooldownMs = interactCooldownMs;
    this._lastInteractAt = new Map();
    this.mode = 'standalone'; // 'brain-api' | 'local-db-mirror' | 'standalone'
    this.lastSyncedAt = null;
    this.lastError = null;
    this.lastDollProfile = null;
    this.lastOverview = null;
  }

  setLastOverview(overview) {
    if (overview && typeof overview === 'object') {
      this.lastOverview = overview;
    }
  }

  getLastOverview() {
    return this.lastOverview;
  }

  _headers() {
    const h = { 'Content-Type': 'application/json' };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  async _fetchJson(pathname, timeoutMs = 2500, options = {}) {
    const res = await fetch(`${this.apiUrl}${pathname}`, {
      ...options,
      headers: { ...this._headers(), ...(options.headers || {}) },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  async fetchSnapshot() {
    try {
      if (!this.enableApi) throw new Error('Brain API bridge disabled');
      const [overviewRes, dollRes] = await Promise.all([
        this._fetchJson('/v1/dashboard/overview'),
        this._fetchJson('/v1/dolls/status').catch(() => null),
      ]);
      this.mode = 'brain-api';
      this.lastSyncedAt = new Date().toISOString();
      this.lastError = null;
      this.lastOverview = overviewRes;
      this.lastDollProfile = normalizeDollSnapshot(dollRes);
      return {
        mode: this.mode,
        overview: overviewRes,
        dollStatus: dollRes,
        dollProfile: this.lastDollProfile,
      };
    } catch (err) {
      this.lastError = err?.message || 'Brain HTTP API unreachable';
    }

    if (this.enableLocalMirror) {
      const mirror = readLocalBrainMirror(this.dataDir);
      if (mirror.foundAny) {
        this.mode = 'local-db-mirror';
        this.lastSyncedAt = new Date().toISOString();
        this.lastOverview = mirror.overview;
        this.lastDollProfile = normalizeDollSnapshot(mirror.dollStatus);
        return {
          mode: this.mode,
          overview: mirror.overview,
          dollStatus: mirror.dollStatus,
          dollProfile: this.lastDollProfile,
        };
      }
    }

    this.mode = 'standalone';
    return { mode: this.mode, overview: null, dollStatus: null, dollProfile: null };
  }

  async syncIntoKernel(kernel) {
    const snap = await this.fetchSnapshot();
    if (snap.mode === 'standalone') {
      return { mode: snap.mode, applied: 0, lastError: this.lastError };
    }
    const actions = projectBrainSnapshotToActions(kernel.getState(), snap);
    let applied = 0;
    for (const act of actions) {
      const res = kernel.act(act);
      if (res.ok) applied++;
    }
    return { mode: snap.mode, applied, syncedAt: this.lastSyncedAt, dollProfile: this.lastDollProfile };
  }

  async triggerDollHeartbeat({ dryRun = false } = {}) {
    if (!this.enableApi || this.mode !== 'brain-api') {
      return { ok: false, mode: this.mode, reason: 'read-only-mirror' };
    }
    try {
      const data = await this._fetchJson('/v1/dolls/heartbeat', 25_000, {
        method: 'POST',
        body: JSON.stringify({ dryRun: Boolean(dryRun) }),
      });
      return { ok: true, mode: 'brain-api', result: data };
    } catch (err) {
      return { ok: false, mode: this.mode, reason: err?.message || 'heartbeat-failed' };
    }
  }

  async runDryRunSimulation(actions = [], baseState = {}) {
    const safeActions = Array.isArray(actions) ? actions.slice(0, 12) : [];
    if (this.enableApi && this.mode === 'brain-api') {
      try {
        const data = await this._fetchJson('/v1/world-model/dry-run', 4000, {
          method: 'POST',
          body: JSON.stringify({ actions: safeActions, baseState }),
        });
        return { ok: true, source: 'brain-api', ...data };
      } catch (err) {
        this.lastError = err?.message || 'dry-run-api-failed';
      }
    }
    // Honest zero-side-effect local fallback when Brain API is offline
    const violations = [];
    const riskHints = [];
    const stepTrace = [];
    let mutatingSteps = 0;
    let criticalSteps = 0;
    let filesTouched = 0;
    const hardlineRe = /\brm\s+-[rf]{1,2}\s+\/(?:\s|$)|\bmkfs\b|\bdd\s+if=|\bformat\s+[a-z]:/i;
    const sensitiveRe = /(?:^|[\\/])(?:\.env(?:\.[^\\/]+)?|\.git(?:[\\/]|$)|server\.token|id_rsa|credentials\.json)$/i;
    safeActions.forEach((act, idx) => {
      const kind = String(act?.kind || 'shell');
      const effects = [];
      let ok = true;
      if (kind === 'shell') {
        const cmd = String(act?.command || '');
        if (hardlineRe.test(cmd)) {
          ok = false;
          criticalSteps++;
          violations.push('hardline_blocked');
          riskHints.push(`hardline_blocked:${sanitizePublicText(cmd, 60)}`);
          effects.push('blocked_by_hardline');
        } else if (/\b(?:rm|del|rmdir|sudo|git\s+push|git\s+reset|curl|wget)\b/i.test(cmd)) {
          mutatingSteps++;
          criticalSteps++;
          riskHints.push('critical_shell_requires_hitl');
          effects.push('requires_hitl');
        } else {
          effects.push('read_only_safe');
        }
      } else if (kind === 'file_write') {
        const p = String(act?.path || '');
        mutatingSteps++;
        filesTouched++;
        if (sensitiveRe.test(p)) {
          criticalSteps++;
          riskHints.push(`sensitive_path_write:${sanitizePublicText(p, 60)}`);
          effects.push('sensitive_path_requires_hitl');
        } else {
          effects.push(`write:${sanitizePublicText(p, 60)}`);
        }
      } else if (kind === 'file_delete') {
        mutatingSteps++;
        criticalSteps++;
        riskHints.push('file_delete_requires_hitl');
        effects.push('delete_requires_hitl');
      } else if (kind === 'git_op') {
        const op = String(act?.op || '').toLowerCase();
        if (['push', 'reset', 'clean', 'rebase', 'force-push'].includes(op)) {
          mutatingSteps++;
          criticalSteps++;
          riskHints.push(`git_high_risk:${op}`);
          effects.push(`git_risky:${op}`);
        } else {
          effects.push(`git_${op || 'op'}`);
        }
      }
      stepTrace.push({ step: idx + 1, action: kind, ok, effects });
    });
    return {
      ok: true,
      source: 'local-fallback',
      worldModel: 'dry-run-local',
      valid: violations.length === 0,
      violations,
      predictedDeltas: { filesTouched, mutatingSteps, criticalSteps, estimatedTokens: safeActions.length * 120 },
      riskHints: Array.from(new Set(riskHints)),
      stepTrace,
    };
  }

  getDollProfile() {
    return this.lastDollProfile;
  }

  async reportSanctuaryInteraction({ event, sourceId, summary, metadata } = {}) {
    if (!this.enableApi || this.mode !== 'brain-api') {
      return { ok: false, skippedReason: 'bridge_not_live' };
    }
    const cleanEvent = String(event || '').trim();
    const cleanSourceId = String(sourceId || '').trim().slice(0, 120);
    if (!cleanEvent || !cleanSourceId) {
      return { ok: false, skippedReason: 'invalid_payload' };
    }
    const nowMs = Date.now();
    const prevMs = this._lastInteractAt.get(cleanEvent) || 0;
    if (this.interactCooldownMs > 0 && nowMs - prevMs < this.interactCooldownMs) {
      return { ok: false, skippedReason: 'cooldown' };
    }
    this._lastInteractAt.set(cleanEvent, nowMs);
    try {
      const payload = {
        event: cleanEvent,
        sourceId: cleanSourceId,
        ...(summary ? { summary: sanitizePublicText(summary, 220) } : {}),
        ...(metadata && typeof metadata === 'object' ? { metadata } : {}),
      };
      const result = await this._fetchJson('/v1/dolls/interact', 2000, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, skippedReason: err?.message || 'interact-failed' };
    }
  }

  async chatWithAria(message, { sessionId = 'yongyeon-sanctuary', worldObservation, worldState } = {}) {
    const cleanMsg = sanitizePublicText(message, 400);
    if (this.enableApi && (this.mode === 'brain-api' || !this.lastError)) {
      try {
        const prompt = `${worldObservation || ''}\n${SANCTUARY_ACTION_GUIDE}\n\n[용연 성역 대화]\n${cleanMsg}`.trim();
        const res = await fetch(`${this.apiUrl}/v1/sessions/${encodeURIComponent(sessionId)}/chat`, {
          method: 'POST',
          headers: this._headers(),
          body: JSON.stringify({ message: prompt, input: prompt }),
          redirect: 'error',
          signal: AbortSignal.timeout(45_000),
        });
        if (res.ok) {
          const data = await res.json();
          const rawReply = sanitizePublicText(data?.output || data?.response || data?.reply || '', 720);
          if (rawReply) {
            this.mode = 'brain-api';
            const parsed = parseAriaChoreography(rawReply, cleanMsg, inferSanctuaryAction);
            return {
              source: 'brain-api',
              reply: parsed.cleanReply || rawReply,
              expression: parsed.expression,
              suggestedAction: parsed.actions[0] || null,
              actions: parsed.actions,
              motionClip: parsed.motionClip,
              choreography: parsed,
            };
          }
        }
      } catch {
        // Fall through to grounded local sanctuary dialogue
      }
    }

    const local = buildLocalAriaReply(cleanMsg, worldState, this.lastDollProfile);
    const parsed = parseAriaChoreography(local.reply, cleanMsg, () => local);
    return {
      ...local,
      reply: parsed.cleanReply,
      motionClip: parsed.motionClip,
      actions: local.suggestedAction ? [local.suggestedAction] : [],
      choreography: parsed,
    };
  }

  async chatInLiveStudio(message, { sessionId = 'aria-live-studio-r1', studioState = {}, worldState = null, isIdleMonologue = false, signal } = {}) {
    if (isIdleMonologue) {
      return buildIdleMonologue({ studioState });
    }
    const cleanMsg = sanitizePublicText(message, 400);
    if (this.enableApi && (this.mode === 'brain-api' || !this.lastError)) {
      try {
        const prompt = buildLiveStudioPrompt(cleanMsg, studioState, worldState);
        const res = await fetch(`${this.apiUrl}/v1/sessions/${encodeURIComponent(sessionId)}/broadcast`, {
          method: 'POST',
          headers: this._headers(),
          body: JSON.stringify({ message: prompt, input: prompt }),
          redirect: 'error',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
        });
        if (res.ok) {
          const data = await res.json();
          const rawReply = sanitizePublicText(data?.output || data?.response || data?.reply || '', 900);
          if (rawReply) {
            this.mode = 'brain-api';
            const parsed = parseLiveStudioReply(rawReply, {
              mode: studioState?.mode || 'broadcast',
              message: cleanMsg,
            });
            return {
              source: 'brain-api',
              reply: parsed.cleanReply,
              emotion: parsed.emotion,
              expression: parsed.expression,
              motionClip: parsed.motionClip,
              choices: parsed.choices,
              moodDelta: parsed.emotion === 'happy' || parsed.emotion === 'shy' ? 2 : 1,
            };
          }
        }
      } catch {
        // Fall through to grounded local live studio dialogue
      }
    }
    return buildLocalLiveReply(cleanMsg, {
      studioState,
      worldState,
      dollProfile: this.lastDollProfile,
    });
  }

  startEventStream(onEvent) {
    if (!this.enableApi || this.mode !== 'brain-api' || typeof onEvent !== 'function') return false;
    this.stopEventStream();
    const ac = new AbortController();
    this._sseAbort = ac;

    (async () => {
      try {
        const res = await fetch(`${this.apiUrl}/v1/events/stream`, {
          headers: { ...this._headers(), Accept: 'text/event-stream' },
          redirect: 'error',
          signal: ac.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = 'message';
        while (!ac.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line) {
              currentEvent = 'message';
              continue;
            }
            if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              const raw = line.slice(5).trim();
              if (!raw) continue;
              try {
                onEvent(currentEvent, JSON.parse(raw));
              } catch {}
            }
          }
        }
      } catch {
        // Gracefully ignore offline / disconnected streams
      }
    })();

    return true;
  }

  stopEventStream() {
    if (this._sseAbort) {
      try { this._sseAbort.abort(); } catch {}
      this._sseAbort = null;
    }
  }

  getSetupSnapshot() {
    const meta = this.enableApi || this.enableLocalMirror ? readLocalSetupMetadata(this.dataDir, resolveBrainHome()) : {};
    return {
      mode: this.mode,
      ...meta,
    };
  }

  getStatus() {
    return {
      mode: this.mode,
      apiUrl: this.apiUrl,
      hasToken: Boolean(this.token),
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
      dollMounted: Boolean(this.lastDollProfile?.mounted),
    };
  }
}

function buildLocalAriaReply(message, state, dollProfile = null) {
  const aria = state ? getEntity(state, 'aria') : null;
  const zone = state && aria ? getZone(state, aria.zoneId) : null;
  const profile = state?.dollProfile || dollProfile || null;
  const energy = aria?.state?.energy ?? profile?.state?.energy ?? 80;
  const clarity = state?.atmosphere?.pondClarity ?? 0.9;
  const spirits = state ? state.entities.filter((e) => e.kind === 'spirit') : [];
  const lower = message.toLowerCase();

  const openIntention = profile?.intentions?.find((i) => i.status === 'active' || i.status === 'blocked') || null;
  const topDrive = profile?.drives?.slice().sort((a, b) => b.weight - a.weight)[0] || null;
  const latestJournal = profile?.recentJournal?.[0] || null;
  const firstBelief = profile?.beliefs?.[0] || null;

  if (/쉬어|휴식|잠|피곤|nest|둥지/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `알겠어요! 지금 에너지가 ${energy}%인데, 청룡의 둥지로 가서 잠깐 숨을 고를게요.${openIntention ? ` 진행 중이던 '${openIntention.focus.slice(0, 32)}'은 체크포인트에 잘 담아둘게요.` : ''}`,
      expression: 'resting',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'nest_cushion', verb: 'rest', autoMove: true },
    };
  }
  if (/유물|만들|제작|공방|craft|relic/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `장인의 공방 작업대에서 작은 기념 유물을 빚어볼게요!${topDrive ? ` (${topDrive.id} 드라이브 ${Math.round(topDrive.weight * 100)}% 흐름)` : ''}`,
      expression: 'success',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'craft_workbench', verb: 'craft', autoMove: true, title: '용연의 청옥 쪽지', note: message.slice(0, 60) },
    };
  }
  if (/연못|물빛|수면|청소|정화|돌봐|pond|lotus/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `비취 연꽃을 돌보고 연못을 맑게 가꿔둘게요. 현재 수면 맑기는 ${(clarity * 100).toFixed(0)}%예요.`,
      expression: 'observing',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'pond_lotus', verb: 'tend', autoMove: true },
    };
  }
  if (/종|크론|별|관측|bell|ring|시뮬/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `별빛 관측대에서 크론 알림 종을 울려볼게요. '만들기 · 예측' 탭에서 What-if 롤아웃도 바로 비교할 수 있어요!`,
      expression: 'observing',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'obs_cron_bell', verb: 'ring', autoMove: true },
    };
  }
  if (/목표|신념|저널|기억|생각|focus|intention|journal/.test(lower) && profile) {
    const parts = [];
    if (openIntention) parts.push(`현재 목표(${openIntention.status}): "${openIntention.focus.slice(0, 52)}"`);
    if (firstBelief) parts.push(`소중한 신념: "${firstBelief.statement.slice(0, 60)}"`);
    if (latestJournal) parts.push(`최근 기록: "${latestJournal.summary.slice(0, 64)}"`);
    if (parts.length > 0) {
      return {
        source: 'sanctuary-local',
        reply: `${parts.join(' · ')} — 늘 여기서 이어가고 있어요.`,
        expression: 'observing',
        suggestedAction: null,
      };
    }
  }
  if (/안녕|반가|인사|hi|hello/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `어서 오세요! '${zone?.name || '용연 연못'}'의 물빛이 고요하네요. 에너지 ${energy}%${profile?.state?.currentFocus ? `, 지금 마음속 주제는 '${profile.state.currentFocus.slice(0, 34)}'` : ''}이에요.`,
      expression: 'idle',
      suggestedAction: { type: 'emote', actorId: 'aria', emote: 'wave' },
    };
  }

  return {
    source: 'sanctuary-local',
    reply: `지금 '${zone?.name || '용연 연못'}'에 있어요 (에너지 ${energy}%, 맑기 ${(clarity * 100).toFixed(0)}%, 정령 ${spirits.length}마리${openIntention ? `, 목표 '${openIntention.focus.slice(0, 28)}'` : ''}). "${message.slice(0, 40)}" 마음속에 잘 담아둘게요!`,
    expression: 'observing',
    suggestedAction: null,
  };
}
