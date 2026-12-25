// apps/yongyeon/src/bridge/brain-bridge.js
// Connects Yongyeon to Brain HTTP API (with read-only local SQLite mirror fallback & offline sanctuary replies).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { resolveBrainDataDir } from '../store/sqlite-store.js';
import { getEntity, getZone, sanitizePublicText } from '../kernel/rules.js';
import { projectBrainSnapshotToActions } from '../embodiment/mapper.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const VALID_STICKERS = new Set(['idle', 'working', 'observing', 'awaiting', 'sweating', 'success', 'resting']);

export function resolveAriaStickerPath(stateName) {
  const clean = VALID_STICKERS.has(stateName) ? stateName : 'idle';
  const repoRoot = path.resolve(MODULE_DIR, '..', '..', '..', '..');
  const candidates = [
    path.join(repoRoot, 'harness', 'brain', 'assets', 'dolls', 'stickers', `${clean}.png`),
    path.join(repoRoot, 'harness', 'brain', 'src', 'server', 'web', 'stickers', `${clean}.png`),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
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

function readLocalBrainMirror(dataDir = resolveBrainDataDir()) {
  const result = { overview: { assistant: { crons: [], tasks: [] } }, dollStatus: null, foundAny: false };

  const dollsDbPath = path.join(dataDir, 'dolls', 'dolls.db');
  if (fs.existsSync(dollsDbPath)) {
    let db;
    try {
      db = new DatabaseSync(dollsDbPath, { readOnly: true });
      const stateRow = db.prepare('SELECT * FROM doll_state LIMIT 1').get();
      let intentions = [];
      try {
        intentions = db
          .prepare("SELECT id, drive_id AS driveId, focus, status, checkpoint, next_action AS nextAction FROM doll_intentions WHERE status IN ('active','blocked') ORDER BY updated_at DESC LIMIT 6")
          .all();
      } catch {}
      if (stateRow) {
        result.foundAny = true;
        result.dollStatus = {
          state: {
            dollId: stateRow.doll_id || 'aria',
            activity: stateRow.activity || 'observing',
            mood: stateRow.mood || '평온함',
            energy: typeof stateRow.energy === 'number' ? stateRow.energy : 80,
            curiosityLevel: stateRow.curiosity_level ?? 0.5,
            currentFocus: stateRow.current_focus || null,
            unansweredPingCount: stateRow.unanswered_ping_count || 0,
          },
          intentions,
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

export class BrainBridgeClient {
  constructor({
    apiUrl = process.env.BRAIN_API_URL || 'http://127.0.0.1:3199',
    dataDir = resolveBrainDataDir(),
    token,
    enableLocalMirror = true,
  } = {}) {
    this.apiUrl = apiUrl.replace(/\/+$/, '');
    this.dataDir = dataDir;
    this.token = token ?? readServerToken();
    this.enableLocalMirror = enableLocalMirror;
    this.mode = 'standalone'; // 'brain-api' | 'local-db-mirror' | 'standalone'
    this.lastSyncedAt = null;
    this.lastError = null;
  }

  _headers() {
    const h = { 'Content-Type': 'application/json' };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  async _fetchJson(pathname, timeoutMs = 2500) {
    const res = await fetch(`${this.apiUrl}${pathname}`, {
      headers: this._headers(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  async fetchSnapshot() {
    try {
      const [overviewRes, dollRes] = await Promise.all([
        this._fetchJson('/v1/dashboard/overview'),
        this._fetchJson('/v1/dolls/status').catch(() => null),
      ]);
      this.mode = 'brain-api';
      this.lastSyncedAt = new Date().toISOString();
      this.lastError = null;
      return {
        mode: this.mode,
        overview: overviewRes,
        dollStatus: dollRes,
      };
    } catch (err) {
      this.lastError = err?.message || 'Brain HTTP API unreachable';
    }

    if (this.enableLocalMirror) {
      const mirror = readLocalBrainMirror(this.dataDir);
      if (mirror.foundAny) {
        this.mode = 'local-db-mirror';
        this.lastSyncedAt = new Date().toISOString();
        return {
          mode: this.mode,
          overview: mirror.overview,
          dollStatus: mirror.dollStatus,
        };
      }
    }

    this.mode = 'standalone';
    return { mode: this.mode, overview: null, dollStatus: null };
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
    return { mode: snap.mode, applied, syncedAt: this.lastSyncedAt };
  }

  async chatWithAria(message, { sessionId = 'yongyeon-sanctuary', worldObservation, worldState } = {}) {
    const cleanMsg = sanitizePublicText(message, 400);
    if (this.mode === 'brain-api' || !this.lastError) {
      try {
        const prompt = `${worldObservation || ''}\n\n[용연 성역 대화]\n${cleanMsg}`.trim();
        const res = await fetch(`${this.apiUrl}/v1/sessions/${encodeURIComponent(sessionId)}/chat`, {
          method: 'POST',
          headers: this._headers(),
          body: JSON.stringify({ message: prompt, input: prompt }),
          signal: AbortSignal.timeout(45_000),
        });
        if (res.ok) {
          const data = await res.json();
          const reply = sanitizePublicText(data?.output || data?.response || data?.reply || '', 600);
          if (reply) {
            this.mode = 'brain-api';
            return {
              source: 'brain-api',
              reply,
              expression: 'idle',
              suggestedAction: null,
            };
          }
        }
      } catch {
        // Fall through to grounded local sanctuary dialogue
      }
    }

    return buildLocalAriaReply(cleanMsg, worldState);
  }

  getSetupSnapshot() {
    const meta = readLocalSetupMetadata(this.dataDir, resolveBrainHome());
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
    };
  }
}

function buildLocalAriaReply(message, state) {
  const aria = state ? getEntity(state, 'aria') : null;
  const zone = state && aria ? getZone(state, aria.zoneId) : null;
  const energy = aria?.state?.energy ?? 80;
  const clarity = state?.atmosphere?.pondClarity ?? 0.9;
  const spirits = state ? state.entities.filter((e) => e.kind === 'spirit') : [];
  const lower = message.toLowerCase();

  if (/쉬어|휴식|잠|피곤|nest|둥지/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `알겠어요! 지금 에너지가 ${energy}%인데, 청룡의 둥지로 가서 잠깐 숨을 고를게요. (연결 모드: 로컬 미러 — Brain HTTP API를 켜면 실시간 LLM 대화가 연결됩니다: brain serve 3199)`,
      expression: 'resting',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'nest_cushion', verb: 'rest', autoMove: true },
    };
  }
  if (/유물|만들|제작|공방|craft|relic/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `장인의 공방 작업대에서 작은 기념 유물을 빚어볼게요! 완성되면 공방 선반에 남겨둘게요.`,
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
      reply: `별빛 관측대에서 크론 알림 종을 울려볼게요. 오른쪽 롤아웃 패널에서 다음 행동의 What-if 예측도 바로 비교해볼 수 있어요!`,
      expression: 'observing',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'obs_cron_bell', verb: 'ring', autoMove: true },
    };
  }

  return {
    source: 'sanctuary-local',
    reply: `지금 '${zone?.name || '용연 연못'}'에 있어요 (에너지 ${energy}%, 맑기 ${(clarity * 100).toFixed(0)}%, 활동 중인 정령 ${spirits.length}마리). "${message.slice(0, 40)}" 기억해둘게요! [로컬 성역 모드 — LLM 연동은 brain serve 3199 또는 BRAIN_GATEWAY_API=true]`,
    expression: 'observing',
    suggestedAction: null,
  };
}
