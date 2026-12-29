// apps/yongyeon/src/mods/registry.js
// [Zone B] Atomic Mod Lifecycle Registry: inspect, install, enable, disable, rollback, remove & overlay resolution (RFC v0.3 §4.3).

import { MOD_ERROR_CODES, createModError } from './errors.js';
import { buildCapabilityPreview } from './capabilities.js';
import { inspectModFilesMap, inspectModPackage, readZipBuffer } from './package-reader.js';
import { resolveModDependencies, resolveSingleModContent } from './resolver.js';

export class ModRegistry {
  constructor({ modStore, getWorldContext }) {
    this.modStore = modStore;
    this.getWorldContext = getWorldContext || (() => ({ worldId: 'default', worldSeq: 0 }));
  }

  _ctx() {
    const c = this.getWorldContext() || {};
    return {
      worldId: String(c.worldId || 'default'),
      worldSeq: Number(c.worldSeq || 0),
    };
  }

  _assertExpectedSeq(expectedSeq) {
    if (expectedSeq === undefined || expectedSeq === null) return;
    const { worldSeq } = this._ctx();
    if (Number(expectedSeq) !== worldSeq) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_SEQ_CONFLICT,
        `World sequence conflict (expected ${expectedSeq}, current ${worldSeq})`,
        { expectedSeq: Number(expectedSeq), currentSeq: worldSeq }
      );
    }
  }

  _loadFilesMapFromBlobs(manifest) {
    const filesMap = new Map();
    for (const f of manifest.files || []) {
      const buf = this.modStore.readBlob(f.sha256);
      if (!buf) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH,
          `Missing blob '${f.sha256}' for file '${f.path}' in mod '${manifest.id}'`
        );
      }
      filesMap.set(f.path, buf);
    }
    return filesMap;
  }

  inspect({ packPath, zipBuffer, trustTier = 'local_unsigned' } = {}) {
    let inspected;
    if (Buffer.isBuffer(zipBuffer)) {
      const filesMap = readZipBuffer(zipBuffer);
      inspected = inspectModFilesMap(filesMap, { trustTier });
    } else if (typeof packPath === 'string' && packPath.trim()) {
      inspected = inspectModPackage(packPath.trim(), { trustTier });
    } else {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Either packPath or zipBuffer is required to inspect a mod');
    }
    return {
      ok: true,
      packDigest: inspected.packDigest,
      trustTier: inspected.trustTier,
      manifest: inspected.manifest,
      preview: inspected.preview,
      summary: inspected.resolved.summary,
    };
  }

  install({ packPath, zipBuffer, expectedDigest, allowUnsigned = false, trustTier = 'local_unsigned' } = {}) {
    let inspected;
    if (Buffer.isBuffer(zipBuffer)) {
      const filesMap = readZipBuffer(zipBuffer);
      inspected = inspectModFilesMap(filesMap, { trustTier });
    } else if (typeof packPath === 'string' && packPath.trim()) {
      inspected = inspectModPackage(packPath.trim(), { trustTier });
    } else {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Either packPath or zipBuffer is required to install a mod');
    }

    if (expectedDigest && inspected.packDigest !== expectedDigest) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH,
        `Mod pack digest mismatch (expected ${expectedDigest}, got ${inspected.packDigest})`
      );
    }
    if (inspected.trustTier === 'local_unsigned' && !allowUnsigned) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED,
        `Unsigned local mod '${inspected.manifest.id}' requires explicit Owner confirmation (allowUnsigned: true)`
      );
    }

    // Write all blobs atomically before DB commit
    for (const f of inspected.manifest.files) {
      const buf = inspected.files.get(f.path);
      this.modStore.writeBlob(f.sha256, buf);
    }

    const { worldId, worldSeq } = this._ctx();
    const nowIso = new Date().toISOString();

    this.modStore.runTransaction(() => {
      this.modStore.upsertInstall({
        modId: inspected.manifest.id,
        version: inspected.manifest.version,
        digest: inspected.packDigest,
        trustTier: inspected.trustTier,
        rating: inspected.manifest.rating,
        manifest: inspected.manifest,
        status: 'installed',
        installedAt: nowIso,
      });
      this.modStore.recordEvent({
        worldId,
        modId: inspected.manifest.id,
        eventType: 'install',
        fromVersion: null,
        toVersion: inspected.manifest.version,
        digest: inspected.packDigest,
        worldSeq,
        detail: { trustTier: inspected.trustTier, license: inspected.manifest.license.content },
        createdAt: nowIso,
      });
    });

    return {
      ok: true,
      modId: inspected.manifest.id,
      version: inspected.manifest.version,
      packDigest: inspected.packDigest,
      trustTier: inspected.trustTier,
      enabled: false,
      preview: inspected.preview,
      worldSeq,
    };
  }

  enable(modId, { version, digest, expectedSeq } = {}) {
    this._assertExpectedSeq(expectedSeq);
    const { worldId, worldSeq } = this._ctx();

    const target = version && digest
      ? this.modStore.getInstall(modId, version, digest)
      : this.modStore.getLatestInstall(modId);

    if (!target || target.status !== 'installed') {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Mod '${modId}' is not installed`);
    }

    // Validate dependencies across currently enabled pins + candidate
    const pins = this.modStore.listPins(worldId);
    const activeManifests = [];
    for (const p of pins) {
      if (!p.enabled || p.modId === modId) continue;
      const inst = this.modStore.getInstall(p.modId, p.version, p.digest);
      if (inst) activeManifests.push({ ...inst.manifest, packDigest: inst.digest });
    }
    activeManifests.push({ ...target.manifest, packDigest: target.digest });
    resolveModDependencies(activeManifests);

    // Ensure blobs exist and content resolves cleanly before pinning
    const filesMap = this._loadFilesMapFromBlobs(target.manifest);
    const resolved = resolveSingleModContent(target.manifest, filesMap);

    const prevPin = this.modStore.getPin(worldId, modId);
    const prevState = this.modStore.getModState(worldId, modId);
    const nowIso = new Date().toISOString();
    const isUpdate = Boolean(prevPin && (prevPin.version !== target.version || prevPin.digest !== target.digest));

    this.modStore.runTransaction(() => {
      this.modStore.upsertPin({
        worldId,
        modId,
        version: target.version,
        digest: target.digest,
        enabled: 1,
        pinnedSeq: worldSeq,
        updatedAt: nowIso,
      });
      this.modStore.recordEvent({
        worldId,
        modId,
        eventType: isUpdate ? 'update' : 'enable',
        fromVersion: prevPin ? prevPin.version : null,
        toVersion: target.version,
        digest: target.digest,
        worldSeq,
        detail: {
          fromDigest: prevPin?.digest || null,
          prevStateData: prevState?.data || null,
        },
        createdAt: nowIso,
      });
    });

    return {
      ok: true,
      modId,
      version: target.version,
      digest: target.digest,
      enabled: true,
      worldSeq,
      summary: resolved.summary,
    };
  }

  disable(modId, { expectedSeq } = {}) {
    this._assertExpectedSeq(expectedSeq);
    const { worldId, worldSeq } = this._ctx();
    const pin = this.modStore.getPin(worldId, modId);
    if (!pin) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Mod '${modId}' is not pinned in this world`);
    }

    // Check that no other enabled mod depends on modId
    const pins = this.modStore.listPins(worldId);
    for (const other of pins) {
      if (!other.enabled || other.modId === modId) continue;
      const inst = this.modStore.getInstall(other.modId, other.version, other.digest);
      if (inst?.manifest?.requires?.some((dep) => dep.id === modId)) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_DEP_INVALID,
          `Cannot disable '${modId}' while enabled mod '${other.modId}' depends on it`
        );
      }
    }

    const nowIso = new Date().toISOString();
    this.modStore.runTransaction(() => {
      this.modStore.upsertPin({
        worldId,
        modId,
        version: pin.version,
        digest: pin.digest,
        enabled: 0,
        pinnedSeq: worldSeq,
        updatedAt: nowIso,
      });
      this.modStore.recordEvent({
        worldId,
        modId,
        eventType: 'disable',
        fromVersion: pin.version,
        toVersion: pin.version,
        digest: pin.digest,
        worldSeq,
        detail: { statePreserved: true },
        createdAt: nowIso,
      });
    });

    return {
      ok: true,
      modId,
      version: pin.version,
      digest: pin.digest,
      enabled: false,
      statePreserved: true,
      worldSeq,
    };
  }

  rollback(modId, { expectedSeq } = {}) {
    this._assertExpectedSeq(expectedSeq);
    const { worldId, worldSeq } = this._ctx();
    const curPin = this.modStore.getPin(worldId, modId);
    const history = this.modStore.listEventsForMod(worldId, modId, 20);

    // Find most recent update/enable/disable event with a previous version/digest to restore
    let targetVersion = null;
    let targetDigest = null;
    let prevStateData = null;

    for (const ev of history) {
      if (ev.eventType === 'update' && ev.fromVersion && ev.detail?.fromDigest) {
        targetVersion = ev.fromVersion;
        targetDigest = ev.detail.fromDigest;
        prevStateData = ev.detail.prevStateData ?? null;
        break;
      }
      if (curPin && ev.digest && ev.digest !== curPin.digest && ev.toVersion) {
        const cand = this.modStore.getInstall(modId, ev.toVersion, ev.digest);
        if (cand && cand.status === 'installed') {
          targetVersion = cand.version;
          targetDigest = cand.digest;
          break;
        }
      }
    }

    if (!targetVersion || !targetDigest) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_SCHEMA,
        `No previous version available to rollback for mod '${modId}'`
      );
    }

    const prevInstall = this.modStore.getInstall(modId, targetVersion, targetDigest);
    if (!prevInstall || prevInstall.status !== 'installed') {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_SCHEMA,
        `Previous install '${modId}@${targetVersion}' is no longer available`
      );
    }

    const nowIso = new Date().toISOString();
    this.modStore.runTransaction(() => {
      this.modStore.upsertPin({
        worldId,
        modId,
        version: targetVersion,
        digest: targetDigest,
        enabled: 1,
        pinnedSeq: worldSeq,
        updatedAt: nowIso,
      });
      if (prevStateData !== null) {
        this.modStore.setModState({
          worldId,
          modId,
          schemaVersion: 1,
          data: prevStateData,
          updatedSeq: worldSeq,
        });
      }
      this.modStore.recordEvent({
        worldId,
        modId,
        eventType: 'rollback',
        fromVersion: curPin?.version || null,
        toVersion: targetVersion,
        digest: targetDigest,
        worldSeq,
        detail: { restoredState: prevStateData !== null },
        createdAt: nowIso,
      });
    });

    return {
      ok: true,
      modId,
      fromVersion: curPin?.version || null,
      toVersion: targetVersion,
      digest: targetDigest,
      enabled: true,
      worldSeq,
    };
  }

  remove(modId, { expectedSeq, purgeState = false } = {}) {
    this._assertExpectedSeq(expectedSeq);
    const { worldId, worldSeq } = this._ctx();

    // Ensure no enabled mod depends on modId
    const pins = this.modStore.listPins(worldId);
    for (const other of pins) {
      if (!other.enabled || other.modId === modId) continue;
      const inst = this.modStore.getInstall(other.modId, other.version, other.digest);
      if (inst?.manifest?.requires?.some((dep) => dep.id === modId)) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_DEP_INVALID,
          `Cannot remove '${modId}' while enabled mod '${other.modId}' depends on it`
        );
      }
    }

    const curPin = this.modStore.getPin(worldId, modId);
    const latest = this.modStore.getLatestInstall(modId);
    if (!curPin && !latest) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Mod '${modId}' not found`);
    }

    const nowIso = new Date().toISOString();
    this.modStore.runTransaction(() => {
      this.modStore.deletePin(worldId, modId);
      this.modStore.markInstallsRemoved(modId);
      if (purgeState) {
        this.modStore.deleteModState(worldId, modId);
      }
      this.modStore.recordEvent({
        worldId,
        modId,
        eventType: 'remove',
        fromVersion: curPin?.version || latest?.version || null,
        toVersion: null,
        digest: curPin?.digest || latest?.digest || '',
        worldSeq,
        detail: { purgeState: Boolean(purgeState) },
        createdAt: nowIso,
      });
    });

    const gcRemovedBlobs = this.modStore.gcOrphanBlobs();

    return {
      ok: true,
      modId,
      purgeState: Boolean(purgeState),
      gcRemovedBlobs,
      worldSeq,
    };
  }

  getResolvedActiveOverlay() {
    const { worldId } = this._ctx();
    const pins = this.modStore.listPins(worldId).filter((p) => p.enabled);
    if (pins.length === 0) {
      return {
        order: [],
        zones: [],
        objects: [],
        npcs: [],
        quests: [],
        dialogues: [],
        avatars: [],
        games: [],
      };
    }

    const installMap = new Map();
    const manifests = [];
    for (const p of pins) {
      const inst = this.modStore.getInstall(p.modId, p.version, p.digest);
      if (!inst) continue;
      installMap.set(p.modId, inst);
      manifests.push({ ...inst.manifest, packDigest: inst.digest });
    }

    const order = resolveModDependencies(manifests);
    const merged = {
      order,
      zones: [],
      objects: [],
      npcs: [],
      quests: [],
      dialogues: [],
      avatars: [],
      games: [],
    };

    for (const modId of order) {
      const inst = installMap.get(modId);
      if (!inst) continue;
      const filesMap = this._loadFilesMapFromBlobs(inst.manifest);
      const resolved = resolveSingleModContent(inst.manifest, filesMap);
      merged.zones.push(...resolved.zones);
      merged.objects.push(...resolved.objects);
      merged.npcs.push(...resolved.npcs);
      merged.quests.push(...resolved.quests);
      merged.dialogues.push(...resolved.dialogues);
      merged.avatars.push(...resolved.avatars);
      merged.games.push(...(resolved.games || []));
    }

    return merged;
  }

  list() {
    const { worldId, worldSeq } = this._ctx();
    const installs = this.modStore.listInstalls();
    const pins = this.modStore.listPins(worldId);
    const pinByMod = new Map(pins.map((p) => [p.modId, p]));

    const items = installs.map((inst) => {
      const pin = pinByMod.get(inst.modId) || null;
      let summary = { zones: 0, objects: 0, npcs: 0, quests: 0, dialogues: 0, avatars: 0, games: 0 };
      try {
        const filesMap = this._loadFilesMapFromBlobs(inst.manifest);
        summary = resolveSingleModContent(inst.manifest, filesMap).summary;
      } catch {}
      const preview = buildCapabilityPreview(inst.manifest, summary, inst.trustTier);
      return {
        modId: inst.modId,
        version: inst.version,
        digest: inst.digest,
        trustTier: inst.trustTier,
        rating: inst.rating,
        installedAt: inst.installedAt,
        enabled: Boolean(pin && pin.enabled && pin.version === inst.version && pin.digest === inst.digest),
        pinned: Boolean(pin && pin.version === inst.version && pin.digest === inst.digest),
        preview,
        license: inst.manifest.license,
      };
    });

    return {
      ok: true,
      worldId,
      worldSeq,
      mods: items,
      pins,
      events: this.modStore.listEvents(worldId, 30),
    };
  }
}
