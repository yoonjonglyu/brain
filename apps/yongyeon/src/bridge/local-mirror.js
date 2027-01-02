// apps/yongyeon/src/bridge/local-mirror.js
// Read-only local SQLite mirror (dolls.db, tasks.db) and non-secret setup metadata readers.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { resolveBrainDataDir } from '../store/paths.js';

function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function resolveBrainHome() {
  return process.env.BRAIN_HOME && process.env.BRAIN_HOME.trim()
    ? path.resolve(process.env.BRAIN_HOME.trim())
    : path.join(os.homedir(), '.brain');
}

export function readServerToken() {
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

export function readLocalSetupMetadata(dataDir = resolveBrainDataDir(), homeDir = resolveBrainHome()) {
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
      let mountedDollId = null;
      let hasMountStateTable = false;
      if (tables.has('doll_mount_state')) {
        hasMountStateTable = true;
        try {
          const mountRow = db
            .prepare('SELECT mounted_doll_id, ambiguous FROM doll_mount_state WHERE id = 1')
            .get();
          if (mountRow && !mountRow.ambiguous && mountRow.mounted_doll_id) {
            mountedDollId = mountRow.mounted_doll_id;
          }
        } catch {}
      }
      if (tables.has('dolls')) {
        const dollRow = mountedDollId
          ? db.prepare('SELECT id, version, enabled, genome_json FROM dolls WHERE id = ?').get(mountedDollId)
          : db.prepare('SELECT id, version, enabled, genome_json FROM dolls LIMIT 1').get();
        if (dollRow) {
          const parsed = safeJsonParse(dollRow.genome_json, {});
          const isMounted = hasMountStateTable
            ? Boolean(mountedDollId && dollRow.id === mountedDollId && dollRow.enabled !== 0)
            : dollRow.enabled !== 0;
          genome = {
            ...parsed,
            id: dollRow.id || parsed?.id || 'aria',
            version: dollRow.version ?? parsed?.version ?? 1,
            enabled: isMounted,
          };
        }
      }

      const targetStateDollId = genome?.id || mountedDollId;
      const stateRow = tables.has('doll_state')
        ? (targetStateDollId
            ? db.prepare('SELECT * FROM doll_state WHERE doll_id = ?').get(targetStateDollId)
            : db.prepare('SELECT * FROM doll_state LIMIT 1').get())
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
