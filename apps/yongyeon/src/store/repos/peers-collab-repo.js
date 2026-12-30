// apps/yongyeon/src/store/repos/peers-collab-repo.js
// Repository for registered_peers, peer_messages, quest_logs, collab_rooms/messages, collab_artifacts/tasks, and visitor_passports.

export function preparePeersCollabStatements(db) {
  const unread = "bot_id = ? AND direction = 'inbound_to_peer' AND status IN ('sent', 'delivered', 'awaiting_reply', 'failed')";
  return {
    countPeerInbox: db.prepare(`SELECT COUNT(*) AS total FROM peer_messages WHERE ${unread}`),
    upsertPeer: db.prepare(
      'INSERT INTO registered_peers (bot_id, name, role, adapter, trust_scope, accent_color, bio, capabilities_json, token_hash_hex, registered_at, last_seen_at, webhook_url, connection_mode, lifecycle_state, last_heartbeat_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET name = excluded.name, role = excluded.role, adapter = excluded.adapter, trust_scope = excluded.trust_scope, accent_color = excluded.accent_color, bio = excluded.bio, capabilities_json = excluded.capabilities_json, token_hash_hex = excluded.token_hash_hex, last_seen_at = excluded.last_seen_at, webhook_url = excluded.webhook_url, connection_mode = excluded.connection_mode, lifecycle_state = excluded.lifecycle_state, last_heartbeat_at = excluded.last_heartbeat_at'
    ),
    deletePeer: db.prepare('DELETE FROM registered_peers WHERE bot_id = ?'),
    listPeers: db.prepare('SELECT * FROM registered_peers ORDER BY registered_at ASC'),
    touchPeer: db.prepare('UPDATE registered_peers SET last_seen_at = ? WHERE bot_id = ?'),
    updatePeerLifecycle: db.prepare(
      'UPDATE registered_peers SET lifecycle_state = ?, last_heartbeat_at = ?, last_seen_at = ?, connection_mode = ? WHERE bot_id = ?'
    ),
    insertPeerMessage: db.prepare(
      `INSERT INTO peer_messages (
        id, bot_id, direction, from_id, from_name, to_id, kind, summary,
        correlation_id, client_message_id, status, error_reason,
        hop_count, retry_count, created_at, delivered_at, read_at, replied_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ),
    getPeerMessageById: db.prepare('SELECT * FROM peer_messages WHERE id = ?'),
    getPeerMessageByClientId: db.prepare(
      'SELECT * FROM peer_messages WHERE bot_id = ? AND client_message_id = ?'
    ),
    listPeerInbox: db.prepare(
      `SELECT * FROM peer_messages
       WHERE ${unread}
       ORDER BY created_at ASC, rowid ASC LIMIT ?`
    ),
    listPeerThread: db.prepare(
      `SELECT * FROM peer_messages WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`
    ),
    updatePeerMessageStatus: db.prepare(
      `UPDATE peer_messages SET status = ?, error_reason = ?,
       delivered_at = COALESCE(?, delivered_at), read_at = COALESCE(?, read_at),
       replied_at = COALESCE(?, replied_at), retry_count = COALESCE(?, retry_count)
       WHERE id = ? AND status NOT IN ('read', 'replied')
       AND NOT (status = 'delivered' AND ? = 'failed')`
    ),
    markPeerRepliesByCorrelation: db.prepare(
      `UPDATE peer_messages SET status = 'replied', error_reason = NULL, replied_at = COALESCE(replied_at, ?)
       WHERE bot_id = ? AND direction = 'inbound_to_peer' AND from_id = ? AND (id = ? OR correlation_id = ?)`
    ),
    insertQuestLog: db.prepare(
      `INSERT INTO quest_logs (id, quest_id, actor_id, event_type, status, progress, note, artifact_ref, failure_reason, brain_task_ref, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ),
    listQuestLogs: db.prepare(
      'SELECT * FROM quest_logs WHERE quest_id = ? ORDER BY created_at DESC LIMIT ?'
    ),
    upsertRoom: db.prepare(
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
    getRoom: db.prepare('SELECT * FROM collab_rooms WHERE id = ?'),
    listRooms: db.prepare('SELECT * FROM collab_rooms ORDER BY updated_at DESC LIMIT ?'),
    insertRoomMessage: db.prepare(
      `INSERT INTO collab_room_messages (id, room_id, turn_index, from_id, from_name, body, mentions_json, next_speaker_id, client_message_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ),
    getRoomMessageByClientId: db.prepare(
      'SELECT * FROM collab_room_messages WHERE room_id = ? AND client_message_id = ?'
    ),
    listRoomMessages: db.prepare(
      'SELECT * FROM collab_room_messages WHERE room_id = ? ORDER BY turn_index ASC LIMIT ?'
    ),
    insertArtifact: db.prepare(
      `INSERT INTO collab_artifacts (id, room_id, quest_id, title, kind, content, sha256, version, author_id, parent_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ),
    getArtifact: db.prepare('SELECT * FROM collab_artifacts WHERE id = ?'),
    listArtifacts: db.prepare('SELECT * FROM collab_artifacts ORDER BY created_at DESC LIMIT ?'),
    upsertDagTask: db.prepare(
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
    getDagTask: db.prepare('SELECT * FROM collab_tasks WHERE id = ?'),
    listDagTasks: db.prepare('SELECT * FROM collab_tasks ORDER BY created_at ASC LIMIT ?'),
    upsertPassport: db.prepare(
      'INSERT INTO visitor_passports (passport_id, issuer_pubkey, capsule_json, expires_at, revoked, used_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(passport_id) DO UPDATE SET revoked = excluded.revoked'
    ),
    getPassport: db.prepare('SELECT * FROM visitor_passports WHERE passport_id = ?'),
    listPassports: db.prepare('SELECT * FROM visitor_passports ORDER BY expires_at DESC LIMIT 50'),
    revokePassport: db.prepare('UPDATE visitor_passports SET revoked = 1 WHERE passport_id = ?'),
    markPassportUsed: db.prepare('UPDATE visitor_passports SET used_at = ? WHERE passport_id = ? AND used_at IS NULL AND revoked = 0'),
  };
}

function mapPeerMessageRow(r) {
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

function mapRoomRow(r) {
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

function mapRoomMsgRow(r) {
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

function mapArtifactRow(r) {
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

function mapDagTaskRow(r) {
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

export function createPeersCollabRepo(stmts) {
  const getPeerMessageById = (id) => mapPeerMessageRow(stmts.getPeerMessageById.get(id));

  return {
    savePeerRecord(record) {
      stmts.upsertPeer.run(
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
    },
    deletePeerRecord(botId) {
      stmts.deletePeer.run(botId);
    },
    listPeerRecords() {
      return stmts.listPeers.all().map((r) => ({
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
    },
    touchPeerLastSeen(botId, iso) {
      stmts.touchPeer.run(iso, botId);
    },
    updatePeerLifecycle(botId, { lifecycleState, lastHeartbeatAt, lastSeenAt, connectionMode }) {
      stmts.updatePeerLifecycle.run(
        lifecycleState || 'registered',
        lastHeartbeatAt || null,
        lastSeenAt || new Date().toISOString(),
        connectionMode || 'on_demand',
        botId
      );
    },
    savePeerMessage(msg) {
      stmts.insertPeerMessage.run(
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
    },
    getPeerMessageById,
    getPeerMessageByClientId(botId, clientMessageId) {
      if (!clientMessageId) return null;
      return mapPeerMessageRow(stmts.getPeerMessageByClientId.get(botId, clientMessageId));
    },
    countPeerInbox(botId) {
      return stmts.countPeerInbox.get(botId).total;
    },
    listPeerInbox(botId, limit = 40) {
      return stmts.listPeerInbox.all(botId, limit).map(mapPeerMessageRow);
    },
    listPeerThread(botId, limit = 60) {
      return stmts.listPeerThread.all(botId, limit).map(mapPeerMessageRow).reverse();
    },
    updatePeerMessageStatus(id, { status, errorReason = null, deliveredAt = null, readAt = null, repliedAt = null, retryCount = null }) {
      stmts.updatePeerMessageStatus.run(status, errorReason, deliveredAt, readAt, repliedAt, retryCount, id, status);
      return getPeerMessageById(id);
    },
    markPeerRepliesByCorrelation(botId, correlationId, iso, recipientId) {
      if (!correlationId) return;
      stmts.markPeerRepliesByCorrelation.run(iso, botId, recipientId, correlationId, correlationId);
    },
    appendQuestLog(entry) {
      const id = entry.id || `qlog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const createdAt = entry.createdAt || new Date().toISOString();
      stmts.insertQuestLog.run(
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
    },
    listQuestLogs(questId, limit = 40) {
      return stmts.listQuestLogs.all(questId, limit).map((r) => ({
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
    },
    saveRoom(room) {
      stmts.upsertRoom.run(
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
    },
    getRoom(roomId) {
      return mapRoomRow(stmts.getRoom.get(roomId));
    },
    listRooms(limit = 30) {
      return stmts.listRooms.all(limit).map(mapRoomRow);
    },
    saveRoomMessage(msg) {
      stmts.insertRoomMessage.run(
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
    },
    getRoomMessageByClientId(roomId, clientMessageId) {
      if (!clientMessageId) return null;
      return mapRoomMsgRow(stmts.getRoomMessageByClientId.get(roomId, clientMessageId));
    },
    listRoomMessages(roomId, limit = 80) {
      return stmts.listRoomMessages.all(roomId, limit).map(mapRoomMsgRow);
    },
    saveArtifact(a) {
      stmts.insertArtifact.run(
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
    },
    getArtifact(id) {
      return mapArtifactRow(stmts.getArtifact.get(id));
    },
    listArtifacts(limit = 50) {
      return stmts.listArtifacts.all(limit).map(mapArtifactRow);
    },
    saveDagTask(t) {
      stmts.upsertDagTask.run(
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
    },
    getDagTask(id) {
      return mapDagTaskRow(stmts.getDagTask.get(id));
    },
    listDagTasks(limit = 100) {
      return stmts.listDagTasks.all(limit).map(mapDagTaskRow);
    },
    savePassport({ passportId, issuerPubKey, capsule, expiresAt, revoked = false, usedAt = null }) {
      stmts.upsertPassport.run(passportId, issuerPubKey, JSON.stringify(capsule), expiresAt, revoked ? 1 : 0, usedAt);
    },
    getPassport(passportId) {
      const r = stmts.getPassport.get(passportId);
      return r ? {
        passportId: r.passport_id,
        issuerPubKey: r.issuer_pubkey,
        capsule: JSON.parse(r.capsule_json),
        expiresAt: r.expires_at,
        revoked: r.revoked === 1,
        usedAt: r.used_at || null,
      } : null;
    },
    markPassportUsed(passportId, usedAt = new Date().toISOString()) {
      const info = stmts.markPassportUsed.run(usedAt, passportId);
      return (info?.changes || 0) > 0;
    },
    listPassports() {
      return stmts.listPassports.all().map((r) => ({
        passportId: r.passport_id,
        issuerPubKey: r.issuer_pubkey,
        capsule: JSON.parse(r.capsule_json),
        expiresAt: r.expires_at,
        revoked: r.revoked === 1,
      }));
    },
    revokePassport(passportId) {
      const info = stmts.revokePassport.run(passportId);
      return (info?.changes || 0) > 0;
    },
  };
}
