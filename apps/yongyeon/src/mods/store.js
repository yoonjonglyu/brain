// apps/yongyeon/src/mods/store.js
// [Zone B] Content-addressed SHA-256 blob store (0o600) + SQLite 4-table mod persistence (RFC v0.3 §4).

import fs from 'node:fs';
import path from 'node:path';
import { MOD_ERROR_CODES, createModError } from './errors.js';
import { SHA256_RE, sha256Hex } from './manifest.js';

export class ModStore {
  constructor({ db, dbPath } = {}) {
    if (!db) {
      throw new Error('ModStore requires a DatabaseSync instance');
    }
    this.db = db;
    this.dbPath = dbPath || ':memory:';
    this.isMemory = !dbPath || dbPath === ':memory:';
    this.modsRoot = this.isMemory ? null : path.join(path.dirname(path.resolve(dbPath)), 'mods');
    this.blobsRoot = this.isMemory ? null : path.join(this.modsRoot, 'blobs', 'sha256');
    this.memBlobs = this.isMemory ? new Map() : null;

    if (!this.isMemory) {
      fs.mkdirSync(this.blobsRoot, { recursive: true, mode: 0o700 });
    }

    this._stmts = {
      upsertInstall: this.db.prepare(`
        INSERT INTO mod_installs (mod_id, version, digest, trust_tier, rating, manifest_json, status, installed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(mod_id, version, digest) DO UPDATE SET
          trust_tier = excluded.trust_tier,
          rating = excluded.rating,
          manifest_json = excluded.manifest_json,
          status = excluded.status,
          installed_at = excluded.installed_at
      `),
      listInstalls: this.db.prepare(`
        SELECT mod_id, version, digest, trust_tier, rating, manifest_json, status, installed_at
        FROM mod_installs
        WHERE status = 'installed'
        ORDER BY installed_at DESC
      `),
      getInstallByKey: this.db.prepare(`
        SELECT mod_id, version, digest, trust_tier, rating, manifest_json, status, installed_at
        FROM mod_installs
        WHERE mod_id = ? AND version = ? AND digest = ?
      `),
      getLatestInstallForMod: this.db.prepare(`
        SELECT mod_id, version, digest, trust_tier, rating, manifest_json, status, installed_at
        FROM mod_installs
        WHERE mod_id = ? AND status = 'installed'
        ORDER BY installed_at DESC
        LIMIT 1
      `),
      markModInstallsRemoved: this.db.prepare(`
        UPDATE mod_installs SET status = 'removed' WHERE mod_id = ?
      `),
      upsertPin: this.db.prepare(`
        INSERT INTO world_mod_pins (world_id, mod_id, version, digest, enabled, pinned_seq, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(world_id, mod_id) DO UPDATE SET
          version = excluded.version,
          digest = excluded.digest,
          enabled = excluded.enabled,
          pinned_seq = excluded.pinned_seq,
          updated_at = excluded.updated_at
      `),
      getPin: this.db.prepare(`
        SELECT world_id, mod_id, version, digest, enabled, pinned_seq, updated_at
        FROM world_mod_pins
        WHERE world_id = ? AND mod_id = ?
      `),
      listPins: this.db.prepare(`
        SELECT world_id, mod_id, version, digest, enabled, pinned_seq, updated_at
        FROM world_mod_pins
        WHERE world_id = ?
        ORDER BY mod_id ASC
      `),
      deletePin: this.db.prepare(`
        DELETE FROM world_mod_pins WHERE world_id = ? AND mod_id = ?
      `),
      getModState: this.db.prepare(`
        SELECT world_id, mod_id, schema_version, data_json, updated_seq
        FROM mod_state
        WHERE world_id = ? AND mod_id = ?
      `),
      upsertModState: this.db.prepare(`
        INSERT INTO mod_state (world_id, mod_id, schema_version, data_json, updated_seq)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(world_id, mod_id) DO UPDATE SET
          schema_version = excluded.schema_version,
          data_json = excluded.data_json,
          updated_seq = excluded.updated_seq
      `),
      deleteModState: this.db.prepare(`
        DELETE FROM mod_state WHERE world_id = ? AND mod_id = ?
      `),
      insertEvent: this.db.prepare(`
        INSERT INTO mod_events (world_id, mod_id, event_type, from_version, to_version, digest, world_seq, detail_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      listEvents: this.db.prepare(`
        SELECT id, world_id, mod_id, event_type, from_version, to_version, digest, world_seq, detail_json, created_at
        FROM mod_events
        WHERE world_id = ?
        ORDER BY id DESC
        LIMIT ?
      `),
      listEventsForMod: this.db.prepare(`
        SELECT id, world_id, mod_id, event_type, from_version, to_version, digest, world_seq, detail_json, created_at
        FROM mod_events
        WHERE world_id = ? AND mod_id = ?
        ORDER BY id DESC
        LIMIT ?
      `),
    };
  }

  runTransaction(fn) {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try { this.db.exec('ROLLBACK;'); } catch {}
      throw err;
    }
  }

  _blobPath(sha256) {
    if (!SHA256_RE.test(String(sha256 || ''))) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH, `Invalid blob sha256: ${sha256}`);
    }
    return path.join(this.blobsRoot, sha256.slice(0, 2), sha256);
  }

  writeBlob(sha256, buffer) {
    if (!SHA256_RE.test(String(sha256 || ''))) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH, `Invalid blob sha256: ${sha256}`);
    }
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const actual = sha256Hex(buf);
    if (actual !== sha256) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH,
        `Blob digest mismatch (expected ${sha256}, got ${actual})`
      );
    }
    if (this.isMemory) {
      if (!this.memBlobs.has(sha256)) {
        this.memBlobs.set(sha256, Buffer.from(buf));
      }
      return;
    }
    const target = this._blobPath(sha256);
    if (fs.existsSync(target)) return;
    const shardDir = path.dirname(target);
    fs.mkdirSync(shardDir, { recursive: true, mode: 0o700 });
    const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
    fs.writeFileSync(tmp, buf, { mode: 0o600 });
    fs.renameSync(tmp, target);
    try { fs.chmodSync(target, 0o600); } catch {}
  }

  readBlob(sha256) {
    if (!SHA256_RE.test(String(sha256 || ''))) return null;
    if (this.isMemory) {
      const buf = this.memBlobs.get(sha256);
      return buf ? Buffer.from(buf) : null;
    }
    const target = this._blobPath(sha256);
    if (!fs.existsSync(target)) return null;
    return fs.readFileSync(target);
  }

  hasBlob(sha256) {
    if (!SHA256_RE.test(String(sha256 || ''))) return false;
    if (this.isMemory) return this.memBlobs.has(sha256);
    return fs.existsSync(this._blobPath(sha256));
  }

  gcOrphanBlobs() {
    const referenced = new Set();
    const installs = this.db.prepare(`SELECT manifest_json FROM mod_installs WHERE status = 'installed'`).all();
    for (const row of installs) {
      try {
        const m = JSON.parse(row.manifest_json);
        for (const f of m.files || []) {
          if (f?.sha256) referenced.add(f.sha256);
        }
      } catch {}
    }

    let removed = 0;
    if (this.isMemory) {
      for (const hash of Array.from(this.memBlobs.keys())) {
        if (!referenced.has(hash)) {
          this.memBlobs.delete(hash);
          removed++;
        }
      }
      return removed;
    }

    if (!fs.existsSync(this.blobsRoot)) return 0;
    for (const shard of fs.readdirSync(this.blobsRoot, { withFileTypes: true })) {
      if (!shard.isDirectory()) continue;
      const shardDir = path.join(this.blobsRoot, shard.name);
      for (const entry of fs.readdirSync(shardDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (!referenced.has(entry.name)) {
          try {
            fs.unlinkSync(path.join(shardDir, entry.name));
            removed++;
          } catch {}
        }
      }
    }
    return removed;
  }

  upsertInstall({ modId, version, digest, trustTier, rating, manifest, status = 'installed', installedAt }) {
    this._stmts.upsertInstall.run(
      modId,
      version,
      digest,
      trustTier,
      rating || 'general',
      JSON.stringify(manifest),
      status,
      installedAt || new Date().toISOString()
    );
  }

  listInstalls() {
    return this._stmts.listInstalls.all().map((r) => ({
      modId: r.mod_id,
      version: r.version,
      digest: r.digest,
      trustTier: r.trust_tier,
      rating: r.rating,
      manifest: JSON.parse(r.manifest_json),
      status: r.status,
      installedAt: r.installed_at,
    }));
  }

  getInstall(modId, version, digest) {
    const r = this._stmts.getInstallByKey.get(modId, version, digest);
    if (!r) return null;
    return {
      modId: r.mod_id,
      version: r.version,
      digest: r.digest,
      trustTier: r.trust_tier,
      rating: r.rating,
      manifest: JSON.parse(r.manifest_json),
      status: r.status,
      installedAt: r.installed_at,
    };
  }

  getLatestInstall(modId) {
    const r = this._stmts.getLatestInstallForMod.get(modId);
    if (!r) return null;
    return {
      modId: r.mod_id,
      version: r.version,
      digest: r.digest,
      trustTier: r.trust_tier,
      rating: r.rating,
      manifest: JSON.parse(r.manifest_json),
      status: r.status,
      installedAt: r.installed_at,
    };
  }

  markInstallsRemoved(modId) {
    this._stmts.markModInstallsRemoved.run(modId);
  }

  upsertPin({ worldId = 'default', modId, version, digest, enabled = 1, pinnedSeq = 0, updatedAt }) {
    this._stmts.upsertPin.run(
      worldId,
      modId,
      version,
      digest,
      enabled ? 1 : 0,
      Number(pinnedSeq) || 0,
      updatedAt || new Date().toISOString()
    );
  }

  getPin(worldId = 'default', modId) {
    const r = this._stmts.getPin.get(worldId, modId);
    if (!r) return null;
    return {
      worldId: r.world_id,
      modId: r.mod_id,
      version: r.version,
      digest: r.digest,
      enabled: Boolean(r.enabled),
      pinnedSeq: r.pinned_seq,
      updatedAt: r.updated_at,
    };
  }

  listPins(worldId = 'default') {
    return this._stmts.listPins.all(worldId).map((r) => ({
      worldId: r.world_id,
      modId: r.mod_id,
      version: r.version,
      digest: r.digest,
      enabled: Boolean(r.enabled),
      pinnedSeq: r.pinned_seq,
      updatedAt: r.updated_at,
    }));
  }

  deletePin(worldId = 'default', modId) {
    this._stmts.deletePin.run(worldId, modId);
  }

  getModState(worldId = 'default', modId) {
    const r = this._stmts.getModState.get(worldId, modId);
    if (!r) return null;
    return {
      worldId: r.world_id,
      modId: r.mod_id,
      schemaVersion: r.schema_version,
      data: JSON.parse(r.data_json),
      updatedSeq: r.updated_seq,
    };
  }

  setModState({ worldId = 'default', modId, schemaVersion = 1, data = {}, updatedSeq = 0 }) {
    this._stmts.upsertModState.run(worldId, modId, schemaVersion, JSON.stringify(data), Number(updatedSeq) || 0);
  }

  deleteModState(worldId = 'default', modId) {
    this._stmts.deleteModState.run(worldId, modId);
  }

  recordEvent({ worldId = 'default', modId, eventType, fromVersion = null, toVersion = null, digest, worldSeq = 0, detail = null, createdAt }) {
    this._stmts.insertEvent.run(
      worldId,
      modId,
      eventType,
      fromVersion,
      toVersion,
      digest,
      Number(worldSeq) || 0,
      detail ? JSON.stringify(detail) : null,
      createdAt || new Date().toISOString()
    );
  }

  listEvents(worldId = 'default', limit = 40) {
    return this._stmts.listEvents.all(worldId, Math.max(1, Math.min(200, Number(limit) || 40))).map((r) => ({
      id: r.id,
      worldId: r.world_id,
      modId: r.mod_id,
      eventType: r.event_type,
      fromVersion: r.from_version,
      toVersion: r.to_version,
      digest: r.digest,
      worldSeq: r.world_seq,
      detail: r.detail_json ? JSON.parse(r.detail_json) : null,
      createdAt: r.created_at,
    }));
  }

  listEventsForMod(worldId = 'default', modId, limit = 20) {
    return this._stmts.listEventsForMod.all(worldId, modId, Math.max(1, Math.min(100, Number(limit) || 20))).map((r) => ({
      id: r.id,
      worldId: r.world_id,
      modId: r.mod_id,
      eventType: r.event_type,
      fromVersion: r.from_version,
      toVersion: r.to_version,
      digest: r.digest,
      worldSeq: r.world_seq,
      detail: r.detail_json ? JSON.parse(r.detail_json) : null,
      createdAt: r.created_at,
    }));
  }
}
