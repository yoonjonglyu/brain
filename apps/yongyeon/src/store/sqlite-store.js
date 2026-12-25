// apps/yongyeon/src/store/sqlite-store.js
// Zero-dependency SQLite Event Store powered by Node 22 built-in node:sqlite (DatabaseSync).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createInitialWorldState } from '../kernel/seed.js';
import { transition } from '../kernel/rules.js';

export function resolveBrainDataDir() {
  if (process.env.BRAIN_DATA_DIR && process.env.BRAIN_DATA_DIR.trim()) {
    return path.resolve(process.env.BRAIN_DATA_DIR.trim());
  }
  const home = process.env.BRAIN_HOME && process.env.BRAIN_HOME.trim()
    ? path.resolve(process.env.BRAIN_HOME.trim())
    : path.join(os.homedir(), '.brain');
  return path.join(home, 'data');
}

export function resolveDefaultYongyeonDbPath() {
  return path.join(resolveBrainDataDir(), 'yongyeon', 'yongyeon.db');
}

export class SqliteWorldStore {
  constructor(dbPath = resolveDefaultYongyeonDbPath()) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this._migrate();
  }

  _migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS world_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS zones (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        trust_tier TEXT NOT NULL,
        layout_json TEXT NOT NULL,
        ambient_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS entities (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        zone_id TEXT NOT NULL,
        pos_json TEXT NOT NULL,
        state_json TEXT NOT NULL,
        source_ref TEXT,
        ephemeral INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS world_objects (
        id TEXT PRIMARY KEY,
        zone_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        affordances_json TEXT NOT NULL,
        state_json TEXT NOT NULL,
        provenance_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS world_events (
        seq INTEGER PRIMARY KEY,
        ts TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        delta_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS world_snapshots (
        seq INTEGER PRIMARY KEY,
        state_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rollout_traces (
        id TEXT PRIMARY KEY,
        base_seq INTEGER NOT NULL,
        goal TEXT NOT NULL,
        actions_json TEXT NOT NULL,
        predicted_score REAL NOT NULL,
        actual_outcome TEXT,
        prediction_error REAL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS visitor_passports (
        passport_id TEXT PRIMARY KEY,
        issuer_pubkey TEXT NOT NULL,
        capsule_json TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  loadOrInit(seedOptions = {}) {
    const metaRow = this.db.prepare("SELECT value FROM world_meta WHERE key = 'state_json'").get();
    if (metaRow?.value) {
      return JSON.parse(metaRow.value);
    }
    const initial = createInitialWorldState(seedOptions);
    this._persistState(initial);
    this._saveSnapshot(initial);
    return initial;
  }

  _persistState(state) {
    const upsertMeta = this.db.prepare('INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    upsertMeta.run('schema_version', String(state.schemaVersion || 1));
    upsertMeta.run('world_id', String(state.worldId));
    upsertMeta.run('tick_seq', String(state.clock.tickSeq));
    upsertMeta.run('seed', String(state.seed));
    upsertMeta.run('updated_at', String(state.clock.nowIso));
    upsertMeta.run('state_json', JSON.stringify(state));

    this.db.exec('DELETE FROM zones; DELETE FROM entities; DELETE FROM world_objects;');

    const insZone = this.db.prepare('INSERT INTO zones (id, name, trust_tier, layout_json, ambient_json) VALUES (?, ?, ?, ?, ?)');
    for (const z of state.zones) {
      insZone.run(z.id, z.name, z.trustTier, JSON.stringify({ ...z.layout, enName: z.enName, drive: z.drive, description: z.description, adjacent: z.adjacent }), JSON.stringify(z.ambient || {}));
    }

    const insEntity = this.db.prepare('INSERT INTO entities (id, kind, name, zone_id, pos_json, state_json, source_ref, ephemeral) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const e of state.entities) {
      insEntity.run(e.id, e.kind, e.name, e.zoneId, JSON.stringify(e.pos), JSON.stringify(e.state), e.sourceRef || null, e.ephemeral ? 1 : 0);
    }

    const insObj = this.db.prepare('INSERT INTO world_objects (id, zone_id, kind, title, affordances_json, state_json, provenance_json) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const o of state.objects) {
      insObj.run(o.id, o.zoneId, o.kind, o.title, JSON.stringify(o.affordances), JSON.stringify(o.state), JSON.stringify(o.provenance || {}));
    }
  }

  _saveSnapshot(state) {
    this.db
      .prepare('INSERT INTO world_snapshots (seq, state_json, created_at) VALUES (?, ?, ?) ON CONFLICT(seq) DO UPDATE SET state_json = excluded.state_json')
      .run(state.clock.tickSeq, JSON.stringify(state), state.clock.nowIso);
  }

  commitTransition(action, result) {
    if (!result.ok) return;
    return this.commitTransitions([{ action, result }], { expectedSeq: result.nextState.clock.tickSeq - 1 });
  }

  // Persist every transition, snapshot and trace status as a single transaction.
  commitTransitions(transitions, { expectedSeq, trace } = {}) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (expectedSeq !== undefined) {
        const row = this.db.prepare("SELECT value FROM world_meta WHERE key = 'tick_seq'").get();
        if (Number(row?.value) !== expectedSeq) throw new Error('World changed; simulate again');
      }
      if (trace) {
        const stored = this.getRolloutTrace(trace.id);
        if (!stored || stored.actualOutcome !== null || stored.baseSeq !== expectedSeq) {
          throw new Error('Rollout trace is no longer executable');
        }
      }
      for (const { action, result } of transitions) {
        if (!result.ok) throw new Error('Cannot persist a failed transition');
        this._persistTransition(action, result);
      }
      if (trace) this.saveRolloutTrace(trace);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  _persistTransition(action, result) {
      this._persistState(result.nextState);
      const insEv = this.db.prepare(
        'INSERT OR REPLACE INTO world_events (seq, ts, actor_id, action_type, summary, payload_json, delta_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const ev of result.events) {
        insEv.run(
          ev.seq,
          ev.ts,
          ev.actorId,
          ev.actionType,
          ev.summary,
          JSON.stringify({ action, eventPayload: ev.payload }),
          JSON.stringify(result.delta)
        );
      }
      if (result.nextState.clock.tickSeq % 10 === 0) {
        this._saveSnapshot(result.nextState);
      }
  }

  listEvents(limit = 40) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 40));
    const rows = this.db
      .prepare('SELECT seq, ts, actor_id, action_type, summary, payload_json, delta_json FROM world_events ORDER BY seq DESC LIMIT ?')
      .all(safeLimit);
    return rows.map((r) => ({
      seq: r.seq,
      ts: r.ts,
      actorId: r.actor_id,
      actionType: r.action_type,
      summary: r.summary,
      payload: JSON.parse(r.payload_json),
      delta: JSON.parse(r.delta_json),
    }));
  }

  replayFromSnapshot(upToSeq = null) {
    const snap = upToSeq === null
      ? this.db.prepare('SELECT seq, state_json FROM world_snapshots ORDER BY seq ASC LIMIT 1').get()
      : this.db.prepare('SELECT seq, state_json FROM world_snapshots WHERE seq <= ? ORDER BY seq DESC LIMIT 1').get(upToSeq);
    if (!snap) return null;
    let state = JSON.parse(snap.state_json);
    const events = upToSeq === null
      ? this.db.prepare('SELECT seq, ts, payload_json FROM world_events WHERE seq > ? ORDER BY seq ASC').all(snap.seq)
      : this.db.prepare('SELECT seq, ts, payload_json FROM world_events WHERE seq > ? AND seq <= ? ORDER BY seq ASC').all(snap.seq, upToSeq);

    for (const row of events) {
      const parsed = JSON.parse(row.payload_json);
      if (parsed?.action) {
        const res = transition(state, parsed.action, { nowIso: row.ts });
        if (res.ok) state = res.nextState;
      }
    }
    return state;
  }

  saveRolloutTrace({ id, baseSeq, goal, actions, predictedScore, actualOutcome = null, predictionError = null, createdAt = new Date().toISOString() }) {
    this.db
      .prepare(
        'INSERT INTO rollout_traces (id, base_seq, goal, actions_json, predicted_score, actual_outcome, prediction_error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET actual_outcome = excluded.actual_outcome, prediction_error = excluded.prediction_error'
      )
      .run(id, baseSeq, goal, JSON.stringify(actions), predictedScore, actualOutcome, predictionError, createdAt);
  }

  getRolloutTrace(id) {
    const r = this.db.prepare('SELECT * FROM rollout_traces WHERE id = ?').get(id);
    return r ? {
      id: r.id, baseSeq: r.base_seq, goal: r.goal,
      actions: JSON.parse(r.actions_json), predictedScore: r.predicted_score,
      actualOutcome: r.actual_outcome, predictionError: r.prediction_error, createdAt: r.created_at,
    } : null;
  }

  listRolloutTraces(limit = 20) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
    const rows = this.db
      .prepare('SELECT * FROM rollout_traces ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit);
    return rows.map((r) => ({
      id: r.id,
      baseSeq: r.base_seq,
      goal: r.goal,
      actions: JSON.parse(r.actions_json),
      predictedScore: r.predicted_score,
      actualOutcome: r.actual_outcome,
      predictionError: r.prediction_error,
      createdAt: r.created_at,
    }));
  }

  close() {
    try {
      this.db.close();
    } catch {}
  }
}
