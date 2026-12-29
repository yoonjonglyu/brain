// apps/yongyeon/src/server/routes/mods.js
// Declarative Mod Platform API (P1 Registry · P2 Gameplay Runtime · P3 Catalog & Entitlements).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOD_ERROR_CODES } from '../../mods/errors.js';
import { buildAssetResponseHeaders, detectSafeAssetMime, isValidAssetDigest } from '../../mods/assets.js';
import { modErrorStatus, readBinaryBody, readJsonBody, sendJson } from '../http-utils.js';

const ROUTES_DIR = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_MOON_GARDEN_DIR = path.resolve(ROUTES_DIR, '..', '..', '..', 'examples', 'mods', 'moon-garden');

export function createModsRouter(ctx) {
  const { ownerAuth, modStore, modRegistry, modRuntime, modCatalog, broadcast } = ctx;

  const handleModsRoute = async function handleModsRoute(req, res, { pathname, method }) {
    if (!pathname.startsWith('/api/mods')) return false;

    if (pathname === '/api/mods/auth/bootstrap' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        ownerToken: ownerAuth.getToken(),
        header: 'Authorization',
        sampleMoonGardenPath: fs.existsSync(SAMPLE_MOON_GARDEN_DIR) ? SAMPLE_MOON_GARDEN_DIR : null,
      });
      return true;
    }

    if (pathname === '/api/mods' && method === 'GET') {
      sendJson(res, 200, modRegistry.list());
      return true;
    }

    const modAssetMatch = pathname.match(/^\/api\/mods\/assets\/([0-9a-f]{64})$/);
    if (modAssetMatch && (method === 'GET' || method === 'HEAD')) {
      const sha256 = modAssetMatch[1];
      if (!isValidAssetDigest(sha256)) {
        sendJson(res, 400, { ok: false, code: MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH, error: 'Invalid asset digest' });
        return true;
      }
      const buf = modStore.readBlob(sha256);
      if (!buf) {
        sendJson(res, 404, { ok: false, error: 'Mod asset blob not found' });
        return true;
      }
      const mime = detectSafeAssetMime(buf);
      res.writeHead(200, buildAssetResponseHeaders(mime, buf.length));
      if (method === 'HEAD') res.end();
      else res.end(buf);
      return true;
    }

    if (pathname === '/api/mods/inspect' && method === 'POST') {
      try {
        const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        let result;
        if (ct === 'application/octet-stream') {
          const zipBuffer = await readBinaryBody(req, 60 * 1024 * 1024);
          result = modRegistry.inspect({ zipBuffer, trustTier: 'local_unsigned' });
        } else {
          const body = await readJsonBody(req);
          result = modRegistry.inspect({
            packPath: body?.packPath,
            trustTier: body?.trustTier || 'local_unsigned',
          });
        }
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), {
          ok: false,
          code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA,
          error: err?.message || 'Mod inspection failed',
          details: err?.details || null,
        });
      }
      return true;
    }

    if (pathname === '/api/mods/install' && method === 'POST') {
      const auth = ownerAuth.verifyHeaders(req.headers);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      try {
        const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        let result;
        if (ct === 'application/octet-stream') {
          const zipBuffer = await readBinaryBody(req, 60 * 1024 * 1024);
          const expectedDigest = typeof req.headers['x-mod-expected-digest'] === 'string'
            ? req.headers['x-mod-expected-digest'].trim()
            : undefined;
          const allowUnsigned = String(req.headers['x-mod-allow-unsigned'] || '').toLowerCase() === 'true';
          result = modRegistry.install({
            zipBuffer,
            expectedDigest,
            allowUnsigned,
            trustTier: 'local_unsigned',
          });
        } else {
          const body = await readJsonBody(req);
          result = modRegistry.install({
            packPath: body?.packPath,
            expectedDigest: body?.expectedDigest,
            allowUnsigned: Boolean(body?.allowUnsigned),
            trustTier: body?.trustTier || 'local_unsigned',
          });
        }
        broadcast('mod_registry', { event: 'install', modId: result.modId, version: result.version, worldSeq: result.worldSeq });
        sendJson(res, 201, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), {
          ok: false,
          code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA,
          error: err?.message || 'Mod install failed',
          details: err?.details || null,
        });
      }
      return true;
    }

    const modActionMatch = pathname.match(/^\/api\/mods\/([^/]+)\/(enable|disable|rollback)$/);
    if (modActionMatch && method === 'POST') {
      const auth = ownerAuth.verifyHeaders(req.headers);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      const modId = decodeURIComponent(modActionMatch[1]);
      const op = modActionMatch[2];
      try {
        const body = await readJsonBody(req);
        let result;
        if (op === 'enable') {
          result = modRegistry.enable(modId, {
            version: body?.version,
            digest: body?.digest,
            expectedSeq: body?.expectedSeq,
          });
        } else if (op === 'disable') {
          result = modRegistry.disable(modId, { expectedSeq: body?.expectedSeq });
        } else {
          result = modRegistry.rollback(modId, { expectedSeq: body?.expectedSeq });
        }
        ctx.play?.syncModGames?.();
        broadcast('mod_registry', { event: op, modId, worldSeq: result.worldSeq });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), {
          ok: false,
          code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA,
          error: err?.message || `Mod ${op} failed`,
          details: err?.details || null,
        });
      }
      return true;
    }

    const modDeleteMatch = pathname.match(/^\/api\/mods\/([^/]+)$/);
    if (modDeleteMatch && method === 'DELETE') {
      const auth = ownerAuth.verifyHeaders(req.headers);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      const modId = decodeURIComponent(modDeleteMatch[1]);
      try {
        const body = await readJsonBody(req);
        const result = modRegistry.remove(modId, {
          expectedSeq: body?.expectedSeq,
          purgeState: Boolean(body?.purgeState),
        });
        ctx.play?.syncModGames?.();
        broadcast('mod_registry', { event: 'remove', modId, worldSeq: result.worldSeq });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), {
          ok: false,
          code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA,
          error: err?.message || 'Mod remove failed',
          details: err?.details || null,
        });
      }
      return true;
    }

    // ── Mod Gameplay Runtime API (P2 · RFC v0.3 §8) ──
    if (pathname === '/api/mods/runtime' && method === 'GET') {
      sendJson(res, 200, { ok: true, modOverlay: modRuntime.getGameplayProjection() });
      return true;
    }

    if (pathname === '/api/mods/runtime/visit' && method === 'POST') {
      ctx.touchUserActivity();
      try {
        const body = await readJsonBody(req);
        const result = modRuntime.visitZone({ zoneId: body?.zoneId });
        broadcast('mod_runtime', { event: 'visit', zoneId: body?.zoneId, modOverlay: result.modOverlay });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), { ok: false, code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA, error: err?.message || 'Mod visit failed' });
      }
      return true;
    }

    if (pathname === '/api/mods/runtime/interact' && method === 'POST') {
      ctx.touchUserActivity();
      try {
        const body = await readJsonBody(req);
        const result = modRuntime.interactTarget({ targetId: body?.targetId, verb: body?.verb || 'interact' });
        if (result.rewardsGranted?.length > 0) {
          broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
        }
        broadcast('mod_runtime', { event: 'interact', targetId: body?.targetId, modOverlay: result.modOverlay });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), { ok: false, code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA, error: err?.message || 'Mod interact failed' });
      }
      return true;
    }

    if (pathname === '/api/mods/runtime/dialogue' && method === 'POST') {
      ctx.touchUserActivity();
      try {
        const body = await readJsonBody(req);
        const result = modRuntime.chooseDialogue({
          modId: body?.modId,
          dialogueId: body?.dialogueId,
          nodeId: body?.nodeId,
          choiceIndex: body?.choiceIndex,
        });
        if (result.rewardsGranted?.length > 0) {
          broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
        }
        broadcast('mod_runtime', { event: 'dialogue', dialogueId: body?.dialogueId, modOverlay: result.modOverlay });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), { ok: false, code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA, error: err?.message || 'Mod dialogue failed' });
      }
      return true;
    }

    if (pathname === '/api/mods/runtime/avatar' && method === 'POST') {
      ctx.touchUserActivity();
      try {
        const body = await readJsonBody(req);
        const result = modRuntime.equipAvatarPreset({ presetId: body?.presetId || null });
        broadcast('mod_runtime', { event: 'avatar_preset', equippedAvatarId: result.equippedAvatarId, modOverlay: result.modOverlay });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), { ok: false, code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA, error: err?.message || 'Mod avatar equip failed' });
      }
      return true;
    }

    // ── Mod Catalog & Entitlement API (P3 · RFC v0.3 §7 & §8) ──
    if (pathname === '/api/mods/catalog' && method === 'GET') {
      sendJson(res, 200, modCatalog.listCatalog());
      return true;
    }

    if (pathname === '/api/mods/catalog/offline' && method === 'POST') {
      const auth = ownerAuth.verifyHeaders(req.headers);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      try {
        const body = await readJsonBody(req);
        const result = modCatalog.setOfflineMode(Boolean(body?.offline));
        broadcast('mod_registry', { event: 'catalog_offline', offlineMode: result.offlineMode });
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), { ok: false, code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA, error: err?.message || 'Offline toggle failed' });
      }
      return true;
    }

    const catalogActionMatch = pathname.match(/^\/api\/mods\/catalog\/([^/]+)\/(unlock|install|refund)$/);
    if (catalogActionMatch && method === 'POST') {
      const auth = ownerAuth.verifyHeaders(req.headers);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      const sku = decodeURIComponent(catalogActionMatch[1]);
      const op = catalogActionMatch[2];
      try {
        const body = await readJsonBody(req);
        let result;
        if (op === 'unlock') {
          result = modCatalog.unlock(sku, {
            orderId: body?.orderId || null,
            ttlMs: body?.ttlMs,
            offlineGraceMs: body?.offlineGraceMs,
          });
        } else if (op === 'install') {
          result = modCatalog.installFromCatalog(sku, {
            ticket: body?.ticket || null,
            enable: Boolean(body?.enable),
          });
        } else {
          result = modCatalog.refund(sku, {
            orderId: body?.orderId || null,
            reason: body?.reason || 'user_requested_mock_refund',
          });
        }
        ctx.play?.syncModGames?.();
        broadcast('mod_registry', { event: `catalog_${op}`, sku, modId: result.modId });
        if (op === 'refund' || (op === 'install' && result.enabled)) {
          broadcast('mod_runtime', { event: `catalog_${op}`, modOverlay: modRuntime.getGameplayProjection() });
        }
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, modErrorStatus(err), {
          ok: false,
          code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA,
          error: err?.message || `Catalog ${op} failed`,
          details: err?.details || null,
        });
      }
      return true;
    }

    return false;
  };

  handleModsRoute.binaryPostMatchers = [
    {
      match: (pathname, method) => method === 'POST' && (pathname === '/api/mods/inspect' || pathname === '/api/mods/install'),
      allowedContentTypes: ['application/json', 'application/octet-stream'],
    },
  ];

  return handleModsRoute;
}
