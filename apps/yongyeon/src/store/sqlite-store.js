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
        'INSERT INTO registered_peers (bot_id, name, role, adapter, trust_scope, accent_color, bio, capabilities_json, token_hash_hex, registered_at, last_seen_at, webhook_url, connection_mode, lifecycle_state, last_heartbeat_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET name = excluded.name, role = excluded.role, adapter = excluded.adapter, trust_scope = excluded.trust_scope, accent_color = excluded.accent_color, bio = excluded.bio, capabilities_json = excluded.capabilities_json, token_hash_hex = excluded.token_hash_hex, last_seen_at = excluded.last_seen_at, webhook_url = excluded.webhook_url, connection_mode = excluded.connection_mode, lifecycle_state = excluded.lifecycle_state, last_heartbeat_at = excluded.last_heartbeat_at'
      ),
      deletePeer: this.db.prepare('DELETE FROM registered_peers WHERE bot_id = ?'),
      listPeers: this.db.prepare('SELECT * FROM registered_peers ORDER BY registered_at ASC'),
      touchPeer: this.db.prepare('UPDATE registered_peers SET last_seen_at = ? WHERE bot_id = ?'),
      updatePeerLifecycle: this.db.prepare(
        'UPDATE registered_peers SET lifecycle_state = ?, last_heartbeat_at = ?, last_seen_at = ?, connection_mode = ? WHERE bot_id = ?'
      ),
      insertPeerMessage: this.db.prepare(
        `INSERT INTO peer_messages (
          id, bot_id, direction, from_id, from_name, to_id, kind, summary,
          correlation_id, client_message_id, status, error_reason,
          hop_count, retry_count, created_at, delivered_at, read_at, replied_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      getPeerMessageById: this.db.prepare('SELECT * FROM peer_messages WHERE id = ?'),
      getPeerMessageByClientId: this.db.prepare(
        'SELECT * FROM peer_messages WHERE bot_id = ? AND client_message_id = ?'
      ),
      listPeerInbox: this.db.prepare(
        `SELECT * FROM peer_messages
         WHERE bot_id = ? AND direction = 'inbound_to_peer' AND status IN ('sent', 'delivered', 'awaiting_reply')
         ORDER BY created_at ASC LIMIT ?`
      ),
      listPeerThread: this.db.prepare(
        `SELECT * FROM peer_messages WHERE bot_id = ? ORDER BY created_at DESC LIMIT ?`
      ),
      updatePeerMessageStatus: this.db.prepare(
        `UPDATE peer_messages SET status = ?, error_reason = COALESCE(?, error_reason),
         delivered_at = COALESCE(?, delivered_at), read_at = COALESCE(?, read_at),
         replied_at = COALESCE(?, replied_at), retry_count = COALESCE(?, retry_count)
         WHERE id = ?`
      ),
      markPeerRepliesByCorrelation: this.db.prepare(
        `UPDATE peer_messages SET status = 'replied', replied_at = COALESCE(replied_at, ?)
         WHERE bot_id = ? AND direction = 'inbound_to_peer' AND (id = ? OR correlation_id = ?)`
      ),
      insertQuestLog: this.db.prepare(
        `INSERT INTO quest_logs (id, quest_id, actor_id, event_type, status, progress, note, artifact_ref, failure_reason, brain_task_ref, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      listQuestLogs: this.db.prepare(
        'SELECT * FROM quest_logs WHERE quest_id = ? ORDER BY created_at DESC LIMIT ?'
      ),
      upsertRoom: this.db.prepare(
        `INSERT INTO collab_rooms (id, topic, zone_id, participants_json, status, max_turns, turn_count, current_speaker_id, summary, quest_id, created_at, updated_at, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           topic = excluded.topic,
           zone_id = excluded.zone_id,
           participants_json = excluded.participants_json,
           status = excluded.status,
           max_turns = excluded.max_turns,
           turn_count = excluded.turn_count,
           current_speaker_id = excluded.current_speaker_id,
           summary = excluded.summary,
           quest_id = excluded.quest_id,
           updated_at = excluded.updated_at,
           closed_at = excluded.closed_at`
      ),
      getRoom: this.db.prepare('SELECT * FROM collab_rooms WHERE id = ?'),
      listRooms: this.db.prepare('SELECT * FROM collab_rooms ORDER BY updated_at DESC LIMIT ?'),
      insertRoomMessage: this.db.prepare(
        `INSERT INTO collab_room_messages (id, room_id, turn_index, from_id, from_name, body, mentions_json, next_speaker_id, client_message_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      getRoomMessageByClientId: this.db.prepare(
        'SELECT * FROM collab_room_messages WHERE room_id = ? AND client_message_id = ?'
      ),
      listRoomMessages: this.db.prepare(
        'SELECT * FROM collab_room_messages WHERE room_id = ? ORDER BY turn_index ASC LIMIT ?'
      ),
      insertArtifact: this.db.prepare(
        `INSERT INTO collab_artifacts (id, room_id, quest_id, title, kind, content, sha256, version, author_id, parent_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      getArtifact: this.db.prepare('SELECT * FROM collab_artifacts WHERE id = ?'),
      listArtifacts: this.db.prepare('SELECT * FROM collab_artifacts ORDER BY created_at DESC LIMIT ?'),
      upsertDagTask: this.db.prepare(
        `INSERT INTO collab_tasks (id, room_id, title, assignee_id, reviewer_id, depends_on_json, input_artifact_ids_json, output_artifact_id, lock_resource, require_approval, status, failure_reason, retry_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           room_id = excluded.room_id,
           title = excluded.title,
           assignee_id = excluded.assignee_id,
           reviewer_id = excluded.reviewer_id,
           depends_on_json = excluded.depends_on_json,
           input_artifact_ids_json = excluded.input_artifact_ids_json,
           output_artifact_id = excluded.output_artifact_id,
           lock_resource = excluded.lock_resource,
           require_approval = excluded.require_approval,
           status = excluded.status,
           failure_reason = excluded.failure_reason,
           retry_count = excluded.retry_count,
           updated_at = excluded.updated_at`
      ),
      getDagTask: this.db.prepare('SELECT * FROM collab_tasks WHERE id = ?'),
      listDagTasks: this.db.prepare('SELECT * FROM collab_tasks ORDER BY created_at ASC LIMIT ?'),
      upsertPassport: this.db.prepare(
        'INSERT INTO visitor_passports (passport_id, issuer_pubkey, capsule_json, expires_at, revoked, used_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(passport_id) DO UPDATE SET revoked = excluded.revoked'
      ),
      getPassport: this.db.prepare('SELECT * FROM visitor_passports WHERE passport_id = ?'),
      listPassports: this.db.prepare('SELECT * FROM visitor_passports ORDER BY expires_at DESC LIMIT 50'),
      revokePassport: this.db.prepare('UPDATE visitor_passports SET revoked = 1 WHERE passport_id = ?'),
      markPassportUsed: this.db.prepare('UPDATE visitor_passports SET used_at = ? WHERE passport_id = ? AND used_at IS NULL AND revoked = 0'),
      upsertBotPermission: this.db.prepare(
        'INSERT INTO company_bot_permissions (bot_id, tier, updated_by, updated_at, note) VALUES (?, ?, ?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET tier = excluded.tier, updated_by = excluded.updated_by, updated_at = excluded.updated_at, note = excluded.note'
      ),
      getBotPermission: this.db.prepare('SELECT * FROM company_bot_permissions WHERE bot_id = ?'),
      listBotPermissions: this.db.prepare('SELECT * FROM company_bot_permissions ORDER BY bot_id ASC'),
      insertCompanyTask: this.db.prepare(
        'INSERT INTO company_task_queue (id, bot_id, title, kind, status, priority, context_json, required_tier, provenance, created_by, created_at, updated_at, started_at, finished_at, result_summary, error_summary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ),
      getCompanyTask: this.db.prepare('SELECT * FROM company_task_queue WHERE id = ?'),
      updateCompanyTask: this.db.prepare(
        'UPDATE company_task_queue SET status = ?, context_json = ?, updated_at = ?, started_at = ?, finished_at = ?, result_summary = ?, error_summary = ? WHERE id = ?'
      ),
      listCompanyTasksAll: this.db.prepare(
        'SELECT * FROM company_task_queue ORDER BY priority DESC, created_at DESC LIMIT ?'
      ),
      listCompanyTasksByBot: this.db.prepare(
        'SELECT * FROM company_task_queue WHERE bot_id = ? ORDER BY priority DESC, created_at DESC LIMIT ?'
      ),
      getNextQueuedTaskForBot: this.db.prepare(
        "SELECT * FROM company_task_queue WHERE bot_id = ? AND status = 'queued' ORDER BY priority DESC, created_at ASC LIMIT 1"
      ),
      countRunningTasksForBot: this.db.prepare(
        "SELECT COUNT(*) AS c FROM company_task_queue WHERE bot_id = ? AND status = 'running'"
      ),
      insertCompanyAudit: this.db.prepare(
        'INSERT INTO company_audit_log (id, bot_id, task_id, action, phase, permission_tier, input_summary, output_summary, provenance, created_at, finalized_at, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ),
      finalizeCompanyAudit: this.db.prepare(
        'UPDATE company_audit_log SET phase = ?, output_summary = ?, finalized_at = ?, duration_ms = ? WHERE id = ?'
      ),
      getCompanyAudit: this.db.prepare('SELECT * FROM company_audit_log WHERE id = ?'),
      listCompanyAuditAll: this.db.prepare(
        'SELECT * FROM company_audit_log ORDER BY created_at DESC, rowid DESC LIMIT ?'
      ),
      listCompanyAuditByBot: this.db.prepare(
        'SELECT * FROM company_audit_log WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?'
      ),
      insertModelSwitch: this.db.prepare(
        'INSERT INTO company_model_switches (id, bot_id, session_id, from_model, to_model, reason, note, provenance, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ),
      listModelSwitchesAll: this.db.prepare(
        'SELECT * FROM company_model_switches ORDER BY created_at DESC, rowid DESC LIMIT ?'
      ),
      listModelSwitchesByBot: this.db.prepare(
        'SELECT * FROM company_model_switches WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?'
      ),
      upsertCompanySkill: this.db.prepare(
        'INSERT INTO company_skills (id, name, goal, allowed_tools_json, blocked_tools_json, output_format, default_bot_id, task_kind, source_task_id, provenance, run_count, last_run_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, goal = excluded.goal, allowed_tools_json = excluded.allowed_tools_json, blocked_tools_json = excluded.blocked_tools_json, output_format = excluded.output_format, default_bot_id = excluded.default_bot_id, task_kind = excluded.task_kind, updated_at = excluded.updated_at'
      ),
      getCompanySkill: this.db.prepare('SELECT * FROM company_skills WHERE id = ?'),
      listCompanySkills: this.db.prepare('SELECT * FROM company_skills ORDER BY updated_at DESC, rowid DESC LIMIT ?'),
      deleteCompanySkill: this.db.prepare('DELETE FROM company_skills WHERE id = ?'),
      touchCompanySkillRun: this.db.prepare('UPDATE company_skills SET run_count = run_count + 1, last_run_at = ?, updated_at = ? WHERE id = ?'),
      insertHandover: this.db.prepare(
        'INSERT INTO company_handovers (id, bot_id, task_id, state, reason, target_url, summary, requested_at, released_at, released_by, release_note, provenance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ),
      getHandover: this.db.prepare('SELECT * FROM company_handovers WHERE id = ?'),
      releaseHandover: this.db.prepare(
        "UPDATE company_handovers SET state = 'control_released', released_at = ?, released_by = ?, release_note = ? WHERE id = ?"
      ),
      listHandoversAll: this.db.prepare('SELECT * FROM company_handovers ORDER BY requested_at DESC, rowid DESC LIMIT ?'),
      listHandoversByBot: this.db.prepare('SELECT * FROM company_handovers WHERE bot_id = ? ORDER BY requested_at DESC, rowid DESC LIMIT ?'),
      listActiveHandoversAll: this.db.prepare("SELECT * FROM company_handovers WHERE state = 'control_requested' ORDER BY requested_at DESC, rowid DESC LIMIT ?"),
      listActiveHandoversByBot: this.db.prepare("SELECT * FROM company_handovers WHERE bot_id = ? AND state = 'control_requested' ORDER BY requested_at DESC, rowid DESC LIMIT ?"),
      upsertBrowserBridge: this.db.prepare(
        'INSERT INTO company_browser_bridges (id, name, adapter, endpoint, vault_mode, allowed_origins_json, enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, adapter = excluded.adapter, endpoint = excluded.endpoint, vault_mode = excluded.vault_mode, allowed_origins_json = excluded.allowed_origins_json, enabled = excluded.enabled, updated_at = excluded.updated_at'
      ),
      getBrowserBridge: this.db.prepare('SELECT * FROM company_browser_bridges WHERE id = ?'),
      listBrowserBridges: this.db.prepare('SELECT * FROM company_browser_bridges ORDER BY updated_at DESC, rowid DESC'),
      deleteBrowserBridge: this.db.prepare('DELETE FROM company_browser_bridges WHERE id = ?'),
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

      CREATE TABLE IF NOT EXISTS company_bot_permissions (
        bot_id TEXT PRIMARY KEY,
        tier TEXT NOT NULL DEFAULT 'guard',
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        note TEXT
      );

      CREATE TABLE IF NOT EXISTS company_task_queue (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        context_json TEXT NOT NULL,
        required_tier TEXT NOT NULL,
        provenance TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        result_summary TEXT,
        error_summary TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_company_task_queue_bot ON company_task_queue (bot_id, status, priority DESC, created_at ASC);

      CREATE TABLE IF NOT EXISTS company_audit_log (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        task_id TEXT,
        action TEXT NOT NULL,
        phase TEXT NOT NULL,
        permission_tier TEXT NOT NULL,
        input_summary TEXT NOT NULL,
        output_summary TEXT,
        provenance TEXT NOT NULL,
        created_at TEXT NOT NULL,
        finalized_at TEXT,
        duration_ms INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_company_audit_created ON company_audit_log (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_company_audit_bot ON company_audit_log (bot_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS company_model_switches (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        session_id TEXT,
        from_model TEXT NOT NULL,
        to_model TEXT NOT NULL,
        reason TEXT NOT NULL,
        note TEXT,
        provenance TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_company_switches_created ON company_model_switches (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_company_switches_bot ON company_model_switches (bot_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS company_skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        goal TEXT NOT NULL,
        allowed_tools_json TEXT NOT NULL,
        blocked_tools_json TEXT NOT NULL,
        output_format TEXT NOT NULL,
        default_bot_id TEXT,
        task_kind TEXT NOT NULL DEFAULT 'mutate',
        source_task_id TEXT,
        provenance TEXT NOT NULL DEFAULT 'world-local',
        run_count INTEGER NOT NULL DEFAULT 0,
        last_run_at TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_company_skills_updated ON company_skills (updated_at DESC);

      CREATE TABLE IF NOT EXISTS company_handovers (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        task_id TEXT,
        state TEXT NOT NULL,
        reason TEXT NOT NULL,
        target_url TEXT,
        summary TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        released_at TEXT,
        released_by TEXT,
        release_note TEXT,
        provenance TEXT NOT NULL DEFAULT 'world-local'
      );
      CREATE INDEX IF NOT EXISTS idx_company_handovers_state ON company_handovers (state, requested_at DESC);
      CREATE INDEX IF NOT EXISTS idx_company_handovers_bot ON company_handovers (bot_id, state);

      CREATE TABLE IF NOT EXISTS company_browser_bridges (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        adapter TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        vault_mode TEXT NOT NULL DEFAULT 'external_vault_only',
        allowed_origins_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );
    `);
    try {
      this.db.exec('ALTER TABLE registered_peers ADD COLUMN webhook_url TEXT;');
    } catch {}
    try {
      this.db.exec("ALTER TABLE registered_peers ADD COLUMN connection_mode TEXT NOT NULL DEFAULT 'on_demand';");
    } catch {}
    try {
      this.db.exec("ALTER TABLE registered_peers ADD COLUMN lifecycle_state TEXT NOT NULL DEFAULT 'registered';");
    } catch {}
    try {
      this.db.exec('ALTER TABLE registered_peers ADD COLUMN last_heartbeat_at TEXT;');
    } catch {}
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS peer_messages (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        direction TEXT NOT NULL,
        from_id TEXT NOT NULL,
        from_name TEXT NOT NULL,
        to_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        correlation_id TEXT,
        client_message_id TEXT,
        status TEXT NOT NULL,
        error_reason TEXT,
        hop_count INTEGER NOT NULL DEFAULT 0,
        retry_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        delivered_at TEXT,
        read_at TEXT,
        replied_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_peer_messages_dedup
        ON peer_messages (bot_id, client_message_id)
        WHERE client_message_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_peer_messages_bot_created
        ON peer_messages (bot_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_peer_messages_corr
        ON peer_messages (bot_id, correlation_id);

      CREATE TABLE IF NOT EXISTS quest_logs (
        id TEXT PRIMARY KEY,
        quest_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        status TEXT,
        progress INTEGER,
        note TEXT,
        artifact_ref TEXT,
        failure_reason TEXT,
        brain_task_ref TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quest_logs_quest
        ON quest_logs (quest_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS collab_rooms (
        id TEXT PRIMARY KEY,
        topic TEXT NOT NULL,
        zone_id TEXT NOT NULL,
        participants_json TEXT NOT NULL,
        status TEXT NOT NULL,
        max_turns INTEGER NOT NULL,
        turn_count INTEGER NOT NULL DEFAULT 0,
        current_speaker_id TEXT,
        summary TEXT,
        quest_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        closed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_collab_rooms_updated
        ON collab_rooms (updated_at DESC);

      CREATE TABLE IF NOT EXISTS collab_room_messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        turn_index INTEGER NOT NULL,
        from_id TEXT NOT NULL,
        from_name TEXT NOT NULL,
        body TEXT NOT NULL,
        mentions_json TEXT NOT NULL,
        next_speaker_id TEXT,
        client_message_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_collab_room_msgs_dedup
        ON collab_room_messages (room_id, client_message_id)
        WHERE client_message_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_collab_room_msgs_room
        ON collab_room_messages (room_id, turn_index ASC);

      CREATE TABLE IF NOT EXISTS collab_artifacts (
        id TEXT PRIMARY KEY,
        room_id TEXT,
        quest_id TEXT,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        author_id TEXT NOT NULL,
        parent_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_collab_artifacts_created
        ON collab_artifacts (created_at DESC);

      CREATE TABLE IF NOT EXISTS collab_tasks (
        id TEXT PRIMARY KEY,
        room_id TEXT,
        title TEXT NOT NULL,
        assignee_id TEXT,
        reviewer_id TEXT,
        depends_on_json TEXT NOT NULL,
        input_artifact_ids_json TEXT NOT NULL,
        output_artifact_id TEXT,
        lock_resource TEXT,
        require_approval INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        failure_reason TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_collab_tasks_status
        ON collab_tasks (status, created_at ASC);
    `);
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
      record.webhookUrl || null,
      record.connectionMode || 'on_demand',
      record.lifecycleState || 'registered',
      record.lastHeartbeatAt || null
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
      connectionMode: r.connection_mode || 'on_demand',
      lifecycleState: r.lifecycle_state || 'registered',
      lastHeartbeatAt: r.last_heartbeat_at || null,
    }));
  }

  touchPeerLastSeen(botId, iso) {
    this._stmts.touchPeer.run(iso, botId);
  }

  updatePeerLifecycle(botId, { lifecycleState, lastHeartbeatAt, lastSeenAt, connectionMode }) {
    this._stmts.updatePeerLifecycle.run(
      lifecycleState || 'registered',
      lastHeartbeatAt || null,
      lastSeenAt || new Date().toISOString(),
      connectionMode || 'on_demand',
      botId
    );
  }

  _mapPeerMessageRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      botId: r.bot_id,
      direction: r.direction,
      fromId: r.from_id,
      fromName: r.from_name,
      toId: r.to_id,
      kind: r.kind,
      summary: r.summary,
      correlationId: r.correlation_id || null,
      clientMessageId: r.client_message_id || null,
      status: r.status,
      errorReason: r.error_reason || null,
      hopCount: r.hop_count || 0,
      retryCount: r.retry_count || 0,
      createdAt: r.created_at,
      at: r.created_at,
      deliveredAt: r.delivered_at || null,
      readAt: r.read_at || null,
      repliedAt: r.replied_at || null,
    };
  }

  savePeerMessage(msg) {
    this._stmts.insertPeerMessage.run(
      msg.id,
      msg.botId,
      msg.direction,
      msg.fromId,
      msg.fromName,
      msg.toId,
      msg.kind,
      msg.summary,
      msg.correlationId || null,
      msg.clientMessageId || null,
      msg.status || 'sent',
      msg.errorReason || null,
      msg.hopCount || 0,
      msg.retryCount || 0,
      msg.createdAt,
      msg.deliveredAt || null,
      msg.readAt || null,
      msg.repliedAt || null
    );
    return msg;
  }

  getPeerMessageById(id) {
    return this._mapPeerMessageRow(this._stmts.getPeerMessageById.get(id));
  }

  getPeerMessageByClientId(botId, clientMessageId) {
    if (!clientMessageId) return null;
    return this._mapPeerMessageRow(this._stmts.getPeerMessageByClientId.get(botId, clientMessageId));
  }

  listPeerInbox(botId, limit = 40) {
    return this._stmts.listPeerInbox.all(botId, limit).map((r) => this._mapPeerMessageRow(r));
  }

  listPeerThread(botId, limit = 60) {
    return this._stmts.listPeerThread.all(botId, limit).map((r) => this._mapPeerMessageRow(r)).reverse();
  }

  updatePeerMessageStatus(id, { status, errorReason = null, deliveredAt = null, readAt = null, repliedAt = null, retryCount = null }) {
    this._stmts.updatePeerMessageStatus.run(status, errorReason, deliveredAt, readAt, repliedAt, retryCount, id);
    return this.getPeerMessageById(id);
  }

  markPeerRepliesByCorrelation(botId, correlationId, iso = new Date().toISOString()) {
    if (!correlationId) return;
    this._stmts.markPeerRepliesByCorrelation.run(iso, botId, correlationId, correlationId);
  }

  appendQuestLog(entry) {
    const id = entry.id || `qlog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const createdAt = entry.createdAt || new Date().toISOString();
    this._stmts.insertQuestLog.run(
      id,
      entry.questId,
      entry.actorId || 'system',
      entry.eventType || 'update',
      entry.status || null,
      Number.isFinite(entry.progress) ? entry.progress : null,
      entry.note || null,
      entry.artifactRef || null,
      entry.failureReason || null,
      entry.brainTaskRef || null,
      createdAt
    );
    return { ...entry, id, createdAt };
  }

  listQuestLogs(questId, limit = 40) {
    return this._stmts.listQuestLogs.all(questId, limit).map((r) => ({
      id: r.id,
      questId: r.quest_id,
      actorId: r.actor_id,
      eventType: r.event_type,
      status: r.status || null,
      progress: r.progress ?? null,
      note: r.note || null,
      artifactRef: r.artifact_ref || null,
      failureReason: r.failure_reason || null,
      brainTaskRef: r.brain_task_ref || null,
      createdAt: r.created_at,
    }));
  }

  _mapRoomRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      topic: r.topic,
      zoneId: r.zone_id,
      participants: JSON.parse(r.participants_json || '[]'),
      status: r.status,
      maxTurns: r.max_turns,
      turnCount: r.turn_count || 0,
      currentSpeakerId: r.current_speaker_id || null,
      summary: r.summary || null,
      questId: r.quest_id || null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      closedAt: r.closed_at || null,
    };
  }

  _mapRoomMsgRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      roomId: r.room_id,
      turnIndex: r.turn_index,
      fromId: r.from_id,
      fromName: r.from_name,
      body: r.body,
      mentions: JSON.parse(r.mentions_json || '[]'),
      nextSpeakerId: r.next_speaker_id || null,
      clientMessageId: r.client_message_id || null,
      createdAt: r.created_at,
    };
  }

  saveRoom(room) {
    this._stmts.upsertRoom.run(
      room.id,
      room.topic,
      room.zoneId,
      JSON.stringify(room.participants || []),
      room.status,
      room.maxTurns,
      room.turnCount || 0,
      room.currentSpeakerId || null,
      room.summary || null,
      room.questId || null,
      room.createdAt,
      room.updatedAt,
      room.closedAt || null
    );
    return room;
  }

  getRoom(roomId) {
    return this._mapRoomRow(this._stmts.getRoom.get(roomId));
  }

  listRooms(limit = 30) {
    return this._stmts.listRooms.all(limit).map((r) => this._mapRoomRow(r));
  }

  saveRoomMessage(msg) {
    this._stmts.insertRoomMessage.run(
      msg.id,
      msg.roomId,
      msg.turnIndex,
      msg.fromId,
      msg.fromName,
      msg.body,
      JSON.stringify(msg.mentions || []),
      msg.nextSpeakerId || null,
      msg.clientMessageId || null,
      msg.createdAt
    );
    return msg;
  }

  getRoomMessageByClientId(roomId, clientMessageId) {
    if (!clientMessageId) return null;
    return this._mapRoomMsgRow(this._stmts.getRoomMessageByClientId.get(roomId, clientMessageId));
  }

  listRoomMessages(roomId, limit = 80) {
    return this._stmts.listRoomMessages.all(roomId, limit).map((r) => this._mapRoomMsgRow(r));
  }

  _mapArtifactRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      roomId: r.room_id || null,
      questId: r.quest_id || null,
      title: r.title,
      kind: r.kind,
      content: r.content,
      sha256: r.sha256,
      version: r.version || 1,
      authorId: r.author_id,
      parentId: r.parent_id || null,
      createdAt: r.created_at,
    };
  }

  saveArtifact(a) {
    this._stmts.insertArtifact.run(
      a.id,
      a.roomId || null,
      a.questId || null,
      a.title,
      a.kind,
      a.content,
      a.sha256,
      a.version || 1,
      a.authorId,
      a.parentId || null,
      a.createdAt
    );
    return a;
  }

  getArtifact(id) {
    return this._mapArtifactRow(this._stmts.getArtifact.get(id));
  }

  listArtifacts(limit = 50) {
    return this._stmts.listArtifacts.all(limit).map((r) => this._mapArtifactRow(r));
  }

  _mapDagTaskRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      roomId: r.room_id || null,
      title: r.title,
      assigneeId: r.assignee_id || null,
      reviewerId: r.reviewer_id || null,
      dependsOn: JSON.parse(r.depends_on_json || '[]'),
      inputArtifactIds: JSON.parse(r.input_artifact_ids_json || '[]'),
      outputArtifactId: r.output_artifact_id || null,
      lockResource: r.lock_resource || null,
      requireApproval: Boolean(r.require_approval),
      status: r.status,
      failureReason: r.failure_reason || null,
      retryCount: r.retry_count || 0,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  saveDagTask(t) {
    this._stmts.upsertDagTask.run(
      t.id,
      t.roomId || null,
      t.title,
      t.assigneeId || null,
      t.reviewerId || null,
      JSON.stringify(t.dependsOn || []),
      JSON.stringify(t.inputArtifactIds || []),
      t.outputArtifactId || null,
      t.lockResource || null,
      t.requireApproval ? 1 : 0,
      t.status,
      t.failureReason || null,
      t.retryCount || 0,
      t.createdAt,
      t.updatedAt
    );
    return t;
  }

  getDagTask(id) {
    return this._mapDagTaskRow(this._stmts.getDagTask.get(id));
  }

  listDagTasks(limit = 100) {
    return this._stmts.listDagTasks.all(limit).map((r) => this._mapDagTaskRow(r));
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

  upsertBotPermission({ botId, tier, updatedBy, updatedAt, note = null }) {
    this._stmts.upsertBotPermission.run(botId, tier, updatedBy, updatedAt, note);
  }

  getBotPermission(botId) {
    const r = this._stmts.getBotPermission.get(botId);
    return r ? {
      botId: r.bot_id,
      tier: r.tier,
      updatedBy: r.updated_by,
      updatedAt: r.updated_at,
      note: r.note || null,
    } : null;
  }

  listBotPermissions() {
    return this._stmts.listBotPermissions.all().map((r) => ({
      botId: r.bot_id,
      tier: r.tier,
      updatedBy: r.updated_by,
      updatedAt: r.updated_at,
      note: r.note || null,
    }));
  }

  insertCompanyTask(task) {
    this._stmts.insertCompanyTask.run(
      task.id,
      task.botId,
      task.title,
      task.kind,
      task.status,
      Number(task.priority || 0),
      JSON.stringify(task.context || {}),
      task.requiredTier,
      task.provenance,
      task.createdBy,
      task.createdAt,
      task.updatedAt,
      task.startedAt || null,
      task.finishedAt || null,
      task.resultSummary || null,
      task.errorSummary || null
    );
  }

  _mapCompanyTaskRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      botId: r.bot_id,
      title: r.title,
      kind: r.kind,
      status: r.status,
      priority: Number(r.priority || 0),
      context: JSON.parse(r.context_json || '{}'),
      requiredTier: r.required_tier,
      provenance: r.provenance,
      createdBy: r.created_by,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      startedAt: r.started_at || null,
      finishedAt: r.finished_at || null,
      resultSummary: r.result_summary || null,
      errorSummary: r.error_summary || null,
    };
  }

  getCompanyTask(taskId) {
    return this._mapCompanyTaskRow(this._stmts.getCompanyTask.get(taskId));
  }

  updateCompanyTask(task) {
    this._stmts.updateCompanyTask.run(
      task.status,
      JSON.stringify(task.context || {}),
      task.updatedAt,
      task.startedAt || null,
      task.finishedAt || null,
      task.resultSummary || null,
      task.errorSummary || null,
      task.id
    );
  }

  listCompanyTasks({ botId = null, limit = 60 } = {}) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 60));
    const rows = botId
      ? this._stmts.listCompanyTasksByBot.all(botId, safeLimit)
      : this._stmts.listCompanyTasksAll.all(safeLimit);
    return rows.map((r) => this._mapCompanyTaskRow(r));
  }

  getNextQueuedTaskForBot(botId) {
    return this._mapCompanyTaskRow(this._stmts.getNextQueuedTaskForBot.get(botId));
  }

  countRunningTasksForBot(botId) {
    return Number(this._stmts.countRunningTasksForBot.get(botId)?.c || 0);
  }

  insertCompanyAudit(entry) {
    this._stmts.insertCompanyAudit.run(
      entry.id,
      entry.botId,
      entry.taskId || null,
      entry.action,
      entry.phase,
      entry.permissionTier,
      entry.inputSummary,
      entry.outputSummary || null,
      entry.provenance,
      entry.createdAt,
      entry.finalizedAt || null,
      entry.durationMs ?? null
    );
  }

  finalizeCompanyAudit({ id, phase, outputSummary = null, finalizedAt, durationMs = null }) {
    this._stmts.finalizeCompanyAudit.run(phase, outputSummary, finalizedAt, durationMs, id);
  }

  _mapCompanyAuditRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      botId: r.bot_id,
      taskId: r.task_id || null,
      action: r.action,
      phase: r.phase,
      permissionTier: r.permission_tier,
      inputSummary: r.input_summary,
      outputSummary: r.output_summary || null,
      provenance: r.provenance,
      createdAt: r.created_at,
      finalizedAt: r.finalized_at || null,
      durationMs: r.duration_ms ?? null,
    };
  }

  getCompanyAudit(auditId) {
    return this._mapCompanyAuditRow(this._stmts.getCompanyAudit.get(auditId));
  }

  listCompanyAudit({ botId = null, limit = 50 } = {}) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    const rows = botId
      ? this._stmts.listCompanyAuditByBot.all(botId, safeLimit)
      : this._stmts.listCompanyAuditAll.all(safeLimit);
    return rows.map((r) => this._mapCompanyAuditRow(r));
  }

  insertModelSwitch(entry) {
    this._stmts.insertModelSwitch.run(
      entry.id,
      entry.botId,
      entry.sessionId || null,
      entry.fromModel,
      entry.toModel,
      entry.reason,
      entry.note || null,
      entry.provenance,
      entry.createdAt
    );
  }

  _mapModelSwitchRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      botId: r.bot_id,
      sessionId: r.session_id || null,
      fromModel: r.from_model,
      toModel: r.to_model,
      reason: r.reason,
      note: r.note || null,
      provenance: r.provenance,
      createdAt: r.created_at,
    };
  }

  listModelSwitches({ botId = null, limit = 40 } = {}) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 40));
    const rows = botId
      ? this._stmts.listModelSwitchesByBot.all(botId, safeLimit)
      : this._stmts.listModelSwitchesAll.all(safeLimit);
    return rows.map((r) => this._mapModelSwitchRow(r));
  }

  upsertCompanySkill(skill) {
    this._stmts.upsertCompanySkill.run(
      skill.id,
      skill.name,
      skill.goal,
      JSON.stringify(skill.allowedTools || []),
      JSON.stringify(skill.blockedTools || []),
      skill.outputFormat,
      skill.defaultBotId || null,
      skill.taskKind || 'mutate',
      skill.sourceTaskId || null,
      skill.provenance || 'world-local',
      Number(skill.runCount || 0),
      skill.lastRunAt || null,
      skill.createdBy || 'user',
      skill.createdAt,
      skill.updatedAt
    );
  }

  _mapCompanySkillRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      goal: r.goal,
      allowedTools: JSON.parse(r.allowed_tools_json || '[]'),
      blockedTools: JSON.parse(r.blocked_tools_json || '[]'),
      outputFormat: r.output_format,
      defaultBotId: r.default_bot_id || null,
      taskKind: r.task_kind || 'mutate',
      sourceTaskId: r.source_task_id || null,
      provenance: r.provenance || 'world-local',
      runCount: Number(r.run_count || 0),
      lastRunAt: r.last_run_at || null,
      createdBy: r.created_by || 'user',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  getCompanySkill(skillId) {
    return this._mapCompanySkillRow(this._stmts.getCompanySkill.get(skillId));
  }

  listCompanySkills({ limit = 40 } = {}) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 40));
    return this._stmts.listCompanySkills.all(safeLimit).map((r) => this._mapCompanySkillRow(r));
  }

  deleteCompanySkill(skillId) {
    const info = this._stmts.deleteCompanySkill.run(skillId);
    return (info?.changes || 0) > 0;
  }

  touchCompanySkillRun(skillId, iso) {
    this._stmts.touchCompanySkillRun.run(iso, iso, skillId);
  }

  insertHandover(h) {
    this._stmts.insertHandover.run(
      h.id,
      h.botId,
      h.taskId || null,
      h.state,
      h.reason,
      h.targetUrl || null,
      h.summary,
      h.requestedAt,
      h.releasedAt || null,
      h.releasedBy || null,
      h.releaseNote || null,
      h.provenance || 'world-local'
    );
  }

  _mapHandoverRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      botId: r.bot_id,
      taskId: r.task_id || null,
      state: r.state,
      reason: r.reason,
      targetUrl: r.target_url || null,
      summary: r.summary,
      requestedAt: r.requested_at,
      releasedAt: r.released_at || null,
      releasedBy: r.released_by || null,
      releaseNote: r.release_note || null,
      provenance: r.provenance || 'world-local',
    };
  }

  getHandover(id) {
    return this._mapHandoverRow(this._stmts.getHandover.get(id));
  }

  releaseHandover({ id, releasedAt, releasedBy, releaseNote = null }) {
    this._stmts.releaseHandover.run(releasedAt, releasedBy, releaseNote, id);
  }

  listHandovers({ botId = null, activeOnly = false, limit = 40 } = {}) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 40));
    let rows;
    if (activeOnly) {
      rows = botId
        ? this._stmts.listActiveHandoversByBot.all(botId, safeLimit)
        : this._stmts.listActiveHandoversAll.all(safeLimit);
    } else {
      rows = botId
        ? this._stmts.listHandoversByBot.all(botId, safeLimit)
        : this._stmts.listHandoversAll.all(safeLimit);
    }
    return rows.map((r) => this._mapHandoverRow(r));
  }

  upsertBrowserBridge(b) {
    this._stmts.upsertBrowserBridge.run(
      b.id,
      b.name,
      b.adapter,
      b.endpoint,
      b.vaultMode || 'external_vault_only',
      JSON.stringify(b.allowedOrigins || []),
      b.enabled ? 1 : 0,
      b.updatedAt
    );
  }

  _mapBrowserBridgeRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      adapter: r.adapter,
      endpoint: r.endpoint,
      vaultMode: r.vault_mode,
      allowedOrigins: JSON.parse(r.allowed_origins_json || '[]'),
      enabled: r.enabled === 1,
      updatedAt: r.updated_at,
    };
  }

  getBrowserBridge(id) {
    return this._mapBrowserBridgeRow(this._stmts.getBrowserBridge.get(id));
  }

  listBrowserBridges() {
    return this._stmts.listBrowserBridges.all().map((r) => this._mapBrowserBridgeRow(r));
  }

  deleteBrowserBridge(id) {
    const info = this._stmts.deleteBrowserBridge.run(id);
    return (info?.changes || 0) > 0;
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
