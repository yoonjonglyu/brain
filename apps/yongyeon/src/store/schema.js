// apps/yongyeon/src/store/schema.js
// Idempotent SQLite DDL migrations for all 29 Yongyeon tables and indexes.

export function migrateYongyeonSchema(db) {
  db.exec(`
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
    db.exec('ALTER TABLE visitor_passports ADD COLUMN used_at TEXT;');
  } catch {}
  db.exec(`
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
    db.exec('ALTER TABLE registered_peers ADD COLUMN webhook_url TEXT;');
  } catch {}
  try {
    db.exec("ALTER TABLE registered_peers ADD COLUMN connection_mode TEXT NOT NULL DEFAULT 'on_demand';");
  } catch {}
  try {
    db.exec("ALTER TABLE registered_peers ADD COLUMN lifecycle_state TEXT NOT NULL DEFAULT 'registered';");
  } catch {}
  try {
    db.exec('ALTER TABLE registered_peers ADD COLUMN last_heartbeat_at TEXT;');
  } catch {}
  db.exec(`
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

    CREATE TABLE IF NOT EXISTS play_progression (
      profile_id TEXT PRIMARY KEY DEFAULT 'default',
      jade INTEGER NOT NULL DEFAULT 35,
      total_jade INTEGER NOT NULL DEFAULT 35,
      sessions INTEGER NOT NULL DEFAULT 0,
      streak INTEGER NOT NULL DEFAULT 0,
      equipped_title TEXT,
      migrated_legacy_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS play_reward_ledger (
      source_ref TEXT PRIMARY KEY,
      source_kind TEXT NOT NULL,
      jade_delta INTEGER NOT NULL DEFAULT 0,
      detail_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_play_reward_ledger_created
      ON play_reward_ledger (created_at DESC);

    CREATE TABLE IF NOT EXISTS play_inventory (
      item_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title_json TEXT NOT NULL,
      source_ref TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      meta_json TEXT,
      acquired_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_play_inventory_kind
      ON play_inventory (kind, acquired_at DESC);

    CREATE TABLE IF NOT EXISTS play_codex (
      entry_id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      title_json TEXT NOT NULL,
      rarity TEXT NOT NULL DEFAULT 'common',
      count INTEGER NOT NULL DEFAULT 1,
      best_score INTEGER,
      meta_json TEXT,
      first_discovered_at TEXT NOT NULL,
      last_updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_play_codex_category
      ON play_codex (category, last_updated_at DESC);

    CREATE TABLE IF NOT EXISTS work_item_receipts (
      item_id TEXT PRIMARY KEY,
      item_source TEXT NOT NULL,
      brain_task_ref TEXT,
      execution_receipt_ref TEXT NOT NULL,
      receipt_summary TEXT,
      linked_by TEXT NOT NULL,
      linked_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_work_item_receipts_source
      ON work_item_receipts (item_source, linked_at DESC);

    CREATE TABLE IF NOT EXISTS play_photo_gallery (
      id TEXT PRIMARY KEY,
      caption TEXT NOT NULL,
      filter TEXT NOT NULL DEFAULT 'clean',
      zone_id TEXT NOT NULL DEFAULT 'pond',
      mime_type TEXT NOT NULL,
      ext TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_play_photo_gallery_created
      ON play_photo_gallery (created_at DESC);

    CREATE TABLE IF NOT EXISTS work_whiteboard_notes (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL DEFAULT 'user',
      author_name TEXT NOT NULL DEFAULT 'User',
      zone_id TEXT NOT NULL DEFAULT 'craft',
      color TEXT NOT NULL DEFAULT 'amber',
      text TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_work_whiteboard_created
      ON work_whiteboard_notes (pinned DESC, created_at DESC);

    CREATE TABLE IF NOT EXISTS work_focus_sessions (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL DEFAULT 'user',
      title TEXT NOT NULL,
      planned_minutes INTEGER NOT NULL,
      completed_minutes INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      notes TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_work_focus_completed
      ON work_focus_sessions (completed_at DESC);
  `);
}
