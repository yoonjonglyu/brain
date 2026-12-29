// apps/yongyeon/src/server/routes/avatars-metaverse.js
// Metaverse persistence, Aria/agent VRM/GLB avatar upload & preset forge, and Aria sticker asset routes.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAriaStickerPath } from '../../bridge/brain-bridge.js';
import { sanitizePublicText } from '../../kernel/rules.js';
import {
  PRESET_CACHE_PATH,
  VALID_AGENT_ARCHETYPES,
  isValidGlbFile,
  runAgentVrmForgeToCache,
  runAriaForgeToCache,
  validateGlbV2Buffer,
} from '../avatar-store.js';
import { readBinaryBody, readJsonBody, sendJson } from '../http-utils.js';

export function createAvatarsMetaverseRouter(ctx) {
  const { kernel, avatarStore, agentAvatarStore, agentVrmCacheDir, broadcast } = ctx;
  let avatarSetupInFlight = null;
  // The authored Grok model is shipped with the free companion pack. A clean
  // installation can use it without Python, a cache, or downloading a VRoid base.
  const bundledGrokPath = fileURLToPath(new URL('../../../examples/mods/ai-companions/assets/grok.vrm', import.meta.url));
  function resolveAgentPresetPath(archetype) {
    const cached = path.join(agentVrmCacheDir, `${archetype}.vrm`);
    if (isValidGlbFile(cached)) return cached;
    if (archetype === 'grok' && isValidGlbFile(bundledGrokPath)) return bundledGrokPath;
    return cached;
  }


  const handleAvatarsMetaverseRoute = async function handleAvatarsMetaverseRoute(req, res, { pathname, method }) {
    if (pathname === '/api/world/metaverse' && method === 'GET') {
      const raw = kernel.store.getMeta('metaverse_state_v1');
      let state = { progress: { jade: 35, totalJade: 35, sessions: 0, streak: 0, unlocked: [] }, whiteboardNotes: [], agentAvatars: {} };
      if (raw) {
        try { state = { ...state, ...JSON.parse(raw) }; } catch {}
      }
      sendJson(res, 200, { ok: true, metaverse: state });
      return true;
    }

    if (pathname === '/api/world/metaverse' && method === 'POST') {
      const body = await readJsonBody(req, 64 * 1024);
      const raw = kernel.store.getMeta('metaverse_state_v1');
      let cur = { progress: { jade: 35, totalJade: 35, sessions: 0, streak: 0, unlocked: [] }, whiteboardNotes: [], agentAvatars: {} };
      if (raw) { try { cur = { ...cur, ...JSON.parse(raw) }; } catch {} }
      if (body?.progress && typeof body.progress === 'object') {
        const p = body.progress;
        cur.progress = {
          jade: Math.max(0, Math.min(1_000_000, Math.floor(Number(p.jade) || 0))),
          totalJade: Math.max(0, Math.min(1_000_000, Math.floor(Number(p.totalJade) || 0))),
          sessions: Math.max(0, Math.min(100_000, Math.floor(Number(p.sessions) || 0))),
          streak: Math.max(0, Math.min(100_000, Math.floor(Number(p.streak) || 0))),
          unlocked: Array.isArray(p.unlocked) ? p.unlocked.map((s) => String(s).slice(0, 48)).slice(0, 40) : cur.progress.unlocked,
        };
      }
      if (Array.isArray(body?.whiteboardNotes)) {
        cur.whiteboardNotes = body.whiteboardNotes
          .map((s) => sanitizePublicText(String(s || ''), 120))
          .filter(Boolean)
          .slice(0, 20);
      }
      if (body?.agentAvatars && typeof body.agentAvatars === 'object' && !Array.isArray(body.agentAvatars)) {
        const cleanAv = {};
        for (const [k, v] of Object.entries(body.agentAvatars).slice(0, 40)) {
          if (!v || typeof v !== 'object') continue;
          const id = String(k).slice(0, 64);
          const icon = String(v.icon || '').slice(0, 8);
          const color = /^#[0-9a-fA-F]{3,8}$/.test(String(v.color || '')) ? String(v.color) : '#4fd1c5';
          const presetId = typeof v.presetId === 'string' && VALID_AGENT_ARCHETYPES.has(v.presetId) ? v.presetId : undefined;
          if (id && icon) cleanAv[id] = presetId ? { icon, color, presetId } : { icon, color };
        }
        cur.agentAvatars = cleanAv;
      }
      kernel.store.setMeta('metaverse_state_v1', JSON.stringify(cur));
      broadcast('metaverse', cur);
      sendJson(res, 200, { ok: true, metaverse: cur });
      return true;
    }

    if (pathname === '/api/world/avatar' && method === 'GET') {
      sendJson(res, 200, { ok: true, ...avatarStore.getInfo() });
      return true;
    }

    if (pathname === '/api/world/avatar' && method === 'POST') {
      const buf = await readBinaryBody(req);
      try {
        const avatar = avatarStore.save(buf, req.headers['x-avatar-filename']);
        broadcast('avatar', { hasCustomAvatar: true, avatar });
        sendJson(res, 200, { ok: true, hasCustomAvatar: true, avatar });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || 'Invalid avatar file' });
      }
      return true;
    }

    if (pathname === '/api/world/avatar/setup' && method === 'POST') {
      try {
        if (!avatarSetupInFlight) {
          avatarSetupInFlight = (async () => {
            // Fast path 1: preset cache already exists locally -> instant swap (<100ms)
            if (isValidGlbFile(PRESET_CACHE_PATH)) {
              const buf = fs.readFileSync(PRESET_CACHE_PATH);
              const avatar = avatarStore.save(buf, 'aria-yongyeon-vrm.vrm');
              return { cached: true, avatar };
            }
            // Fast path 2: active store already has canonical aria-yongyeon-vrm.vrm -> seed cache & return
            const cur = avatarStore.getInfo();
            const curBin = cur?.hasCustomAvatar && cur.avatar?.filename === 'aria-yongyeon-vrm.vrm'
              ? avatarStore.getBinary()
              : null;
            if (curBin?.buffer?.length > 1_000_000) {
              try {
                fs.mkdirSync(path.dirname(PRESET_CACHE_PATH), { recursive: true });
                fs.writeFileSync(PRESET_CACHE_PATH, curBin.buffer);
              } catch {}
              return { cached: true, avatar: cur.avatar };
            }
            // Cold path: forge canonical CC0 Aria VRM into preset cache via Python 3 + Pillow
            await runAriaForgeToCache(PRESET_CACHE_PATH);
            const buf = fs.readFileSync(PRESET_CACHE_PATH);
            const avatar = avatarStore.save(buf, 'aria-yongyeon-vrm.vrm');
            return { cached: false, avatar };
          })().finally(() => {
            avatarSetupInFlight = null;
          });
        }
        const result = await avatarSetupInFlight;
        broadcast('avatar', { hasCustomAvatar: true, avatar: result.avatar });
        sendJson(res, 200, { ok: true, cached: result.cached, hasCustomAvatar: true, avatar: result.avatar });
      } catch (err) {
        sendJson(res, err?.statusCode || 500, { ok: false, error: err?.message || 'Avatar setup failed' });
      }
      return true;
    }

    if (pathname === '/api/world/avatar' && method === 'DELETE') {
      avatarStore.clear();
      broadcast('avatar', { hasCustomAvatar: false, avatar: null });
      sendJson(res, 200, { ok: true, hasCustomAvatar: false, avatar: null });
      return true;
    }

    if (pathname === '/api/assets/avatar/current' && method === 'GET') {
      const bin = avatarStore.getBinary();
      if (!bin) {
        sendJson(res, 404, { ok: false, error: 'No custom avatar uploaded' });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': 'model/gltf-binary',
        'Content-Length': String(bin.buffer.length),
        'Cache-Control': 'no-cache',
      });
      res.end(bin.buffer);
      return true;
    }

    if (pathname === '/api/world/agents/avatars' && method === 'GET') {
      const presets = {};
      for (const archetype of VALID_AGENT_ARCHETYPES) {
        const cachePath = resolveAgentPresetPath(archetype);
        if (isValidGlbFile(cachePath)) {
          const stamp = fs.statSync(cachePath).mtimeMs;
          presets[archetype] = { url: `/api/assets/avatar/preset/${archetype}?t=${stamp}`, format: 'vrm' };
        }
      }
      sendJson(res, 200, { ok: true, avatars: agentAvatarStore.list(), presets });
      return true;
    }

    const agentAvatarRoute = pathname.match(/^\/api\/world\/agents\/([^/]+)\/avatar$/);
    if (agentAvatarRoute && method === 'POST') {
      const botId = decodeURIComponent(agentAvatarRoute[1]);
      const buf = await readBinaryBody(req);
      try {
        const avatar = agentAvatarStore.save(botId, buf, req.headers['x-avatar-filename']);
        broadcast('agent_avatar', { botId, avatar });
        sendJson(res, 200, { ok: true, botId, avatar });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err?.message || 'Invalid agent avatar file' });
      }
      return true;
    }

    if (agentAvatarRoute && method === 'DELETE') {
      const botId = decodeURIComponent(agentAvatarRoute[1]);
      agentAvatarStore.clear(botId);
      broadcast('agent_avatar', { botId, avatar: null });
      sendJson(res, 200, { ok: true, botId, avatar: null });
      return true;
    }

    const agentAvatarPresetRoute = pathname.match(/^\/api\/world\/agents\/([^/]+)\/avatar\/preset$/);
    if (agentAvatarPresetRoute && method === 'POST') {
      const botId = decodeURIComponent(agentAvatarPresetRoute[1]);
      try {
        const body = await readJsonBody(req);
        const archetype = String(body?.archetype || 'claude').trim().toLowerCase();
        if (!VALID_AGENT_ARCHETYPES.has(archetype)) {
          sendJson(res, 400, { ok: false, error: `Unknown archetype: ${archetype}` });
          return true;
        }
        const cachePath = resolveAgentPresetPath(archetype);
        let cached = true;
        if (!isValidGlbFile(cachePath)) {
          cached = false;
          await runAgentVrmForgeToCache(archetype, cachePath);
        }
        const buf = fs.readFileSync(cachePath);
        const avatar = agentAvatarStore.save(botId, buf, `yongyeon-${archetype}.vrm`);
        broadcast('agent_avatar', { botId, avatar });
        sendJson(res, 200, { ok: true, botId, archetype, cached, avatar });
      } catch (err) {
        sendJson(res, err?.statusCode || 500, { ok: false, error: err?.message || 'Agent VRM preset build failed' });
      }
      return true;
    }

    const agentPresetAsset = pathname.match(/^\/api\/assets\/avatar\/preset\/([a-z]+)$/);
    if (agentPresetAsset && method === 'GET') {
      const archetype = agentPresetAsset[1];
      if (!VALID_AGENT_ARCHETYPES.has(archetype)) {
        sendJson(res, 404, { ok: false, error: 'Unknown avatar preset' });
        return true;
      }
      const cachePath = resolveAgentPresetPath(archetype);
      if (!isValidGlbFile(cachePath)) {
        sendJson(res, 404, { ok: false, error: 'Avatar preset has not been generated' });
        return true;
      }
      const bin = fs.readFileSync(cachePath);
      validateGlbV2Buffer(bin);
      res.writeHead(200, {
        'Content-Type': 'model/gltf-binary',
        'Content-Length': String(bin.length),
        'Cache-Control': 'no-cache',
      });
      res.end(bin);
      return true;
    }

    const agentAvatarAsset = pathname.match(/^\/api\/assets\/avatar\/agent\/([^/]+)$/);
    if (agentAvatarAsset && method === 'GET') {
      const botId = decodeURIComponent(agentAvatarAsset[1]);
      const bin = agentAvatarStore.getBinary(botId);
      if (!bin) {
        sendJson(res, 404, { ok: false, error: 'No custom avatar for this agent' });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': 'model/gltf-binary',
        'Content-Length': String(bin.buffer.length),
        'Cache-Control': 'no-cache',
      });
      res.end(bin.buffer);
      return true;
    }

    if (pathname.startsWith('/api/assets/aria/') && pathname.endsWith('.png') && method === 'GET') {
      const stateName = path.basename(pathname, '.png');
      const assetPath = resolveAriaStickerPath(stateName);
      if (!assetPath) {
        sendJson(res, 404, { ok: false, error: 'Sticker not found' });
        return true;
      }
      const buf = fs.readFileSync(assetPath);
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(buf);
      return true;
    }

    return false;
  };

  handleAvatarsMetaverseRoute.binaryPostMatchers = [
    {
      match: (pathname, method) => method === 'POST' && (pathname === '/api/world/avatar' || /^\/api\/world\/agents\/[^/]+\/avatar$/.test(pathname)),
      allowedContentTypes: ['application/octet-stream'],
    },
  ];

  return handleAvatarsMetaverseRoute;
}
