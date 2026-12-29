// apps/yongyeon/src/store/repos/core-world-repo.js
// Repository for world_meta, zones, entities, world_objects, world_events, world_snapshots, and rollout_traces.
// Pure persistence layer: kernel seed/transition hooks are injected to prevent kernel <-> store coupling.

export function prepareCoreWorldStatements(db) {
  return {
    getMeta: db.prepare('SELECT value FROM world_meta WHERE key = ?'),
    upsertMeta: db.prepare(
      'INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ),
    countZones: db.prepare('SELECT COUNT(*) AS c FROM zones'),
    insZone: db.prepare(
      'INSERT INTO zones (id, name, trust_tier, layout_json, ambient_json) VALUES (?, ?, ?, ?, ?)'
    ),
    clearEntities: db.prepare('DELETE FROM entities'),
    clearObjects: db.prepare('DELETE FROM world_objects'),
    insEntity: db.prepare(
      'INSERT INTO entities (id, kind, name, zone_id, pos_json, state_json, source_ref, ephemeral) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    insObj: db.prepare(
      'INSERT INTO world_objects (id, zone_id, kind, title, affordances_json, state_json, provenance_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ),
    insEvent: db.prepare(
      'INSERT OR REPLACE INTO world_events (seq, ts, actor_id, action_type, summary, payload_json, delta_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ),
    upsertSnapshot: db.prepare(
      'INSERT INTO world_snapshots (seq, state_json, created_at) VALUES (?, ?, ?) ON CONFLICT(seq) DO UPDATE SET state_json = excluded.state_json'
    ),
    pruneSnapshots: db.prepare(
      'DELETE FROM world_snapshots WHERE seq > 0 AND seq NOT IN (SELECT seq FROM world_snapshots WHERE seq > 0 ORDER BY seq DESC LIMIT 50)'
    ),
    listEvents: db.prepare(
      'SELECT seq, ts, actor_id, action_type, summary, payload_json, delta_json FROM world_events ORDER BY seq DESC LIMIT ?'
    ),
    upsertTrace: db.prepare(
      'INSERT INTO rollout_traces (id, base_seq, goal, actions_json, predicted_score, actual_outcome, prediction_error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET actual_outcome = excluded.actual_outcome, prediction_error = excluded.prediction_error'
    ),
    getTrace: db.prepare('SELECT * FROM rollout_traces WHERE id = ?'),
    listTraces: db.prepare('SELECT * FROM rollout_traces ORDER BY created_at DESC LIMIT ?'),
  };
}

export function createCoreWorldRepo(db, stmts, { createInitialState = null, applyTransition = null } = {}) {
  return {
    _persistState(state) {
      const { upsertMeta, countZones, insZone, clearEntities, clearObjects, insEntity, insObj } = stmts;
      upsertMeta.run('schema_version', String(state.schemaVersion || 1));
      upsertMeta.run('world_id', String(state.worldId));
      upsertMeta.run('tick_seq', String(state.clock.tickSeq));
      upsertMeta.run('seed', String(state.seed));
      upsertMeta.run('updated_at', String(state.clock.nowIso));
      upsertMeta.run('state_json', JSON.stringify(state));

      const zoneCount = Number(countZones.get()?.c || 0);
      if (zoneCount !== state.zones.length) {
        db.exec('DELETE FROM zones;');
        for (const z of state.zones) {
          insZone.run(
            z.id,
            z.name,
            z.trustTier,
            JSON.stringify({ ...z.layout, enName: z.enName, drive: z.drive, description: z.description, adjacent: z.adjacent }),
            JSON.stringify(z.ambient || {})
          );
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
    },
    _saveSnapshot(state) {
      stmts.upsertSnapshot.run(state.clock.tickSeq, JSON.stringify(state), state.clock.nowIso);
      stmts.pruneSnapshots.run();
      try {
        db.exec('PRAGMA wal_checkpoint(PASSIVE);');
      } catch {}
    },
    _persistTransition(action, result) {
      this._persistState(result.nextState);
      for (const ev of result.events) {
        stmts.insEvent.run(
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
    },
    loadOrInit(seedOptions = {}) {
      const metaRow = stmts.getMeta.get('state_json');
      if (metaRow?.value) {
        return JSON.parse(metaRow.value);
      }
      if (typeof createInitialState !== 'function') {
        throw new Error('SqliteWorldStore.loadOrInit requires an injected createInitialState function');
      }
      const initial = createInitialState(seedOptions);
      this._persistState(initial);
      this._saveSnapshot(initial);
      return initial;
    },
    commitTransition(action, result) {
      if (!result.ok) return;
      return this.commitTransitions([{ action, result }], { expectedSeq: result.nextState.clock.tickSeq - 1 });
    },
    commitTransitions(transitions, { expectedSeq, trace } = {}) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (expectedSeq !== undefined) {
          const row = stmts.getMeta.get('tick_seq');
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
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    listEvents(limit = 40) {
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 40));
      const rows = stmts.listEvents.all(safeLimit);
      return rows.map((r) => ({
        seq: r.seq,
        ts: r.ts,
        actorId: r.actor_id,
        actionType: r.action_type,
        summary: r.summary,
        payload: JSON.parse(r.payload_json),
        delta: JSON.parse(r.delta_json),
      }));
    },
    replayFromSnapshot(upToSeq = null) {
      if (typeof applyTransition !== 'function') {
        throw new Error('SqliteWorldStore.replayFromSnapshot requires an injected applyTransition function');
      }
      const snap = upToSeq === null
        ? db.prepare('SELECT seq, state_json FROM world_snapshots ORDER BY seq ASC LIMIT 1').get()
        : db.prepare('SELECT seq, state_json FROM world_snapshots WHERE seq <= ? ORDER BY seq DESC LIMIT 1').get(upToSeq);
      if (!snap) return null;
      let state = JSON.parse(snap.state_json);
      const events = upToSeq === null
        ? db.prepare('SELECT seq, ts, payload_json FROM world_events WHERE seq > ? ORDER BY seq ASC').all(snap.seq)
        : db.prepare('SELECT seq, ts, payload_json FROM world_events WHERE seq > ? AND seq <= ? ORDER BY seq ASC').all(snap.seq, upToSeq);

      for (const row of events) {
        const parsed = JSON.parse(row.payload_json);
        if (parsed?.action) {
          const res = applyTransition(state, parsed.action, { nowIso: row.ts });
          if (res.ok) state = res.nextState;
        }
      }
      return state;
    },
    saveRolloutTrace({ id, baseSeq, goal, actions, predictedScore, actualOutcome = null, predictionError = null, createdAt = new Date().toISOString() }) {
      stmts.upsertTrace.run(id, baseSeq, goal, JSON.stringify(actions), predictedScore, actualOutcome, predictionError, createdAt);
    },
    getRolloutTrace(id) {
      const r = stmts.getTrace.get(id);
      return r ? {
        id: r.id, baseSeq: r.base_seq, goal: r.goal,
        actions: JSON.parse(r.actions_json), predictedScore: r.predicted_score,
        actualOutcome: r.actual_outcome, predictionError: r.prediction_error, createdAt: r.created_at,
      } : null;
    },
    listRolloutTraces(limit = 20) {
      const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
      const rows = stmts.listTraces.all(safeLimit);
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
    },
    getMeta(key) {
      const row = stmts.getMeta.get(key);
      return row?.value ?? null;
    },
    setMeta(key, value) {
      stmts.upsertMeta.run(key, String(value));
    },
  };
}
