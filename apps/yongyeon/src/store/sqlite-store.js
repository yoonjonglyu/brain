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
      fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      try { fs.chmodSync(dbPath, 0o600); } catch {}
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
    }
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA temp_store = MEMORY;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this._migrate();
    this._stmts = this._prepareStatements();
  }

  _prepareStatements() {
    return {
      getMeta: this.db.prepare('SELECT value FROM world_meta WHERE key = ?'),
      upsertMeta: this.db.prepare(
        'INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      ),
      countZones: this.db.prepare('SELECT COUNT(*) AS c FROM zones'),
      insZone: this.db.prepare(
        'INSERT INTO zones (id, name, trust_tier, layout_json, ambient_json) VALUES (?, ?, ?, ?, ?)'
      ),
      clearEntities: this.db.prepare('DELETE FROM entities'),
      clearObjects: this.db.prepare('DELETE FROM world_objects'),
      insEntity: this.db.prepare(
        'INSERT INTO entities (id, kind, name, zone_id, pos_json, state_json, source_ref, ephemeral) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ),
      insObj: this.db.prepare(
        'INSERT INTO world_objects (id, zone_id, kind, title, affordances_json, state_json, provenance_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ),
      insEvent: this.db.prepare(
        'INSERT OR REPLACE INTO world_events (seq, ts, actor_id, action_type, summary, payload_json, delta_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ),
      upsertSnapshot: this.db.prepare(
        'INSERT INTO world_snapshots (seq, state_json, created_at) VALUES (?, ?, ?) ON CONFLICT(seq) DO UPDATE SET state_json = excluded.state_json'
      ),
      pruneSnapshots: this.db.prepare(
        'DELETE FROM world_snapshots WHERE seq > 0 AND seq NOT IN (SELECT seq FROM world_snapshots WHERE seq > 0 ORDER BY seq DESC LIMIT 50)'
      ),
      listEvents: this.db.prepare(
        'SELECT seq, ts, actor_id, action_type, summary, payload_json, delta_json FROM world_events ORDER BY seq DESC LIMIT ?'
      ),
      upsertTrace: this.db.prepare(
        'INSERT INTO rollout_traces (id, base_seq, goal, actions_json, predicted_score, actual_outcome, prediction_error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET actual_outcome = excluded.actual_outcome, prediction_error = excluded.prediction_error'
      ),
      getTrace: this.db.prepare('SELECT * FROM rollout_traces WHERE id = ?'),
      listTraces: this.db.prepare('SELECT * FROM rollout_traces ORDER BY created_at DESC LIMIT ?'),
      upsertPeer: this.db.prepare(
        'INSERT INTO registered_peers (bot_id, name, role, adapter, trust_scope, accent_color, bio, capabilities_json, token_hash_hex, registered_at, last_seen_at, webhook_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET name = excluded.name, role = excluded.role, adapter = excluded.adapter, trust_scope = excluded.trust_scope, accent_color = excluded.accent_color, bio = excluded.bio, capabilities_json = excluded.capabilities_json, token_hash_hex = excluded.token_hash_hex, last_seen_at = excluded.last_seen_at, webhook_url = excluded.webhook_url'
      ),
      deletePeer: this.db.prepare('DELETE FROM registered_peers WHERE bot_id = ?'),
      listPeers: this.db.prepare('SELECT * FROM registered_peers ORDER BY registered_at ASC'),
      touchPeer: this.db.prepare('UPDATE registered_peers SET last_seen_at = ? WHERE bot_id = ?'),
      upsertPassport: this.db.prepare(
        'INSERT INTO visitor_passports (passport_id, issuer_pubkey, capsule_json, expires_at, revoked, used_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(passport_id) DO UPDATE SET revoked = excluded.revoked'
      ),
      getPassport: this.db.prepare('SELECT * FROM visitor_passports WHERE passport_id = ?'),
      listPassports: this.db.prepare('SELECT * FROM visitor_passports ORDER BY expires_at DESC LIMIT 50'),
      revokePassport: this.db.prepare('UPDATE visitor_passports SET revoked = 1 WHERE passport_id = ?'),
      markPassportUsed: this.db.prepare('UPDATE visitor_passports SET used_at = ? WHERE passport_id = ? AND used_at IS NULL AND revoked = 0'),
    };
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
        revoked INTEGER NOT NULL DEFAULT 0,
        used_at TEXT
      );
    `);
    try {
      this.db.exec('ALTER TABLE visitor_passports ADD COLUMN used_at TEXT;');
    } catch {}
    this.db.exec(`

      CREATE TABLE IF NOT EXISTS registered_peers (
        bot_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        adapter TEXT NOT NULL,
        trust_scope TEXT NOT NULL,
        accent_color TEXT NOT NULL,
        bio TEXT NOT NULL,
        capabilities_json TEXT NOT NULL,
        token_hash_hex TEXT NOT NULL,
        registered_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        webhook_url TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_world_events_type ON world_events (action_type, seq DESC);
      CREATE INDEX IF NOT EXISTS idx_rollout_traces_base ON rollout_traces (base_seq, created_at DESC);

      CREATE TABLE IF NOT EXISTS mod_installs (
        mod_id TEXT NOT NULL,
        version TEXT NOT NULL,
        digest TEXT NOT NULL,
        trust_tier TEXT NOT NULL,
        rating TEXT NOT NULL DEFAULT 'general',
        manifest_json TEXT NOT NULL,
        status TEXT NOT NULL,
        installed_at TEXT NOT NULL,
        PRIMARY KEY (mod_id, version, digest)
      );

      CREATE TABLE IF NOT EXISTS world_mod_pins (
        world_id TEXT NOT NULL DEFAULT 'default',
        mod_id TEXT NOT NULL,
        version TEXT NOT NULL,
        digest TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        pinned_seq INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (world_id, mod_id)
      );

      CREATE TABLE IF NOT EXISTS mod_state (
        world_id TEXT NOT NULL DEFAULT 'default',
        mod_id TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1,
        data_json TEXT NOT NULL,
        updated_seq INTEGER NOT NULL,
        PRIMARY KEY (world_id, mod_id)
      );

      CREATE TABLE IF NOT EXISTS mod_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        world_id TEXT NOT NULL DEFAULT 'default',
        mod_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        from_version TEXT,
        to_version TEXT,
        digest TEXT NOT NULL,
        world_seq INTEGER NOT NULL,
        detail_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_mod_events_mod ON mod_events (world_id, mod_id, id DESC);

      CREATE TABLE IF NOT EXISTS mod_entitlements (
        sku TEXT PRIMARY KEY,
        mod_id TEXT NOT NULL,
        pricing_tier TEXT NOT NULL,
        status TEXT NOT NULL,
        order_id TEXT,
        ticket_json TEXT,
        offline_grace_until TEXT,
        updated_at TEXT NOT NULL
      );
    `);
    try {
      this.db.exec('ALTER TABLE registered_peers ADD COLUMN webhook_url TEXT;');
    } catch {}
  }

  loadOrInit(seedOptions = {}) {
    const metaRow = this._stmts.getMeta.get('state_json');
    if (metaRow?.value) {
      return JSON.parse(metaRow.value);
    }
    const initial = createInitialWorldState(seedOptions);
    this._persistState(initial);
    this._saveSnapshot(initial);
    return initial;
  }

  _persistState(state) {
    const { upsertMeta, countZones, insZone, clearEntities, clearObjects, insEntity, insObj } = this._stmts;
    upsertMeta.run('schema_version', String(state.schemaVersion || 1));
    upsertMeta.run('world_id', String(state.worldId));
    upsertMeta.run('tick_seq', String(state.clock.tickSeq));
    upsertMeta.run('seed', String(state.seed));
    upsertMeta.run('updated_at', String(state.clock.nowIso));
    upsertMeta.run('state_json', JSON.stringify(state));

    const zoneCount = Number(countZones.get()?.c || 0);
    if (zoneCount !== state.zones.length) {
      this.db.exec('DELETE FROM zones;');
      for (const z of state.zones) {
        insZone.run(z.id, z.name, z.trustTier, JSON.stringify({ ...z.layout, enName: z.enName, drive: z.drive, description: z.description, adjacent: z.adjacent }), JSON.stringify(z.ambient || {}));
      }
    }

    clearEntities.run();
    for (const e of state.entities) {
      insEntity.run(e.id, e.kind, e.name, e.zoneId, JSON.stringify(e.pos), JSON.stringify(e.state), e.sourceRef || null, e.ephemeral ? 1 : 0);
    }

    clearObjects.run();
    for (const o of state.objects) {
      insObj.run(o.id, o.zoneId, o.kind, o.title, JSON.stringify(o.affordances), JSON.stringify(o.state), JSON.stringify(o.provenance || {}));
    }
  }

  _saveSnapshot(state) {
    this._stmts.upsertSnapshot.run(state.clock.tickSeq, JSON.stringify(state), state.clock.nowIso);
    this._stmts.pruneSnapshots.run();
    try {
      this.db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    } catch {}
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
        const row = this._stmts.getMeta.get('tick_seq');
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
      for (const ev of result.events) {
        this._stmts.insEvent.run(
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
    const rows = this._stmts.listEvents.all(safeLimit);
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
    this._stmts.upsertTrace.run(id, baseSeq, goal, JSON.stringify(actions), predictedScore, actualOutcome, predictionError, createdAt);
  }

  getRolloutTrace(id) {
    const r = this._stmts.getTrace.get(id);
    return r ? {
      id: r.id, baseSeq: r.base_seq, goal: r.goal,
      actions: JSON.parse(r.actions_json), predictedScore: r.predicted_score,
      actualOutcome: r.actual_outcome, predictionError: r.prediction_error, createdAt: r.created_at,
    } : null;
  }

  listRolloutTraces(limit = 20) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
    const rows = this._stmts.listTraces.all(safeLimit);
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

  savePeerRecord(record) {
    this._stmts.upsertPeer.run(
      record.botId,
      record.name,
      record.role,
      record.adapter,
      record.trustScope,
      record.accentColor,
      record.bio,
      JSON.stringify(record.capabilities || []),
      record.tokenHashHex,
      record.registeredAt,
      record.lastSeenAt,
      record.webhookUrl || null
    );
  }

  deletePeerRecord(botId) {
    this._stmts.deletePeer.run(botId);
  }

  listPeerRecords() {
    return this._stmts.listPeers.all().map((r) => ({
      botId: r.bot_id,
      name: r.name,
      role: r.role,
      adapter: r.adapter,
      trustScope: r.trust_scope,
      accentColor: r.accent_color,
      bio: r.bio,
      capabilities: JSON.parse(r.capabilities_json || '[]'),
      tokenHashHex: r.token_hash_hex,
      registeredAt: r.registered_at,
      lastSeenAt: r.last_seen_at,
      webhookUrl: r.webhook_url || null,
    }));
  }

  touchPeerLastSeen(botId, iso) {
    this._stmts.touchPeer.run(iso, botId);
  }

  savePassport({ passportId, issuerPubKey, capsule, expiresAt, revoked = false, usedAt = null }) {
    this._stmts.upsertPassport.run(passportId, issuerPubKey, JSON.stringify(capsule), expiresAt, revoked ? 1 : 0, usedAt);
  }

  getPassport(passportId) {
    const r = this._stmts.getPassport.get(passportId);
    return r ? {
      passportId: r.passport_id,
      issuerPubKey: r.issuer_pubkey,
      capsule: JSON.parse(r.capsule_json),
      expiresAt: r.expires_at,
      revoked: r.revoked === 1,
      usedAt: r.used_at || null,
    } : null;
  }

  markPassportUsed(passportId, usedAt = new Date().toISOString()) {
    const info = this._stmts.markPassportUsed.run(usedAt, passportId);
    return (info?.changes || 0) > 0;
  }

  listPassports() {
    return this._stmts.listPassports.all().map((r) => ({
      passportId: r.passport_id,
      issuerPubKey: r.issuer_pubkey,
      capsule: JSON.parse(r.capsule_json),
      expiresAt: r.expires_at,
      revoked: r.revoked === 1,
    }));
  }

  revokePassport(passportId) {
    const info = this._stmts.revokePassport.run(passportId);
    return (info?.changes || 0) > 0;
  }

  getMeta(key) {
    const row = this._stmts.getMeta.get(key);
    return row?.value ?? null;
  }

  setMeta(key, value) {
    this._stmts.upsertMeta.run(key, String(value));
  }

  close() {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {}
    try {
      this.db.close();
    } catch {}
  }
}
