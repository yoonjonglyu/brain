// apps/yongyeon/src/server/http-server.js
// Zero-dependency local HTTP + SSE server for Yongyeon Sanctuary (default 127.0.0.1:3299).

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { YongyeonKernel } from '../kernel/world-kernel.js';
import { BrainBridgeClient, resolveAriaStickerPath } from '../bridge/brain-bridge.js';
import { buildWorldObservationDigest, estimateApproxTokens } from '../embodiment/mapper.js';
import { sanitizePublicText } from '../kernel/rules.js';
import { buildSanctuaryBrief, executeRoutine, SANCTUARY_ROUTINES } from '../embodiment/brief-and-routines.js';
import { chooseAmbientStep } from '../embodiment/ambient-life.js';
import { buildHideoutCrewActions, generateBotCollabStep, replyAsHideoutBot } from '../embodiment/hideout-crew.js';
import { buildOfficeProjection } from '../embodiment/office-projection.js';
import { createLiveStudioStore } from '../embodiment/live-studio.js';
import { getTtsStatus, synthesizeSpeech } from '../voice/tts-engine.js';
import { createPeerGateway } from '../peers/peer-gateway.js';
import { createPeerRunner } from '../peers/peer-runner.js';
import { createCollabRoomService } from '../peers/collab-rooms.js';
import { createCollabDagService } from '../peers/collab-dag.js';
import { createPassportAuthority } from '../peers/passport.js';
import { createCompanyService } from '../company/company-service.js';
import { defaultPresetCandidatePlans } from '../world-model/rollout.js';
import { MOD_ERROR_CODES } from '../mods/errors.js';
import { ModStore } from '../mods/store.js';
import { ModRegistry } from '../mods/registry.js';
import { ModGameplayRuntime } from '../mods/commands.js';
import { ModCatalogService } from '../mods/catalog.js';
import { CoopGamesEngine } from '../games/coop-games.js';
import { createOwnerAuth, deriveModCatalogSigningSecret } from '../mods/owner-auth.js';
import { buildAssetResponseHeaders, detectSafeAssetMime, isValidAssetDigest } from '../mods/assets.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(MODULE_DIR, '..', 'renderers', 'web-play');
const SAMPLE_MOON_GARDEN_DIR = path.resolve(MODULE_DIR, '..', '..', 'examples', 'mods', 'moon-garden');
const PRESET_CACHE_PATH = path.join(os.homedir(), '.cache', 'yongyeon', 'aria-vrm-shibu-v1.1.vrm');

function isValidGlbFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const st = fs.statSync(filePath);
    if (st.size < 16) return false;
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(4);
    fs.readSync(fd, hdr, 0, 4, 0);
    fs.closeSync(fd);
    return hdr.toString('ascii') === 'glTF';
  } catch {
    return false;
  }
}

async function runAriaForgeToCache(cachePath) {
  const forgeScript = path.resolve(MODULE_DIR, '..', '..', 'scripts', 'build_aria_vrm.py');
  if (!fs.existsSync(forgeScript)) {
    throw new Error('Aria VRM forge script not found.');
  }
  const candidates = process.platform === 'win32'
    ? [['python'], ['py', '-3'], ['python3']]
    : [['python3'], ['python']];
  let pyCmd = null;
  for (const cand of candidates) {
    const probe = spawnSync(cand[0], [...cand.slice(1), '-c', 'from PIL import Image; print("ok")'], { encoding: 'utf8' });
    if (probe.status === 0 && (probe.stdout || '').includes('ok')) {
      pyCmd = cand;
      break;
    }
  }
  if (!pyCmd) {
    const err = new Error('Python 3 + Pillow가 필요합니다 (pip install pillow). 또는 .vrm/.glb 파일을 직접 끌어다 놓으세요.');
    err.statusCode = 422;
    throw err;
  }
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn(pyCmd[0], [...pyCmd.slice(1), forgeScript, '--output', cachePath], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 && isValidGlbFile(cachePath)) resolve();
      else reject(new Error(`Aria VRM build failed (exit ${code}).`));
    });
  });
}

const VALID_AGENT_ARCHETYPES = new Set([
  'claude', 'codex', 'gemini', 'deepseek', 'llama', 'qwen', 'mistral', 'gemma',
]);

async function runAgentVrmForgeToCache(archetype, cachePath) {
  if (!VALID_AGENT_ARCHETYPES.has(archetype)) {
    const err = new Error(`Unknown archetype: ${archetype}`);
    err.statusCode = 400;
    throw err;
  }
  const forgeScript = path.resolve(MODULE_DIR, '..', '..', 'scripts', 'build_agent_vrms.py');
  if (!fs.existsSync(forgeScript)) {
    throw new Error('Agent VRM forge script not found.');
  }
  const candidates = process.platform === 'win32'
    ? [['python'], ['py', '-3'], ['python3']]
    : [['python3'], ['python']];
  let pyCmd = null;
  for (const cand of candidates) {
    const probe = spawnSync(cand[0], [...cand.slice(1), '-c', 'from PIL import Image; print("ok")'], { encoding: 'utf8' });
    if (probe.status === 0 && (probe.stdout || '').includes('ok')) {
      pyCmd = cand;
      break;
    }
  }
  if (!pyCmd) {
    const err = new Error('Python 3 + Pillow가 필요합니다 (pip install pillow). 기본 3D 치비 프리셋은 설치 없이 바로 사용할 수 있습니다.');
    err.statusCode = 422;
    throw err;
  }
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn(pyCmd[0], [...pyCmd.slice(1), forgeScript, '--archetype', archetype, '--output', cachePath], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 && isValidGlbFile(cachePath)) resolve();
      else reject(new Error(`Agent VRM build failed for ${archetype} (exit ${code}).`));
    });
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
  });
  res.end(payload);
}

function modErrorStatus(err) {
  const code = err?.code;
  if (code === MOD_ERROR_CODES.ERR_MOD_SEQ_CONFLICT) return 409;
  if (code === MOD_ERROR_CODES.ERR_MOD_ENTITLEMENT_LOCKED) return 402;
  if (code === MOD_ERROR_CODES.ERR_MOD_TICKET_EXPIRED || code === MOD_ERROR_CODES.ERR_MOD_TICKET_INVALID) return 401;
  if (code === MOD_ERROR_CODES.ERR_MOD_OFFLINE_UNAVAILABLE) return 503;
  if (code === MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED || code === MOD_ERROR_CODES.ERR_MOD_CORE_OVERRIDE) return 403;
  if (code === MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED) return 413;
  return 400;
}

async function readJsonBody(req, maxBytes = 256 * 1024) {
  return await new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function readBinaryBody(req, maxBytes = 60 * 1024 * 1024) {
  return await new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Avatar file exceeds 60 MB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sanitizeAvatarFilename(rawHeader) {
  let raw = 'aria.vrm';
  if (typeof rawHeader === 'string' && rawHeader.trim()) {
    try {
      raw = decodeURIComponent(rawHeader.trim());
    } catch {
      raw = rawHeader.trim();
    }
  }
  const base = path.basename(raw).replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = path.extname(base).toLowerCase() === '.glb' ? 'glb' : 'vrm';
  return { filename: base || `aria.${ext}`, format: ext };
}

function validateGlbV2Buffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20 || buffer.subarray(0, 4).toString('ascii') !== 'glTF') {
    throw new Error('Invalid VRM/GLB binary (missing glTF magic header)');
  }
  const gltfVersion = buffer.readUInt32LE(4);
  const totalLen = buffer.readUInt32LE(8);
  if (gltfVersion !== 2 || totalLen !== buffer.length) {
    throw new Error('Invalid GLB v2 container header or truncated payload');
  }
  const chunk0Len = buffer.readUInt32LE(12);
  const chunk0Type = buffer.readUInt32LE(16);
  if (chunk0Type !== 0x4e4f534a || 20 + chunk0Len > buffer.length) {
    throw new Error('Invalid GLB JSON chunk header');
  }
  let gltfJson;
  try {
    gltfJson = JSON.parse(buffer.subarray(20, 20 + chunk0Len).toString('utf8'));
  } catch {
    throw new Error('Invalid GLB JSON chunk');
  }
  const hasExternalUri = (arr) =>
    Array.isArray(arr) &&
    arr.some((item) => typeof item?.uri === 'string' && !item.uri.startsWith('data:'));
  if (hasExternalUri(gltfJson?.buffers) || hasExternalUri(gltfJson?.images)) {
    throw new Error('Security Violation: GLB/VRM with external buffer or image URIs is rejected');
  }
}

function sanitizeAgentAvatarId(raw) {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64);
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  return cleaned;
}

function createAvatarStore(dbPath) {
  const isMemory = !dbPath || dbPath === ':memory:';
  const dir = isMemory ? null : path.join(path.dirname(path.resolve(dbPath)), 'avatars');
  let mem = null;

  const getMeta = () => {
    if (isMemory) return mem ? { ...mem.meta } : null;
    try {
      const metaPath = path.join(dir, 'avatar.meta.json');
      if (!fs.existsSync(metaPath)) return null;
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const binPath = path.join(dir, `aria.${meta.format === 'glb' ? 'glb' : 'vrm'}`);
      if (!fs.existsSync(binPath)) return null;
      return meta;
    } catch {
      return null;
    }
  };

  const toPublicMeta = (meta) =>
    meta
      ? {
          ...meta,
          url: `/api/assets/avatar/current?t=${encodeURIComponent(meta.uploadedAt)}`,
        }
      : null;

  return {
    getInfo() {
      const meta = getMeta();
      return { hasCustomAvatar: Boolean(meta), avatar: toPublicMeta(meta) };
    },
    getBinary() {
      if (isMemory) {
        return mem ? { buffer: mem.buffer, meta: mem.meta } : null;
      }
      const meta = getMeta();
      if (!meta) return null;
      const binPath = path.join(dir, `aria.${meta.format === 'glb' ? 'glb' : 'vrm'}`);
      return { buffer: fs.readFileSync(binPath), meta };
    },
    save(buffer, rawFilename) {
      validateGlbV2Buffer(buffer);
      const { filename, format } = sanitizeAvatarFilename(rawFilename);
      const meta = {
        filename,
        format,
        sizeBytes: buffer.length,
        uploadedAt: new Date().toISOString(),
      };
      if (isMemory) {
        mem = { buffer: Buffer.from(buffer), meta };
        return toPublicMeta(meta);
      }
      fs.mkdirSync(dir, { recursive: true });
      const targetBin = path.join(dir, `aria.${format}`);
      const altBin = path.join(dir, `aria.${format === 'glb' ? 'vrm' : 'glb'}`);
      const tmpBin = `${targetBin}.tmp`;
      fs.writeFileSync(tmpBin, buffer);
      fs.renameSync(tmpBin, targetBin);
      if (fs.existsSync(altBin)) {
        try { fs.unlinkSync(altBin); } catch {}
      }
      const metaPath = path.join(dir, 'avatar.meta.json');
      const tmpMeta = `${metaPath}.tmp`;
      fs.writeFileSync(tmpMeta, JSON.stringify(meta, null, 2));
      fs.renameSync(tmpMeta, metaPath);
      return toPublicMeta(meta);
    },
    clear() {
      if (isMemory) {
        mem = null;
        return;
      }
      if (!dir || !fs.existsSync(dir)) return;
      for (const name of ['aria.vrm', 'aria.glb', 'avatar.meta.json']) {
        const p = path.join(dir, name);
        if (fs.existsSync(p)) {
          try { fs.unlinkSync(p); } catch {}
        }
      }
    },
  };
}

function createAgentAvatarStore(dbPath) {
  const isMemory = !dbPath || dbPath === ':memory:';
  const dir = isMemory ? null : path.join(path.dirname(path.resolve(dbPath)), 'avatars', 'agents');
  const memMap = new Map();

  const readIndex = () => {
    if (isMemory) {
      const obj = {};
      for (const [k, v] of memMap.entries()) obj[k] = { ...v.meta };
      return obj;
    }
    try {
      const idxPath = path.join(dir, 'index.json');
      if (!fs.existsSync(idxPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  };

  const writeIndex = (idx) => {
    if (isMemory) return;
    fs.mkdirSync(dir, { recursive: true });
    const idxPath = path.join(dir, 'index.json');
    const tmpPath = `${idxPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(idx, null, 2));
    fs.renameSync(tmpPath, idxPath);
  };

  const toPublicMeta = (botId, meta) =>
    meta
      ? {
          botId,
          ...meta,
          url: `/api/assets/avatar/agent/${encodeURIComponent(botId)}?t=${encodeURIComponent(meta.uploadedAt)}`,
        }
      : null;

  return {
    list() {
      const idx = readIndex();
      const out = {};
      for (const [botId, meta] of Object.entries(idx)) {
        if (!meta?.safeId) continue;
        if (!isMemory) {
          const binPath = path.join(dir, `${meta.safeId}.${meta.format === 'glb' ? 'glb' : 'vrm'}`);
          if (!fs.existsSync(binPath)) continue;
        }
        out[botId] = toPublicMeta(botId, meta);
      }
      return out;
    },
    getBinary(botId) {
      const key = String(botId || '').trim();
      if (!key) return null;
      if (isMemory) {
        const entry = memMap.get(key);
        return entry ? { buffer: entry.buffer, meta: entry.meta } : null;
      }
      const idx = readIndex();
      const meta = idx[key];
      if (!meta?.safeId) return null;
      const binPath = path.join(dir, `${meta.safeId}.${meta.format === 'glb' ? 'glb' : 'vrm'}`);
      if (!fs.existsSync(binPath)) return null;
      return { buffer: fs.readFileSync(binPath), meta };
    },
    save(botId, buffer, rawFilename) {
      const key = String(botId || '').trim().slice(0, 64);
      const safeId = sanitizeAgentAvatarId(key);
      if (!safeId) throw new Error('Invalid agent bot ID');
      validateGlbV2Buffer(buffer);
      const { filename, format } = sanitizeAvatarFilename(rawFilename);
      const meta = {
        safeId,
        filename,
        format,
        sizeBytes: buffer.length,
        uploadedAt: new Date().toISOString(),
      };
      if (isMemory) {
        memMap.set(key, { buffer: Buffer.from(buffer), meta });
        return toPublicMeta(key, meta);
      }
      fs.mkdirSync(dir, { recursive: true });
      const targetBin = path.join(dir, `${safeId}.${format}`);
      const altBin = path.join(dir, `${safeId}.${format === 'glb' ? 'vrm' : 'glb'}`);
      const tmpBin = `${targetBin}.tmp`;
      fs.writeFileSync(tmpBin, buffer);
      fs.renameSync(tmpBin, targetBin);
      if (fs.existsSync(altBin)) {
        try { fs.unlinkSync(altBin); } catch {}
      }
      const idx = readIndex();
      idx[key] = meta;
      writeIndex(idx);
      return toPublicMeta(key, meta);
    },
    clear(botId) {
      const key = String(botId || '').trim();
      if (!key) return;
      if (isMemory) {
        memMap.delete(key);
        return;
      }
      const idx = readIndex();
      const meta = idx[key];
      const safeId = meta?.safeId || sanitizeAgentAvatarId(key);
      if (safeId && dir && fs.existsSync(dir)) {
        for (const ext of ['vrm', 'glb']) {
          const p = path.join(dir, `${safeId}.${ext}`);
          if (fs.existsSync(p)) {
            try { fs.unlinkSync(p); } catch {}
          }
        }
      }
      if (idx[key]) {
        delete idx[key];
        writeIndex(idx);
      }
    },
  };
}

export function createYongyeonServer({
  dbPath,
  port = 3299,
  host = '127.0.0.1',
  enableBrainBridge = true,
  syncIntervalMs = 10_000,
  ambientIntervalMs = syncIntervalMs > 0 ? 55_000 : 0,
  enableEventStream = syncIntervalMs > 0,
  peerRateLimitPerMin = 20,
  peerMaxHops = 3,
  bridgeOptions = {},
  agentVrmCacheDir = path.join(os.homedir(), '.cache', 'yongyeon', 'agents'),
} = {}) {
  let lastUserActivityAt = Date.now();
  let ambientStepIndex = 0;
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('Yongyeon must bind to a loopback address; remote access is not supported.');
  }
  const bindHost = host === 'localhost' ? '127.0.0.1' : host;
  const kernel = new YongyeonKernel({ dbPath });
  const peerGateway = createPeerGateway({
    store: kernel.store,
    maxMutationsPerMin: peerRateLimitPerMin,
    maxHops: peerMaxHops,
  });
  const peerRunner = createPeerRunner({
    peerGateway,
    onStateChange: ({ botId, state, result }) => {
      const peer = peerGateway.getPeer(botId);
      broadcast('peer_state', { botId, peer });
      if (state === 'working') {
        broadcast('character_react', {
          botId,
          lookAtId: 'user',
          reaction: 'working',
          bubbleText: '호출형 에이전트 실행 중...',
          lifecycleState: 'working',
        });
      } else if (result && !result.ok) {
        broadcast('character_react', {
          botId,
          lookAtId: 'user',
          reaction: 'error',
          bubbleText: '실행 중 오류가 발생했어요.',
          lifecycleState: state,
        });
      }
    },
  });
  const companyService = createCompanyService({ store: kernel.store });
  const collabRooms = createCollabRoomService({ store: kernel.store });
  const collabDag = createCollabDagService({ store: kernel.store });
  const getCompanyBotIds = () => {
    const ids = new Set();
    for (const e of kernel.getState().entities || []) {
      if (e.kind === 'agent_bot') ids.add(e.id);
    }
    for (const p of peerGateway.listPeers()) {
      if (p?.botId) ids.add(p.botId);
    }
    return Array.from(ids);
  };
  const passportAuthority = createPassportAuthority({ store: kernel.store });
  const ownerAuth = createOwnerAuth({ dbPath });
  const modStore = new ModStore({ db: kernel.store.db, dbPath });
  const getModWorldCtx = () => {
    const st = kernel.getState();
    return { worldId: st.worldId || 'default', worldSeq: st.clock?.tickSeq || 0 };
  };
  const modRegistry = new ModRegistry({ modStore, getWorldContext: getModWorldCtx });
  const modRuntime = new ModGameplayRuntime({ modRegistry, modStore, getWorldContext: getModWorldCtx });
  // The local mock catalog ticket key must survive server restarts.
  // Derive a domain-separated key from the existing persisted owner credential.
  const modCatalogSigningSecret = deriveModCatalogSigningSecret(ownerAuth);
  const modCatalog = new ModCatalogService({ db: kernel.store.db, modRegistry, modStore, signingSecret: modCatalogSigningSecret });
  const coopGames = new CoopGamesEngine({ db: kernel.store.db });
  const avatarStore = createAvatarStore(dbPath);
  const agentAvatarStore = createAgentAvatarStore(dbPath);
  const liveStudio = createLiveStudioStore({ dbPath });
  const bridge = new BrainBridgeClient({
    ...bridgeOptions,
    enableLocalMirror: enableBrainBridge,
    enableApi: enableBrainBridge,
  });

  const sseClients = new Set();
  const broadcast = (event, data) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of Array.from(sseClients)) {
      if (res.writableEnded || res.destroyed) {
        sseClients.delete(res);
        continue;
      }
      try {
        res.write(msg);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const unsub = kernel.onDelta((payload) => {
    broadcast('delta', {
      ...payload,
      bridge: bridge.getStatus(),
    });
  });

  const server = http.createServer(async (req, res) => {
    const method = req.method || 'GET';
    try {
      const authority = String(req.headers.host || '').toLowerCase();
      const actualPort = server.address()?.port;
      const allowedHosts = (bindHost === '::1' ? ['[::1]', 'localhost'] : ['127.0.0.1', 'localhost'])
        .map((h) => actualPort === 80 ? h : `${h}:${actualPort}`);
      if (!allowedHosts.includes(authority)
        || (req.headers.origin !== undefined && req.headers.origin !== `http://${authority}`)
        || req.headers['sec-fetch-site'] === 'cross-site') {
        return sendJson(res, 403, { ok: false, error: 'Untrusted local HTTP request' });
      }
      const parsedUrl = new URL(req.url || '/', `http://${authority}`);
      if (parsedUrl.origin !== new URL(`http://${authority}`).origin) return sendJson(res, 403, { ok: false, error: 'Invalid request target' });
      const pathname = parsedUrl.pathname;
      if (method !== 'GET' && method !== 'HEAD') {
        const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const isBinaryModRoute = (pathname === '/api/mods/inspect' || pathname === '/api/mods/install') && method === 'POST';
        const isAgentAvatarUpload = /^\/api\/world\/agents\/[^/]+\/avatar$/.test(pathname) && method === 'POST';
        if (isBinaryModRoute) {
          if (contentType !== 'application/json' && contentType !== 'application/octet-stream') {
            return sendJson(res, 415, { ok: false, error: 'Content-Type must be application/json or application/octet-stream' });
          }
        } else {
          const expectedType = (pathname === '/api/world/avatar' && method === 'POST') || isAgentAvatarUpload
            ? 'application/octet-stream' : 'application/json';
          if (contentType !== expectedType) {
            return sendJson(res, 415, { ok: false, error: `Content-Type must be ${expectedType}` });
          }
        }
      }
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          service: 'yongyeon',
          tickSeq: kernel.getState().clock.tickSeq,
          bridge: bridge.getStatus(),
        });
        return;
      }

      // ── Declarative Mod Platform API (P1 · RFC v0.3 §5–§6) ──
      if (pathname === '/api/mods/auth/bootstrap' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          ownerToken: ownerAuth.getToken(),
          header: 'Authorization',
          sampleMoonGardenPath: fs.existsSync(SAMPLE_MOON_GARDEN_DIR) ? SAMPLE_MOON_GARDEN_DIR : null,
        });
        return;
      }

      if (pathname === '/api/mods' && method === 'GET') {
        sendJson(res, 200, modRegistry.list());
        return;
      }

      const modAssetMatch = pathname.match(/^\/api\/mods\/assets\/([0-9a-f]{64})$/);
      if (modAssetMatch && (method === 'GET' || method === 'HEAD')) {
        const sha256 = modAssetMatch[1];
        if (!isValidAssetDigest(sha256)) {
          return sendJson(res, 400, { ok: false, code: MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH, error: 'Invalid asset digest' });
        }
        const buf = modStore.readBlob(sha256);
        if (!buf) {
          return sendJson(res, 404, { ok: false, error: 'Mod asset blob not found' });
        }
        const mime = detectSafeAssetMime(buf);
        res.writeHead(200, buildAssetResponseHeaders(mime, buf.length));
        if (method === 'HEAD') res.end();
        else res.end(buf);
        return;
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
        return;
      }

      if (pathname === '/api/mods/install' && method === 'POST') {
        const auth = ownerAuth.verifyHeaders(req.headers);
        if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });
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
        return;
      }

      const modActionMatch = pathname.match(/^\/api\/mods\/([^/]+)\/(enable|disable|rollback)$/);
      if (modActionMatch && method === 'POST') {
        const auth = ownerAuth.verifyHeaders(req.headers);
        if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });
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
        return;
      }

      const modDeleteMatch = pathname.match(/^\/api\/mods\/([^/]+)$/);
      if (modDeleteMatch && method === 'DELETE') {
        const auth = ownerAuth.verifyHeaders(req.headers);
        if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });
        const modId = decodeURIComponent(modDeleteMatch[1]);
        try {
          const body = await readJsonBody(req);
          const result = modRegistry.remove(modId, {
            expectedSeq: body?.expectedSeq,
            purgeState: Boolean(body?.purgeState),
          });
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
        return;
      }

      // ── Mod Gameplay Runtime API (P2 · RFC v0.3 §8) ──
      if (pathname === '/api/mods/runtime' && method === 'GET') {
        sendJson(res, 200, { ok: true, modOverlay: modRuntime.getGameplayProjection() });
        return;
      }

      if (pathname === '/api/mods/runtime/visit' && method === 'POST') {
        lastUserActivityAt = Date.now();
        try {
          const body = await readJsonBody(req);
          const result = modRuntime.visitZone({ zoneId: body?.zoneId });
          broadcast('mod_runtime', { event: 'visit', zoneId: body?.zoneId, modOverlay: result.modOverlay });
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, modErrorStatus(err), { ok: false, code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA, error: err?.message || 'Mod visit failed' });
        }
        return;
      }

      if (pathname === '/api/mods/runtime/interact' && method === 'POST') {
        lastUserActivityAt = Date.now();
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
        return;
      }

      if (pathname === '/api/mods/runtime/dialogue' && method === 'POST') {
        lastUserActivityAt = Date.now();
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
        return;
      }

      if (pathname === '/api/mods/runtime/avatar' && method === 'POST') {
        lastUserActivityAt = Date.now();
        try {
          const body = await readJsonBody(req);
          const result = modRuntime.equipAvatarPreset({ presetId: body?.presetId || null });
          broadcast('mod_runtime', { event: 'avatar_preset', equippedAvatarId: result.equippedAvatarId, modOverlay: result.modOverlay });
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, modErrorStatus(err), { ok: false, code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA, error: err?.message || 'Mod avatar equip failed' });
        }
        return;
      }

      // ── Mod Catalog & Entitlement API (P3 · RFC v0.3 §7 & §8) ──
      if (pathname === '/api/mods/catalog' && method === 'GET') {
        sendJson(res, 200, modCatalog.listCatalog());
        return;
      }

      if (pathname === '/api/mods/catalog/offline' && method === 'POST') {
        const auth = ownerAuth.verifyHeaders(req.headers);
        if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });
        try {
          const body = await readJsonBody(req);
          const result = modCatalog.setOfflineMode(Boolean(body?.offline));
          broadcast('mod_registry', { event: 'catalog_offline', offlineMode: result.offlineMode });
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, modErrorStatus(err), { ok: false, code: err?.code || MOD_ERROR_CODES.ERR_MOD_SCHEMA, error: err?.message || 'Offline toggle failed' });
        }
        return;
      }

      const catalogActionMatch = pathname.match(/^\/api\/mods\/catalog\/([^/]+)\/(unlock|install|refund)$/);
      if (catalogActionMatch && method === 'POST') {
        const auth = ownerAuth.verifyHeaders(req.headers);
        if (!auth.ok) return sendJson(res, auth.status, { ok: false, error: auth.error });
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
        return;
      }

      if (pathname === '/api/world/state' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          world: {
            ...kernel.getViewModel(),
            modOverlay: modRuntime.getGameplayProjection(),
          },
          bridge: bridge.getStatus(),
          presetPlans: defaultPresetCandidatePlans('aria'),
        });
        return;
      }

      if (pathname === '/api/world/observation' && method === 'GET') {
        const actorId = parsedUrl.searchParams.get('actorId') || 'aria';
        const digest = buildWorldObservationDigest(kernel.getState(), { actorId });
        sendJson(res, 200, {
          ok: true,
          digest,
          approxTokens: estimateApproxTokens(digest),
          tickSeq: kernel.getState().clock.tickSeq,
        });
        return;
      }

      if (pathname === '/api/world/events' && method === 'GET') {
        const limit = Number(parsedUrl.searchParams.get('limit') || 40);
        sendJson(res, 200, {
          ok: true,
          events: kernel.listEvents(limit),
        });
        return;
      }

      if (pathname === '/api/world/replay' && method === 'GET') {
        const maxSeq = kernel.getState().clock.tickSeq;
        const rawSeq = parsedUrl.searchParams.get('seq');
        const targetSeq = rawSeq === null ? maxSeq : Math.max(0, Math.min(maxSeq, Number(rawSeq) || 0));
        const replayed = kernel.replay(targetSeq);
        if (!replayed) {
          sendJson(res, 404, { ok: false, error: 'No snapshot available for replay' });
          return;
        }
        const aria = replayed.entities.find((e) => e.id === 'aria');
        sendJson(res, 200, {
          ok: true,
          seq: targetSeq,
          maxSeq,
          snapshot: {
            tickSeq: replayed.clock.tickSeq,
            nowIso: replayed.clock.nowIso,
            lighting: replayed.atmosphere.lighting,
            weather: replayed.atmosphere.weather,
            pondClarity: replayed.atmosphere.pondClarity,
            ariaZoneId: aria?.zoneId || 'pond',
            ariaEnergy: aria?.state?.energy ?? null,
            entitiesCount: replayed.entities.length,
            relicsCount: replayed.objects.filter((o) => o.kind === 'relic').length,
            questsCount: Array.isArray(replayed.quests) ? replayed.quests.length : 0,
          },
        });
        return;
      }

      if (pathname === '/api/world/rollouts/analytics' && method === 'GET') {
        const traces = kernel.listRolloutTraces(50);
        const committed = traces.filter((t) => t.actualOutcome !== null);
        const errors = committed
          .map((t) => Number(t.predictionError))
          .filter((n) => Number.isFinite(n));
        const avgPredictionError = errors.length
          ? Number((errors.reduce((a, b) => a + b, 0) / errors.length).toFixed(4))
          : null;
        const bestPredictedScore = traces.length
          ? Number(Math.max(...traces.map((t) => Number(t.predictedScore || 0))).toFixed(2))
          : null;
        const trend = committed
          .slice(0, 20)
          .reverse()
          .map((t) => ({
            id: t.id,
            baseSeq: t.baseSeq,
            predictedScore: Number(t.predictedScore || 0),
            predictionError: Number(t.predictionError || 0),
            createdAt: t.createdAt,
          }));
        sendJson(res, 200, {
          ok: true,
          totalTraces: traces.length,
          committedCount: committed.length,
          avgPredictionError,
          bestPredictedScore,
          trend,
        });
        return;
      }

      if (pathname === '/api/world/backup' && method === 'GET') {
        const st = kernel.getState();
        // Strictly sanitized portable backup: NO Ed25519 private keys, NO peer token hashes, NO env secrets
        const backup = {
          schema: 'yongyeon.backup.v1',
          exportedAt: new Date().toISOString(),
          worldId: st.worldId,
          tickSeq: st.clock.tickSeq,
          atmosphere: st.atmosphere,
          entities: st.entities.map((e) => ({
            id: e.id,
            kind: e.kind,
            name: e.name,
            zoneId: e.zoneId,
            provenance: e.provenance || null,
          })),
          relics: st.objects.filter((o) => o.kind === 'relic'),
          quests: st.quests || [],
          collabLog: st.collabLog || [],
          rolloutTraces: kernel.listRolloutTraces(50),
        };
        sendJson(res, 200, { ok: true, backup });
        return;
      }

      if (pathname === '/api/world/stream' && method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(
          `event: state\ndata: ${JSON.stringify({
            world: kernel.getViewModel(),
            bridge: bridge.getStatus(),
          })}\n\n`
        );
        sseClients.add(res);
        const keepalive = setInterval(() => {
          if (res.writableEnded || res.destroyed) {
            clearInterval(keepalive);
            sseClients.delete(res);
            return;
          }
          try {
            res.write(': keepalive\n\n');
          } catch {
            clearInterval(keepalive);
            sseClients.delete(res);
          }
        }, 25_000);
        if (typeof keepalive.unref === 'function') keepalive.unref();
        const cleanupStream = () => {
          clearInterval(keepalive);
          sseClients.delete(res);
        };
        req.on('close', cleanupStream);
        res.on('close', cleanupStream);
        return;
      }

      if (pathname === '/api/world/act' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const action = body?.action || body;
        const result = kernel.act(action);
        if (!result.ok) {
          sendJson(res, 400, { ok: false, violations: result.violations, world: kernel.getViewModel() });
          return;
        }
        if (action?.type === 'interact') {
          const verbMap = { rest: 'rest', tend: 'tend_pond', craft: 'craft_relic' };
          const mappedEvent = verbMap[action.verb];
          if (mappedEvent) {
            bridge.reportSanctuaryInteraction({
              event: mappedEvent,
              sourceId: `yy-${mappedEvent}-${kernel.getState().clock.tickSeq}`,
              summary: mappedEvent === 'craft_relic' ? sanitizePublicText(action.title || '성역 유물 제작', 140) : undefined,
              metadata: { objectId: action.objectId || null, verb: action.verb },
            }).catch(() => {});
          }
        }
        sendJson(res, 200, {
          ok: true,
          delta: result.delta,
          events: result.events,
          world: kernel.getViewModel(),
        });
        return;
      }

      if (pathname === '/api/world/simulate' && method === 'POST') {
        const body = await readJsonBody(req);
        const sim = kernel.simulate({
          goal: body?.goal || '다음 최적 행동 비교',
          actorId: body?.actorId || 'aria',
          candidatePlans: body?.candidatePlans,
          maxSteps: body?.maxSteps,
          driveWeights: body?.driveWeights,
          saveTrace: body?.saveTrace !== false,
        });
        sendJson(res, 200, { ok: true, simulation: sim });
        return;
      }

      if (pathname === '/api/world/commit-plan' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const outcome = kernel.commitRolloutPlan(body?.traceId, body?.evaluation, body?.actions);
        if (outcome.ok) {
          bridge.reportSanctuaryInteraction({
            event: 'rollout_feedback',
            sourceId: `yy-rollout-${outcome.traceId || kernel.getState().clock.tickSeq}`,
            summary: `롤아웃 커밋 완료 (예측 오차 ${outcome.predictionError ?? 0})`,
            metadata: { traceId: outcome.traceId || null, predictionError: outcome.predictionError ?? null },
          }).catch(() => {});
        }
        sendJson(res, outcome.ok ? 200 : 400, {
          ...outcome,
          world: kernel.getViewModel(),
        });
        return;
      }

      if (pathname === '/api/voice/status' && method === 'GET') {
        sendJson(res, 200, { ok: true, ...getTtsStatus() });
        return;
      }

      if (pathname === '/api/voice/tts' && method === 'POST') {
        const body = await readJsonBody(req, 64 * 1024);
        const text = String(body?.text || '').trim();
        if (!text) {
          sendJson(res, 400, { ok: false, error: 'text is required' });
          return;
        }
        if (text.length > 500) {
          sendJson(res, 400, { ok: false, error: 'text exceeds 500 characters' });
          return;
        }
        const result = await synthesizeSpeech({
          text,
          voice: body?.voice ? String(body.voice).slice(0, 80) : undefined,
          emotion: body?.emotion ? String(body.emotion).slice(0, 32) : 'idle',
          rate: body?.rate,
          pitch: body?.pitch,
          lang: body?.lang === 'en' || body?.lang === 'ko' ? body.lang : undefined,
        });
        if (!result.ok) {
          sendJson(res, 200, { ok: false, fallback: 'browser', reason: result.reason || 'unavailable' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': result.contentType || 'audio/wav',
          'X-TTS-Provider': result.provider || 'local',
          'X-TTS-Voice': encodeURIComponent(result.voice || 'default'),
          'Cache-Control': 'no-store',
        });
        res.end(result.buffer);
        return;
      }

      if (pathname === '/api/live/state' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          live: liveStudio.getState(),
          bridge: bridge.getStatus(),
          tts: getTtsStatus(),
          avatar: avatarStore.getInfo(),
        });
        return;
      }

      if (pathname === '/api/live/config' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const updated = liveStudio.updateConfig(body || {});
        broadcast('live_update', { config: updated.config, sessionId: updated.sessionId });
        sendJson(res, 200, { ok: true, live: updated });
        return;
      }

      if (pathname === '/api/live/chat' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req, 64 * 1024);
        const isIdleMonologue = Boolean(body?.isIdleMonologue);
        const message = isIdleMonologue ? '' : String(body?.message || '').trim();
        if (!isIdleMonologue && !message) {
          sendJson(res, 400, { ok: false, error: 'message is required' });
          return;
        }
        if (message.length > 500) {
          sendJson(res, 400, { ok: false, error: 'message exceeds 500 characters' });
          return;
        }
        const curLive = liveStudio.getState();
        if (isIdleMonologue && !curLive.config.idleMonologue) {
          sendJson(res, 409, { ok: false, error: 'Idle monologue disabled' });
          return;
        }
        const token = liveStudio.beginTurn(body?.sessionId || curLive.sessionId);
        if (!token) {
          sendJson(res, 409, { ok: false, error: 'Studio session changed or turn already pending', live: curLive });
          return;
        }
        try {
          const replyInfo = await bridge.chatInLiveStudio(message, {
            sessionId: token.sessionId,
            signal: token.controller.signal,
            studioState: curLive.config ? { ...curLive.config, affinity: curLive.affinity } : curLive,
            worldState: kernel.getState(),
            isIdleMonologue,
          });
          if (!liveStudio.isCurrentTurn(token)) {
            sendJson(res, 409, { ok: false, error: 'Stale studio turn', live: liveStudio.getState() });
            return;
          }
          const turn = liveStudio.appendTurn({
            userText: isIdleMonologue ? null : message,
            reply: replyInfo.reply,
            emotion: replyInfo.emotion,
            expression: replyInfo.expression,
            motionClip: replyInfo.motionClip,
            choices: replyInfo.choices,
            source: replyInfo.source,
            moodDelta: replyInfo.moodDelta || 0,
          });
          const nextLive = liveStudio.getState();
          broadcast('live_turn', { turn, affinity: nextLive.affinity, sessionId: nextLive.sessionId });
          sendJson(res, 200, {
            ok: true,
            source: replyInfo.source,
            turn,
            live: nextLive,
          });
        } finally {
          liveStudio.endTurn(token);
        }
        return;
      }

      if (pathname === '/api/live/reset' && method === 'POST') {
        const nextLive = liveStudio.resetSession();
        broadcast('live_update', { reset: true, sessionId: nextLive.sessionId });
        sendJson(res, 200, { ok: true, live: nextLive });
        return;
      }

      if (pathname === '/api/world/chat' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const message = String(body?.message || '').trim();
        if (!message) {
          sendJson(res, 400, { ok: false, error: 'message is required' });
          return;
        }
        kernel.act({ type: 'speak', actorId: 'user', text: message });
        const observation = buildWorldObservationDigest(kernel.getState(), {
          actorId: 'aria',
          recentEvents: kernel.listEvents(6),
        });
        const replyInfo = await bridge.chatWithAria(message, {
          sessionId: body?.sessionId || 'yongyeon-sanctuary',
          worldObservation: observation,
          worldState: kernel.getState(),
        });
        const replyActions = Array.isArray(replyInfo.actions) && replyInfo.actions.length > 0
          ? replyInfo.actions.slice(0, 3)
          : replyInfo.suggestedAction
          ? [replyInfo.suggestedAction]
          : [];
        for (const act of replyActions) {
          kernel.act(act);
        }
        kernel.act({
          type: 'speak',
          actorId: 'aria',
          text: replyInfo.reply,
          expression: replyInfo.expression || 'idle',
        });
        if (replyInfo.motionClip || replyInfo.choreography?.emote) {
          broadcast('choreography', {
            motionClip: replyInfo.motionClip || null,
            expression: replyInfo.expression || 'idle',
            emote: replyInfo.choreography?.emote || null,
            zoneId: replyInfo.choreography?.zoneId || null,
          });
        }
        bridge.reportSanctuaryInteraction({
          event: 'sanctuary_chat',
          sourceId: `yy-chat-${kernel.getState().clock.tickSeq}`,
          summary: sanitizePublicText(message, 140),
        }).catch(() => {});
        sendJson(res, 200, {
          ok: true,
          source: replyInfo.source,
          reply: replyInfo.reply,
          suggestedAction: replyInfo.suggestedAction || null,
          choreography: replyInfo.choreography || null,
          world: kernel.getViewModel(),
          bridge: bridge.getStatus(),
        });
        return;
      }

      if (pathname === '/api/world/sync' && method === 'POST') {
        const syncRes = await bridge.syncIntoKernel(kernel);
        sendJson(res, 200, {
          ok: true,
          sync: syncRes,
          world: kernel.getViewModel(),
          bridge: bridge.getStatus(),
        });
        return;
      }

      if (pathname === '/api/world/doll' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          mode: bridge.getStatus().mode,
          doll: kernel.getState().dollProfile || bridge.getDollProfile(),
        });
        return;
      }

      if (pathname === '/api/world/emote' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const emote = String(body?.emote || 'wave').toLowerCase();
        const actRes = kernel.act({
          type: 'emote',
          actorId: 'aria',
          emote,
          text: body?.text || undefined,
        });
        if (actRes.ok) {
          bridge.reportSanctuaryInteraction({
            event: 'emote',
            sourceId: `yy-emote-${kernel.getState().clock.tickSeq}`,
            metadata: { emote },
          }).catch(() => {});
        }
        sendJson(res, actRes.ok ? 200 : 400, {
          ok: actRes.ok,
          emote,
          delta: actRes.delta,
          world: kernel.getViewModel(),
        });
        return;
      }

      if (pathname === '/api/world/doll/heartbeat' && method === 'POST') {
        const body = await readJsonBody(req);
        const hb = await bridge.triggerDollHeartbeat({ dryRun: Boolean(body?.dryRun) });
        if (hb.ok) {
          await bridge.syncIntoKernel(kernel).catch(() => {});
          sendJson(res, 200, {
            ok: true,
            source: 'brain-api',
            result: hb.result,
            world: kernel.getViewModel(),
          });
          return;
        }
        if (body?.dryRun) return sendJson(res, 200, { ok: false, source: 'sanctuary-fallback', reason: hb.reason, dryRun: true });
        // Read-only mirror fallback: re-sync local dolls.db + run sanctuary_care
        const syncRes = await bridge.syncIntoKernel(kernel).catch(() => ({ mode: 'standalone', applied: 0 }));
        const care = await executeRoutine(kernel, bridge, 'sanctuary_care');
        sendJson(res, 200, {
          ok: true,
          source: 'sanctuary-fallback',
          reason: hb.reason,
          sync: syncRes,
          result: care.card || null,
          world: kernel.getViewModel(),
        });
        return;
      }

      if (pathname === '/api/world/brief' && method === 'GET') {
        const setup = bridge.getSetupSnapshot();
        const brief = buildSanctuaryBrief(kernel.getState(), bridge.getStatus(), setup);
        sendJson(res, 200, { ok: true, brief, setup });
        return;
      }

      if (pathname === '/api/world/routines' && method === 'GET') {
        sendJson(res, 200, { ok: true, routines: SANCTUARY_ROUTINES });
        return;
      }

      const routineRunMatch = pathname.match(/^\/api\/world\/routines\/([^/]+)\/run$/);
      if (routineRunMatch && method === 'POST') {
        lastUserActivityAt = Date.now();
        const routineId = decodeURIComponent(routineRunMatch[1]);
        const result = await executeRoutine(kernel, bridge, routineId);
        sendJson(res, result.ok ? 200 : 404, result);
        return;
      }

      const approvalMatch = pathname.match(/^\/api\/world\/approvals\/([^/]+)$/);
      if (approvalMatch && method === 'POST') {
        const gateId = decodeURIComponent(approvalMatch[1]);
        const body = await readJsonBody(req);
        if (!['approve', 'reject'].includes(body?.decision)) return sendJson(res, 400, { ok: false, error: 'Explicit approval decision required' });
        const decision = body.decision;
        const resAct = kernel.act({
          type: 'resolve_approval',
          actorId: 'user',
          gateId,
          decision,
          note: body?.note || undefined,
        });
        if (!resAct.ok) {
          sendJson(res, 400, { ok: false, violations: resAct.violations, world: kernel.getViewModel() });
          return;
        }
        const gate = (resAct.nextState.pendingApprovals || []).find((g) => g.id === gateId) || null;
        sendJson(res, 200, { ok: true, gate, world: kernel.getViewModel() });
        return;
      }

      if (pathname === '/api/world/office' && method === 'GET') {
        const projection = buildOfficeProjection({
          worldState: kernel.getState(),
          overview: bridge.getLastOverview?.() || null,
          bridgeStatus: bridge.getStatus(),
          peers: peerGateway.listPeers(),
          company: companyService.getSnapshot({ botIds: getCompanyBotIds() }),
        });
        sendJson(res, 200, { ok: true, office: projection });
        return;
      }

      if (pathname === '/api/world/company' && method === 'GET') {
        const botId = parsedUrl.searchParams.get('botId') || null;
        const limit = Number(parsedUrl.searchParams.get('limit') || 40);
        const company = companyService.getSnapshot({
          botIds: getCompanyBotIds(),
          botId,
          limit,
        });
        sendJson(res, 200, { ok: true, company });
        return;
      }

      const companyPermMatch = pathname.match(/^\/api\/world\/company\/bots\/([^/]+)\/permission$/);
      if (companyPermMatch && method === 'PUT') {
        const botId = decodeURIComponent(companyPermMatch[1]);
        const body = await readJsonBody(req);
        const result = companyService.setBotPermission(botId, body?.tier, {
          updatedBy: body?.updatedBy || 'user',
          note: body?.note || null,
        });
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }
        broadcast('company', { kind: 'permission', botId, tier: result.permission.tier });
        sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        return;
      }

      if (pathname === '/api/world/company/queue' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          const result = companyService.enqueueTask({
            botId: body?.botId,
            title: body?.title,
            kind: body?.kind || 'mutate',
            priority: body?.priority || 0,
            context: body?.context || {},
            provenance: body?.provenance || 'world-local',
            createdBy: body?.createdBy || 'user',
            preApprovedBy: body?.preApprovedBy || null,
          });
          if (!result.ok) {
            const status = result.code === 'PERMISSION_DENIED' ? 403 : 400;
            sendJson(res, status, result);
            return;
          }
          broadcast('company', { kind: 'queue_enqueued', botId: result.task.botId, taskId: result.task.id });
          sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err?.message || 'Invalid queue task' });
        }
        return;
      }

      const companyTaskTransMatch = pathname.match(/^\/api\/world\/company\/queue\/([^/]+)\/transition$/);
      if (companyTaskTransMatch && method === 'POST') {
        const taskId = decodeURIComponent(companyTaskTransMatch[1]);
        const body = await readJsonBody(req);
        const result = companyService.transitionTask(taskId, {
          action: body?.action,
          actorId: body?.actorId || 'user',
          note: body?.note || null,
          resultSummary: body?.resultSummary ?? null,
          errorSummary: body?.errorSummary ?? null,
          contextPatch: body?.contextPatch || null,
        });
        if (!result.ok) {
          const status = result.code === 'TASK_NOT_FOUND' ? 404 : result.code === 'PERMISSION_DENIED' || result.code === 'APPROVAL_FORBIDDEN' ? 403 : 400;
          sendJson(res, status, result);
          return;
        }
        broadcast('company', { kind: 'queue_transition', taskId, status: result.task.status });
        sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        return;
      }

      const companyDequeueMatch = pathname.match(/^\/api\/world\/company\/bots\/([^/]+)\/dequeue$/);
      if (companyDequeueMatch && method === 'POST') {
        const botId = decodeURIComponent(companyDequeueMatch[1]);
        const body = await readJsonBody(req).catch(() => ({}));
        const result = companyService.dequeueNext(botId, { actorId: body?.actorId || 'user' });
        if (!result.ok) {
          const status = result.code === 'BOT_BUSY' ? 409 : result.code === 'PERMISSION_DENIED' ? 403 : 400;
          sendJson(res, status, result);
          return;
        }
        broadcast('company', { kind: 'queue_dequeued', botId, taskId: result.task?.id || null });
        sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        return;
      }

      if (pathname === '/api/world/company/audit' && method === 'GET') {
        const botId = parsedUrl.searchParams.get('botId') || null;
        const limit = Number(parsedUrl.searchParams.get('limit') || 50);
        sendJson(res, 200, { ok: true, auditLog: companyService.listAudit({ botId, limit }) });
        return;
      }

      if (pathname === '/api/world/company/model-switch' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          const result = companyService.recordModelSwitch({
            botId: body?.botId,
            sessionId: body?.sessionId || null,
            fromModel: body?.fromModel,
            toModel: body?.toModel,
            reason: body?.reason || 'fallback',
            note: body?.note || null,
            provenance: body?.provenance || 'world-local',
          });
          if (!result.ok) {
            sendJson(res, 400, result);
            return;
          }
          broadcast('company', { kind: 'model_switch', botId: result.modelSwitch.botId });
          sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err?.message || 'Invalid model switch' });
        }
        return;
      }

      if (pathname === '/api/world/company/skills' && method === 'GET') {
        const limit = Number(parsedUrl.searchParams.get('limit') || 40);
        sendJson(res, 200, { ok: true, skills: companyService.listSkills({ limit }) });
        return;
      }

      if (pathname === '/api/world/company/skills' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          const result = body?.fromTaskId
            ? companyService.saveSkillFromTask(body.fromTaskId, {
                name: body?.name || null,
                allowedTools: body?.allowedTools || [],
                blockedTools: body?.blockedTools || [],
                outputFormat: body?.outputFormat || null,
                createdBy: body?.createdBy || 'user',
              })
            : companyService.saveSkill({
                id: body?.id || null,
                name: body?.name,
                goal: body?.goal,
                allowedTools: body?.allowedTools || [],
                blockedTools: body?.blockedTools || [],
                outputFormat: body?.outputFormat || 'markdown',
                defaultBotId: body?.defaultBotId || null,
                taskKind: body?.taskKind || 'mutate',
                sourceTaskId: body?.sourceTaskId || null,
                createdBy: body?.createdBy || 'user',
                provenance: body?.provenance || 'world-local',
              });
          if (!result.ok) {
            const status = result.code === 'TASK_NOT_FOUND' ? 404 : 400;
            sendJson(res, status, result);
            return;
          }
          broadcast('company', { kind: 'skill_saved', skillId: result.skill.id });
          sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err?.message || 'Invalid skill payload' });
        }
        return;
      }

      const companySkillRunMatch = pathname.match(/^\/api\/world\/company\/skills\/([^/]+)\/run$/);
      if (companySkillRunMatch && method === 'POST') {
        const skillId = decodeURIComponent(companySkillRunMatch[1]);
        const body = await readJsonBody(req).catch(() => ({}));
        try {
          const result = companyService.runSkill(skillId, {
            botId: body?.botId || null,
            context: body?.context || {},
            priority: body?.priority || 0,
            actorId: body?.actorId || 'user',
            preApprovedBy: body?.preApprovedBy || null,
          });
          if (!result.ok) {
            const status = result.code === 'SKILL_NOT_FOUND' ? 404 : result.code === 'PERMISSION_DENIED' ? 403 : 400;
            sendJson(res, status, result);
            return;
          }
          broadcast('company', { kind: 'skill_run', skillId, taskId: result.task.id });
          sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err?.message || 'Failed to run skill' });
        }
        return;
      }

      const companySkillDelMatch = pathname.match(/^\/api\/world\/company\/skills\/([^/]+)$/);
      if (companySkillDelMatch && method === 'DELETE') {
        const skillId = decodeURIComponent(companySkillDelMatch[1]);
        const result = companyService.deleteSkill(skillId, { actorId: 'user' });
        if (!result.ok) {
          sendJson(res, 404, result);
          return;
        }
        broadcast('company', { kind: 'skill_deleted', skillId });
        sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        return;
      }

      if (pathname === '/api/world/company/routines' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          bridgeMode: bridge.getStatus().mode,
          routineCards: bridge.getRoutineCards(),
        });
        return;
      }

      if (pathname === '/api/world/company/handovers' && method === 'GET') {
        const botId = parsedUrl.searchParams.get('botId') || null;
        const activeOnly = parsedUrl.searchParams.get('activeOnly') === '1' || parsedUrl.searchParams.get('activeOnly') === 'true';
        const limit = Number(parsedUrl.searchParams.get('limit') || 40);
        sendJson(res, 200, { ok: true, handovers: companyService.listHandovers({ botId, activeOnly, limit }) });
        return;
      }

      if (pathname === '/api/world/company/handovers' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          const result = companyService.requestHandover({
            botId: body?.botId,
            taskId: body?.taskId || null,
            reason: body?.reason || 'login',
            targetUrl: body?.targetUrl || null,
            summary: body?.summary || '',
            provenance: body?.provenance || 'world-local',
          });
          broadcast('company', { kind: 'handover_requested', botId: result.handover.botId, handoverId: result.handover.id });
          sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err?.message || 'Invalid handover request' });
        }
        return;
      }

      const handoverRelMatch = pathname.match(/^\/api\/world\/company\/handovers\/([^/]+)\/release$/);
      if (handoverRelMatch && method === 'POST') {
        const handoverId = decodeURIComponent(handoverRelMatch[1]);
        const body = await readJsonBody(req).catch(() => ({}));
        const result = companyService.releaseHandover(handoverId, {
          actorId: body?.actorId || 'user',
          note: body?.note || null,
        });
        if (!result.ok) {
          const status = result.code === 'HANDOVER_NOT_FOUND' ? 404 : result.code === 'RELEASE_FORBIDDEN' ? 403 : 400;
          sendJson(res, status, result);
          return;
        }
        broadcast('company', { kind: 'handover_released', handoverId });
        sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        return;
      }

      if (pathname === '/api/world/company/browser-bridges' && method === 'GET') {
        sendJson(res, 200, { ok: true, browserBridges: companyService.listBrowserBridges() });
        return;
      }

      if (pathname === '/api/world/company/browser-bridges' && method === 'POST') {
        const body = await readJsonBody(req);
        const result = companyService.saveBrowserBridge({
          id: body?.id || null,
          name: body?.name,
          adapter: body?.adapter || 'aside_mcp',
          endpoint: body?.endpoint,
          allowedOrigins: body?.allowedOrigins || [],
          enabled: body?.enabled !== false,
        });
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }
        broadcast('company', { kind: 'browser_bridge_saved', bridgeId: result.bridge.id });
        sendJson(res, 201, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        return;
      }

      const browserBridgeDelMatch = pathname.match(/^\/api\/world\/company\/browser-bridges\/([^/]+)$/);
      if (browserBridgeDelMatch && method === 'DELETE') {
        const bridgeId = decodeURIComponent(browserBridgeDelMatch[1]);
        const result = companyService.deleteBrowserBridge(bridgeId);
        if (!result.ok) {
          sendJson(res, 404, result);
          return;
        }
        broadcast('company', { kind: 'browser_bridge_deleted', bridgeId });
        sendJson(res, 200, { ...result, company: companyService.getSnapshot({ botIds: getCompanyBotIds() }) });
        return;
      }

      if (pathname === '/api/world/dry-run' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!Array.isArray(body?.actions)) {
          sendJson(res, 400, { ok: false, error: 'actions must be an array' });
          return;
        }
        const result = await bridge.runDryRunSimulation(body.actions, body?.baseState || {});
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/world/hideout' && method === 'GET') {
        const st = kernel.getState();
        const bots = st.entities.filter((e) => e.kind === 'agent_bot');
        const provenanceSummary = {
          brainSession: bots.filter((b) => b.provenance === 'brain-session').length,
          brainProfile: bots.filter((b) => b.provenance === 'brain-profile').length,
          worldLocal: bots.filter((b) => b.provenance !== 'brain-session' && b.provenance !== 'brain-profile').length,
        };
        sendJson(res, 200, {
          ok: true,
          bots,
          collabLog: st.collabLog || [],
          provenanceSummary,
        });
        return;
      }

      if (pathname === '/api/world/hideout/seed' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const actions = buildHideoutCrewActions(kernel.getState(), bridge.getSetupSnapshot());
        for (const act of actions) kernel.act(act);
        const bots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
        sendJson(res, 200, { ok: true, bots, world: kernel.getViewModel() });
        return;
      }

      if (pathname === '/api/world/hideout/huddle' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const actRes = kernel.act({
          type: 'huddle',
          actorId: 'user',
          zoneId: body?.zoneId || 'pond',
          topic: body?.topic || '용연 광장 스탠드업 모임',
        });
        if (!actRes.ok) {
          sendJson(res, 400, { ok: false, violations: actRes.violations, world: kernel.getViewModel() });
          return;
        }
        broadcast('choreography', {
          motionClip: 'emote_greeting_bow',
          expression: 'success',
          emote: 'wave',
          zoneId: body?.zoneId || 'pond',
        });
        broadcast('collab', {
          fromId: 'aria',
          toId: 'all',
          kind: 'task_proposed',
          summary: body?.topic || '용연 광장 스탠드업 모임',
          worldLocal: true,
        });
        sendJson(res, 200, { ok: true, world: kernel.getViewModel() });
        return;
      }

      if (pathname === '/api/world/hideout/tea-round' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const zoneId = body?.zoneId || 'pond';
        const topic = body?.topic || '용연 청옥 차 나누기';
        const actRes = kernel.act({
          type: 'tea_round',
          actorId: 'user',
          zoneId,
          topic,
        });
        if (!actRes.ok) {
          sendJson(res, 400, { ok: false, violations: actRes.violations, world: kernel.getViewModel() });
          return;
        }
        broadcast('choreography', {
          motionClip: 'emote_tea_serve',
          expression: 'success',
          emote: 'tea',
          zoneId,
        });
        broadcast('collab', {
          fromId: 'aria',
          toId: 'all',
          kind: 'message',
          summary: topic,
          worldLocal: true,
        });
        sendJson(res, 200, { ok: true, world: kernel.getViewModel() });
        return;
      }

      // ── Jade Orb Hunt Mini-Game & Atmosphere Controls ──
      if (pathname === '/api/world/minigame/orb-hunt/start' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const actRes = kernel.act({ type: 'start_orb_hunt', actorId: 'user' });
        if (!actRes.ok) {
          sendJson(res, 400, { ok: false, error: actRes.violations.join('; ') });
          return;
        }
        sendJson(res, 200, { ok: true, miniGame: actRes.nextState.miniGame, world: kernel.getViewModel() });
        return;
      }

      if (pathname === '/api/world/minigame/orb-hunt/collect' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const actRes = kernel.act({ type: 'collect_orb', actorId: 'user', orbId: body?.orbId });
        if (!actRes.ok) {
          sendJson(res, 400, { ok: false, error: actRes.violations.join('; '), world: kernel.getViewModel() });
          return;
        }
        const completed = !actRes.nextState.miniGame.active;
        if (completed) {
          broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'sparkle', zoneId: null });
        }
        sendJson(res, 200, { ok: true, completed, miniGame: actRes.nextState.miniGame, world: kernel.getViewModel() });
        return;
      }

      // ── Co-Op Sanctuary Games (User x Agent: Lantern Relay & Jade Gomoku) ──
      if (pathname === '/api/world/coop' && method === 'GET') {
        sendJson(res, 200, coopGames.getState());
        return;
      }
      if (pathname === '/api/world/coop/relay/start' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const result = coopGames.startRelay({ partnerId: body?.partnerId || 'aria' });
        broadcast('coop_game', { event: 'relay_start', state: result.state });
        sendJson(res, 200, result);
        return;
      }
      if (pathname === '/api/world/coop/relay/step' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const result = coopGames.stepRelay({ beaconId: body?.beaconId });
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }
        if (result.completed) {
          broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
        }
        broadcast('coop_game', { event: 'relay_step', beaconId: body?.beaconId, state: result.state });
        sendJson(res, 200, result);
        return;
      }
      if (pathname === '/api/world/coop/relay/assist' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const result = coopGames.assistRelay();
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }
        if (result.completed) {
          broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
        }
        broadcast('coop_game', { event: 'relay_assist', beaconId: result.assistedBeaconId, state: result.state });
        sendJson(res, 200, result);
        return;
      }
      if (pathname === '/api/world/coop/gomoku/start' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const result = coopGames.startGomoku({ opponentId: body?.opponentId || 'aria' });
        broadcast('coop_game', { event: 'gomoku_start', state: result.state });
        sendJson(res, 200, result);
        return;
      }
      if (pathname === '/api/world/coop/gomoku/move' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const result = coopGames.playGomoku({ row: body?.row, col: body?.col });
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }
        if (result.state?.gomoku?.status === 'user_win') {
          broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
        }
        broadcast('coop_game', { event: 'gomoku_move', state: result.state });
        sendJson(res, 200, result);
        return;
      }
      if (pathname === '/api/world/coop/gomoku/hint' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const result = coopGames.hintGomoku();
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }
        broadcast('coop_game', { event: 'gomoku_hint', state: result.state });
        sendJson(res, 200, result);
        return;
      }
      if (pathname === '/api/world/coop/fishing/cast' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const result = coopGames.startFishing({ partnerId: body?.partnerId || 'aria' });
        broadcast('coop_game', { event: 'fishing_cast', beaconId: 'jade', state: result.state });
        sendJson(res, 200, result);
        return;
      }
      if (pathname === '/api/world/coop/fishing/reel' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const result = coopGames.reelFishing({ action: body?.action || 'pull' });
        if (!result.ok) {
          sendJson(res, 400, result);
          return;
        }
        if (result.caught) {
          broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
        }
        broadcast('coop_game', { event: 'fishing_reel', beaconId: result.caught ? 'gold' : 'ink', state: result.state });
        sendJson(res, 200, result);
        return;
      }

      if (pathname === '/api/world/atmosphere' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const actRes = kernel.act({
          type: 'set_atmosphere',
          actorId: 'user',
          weather: body?.weather,
          lightingOverride: body?.lightingOverride,
        });
        if (!actRes.ok) {
          sendJson(res, 400, { ok: false, error: actRes.violations.join('; '), world: kernel.getViewModel() });
          return;
        }
        sendJson(res, 200, { ok: true, atmosphere: actRes.nextState.atmosphere, world: kernel.getViewModel() });
        return;
      }

      if (pathname === '/api/world/hideout/collab' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const step = body?.fromId && body?.toId && body?.summary
          ? {
              type: 'collab_event',
              actorId: body.fromId,
              envelopeId: body.envelopeId || `collab_${Date.now()}`,
              kind: body.kind || 'message',
              fromId: body.fromId,
              toId: body.toId,
              summary: body.summary,
              worldLocal: body.worldLocal !== false,
              gather: Boolean(body.gather),
            }
          : generateBotCollabStep(kernel.getState(), { stepIndex: ambientStepIndex++ });
        if (!step) {
          sendJson(res, 400, { ok: false, error: '소환된 아지트 봇이 없어요. 먼저 봇을 소환해 주세요.' });
          return;
        }
        const actRes = kernel.act(step);
        if (!actRes.ok) {
          sendJson(res, 400, { ok: false, violations: actRes.violations, world: kernel.getViewModel() });
          return;
        }
        let deliveredToPeerInbox = false;
        if (step.toId && step.toId !== step.fromId && peerGateway.hasPeer(step.toId)) {
          const senderEntity = kernel.getState().entities.find((e) => e.id === step.fromId);
          deliveredToPeerInbox = peerGateway.enqueueInbox(step.toId, {
            fromId: step.fromId,
            fromName: senderEntity?.name || (step.fromId === 'user' ? '주인님' : step.fromId),
            kind: step.kind || 'message',
            summary: step.summary,
            hopCount: 0,
          });
        }
        broadcast('collab', {
          fromId: step.fromId,
          toId: step.toId,
          kind: step.kind,
          summary: step.summary,
          worldLocal: deliveredToPeerInbox ? false : step.worldLocal !== false,
        });
        sendJson(res, 200, {
          ok: true,
          collab: step,
          deliveredToPeerInbox,
          world: kernel.getViewModel(),
        });
        return;
      }

      if (pathname === '/api/world/hideout/gather' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const zoneId = String(body?.zoneId || 'pond').trim();
        const validZones = new Set(['pond', 'nest', 'archive', 'craft', 'observatory', 'courtyard']);
        if (!validZones.has(zoneId)) {
          sendJson(res, 400, { ok: false, error: `Invalid zoneId '${zoneId}'` });
          return;
        }
        const callerBotId = body?.callerBotId ? String(body.callerBotId).trim() : null;
        if (req.headers.authorization && callerBotId) {
          const auth = peerGateway.authenticate(callerBotId, req.headers.authorization);
          if (!auth.ok) {
            sendJson(res, auth.status, { ok: false, error: auth.error });
            return;
          }
          if (!peerGateway.isZoneAllowed(auth.peer, zoneId)) {
            sendJson(res, 403, { ok: false, error: `Peer scope '${auth.peer.trustScope}' cannot gather in '${zoneId}'` });
            return;
          }
        }
        const topic = sanitizePublicText(body?.topic || '함께 모여 협업 논의', 140);
        const requestedIds = Array.isArray(body?.botIds) && body.botIds.length > 0
          ? body.botIds.map((s) => String(s).trim()).filter(Boolean)
          : null;
        const allBots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
        const targetBots = requestedIds ? allBots.filter((b) => requestedIds.includes(b.id)) : allBots;
        const gathered = [];
        const skipped = [];
        for (const bot of targetBots) {
          if (peerGateway.hasPeer(bot.id)) {
            const meta = peerGateway.getPeer(bot.id);
            if (!peerGateway.isZoneAllowed(meta, zoneId)) {
              skipped.push({ botId: bot.id, name: bot.name, reason: `scope_${meta?.trustScope || 'courtyard'}_locked` });
              continue;
            }
          }
          const moved = kernel.act({ type: 'move', actorId: bot.id, toZoneId: zoneId, direct: true });
          if (moved.ok) {
            gathered.push({ botId: bot.id, name: bot.name, zoneId });
            if (peerGateway.hasPeer(bot.id)) {
              peerGateway.emitEvent(bot.id, 'yongyeon.gather', {
                botId: bot.id,
                zoneId,
                topic,
                participants: targetBots.map((b) => b.id),
                at: new Date().toISOString(),
              });
            }
            const lookPartner = gathered.length > 1 ? gathered[0].botId : 'aria';
            broadcast('character_react', {
              botId: bot.id,
              lookAtId: lookPartner,
              reaction: 'wave',
              bubbleText: sanitizePublicText(`${topic} 모임에 합류해요!`, 80),
              lifecycleState: peerGateway.getPeer(bot.id)?.lifecycleState || 'idle',
            });
          } else {
            skipped.push({ botId: bot.id, name: bot.name, reason: moved.violations?.join('; ') || 'move_failed' });
          }
        }
        if (gathered.length > 0) {
          kernel.act({
            type: 'collab_event',
            actorId: 'user',
            envelopeId: `gather_${Date.now()}`,
            kind: 'message',
            fromId: 'user',
            toId: 'all',
            summary: `[집결:${zoneId}] ${topic} (${gathered.map((g) => g.name).join(', ')})`,
            worldLocal: true,
          });
          broadcast('collab', {
            fromId: 'user',
            toId: gathered[0].botId,
            kind: 'task_assigned',
            summary: sanitizePublicText(`[집결:${zoneId}] ${topic}`, 180),
            worldLocal: true,
          });
        }
        sendJson(res, 200, {
          ok: true,
          zoneId,
          topic,
          gathered,
          skipped,
          world: kernel.getViewModel(),
        });
        return;
      }

      if (pathname === '/api/world/artifacts' && method === 'GET') {
        const roomId = parsedUrl.searchParams.get('roomId') || null;
        const questId = parsedUrl.searchParams.get('questId') || null;
        sendJson(res, 200, { ok: true, artifacts: collabDag.listArtifacts({ roomId, questId }) });
        return;
      }

      if (pathname === '/api/world/artifacts' && method === 'POST') {
        const body = await readJsonBody(req, 128 * 1024);
        try {
          const artifact = collabDag.publishArtifact(body || {});
          broadcast('artifact', { artifact });
          sendJson(res, 201, { ok: true, artifact });
        } catch (err) {
          sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
        }
        return;
      }

      const artifactDetailMatch = pathname.match(/^\/api\/world\/artifacts\/([^/]+)$/);
      if (artifactDetailMatch && method === 'GET') {
        const id = decodeURIComponent(artifactDetailMatch[1]);
        const artifact = collabDag.getArtifact(id);
        if (!artifact) {
          sendJson(res, 404, { ok: false, error: `Artifact '${id}' not found` });
          return;
        }
        sendJson(res, 200, { ok: true, artifact });
        return;
      }

      if (pathname === '/api/world/dag/tasks' && method === 'GET') {
        const roomId = parsedUrl.searchParams.get('roomId') || null;
        const status = parsedUrl.searchParams.get('status') || null;
        sendJson(res, 200, { ok: true, tasks: collabDag.listTasks({ roomId, status }) });
        return;
      }

      if (pathname === '/api/world/dag/tasks' && method === 'POST') {
        const body = await readJsonBody(req);
        try {
          const task = collabDag.createTask(body || {});
          if (task.status === 'ready' && task.assigneeId && peerGateway.hasPeer(task.assigneeId)) {
            peerGateway.emitEvent(task.assigneeId, 'yongyeon.task_ready', { botId: task.assigneeId, task });
            peerRunner.dispatch(task.assigneeId, { type: 'task_ready', botId: task.assigneeId, task });
          }
          broadcast('dag_task', { task });
          sendJson(res, 201, { ok: true, task });
        } catch (err) {
          sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
        }
        return;
      }

      const dagActionMatch = pathname.match(/^\/api\/world\/dag\/tasks\/([^/]+)\/(start|complete|approve|fail|retry)$/);
      if (dagActionMatch && method === 'POST') {
        const taskId = decodeURIComponent(dagActionMatch[1]);
        const op = dagActionMatch[2];
        const body = await readJsonBody(req);
        try {
          if (op === 'start') {
            const task = collabDag.startTask(taskId, { actorId: body?.actorId || null });
            if (task.assigneeId) {
              peerGateway.setPeerState(task.assigneeId, 'working');
              broadcast('character_react', {
                botId: task.assigneeId,
                lookAtId: 'user',
                reaction: 'working',
                bubbleText: sanitizePublicText(`작업 시작: ${task.title}`, 80),
                lifecycleState: 'working',
              });
            }
            broadcast('dag_task', { task });
            sendJson(res, 200, { ok: true, task });
            return;
          }
          if (op === 'complete' || op === 'approve') {
            const resDag = op === 'approve'
              ? collabDag.approveTask(taskId)
              : collabDag.completeTask(taskId, { outputArtifactId: body?.outputArtifactId || null });
            const { task, unblockedTasks } = resDag;
            if (task.assigneeId) {
              peerGateway.setPeerState(task.assigneeId, 'idle');
              broadcast('character_react', {
                botId: task.assigneeId,
                lookAtId: task.reviewerId || 'user',
                reaction: task.status === 'done' ? 'celebrate' : 'speak',
                bubbleText: sanitizePublicText(
                  task.status === 'review' ? `검토 요청: ${task.title}` : `완료: ${task.title}`,
                  80
                ),
                lifecycleState: 'idle',
              });
            }
            for (const nextTask of unblockedTasks) {
              if (nextTask.assigneeId && peerGateway.hasPeer(nextTask.assigneeId)) {
                peerGateway.emitEvent(nextTask.assigneeId, 'yongyeon.task_ready', {
                  botId: nextTask.assigneeId,
                  task: nextTask,
                });
                peerRunner.dispatch(nextTask.assigneeId, {
                  type: 'task_ready',
                  botId: nextTask.assigneeId,
                  task: nextTask,
                });
              }
              broadcast('dag_task', { task: nextTask, unblockedBy: task.id });
            }
            broadcast('dag_task', { task });
            sendJson(res, 200, { ok: true, task, unblockedTasks });
            return;
          }
          if (op === 'fail') {
            const task = collabDag.failTask(taskId, { reason: body?.reason || 'task_failed' });
            if (task.assigneeId) {
              peerGateway.setPeerState(task.assigneeId, 'idle');
              broadcast('character_react', {
                botId: task.assigneeId,
                lookAtId: 'user',
                reaction: 'error',
                bubbleText: sanitizePublicText(`실패: ${task.failureReason}`, 80),
                lifecycleState: 'idle',
              });
            }
            broadcast('dag_task', { task });
            sendJson(res, 200, { ok: true, task });
            return;
          }
          if (op === 'retry') {
            const task = collabDag.retryTask(taskId);
            if (task.status === 'ready' && task.assigneeId && peerGateway.hasPeer(task.assigneeId)) {
              peerGateway.emitEvent(task.assigneeId, 'yongyeon.task_ready', { botId: task.assigneeId, task });
              peerRunner.dispatch(task.assigneeId, { type: 'task_ready', botId: task.assigneeId, task });
            }
            broadcast('dag_task', { task });
            sendJson(res, 200, { ok: true, task });
            return;
          }
        } catch (err) {
          sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
        }
        return;
      }

      if (pathname === '/api/world/rooms' && method === 'GET') {
        sendJson(res, 200, { ok: true, rooms: collabRooms.listRooms(30) });
        return;
      }

      if (pathname === '/api/world/rooms' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const zoneId = String(body?.zoneId || 'pond').trim();
        const requested = Array.isArray(body?.participants) && body.participants.length > 0
          ? body.participants.map((s) => String(s).trim()).filter(Boolean)
          : kernel.getState().entities.filter((e) => e.kind === 'agent_bot').map((b) => b.id);
        const allowedParticipants = [];
        const skipped = [];
        for (const pid of requested) {
          if (peerGateway.hasPeer(pid)) {
            const meta = peerGateway.getPeer(pid);
            if (!peerGateway.isZoneAllowed(meta, zoneId)) {
              skipped.push({ botId: pid, reason: `scope_${meta?.trustScope || 'courtyard'}_locked` });
              continue;
            }
          }
          allowedParticipants.push(pid);
        }
        const room = collabRooms.createRoom({
          id: body?.id,
          topic: body?.topic,
          zoneId,
          participants: allowedParticipants,
          maxTurns: body?.maxTurns,
          questId: body?.questId,
        });
        // Automatically gather permitted bots into the room's zone
        for (const pid of allowedParticipants) {
          const ent = kernel.getState().entities.find((e) => e.id === pid && e.kind === 'agent_bot');
          if (ent) {
            kernel.act({ type: 'move', actorId: pid, toZoneId: room.zoneId, direct: true });
            broadcast('character_react', {
              botId: pid,
              lookAtId: allowedParticipants[0] === pid ? 'aria' : allowedParticipants[0],
              reaction: 'wave',
              bubbleText: sanitizePublicText(`회의실 입장: ${room.topic}`, 80),
              lifecycleState: peerGateway.getPeer(pid)?.lifecycleState || 'idle',
            });
          }
          if (peerGateway.hasPeer(pid)) {
            peerGateway.emitEvent(pid, 'yongyeon.room_open', { botId: pid, room });
          }
        }
        broadcast('room_state', { room });
        sendJson(res, 201, { ok: true, room, skipped, world: kernel.getViewModel() });
        return;
      }

      const roomControlMatch = pathname.match(/^\/api\/world\/rooms\/([^/]+)\/control$/);
      if (roomControlMatch && method === 'POST') {
        const roomId = decodeURIComponent(roomControlMatch[1]);
        const body = await readJsonBody(req);
        try {
          const room = collabRooms.controlRoom(roomId, body?.action, { summary: body?.summary });
          for (const pid of room.participants || []) {
            if (peerGateway.hasPeer(pid)) {
              peerGateway.emitEvent(pid, 'yongyeon.room_state', { botId: pid, room });
            }
          }
          broadcast('room_state', { room });
          sendJson(res, 200, { ok: true, room });
        } catch (err) {
          sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
        }
        return;
      }

      const roomMessagesMatch = pathname.match(/^\/api\/world\/rooms\/([^/]+)\/messages$/);
      if (roomMessagesMatch && method === 'POST') {
        lastUserActivityAt = Date.now();
        const roomId = decodeURIComponent(roomMessagesMatch[1]);
        const body = await readJsonBody(req);
        const fromId = String(body?.fromId || 'user').trim();
        let fromName = body?.fromName ? String(body.fromName) : (fromId === 'user' ? '주인님' : fromId);
        if (fromId !== 'user' && fromId !== 'aria') {
          if (peerGateway.hasPeer(fromId) || req.headers.authorization) {
            const auth = peerGateway.authenticate(fromId, req.headers.authorization);
            if (!auth.ok) {
              sendJson(res, auth.status, { ok: false, error: auth.error });
              return;
            }
            const rate = peerGateway.checkRateLimit(fromId);
            if (!rate.ok) {
              sendJson(res, 429, { ok: false, error: rate.error });
              return;
            }
            fromName = auth.peer.name;
            const curRoom = collabRooms.getRoom(roomId, { includeMessages: false });
            if (curRoom && !curRoom.participants.includes(fromId)) {
              sendJson(res, 403, { ok: false, error: `Peer '${fromId}' is not a participant of room '${roomId}'` });
              return;
            }
          }
        }
        try {
          const posted = collabRooms.postMessage(roomId, {
            fromId,
            fromName,
            body: body?.body || body?.summary || '',
            nextSpeakerId: body?.nextSpeakerId || null,
            clientMessageId: body?.clientMessageId || null,
          });
          if (!posted.duplicate) {
            const { room, message } = posted;
            broadcast('room_message', { room, message });
            if (fromId !== 'user' && fromId !== 'aria') {
              broadcast('character_react', {
                botId: fromId,
                lookAtId: message.nextSpeakerId || 'user',
                reaction: posted.autoClosed ? 'celebrate' : 'speak',
                bubbleText: sanitizePublicText(message.body, 96),
                lifecycleState: peerGateway.getPeer(fromId)?.lifecycleState || 'idle',
              });
            }
            if (message.nextSpeakerId && peerGateway.hasPeer(message.nextSpeakerId) && !posted.autoClosed) {
              peerGateway.emitEvent(message.nextSpeakerId, 'yongyeon.room_message', {
                botId: message.nextSpeakerId,
                room,
                message,
              });
              peerRunner.dispatch(message.nextSpeakerId, {
                type: 'room_message',
                botId: message.nextSpeakerId,
                room,
                message,
              });
            }
            for (const pid of room.participants || []) {
              if (pid !== fromId && pid !== message.nextSpeakerId && peerGateway.hasPeer(pid)) {
                peerGateway.emitEvent(pid, 'yongyeon.room_message', { botId: pid, room, message });
              }
            }
          }
          sendJson(res, 200, posted);
        } catch (err) {
          sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
        }
        return;
      }

      const roomDetailMatch = pathname.match(/^\/api\/world\/rooms\/([^/]+)$/);
      if (roomDetailMatch && method === 'GET') {
        const roomId = decodeURIComponent(roomDetailMatch[1]);
        const room = collabRooms.getRoom(roomId);
        if (!room) {
          sendJson(res, 404, { ok: false, error: `Room '${roomId}' not found` });
          return;
        }
        sendJson(res, 200, { ok: true, room });
        return;
      }

      if (pathname === '/api/world/peers/runner/status' && method === 'GET') {
        sendJson(res, 200, { ok: true, runner: peerRunner.getStatus() });
        return;
      }

      if (pathname === '/api/world/peers/runner/kill' && method === 'POST') {
        const body = await readJsonBody(req);
        const action = String(body?.action || 'pause').toLowerCase();
        const status = action === 'resume'
          ? peerRunner.resumeAll()
          : peerRunner.pauseAll(sanitizePublicText(body?.reason || 'manual_kill_switch', 64));
        broadcast('peer_state', { runnerPaused: status.paused });
        sendJson(res, 200, { ok: true, runner: status });
        return;
      }

      if (pathname === '/api/world/hideout/broadcast' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const message = String(body?.message || '').trim();
        if (!message) {
          sendJson(res, 400, { ok: false, error: 'message is required' });
          return;
        }
        const baseClientId = body?.clientMessageId ? String(body.clientMessageId).trim().slice(0, 56) : null;
        const bots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
        kernel.act({ type: 'speak', actorId: 'user', text: `@전체 ${message}` });
        kernel.act({
          type: 'collab_event',
          actorId: 'user',
          envelopeId: baseClientId ? `bcast_${baseClientId}` : `bcast_${Date.now()}`,
          kind: 'message',
          fromId: 'user',
          toId: 'all',
          summary: message,
          worldLocal: true,
        });
        const results = [];
        let realtimeCount = 0;
        let queuedOfflineCount = 0;
        for (const bot of bots) {
          if (peerGateway.hasPeer(bot.id)) {
            const enq = peerGateway.enqueueInbox(bot.id, {
              fromId: 'user',
              fromName: '주인님',
              kind: 'message',
              summary: message,
              clientMessageId: baseClientId ? `${baseClientId}:${bot.id}` : null,
              hopCount: 0,
            });
            const meta = peerGateway.getPeer(bot.id);
            if (meta?.canReceiveRealtime) realtimeCount += 1;
            else queuedOfflineCount += 1;
            results.push({
              botId: bot.id,
              name: bot.name,
              external: true,
              duplicate: Boolean(enq.duplicate),
              status: enq.message?.status || 'sent',
              connectionMode: meta?.connectionMode || 'on_demand',
              lifecycleState: meta?.lifecycleState || 'registered',
            });
            broadcast('character_react', {
              botId: bot.id,
              lookAtId: 'user',
              reaction: meta?.canReceiveRealtime ? 'thinking' : 'wave',
              bubbleText: meta?.canReceiveRealtime ? '전체 메시지 확인 중...' : '수신함에 보관됨',
              correlationId: enq.message?.correlationId || enq.message?.id || null,
              lifecycleState: meta?.lifecycleState || 'registered',
            });
          } else {
            realtimeCount += 1;
            results.push({
              botId: bot.id,
              name: bot.name,
              external: false,
              duplicate: false,
              status: 'delivered',
              connectionMode: 'builtin',
              lifecycleState: bot.state?.status === 'working' ? 'working' : 'idle',
            });
            broadcast('character_react', {
              botId: bot.id,
              lookAtId: 'user',
              reaction: 'wave',
              bubbleText: '네, 들었어요!',
              lifecycleState: bot.state?.status === 'working' ? 'working' : 'idle',
            });
          }
        }
        broadcast('collab', {
          fromId: 'user',
          toId: 'all',
          kind: 'message',
          summary: sanitizePublicText(message, 200),
          worldLocal: true,
        });
        sendJson(res, 200, {
          ok: true,
          deliveredCount: results.length,
          realtimeCount,
          queuedOfflineCount,
          bots: results,
          reply: `전체 메시지 전달 완료 (${results.length}명: 실시간 ${realtimeCount} · 수신함 보관 ${queuedOfflineCount})`,
          world: kernel.getViewModel(),
        });
        return;
      }

      if (pathname === '/api/world/hideout/chat' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const botId = String(body?.botId || '').trim();
        const message = String(body?.message || '').trim() || '지금 어떤 작업 중이야?';
        const bot = kernel.getState().entities.find((e) => e.id === botId && e.kind === 'agent_bot');
        if (!bot) {
          sendJson(res, 404, { ok: false, error: `Unknown agent_bot '${botId}'` });
          return;
        }
        kernel.act({ type: 'speak', actorId: 'user', text: `@${bot.name} ${message}` });
        if (peerGateway.hasPeer(bot.id)) {
          const enq = peerGateway.enqueueInbox(bot.id, {
            fromId: 'user',
            fromName: '주인님',
            kind: 'message',
            summary: message,
            correlationId: body?.correlationId || null,
            clientMessageId: body?.clientMessageId || null,
            hopCount: 0,
          });
          if (!enq.duplicate) {
            peerRunner.dispatch(bot.id, { type: 'inbox', botId: bot.id, message: enq.message });
          }
          const meta = peerGateway.getPeer(bot.id);
          const online = Boolean(meta?.online);
          const msg = enq.message;
          const reply = enq.duplicate
            ? `${bot.name}에게 이미 전달된 메시지예요 (중복 방지됨).`
            : meta?.canReceiveRealtime
            ? `${bot.name} 수신함에 메시지를 전달했어요. 실시간 응답을 기다리고 있어요.`
            : `${bot.name}은(는) 현재 호출형/오프라인 상태예요. 메시지는 안전하게 보관해 두었어요.`;
          broadcast('character_react', {
            botId: bot.id,
            lookAtId: 'user',
            reaction: meta?.canReceiveRealtime ? 'thinking' : 'wave',
            bubbleText: meta?.canReceiveRealtime ? '메시지를 읽는 중...' : '수신함에 보관됨',
            correlationId: msg?.correlationId || msg?.id || null,
            lifecycleState: meta?.lifecycleState || 'registered',
          });
          sendJson(res, 200, {
            ok: true,
            botId: bot.id,
            botName: bot.name,
            deliveredToPeerInbox: true,
            duplicate: Boolean(enq.duplicate),
            message: msg,
            peerState: meta,
            peerOnline: online,
            pendingPeerReply: Boolean(meta?.canReceiveRealtime),
            reply,
            world: kernel.getViewModel(),
          });
          return;
        }
        const replyInfo = replyAsHideoutBot(bot, message, kernel.getState());
        kernel.act({
          type: 'collab_event',
          actorId: bot.id,
          envelopeId: `chat_${bot.id}_${Date.now()}`,
          kind: 'message',
          fromId: bot.id,
          toId: 'user',
          summary: replyInfo.reply,
          worldLocal: bot.provenance !== 'brain-session',
        });
        broadcast('collab', {
          fromId: bot.id,
          toId: 'aria',
          kind: 'message',
          summary: replyInfo.reply,
          worldLocal: bot.provenance !== 'brain-session',
        });
        broadcast('character_react', {
          botId: bot.id,
          lookAtId: 'user',
          reaction: 'speak',
          bubbleText: sanitizePublicText(replyInfo.reply, 100),
          lifecycleState: 'idle',
        });
        sendJson(res, 200, {
          ok: true,
          botId: bot.id,
          botName: bot.name,
          reply: replyInfo.reply,
          emote: replyInfo.emote,
          message: {
            id: `local_${Date.now()}`,
            status: 'replied',
            summary: message,
            reply: replyInfo.reply,
            correlationId: body?.correlationId || null,
          },
          world: kernel.getViewModel(),
        });
        return;
      }

      // ── External Bot Peer Gateway (Hermes / Dot / Muse / MCP) ──
      if (pathname === '/api/world/passports' && method === 'GET') {
        sendJson(res, 200, { ok: true, passports: passportAuthority.listPassports() });
        return;
      }

      if (pathname === '/api/world/passports/issue' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const issued = passportAuthority.issuePassport({
          guestName: body?.guestName,
          note: body?.note,
          ttlMinutes: body?.ttlMinutes,
        });
        sendJson(res, 201, {
          ok: true,
          passportId: issued.passportId,
          expiresAt: issued.expiresAt,
          capsule: issued.capsule,
          passports: passportAuthority.listPassports(),
        });
        return;
      }

      if (pathname === '/api/world/passports/verify' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const check = passportAuthority.verifyPassport(body?.capsule || body);
        if (!check.ok) {
          sendJson(res, check.status || 403, { ok: false, error: check.error });
          return;
        }
        kernel.act({
          type: 'spawn_visitor',
          actorId: 'system',
          visitorId: `visitor_${check.passportId}`,
          name: check.guestName,
          pendingApproval: false,
          publicBio: check.note || 'Ed25519 서명 초대장 인증 손님',
          sourceRef: `passport:${check.passportId}`,
        });
        sendJson(res, 200, {
          ok: true,
          passport: check,
          world: kernel.getViewModel(),
        });
        return;
      }

      const passportDeleteMatch = pathname.match(/^\/api\/world\/passports\/([^/]+)$/);
      if (passportDeleteMatch && method === 'DELETE') {
        const passportId = decodeURIComponent(passportDeleteMatch[1]);
        const revoked = passportAuthority.revokePassport(passportId);
        sendJson(res, revoked ? 200 : 404, {
          ok: revoked,
          passportId,
          passports: passportAuthority.listPassports(),
        });
        return;
      }

      if (pathname === '/api/world/agents/unified' && method === 'GET') {
        const bots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
        const peerMap = new Map(peerGateway.listPeers().map((p) => [p.botId, p]));
        const agents = bots.map((b) => {
          const peer = peerMap.get(b.id);
          if (peer) {
            return {
              id: b.id,
              name: b.name,
              role: peer.role,
              adapter: peer.adapter,
              connectionMode: peer.connectionMode,
              lifecycleState: peer.lifecycleState,
              canReceiveRealtime: peer.canReceiveRealtime,
              online: peer.online,
              unreadCount: peer.unreadCount,
              lastSeenAt: peer.lastSeenAt,
              lastHeartbeatAt: peer.lastHeartbeatAt,
              trustScope: peer.trustScope,
              zoneId: b.zoneId,
              currentTask: b.state?.currentTask || null,
              capabilities: peer.capabilities,
              webhookConfigured: peer.webhookConfigured,
              provenance: 'external-peer',
            };
          }
          const isWorking = b.state?.status === 'working';
          return {
            id: b.id,
            name: b.name,
            role: b.state?.role || 'assistant',
            adapter: b.provenance === 'brain-session' ? 'brain-session' : 'builtin',
            connectionMode: 'builtin',
            lifecycleState: isWorking ? 'working' : 'idle',
            canReceiveRealtime: true,
            online: true,
            unreadCount: 0,
            lastSeenAt: new Date().toISOString(),
            lastHeartbeatAt: null,
            trustScope: 'hideout',
            zoneId: b.zoneId,
            currentTask: b.state?.currentTask || null,
            capabilities: ['chat', 'emote', 'move', 'quests'],
            webhookConfigured: false,
            provenance: b.provenance || 'world-local',
          };
        });
        sendJson(res, 200, { ok: true, agents });
        return;
      }

      const hideoutThreadMatch = pathname.match(/^\/api\/world\/hideout\/threads\/([^/]+)$/);
      if (hideoutThreadMatch && method === 'GET') {
        const botId = decodeURIComponent(hideoutThreadMatch[1]);
        const limit = Math.max(1, Math.min(100, Number(parsedUrl.searchParams.get('limit')) || 50));
        const messages = peerGateway.hasPeer(botId) ? peerGateway.getThread(botId, limit) : [];
        const peer = peerGateway.getPeer(botId);
        sendJson(res, 200, { ok: true, botId, peer, messages });
        return;
      }

      const questLogsMatch = pathname.match(/^\/api\/world\/quests\/([^/]+)\/logs$/);
      if (questLogsMatch && method === 'GET') {
        const questId = decodeURIComponent(questLogsMatch[1]);
        const logs = kernel.store.listQuestLogs ? kernel.store.listQuestLogs(questId, 50) : [];
        sendJson(res, 200, { ok: true, questId, logs });
        return;
      }

      if (pathname === '/api/world/peers' && method === 'GET') {
        sendJson(res, 200, { ok: true, peers: peerGateway.listPeers() });
        return;
      }

      if (pathname === '/api/world/peers/register' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        try {
          const { peer, token } = peerGateway.registerPeer(body || {});
          const initialZone = peer.trustScope === 'courtyard' ? 'courtyard' : (body?.zoneId || 'pond');
          const actRes = kernel.act({
            type: 'register_bot',
            actorId: 'system',
            botId: peer.botId,
            name: peer.name,
            zoneId: initialZone,
            role: peer.role,
            accentColor: peer.accentColor,
            bio: peer.bio,
            provenance: 'external-peer',
            currentTask: `외부 피어 연결됨 (${peer.adapter})`,
          });
          if (!actRes.ok) {
            peerGateway.removePeer(peer.botId);
            sendJson(res, 400, { ok: false, error: actRes.violations.join('; ') });
            return;
          }
          sendJson(res, 201, { ok: true, peer, token, world: kernel.getViewModel() });
        } catch (err) {
          sendJson(res, err?.statusCode || 400, { ok: false, error: err?.message || 'Peer registration failed' });
        }
        return;
      }

      const peerDeleteMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)$/);
      if (peerDeleteMatch && method === 'DELETE') {
        const botId = decodeURIComponent(peerDeleteMatch[1]);
        const removed = peerGateway.removePeer(botId);
        if (kernel.getState().entities.some((e) => e.id === botId && e.kind === 'agent_bot')) {
          kernel.act({ type: 'remove_bot', actorId: 'system', botId });
        }
        sendJson(res, removed ? 200 : 404, { ok: removed, botId, world: kernel.getViewModel() });
        return;
      }

      // ── Shared Sanctuary Whiteboard ──
      if (pathname === '/api/world/whiteboard' && method === 'GET') {
        sendJson(res, 200, { ok: true, notes: kernel.getState().whiteboard || [] });
        return;
      }

      if (pathname === '/api/world/whiteboard' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const resAct = kernel.act({
          type: 'pin_note',
          actorId: body?.actorId || 'user',
          authorName: body?.authorName,
          zoneId: body?.zoneId,
          color: body?.color,
          text: body?.text,
        });
        if (!resAct.ok) {
          sendJson(res, 400, { ok: false, error: resAct.violations.join('; '), world: kernel.getViewModel() });
          return;
        }
        sendJson(res, 201, { ok: true, note: resAct.nextState.whiteboard[0], notes: resAct.nextState.whiteboard, world: kernel.getViewModel() });
        return;
      }

      const wbDeleteMatch = pathname.match(/^\/api\/world\/whiteboard\/([^/]+)$/);
      if (wbDeleteMatch && method === 'DELETE') {
        const noteId = decodeURIComponent(wbDeleteMatch[1]);
        const resAct = kernel.act({ type: 'unpin_note', actorId: 'user', noteId });
        if (!resAct.ok) {
          sendJson(res, 404, { ok: false, error: resAct.violations.join('; ') });
          return;
        }
        sendJson(res, 200, { ok: true, notes: resAct.nextState.whiteboard, world: kernel.getViewModel() });
        return;
      }

      // ── Custom Local Hideout Bot Recruitment / Dismissal ──
      if (pathname === '/api/world/hideout/bots' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const name = sanitizePublicText(body?.name || '', 40);
        if (!name) {
          sendJson(res, 400, { ok: false, error: 'Bot name is required' });
          return;
        }
        const botId = sanitizePublicText(body?.botId || `bot_${Date.now().toString(36)}`, 40).replace(/[^a-zA-Z0-9_-]/g, '_');
        const resAct = kernel.act({
          type: 'register_bot',
          actorId: 'user',
          botId,
          name,
          role: sanitizePublicText(body?.role || 'helper', 24),
          zoneId: body?.zoneId || 'pond',
          accentColor: body?.accentColor || '#a78bfa',
          bio: sanitizePublicText(body?.bio || '아지트에 새로 합류한 동료 봇', 120),
          provenance: 'world-local',
          currentTask: sanitizePublicText(body?.currentTask || '대기 중', 80),
        });
        if (!resAct.ok) {
          sendJson(res, 400, { ok: false, error: resAct.violations.join('; ') });
          return;
        }
        sendJson(res, 201, {
          ok: true,
          bot: resAct.nextState.entities.find((e) => e.id === botId),
          world: kernel.getViewModel(),
        });
        return;
      }

      const hideoutBotDelMatch = pathname.match(/^\/api\/world\/hideout\/bots\/([^/]+)$/);
      if (hideoutBotDelMatch && method === 'DELETE') {
        const botId = decodeURIComponent(hideoutBotDelMatch[1]);
        peerGateway.removePeer(botId);
        const resAct = kernel.act({ type: 'remove_bot', actorId: 'user', botId });
        if (!resAct.ok) {
          sendJson(res, 404, { ok: false, error: resAct.violations.join('; ') });
          return;
        }
        sendJson(res, 200, { ok: true, botId, world: kernel.getViewModel() });
        return;
      }

      const peerWbMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/whiteboard$/);
      if (peerWbMatch && method === 'POST') {
        const botId = decodeURIComponent(peerWbMatch[1]);
        const auth = peerGateway.authenticate(botId, req.headers.authorization);
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error });
          return;
        }
        if (auth.peer.trustScope !== 'hideout') {
          sendJson(res, 403, { ok: false, error: 'Whiteboard requires hideout scope' });
          return;
        }
        const rate = peerGateway.checkRateLimit(botId);
        if (!rate.ok) {
          sendJson(res, 429, { ok: false, error: rate.error });
          return;
        }
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const resAct = kernel.act({
          type: 'pin_note',
          actorId: botId,
          authorName: auth.peer.name,
          zoneId: body?.zoneId || 'archive',
          color: body?.color || 'amber',
          text: body?.text,
        });
        if (!resAct.ok) {
          sendJson(res, 400, { ok: false, error: resAct.violations.join('; ') });
          return;
        }
        sendJson(res, 201, { ok: true, note: resAct.nextState.whiteboard[0], notes: resAct.nextState.whiteboard, world: kernel.getViewModel() });
        return;
      }

      // ── Shared Hideout Quest / Mission Board ──
      if (pathname === '/api/world/quests' && method === 'GET') {
        sendJson(res, 200, { ok: true, quests: kernel.getState().quests || [] });
        return;
      }

      if (pathname === '/api/world/quests' && method === 'POST') {
        lastUserActivityAt = Date.now();
        const body = await readJsonBody(req);
        const resAct = kernel.act({
          type: 'create_quest',
          actorId: 'user',
          questId: body?.questId,
          title: body?.title,
          description: body?.description,
          zoneId: body?.zoneId,
          assigneeId: body?.assigneeId,
          priority: body?.priority,
          rewardRelic: body?.rewardRelic,
          worldLocal: body?.worldLocal !== false,
        });
        if (!resAct.ok) {
          sendJson(res, 400, { ok: false, error: resAct.violations.join('; '), world: kernel.getViewModel() });
          return;
        }
        sendJson(res, 201, {
          ok: true,
          quest: resAct.nextState.quests[0],
          quests: resAct.nextState.quests,
          world: kernel.getViewModel(),
        });
        return;
      }

      const questActionMatch = pathname.match(/^\/api\/world\/quests\/([^/]+)\/(claim|update|complete)$/);
      if (questActionMatch && method === 'POST') {
        lastUserActivityAt = Date.now();
        const questId = decodeURIComponent(questActionMatch[1]);
        const op = questActionMatch[2];
        const body = await readJsonBody(req);
        const actionType = op === 'claim' ? 'claim_quest' : op === 'complete' ? 'complete_quest' : 'update_quest';
        const resAct = kernel.act({
          type: actionType,
          actorId: body?.actorId || 'user',
          questId,
          assigneeId: body?.assigneeId,
          progress: body?.progress,
          status: body?.status,
          note: body?.note,
        });
        if (!resAct.ok) {
          sendJson(res, 400, { ok: false, error: resAct.violations.join('; '), world: kernel.getViewModel() });
          return;
        }
        if (op === 'complete') {
          broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
          broadcast('collab', { fromId: body?.actorId || 'aria', toId: 'aria', kind: 'result_reported', summary: `퀘스트 완료: ${questId}`, worldLocal: true });
        }
        sendJson(res, 200, {
          ok: true,
          quests: kernel.getState().quests || [],
          world: kernel.getViewModel(),
        });
        return;
      }

      const peerQuestMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/quests(?:\/([^/]+))?$/);
      if (peerQuestMatch) {
        const botId = decodeURIComponent(peerQuestMatch[1]);
        const questId = peerQuestMatch[2] ? decodeURIComponent(peerQuestMatch[2]) : null;
        const auth = peerGateway.authenticate(botId, req.headers.authorization);
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error });
          return;
        }
        if (auth.peer.trustScope !== 'hideout') {
          sendJson(res, 403, { ok: false, error: 'Quest board requires hideout scope' });
          return;
        }
        if (!questId && method === 'GET') {
          sendJson(res, 200, { ok: true, botId, quests: kernel.getState().quests || [] });
          return;
        }
        if (questId && method === 'POST') {
          const rate = peerGateway.checkRateLimit(botId);
          if (!rate.ok) {
            sendJson(res, 429, { ok: false, error: rate.error });
            return;
          }
          lastUserActivityAt = Date.now();
          const body = await readJsonBody(req);
          const action = String(body?.action || '').toLowerCase();
          let nextStatus = body?.status;
          let nextProgress = body?.progress;
          let claimAssignee = body?.claim ? botId : undefined;
          let eventType = action || 'update';
          if (action === 'accept') {
            nextStatus = 'in_progress';
            claimAssignee = botId;
            if (nextProgress === undefined) nextProgress = 5;
          } else if (action === 'report') {
            nextStatus = body?.status === 'done' ? 'done' : 'review';
            if (nextProgress === undefined) nextProgress = 100;
          } else if (action === 'fail') {
            nextStatus = 'open';
          } else if (action === 'retry') {
            nextStatus = 'in_progress';
            claimAssignee = botId;
          }
          const isComplete = nextStatus === 'done';
          const noteText = body?.note || body?.failureReason || (body?.artifactRef ? `artifact: ${body.artifactRef}` : undefined);
          const resAct = kernel.act(
            isComplete
              ? { type: 'complete_quest', actorId: botId, questId, note: noteText }
              : { type: 'update_quest', actorId: botId, questId, progress: nextProgress, status: nextStatus, note: noteText, assigneeId: claimAssignee }
          );
          if (!resAct.ok) {
            sendJson(res, 400, { ok: false, error: resAct.violations.join('; ') });
            return;
          }
          let logEntry = null;
          if (kernel.store.appendQuestLog) {
            logEntry = kernel.store.appendQuestLog({
              questId,
              actorId: botId,
              eventType,
              status: nextStatus || null,
              progress: Number.isFinite(Number(nextProgress)) ? Number(nextProgress) : null,
              note: body?.note ? sanitizePublicText(body.note, 200) : null,
              artifactRef: body?.artifactRef ? sanitizePublicText(body.artifactRef, 200) : null,
              failureReason: body?.failureReason ? sanitizePublicText(body.failureReason, 200) : null,
              brainTaskRef: body?.brainTaskRef ? sanitizePublicText(body.brainTaskRef, 80) : null,
            });
          }
          if (action === 'accept' || action === 'retry' || action === 'progress') {
            peerGateway.setPeerState(botId, 'working');
          } else if (action === 'report' || isComplete || action === 'fail') {
            peerGateway.setPeerState(botId, 'idle');
          }
          broadcast('character_react', {
            botId,
            lookAtId: 'user',
            reaction: action === 'fail' ? 'error' : action === 'report' || isComplete ? 'celebrate' : 'working',
            bubbleText: sanitizePublicText(
              body?.note || (action === 'accept' ? '작업을 수락했어요!' : action === 'report' ? '결과를 보고했어요!' : action === 'fail' ? '작업 중 문제가 생겼어요.' : '작업 진행 중'),
              80
            ),
            lifecycleState: peerGateway.getPeer(botId)?.lifecycleState || 'idle',
          });
          sendJson(res, 200, { ok: true, botId, log: logEntry, quests: kernel.getState().quests || [], world: kernel.getViewModel() });
          return;
        }
      }

      const peerEventsMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/events$/);
      if (peerEventsMatch && method === 'GET') {
        const botId = decodeURIComponent(peerEventsMatch[1]);
        const auth = peerGateway.authenticate(botId, req.headers.authorization);
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          'X-Content-Type-Options': 'nosniff',
        });
        const sendPeerSse = (eventName, data) => {
          try {
            res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
          } catch {}
        };
        sseClients.add(res);
        const unsub = peerGateway.subscribe(botId, (eventName, payload) => {
          sendPeerSse(eventName, payload);
        });
        const connectedPeer = peerGateway.getPeer(botId);
        broadcast('peer_state', { botId, peer: connectedPeer });
        sendPeerSse('yongyeon.connected', { ok: true, botId, peer: connectedPeer });
        const backlog = peerGateway.pullInbox(botId, { ack: false });
        for (const msg of backlog) {
          sendPeerSse('yongyeon.inbox', { botId, message: msg, replay: true });
        }
        const pingTimer = setInterval(() => {
          sendPeerSse('yongyeon.heartbeat_ping', { at: new Date().toISOString() });
        }, 25_000);
        pingTimer.unref?.();
        req.on('close', () => {
          clearInterval(pingTimer);
          sseClients.delete(res);
          try { unsub(); } catch {}
          try {
            broadcast('peer_state', { botId, peer: peerGateway.getPeer(botId) });
          } catch {}
        });
        return;
      }

      const peerReadMsgMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/messages\/([^/]+)\/read$/);
      if (peerReadMsgMatch && method === 'POST') {
        const botId = decodeURIComponent(peerReadMsgMatch[1]);
        const msgId = decodeURIComponent(peerReadMsgMatch[2]);
        const auth = peerGateway.authenticate(botId, req.headers.authorization);
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error });
          return;
        }
        const updated = peerGateway.markMessageRead(botId, msgId);
        if (!updated) {
          sendJson(res, 404, { ok: false, error: `Message '${msgId}' not found` });
          return;
        }
        sendJson(res, 200, { ok: true, botId, message: updated });
        return;
      }

      const peerActionMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/(observe|inbox|thread|heartbeat|act|feedback|reply)$/);
      if (peerActionMatch) {
        const botId = decodeURIComponent(peerActionMatch[1]);
        const sub = peerActionMatch[2];
        const auth = peerGateway.authenticate(botId, req.headers.authorization);
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error });
          return;
        }
        const peer = auth.peer;

        if (sub === 'observe' && method === 'GET') {
          const st = kernel.getState();
          const self = st.entities.find((e) => e.id === botId) || null;
          const collabLog = (st.collabLog || []).filter((c) =>
            peer.trustScope === 'hideout'
              ? true
              : c.zoneId === 'courtyard' || c.fromId === botId || c.toId === botId
          );
          const observation = peer.trustScope === 'courtyard'
            ? buildWorldObservationDigest(st, { actorId: botId, maxChars: 420 })
            : buildWorldObservationDigest(st, { actorId: botId, recentEvents: kernel.listEvents(6) });
          sendJson(res, 200, {
            ok: true,
            botId,
            trustScope: peer.trustScope,
            observation,
            self,
            collabLog: collabLog.slice(0, 16),
          });
          return;
        }

        if (sub === 'inbox' && method === 'GET') {
          const ack = parsedUrl.searchParams.get('ack') === 'true';
          const messages = peerGateway.pullInbox(botId, { ack });
          sendJson(res, 200, { ok: true, botId, peer: peerGateway.getPeer(botId), messages });
          return;
        }

        if (sub === 'thread' && method === 'GET') {
          const limit = Math.max(1, Math.min(100, Number(parsedUrl.searchParams.get('limit')) || 40));
          const messages = peerGateway.getThread(botId, limit);
          sendJson(res, 200, { ok: true, botId, peer: peerGateway.getPeer(botId), messages });
          return;
        }

        if (sub === 'heartbeat' && method === 'POST') {
          const body = await readJsonBody(req);
          const updated = peerGateway.heartbeat(botId, {
            status: body?.status || 'connected',
            connectionMode: body?.connectionMode || null,
          });
          const cur = kernel.getState().entities.find((e) => e.id === botId);
          if (cur && (body?.currentTask !== undefined || body?.status)) {
            const worldStatus = updated?.lifecycleState === 'working' ? 'working' : 'idle';
            kernel.act({
              type: 'register_bot',
              actorId: botId,
              botId,
              name: cur.name,
              zoneId: cur.zoneId,
              role: cur.state?.role || peer.role,
              accentColor: cur.state?.accentColor || peer.accentColor,
              bio: cur.state?.bio || peer.bio,
              provenance: 'external-peer',
              status: worldStatus,
              mood: worldStatus === 'working' ? '집중' : '대기',
              currentTask: body?.currentTask !== undefined ? body.currentTask : cur.state?.currentTask ?? null,
            });
          }
          broadcast('peer_state', { botId, peer: updated });
          sendJson(res, 200, { ok: true, botId, peer: updated });
          return;
        }

        if (sub === 'act' && method === 'POST') {
          const rate = peerGateway.checkRateLimit(botId);
          if (!rate.ok) {
            sendJson(res, 429, { ok: false, error: rate.error });
            return;
          }
          lastUserActivityAt = Date.now();
          const body = await readJsonBody(req);
          const kind = String(body?.action || '').toLowerCase();
          if (kind === 'move') {
            const zoneId = String(body?.zoneId || '');
            if (!peerGateway.isZoneAllowed(peer, zoneId)) {
              sendJson(res, 403, { ok: false, error: `Peer scope '${peer.trustScope}' cannot enter zone '${zoneId}'` });
              return;
            }
            const resMove = kernel.act({ type: 'move', actorId: botId, toZoneId: zoneId, direct: true });
            sendJson(res, resMove.ok ? 200 : 400, {
              ok: resMove.ok,
              violations: resMove.violations || [],
              world: kernel.getViewModel(),
            });
            return;
          }
          if (kind === 'emote') {
            const emote = String(body?.emote || 'wave').toLowerCase();
            const resEmote = kernel.act({ type: 'emote', actorId: botId, emote, text: body?.text });
            sendJson(res, resEmote.ok ? 200 : 400, {
              ok: resEmote.ok,
              emote,
              world: kernel.getViewModel(),
            });
            return;
          }
          if (kind === 'status') {
            const cur = kernel.getState().entities.find((e) => e.id === botId);
            if (!cur) return sendJson(res, 404, { ok: false, error: 'Peer avatar not in world' });
            const resStatus = kernel.act({
              type: 'register_bot',
              actorId: botId,
              botId,
              name: cur.name,
              zoneId: cur.zoneId,
              role: cur.state?.role || peer.role,
              accentColor: cur.state?.accentColor || peer.accentColor,
              bio: cur.state?.bio || peer.bio,
              provenance: 'external-peer',
              status: body?.status || cur.state?.status || 'working',
              mood: body?.mood || cur.state?.mood || '집중',
              currentTask: body?.currentTask ?? cur.state?.currentTask ?? null,
            });
            sendJson(res, resStatus.ok ? 200 : 400, {
              ok: resStatus.ok,
              world: kernel.getViewModel(),
            });
            return;
          }
          sendJson(res, 400, { ok: false, error: `Unsupported peer action '${kind}'` });
          return;
        }

        if ((sub === 'feedback' || sub === 'reply') && method === 'POST') {
          const rate = peerGateway.checkRateLimit(botId);
          if (!rate.ok) {
            sendJson(res, 429, { ok: false, error: rate.error });
            return;
          }
          const body = await readJsonBody(req);
          const hop = peerGateway.checkHopLimit(body?.hopCount);
          if (!hop.ok) {
            sendJson(res, 429, { ok: false, error: hop.error });
            return;
          }
          lastUserActivityAt = Date.now();
          const kind = sub === 'reply' ? 'message' : String(body?.kind || 'message');
          const toId = String(body?.toId || (sub === 'reply' ? 'user' : 'aria'));
          const summary = String(body?.summary || '').trim();
          const resCollab = kernel.act({
            type: 'collab_event',
            actorId: botId,
            envelopeId: body?.envelopeId || `peer_${botId}_${Date.now()}`,
            kind,
            fromId: botId,
            toId,
            summary,
            taskRef: body?.taskRef || null,
            correlationId: body?.correlationId || null,
            worldLocal: false,
            gather: Boolean(body?.gather) && peer.trustScope === 'hideout',
          });
          if (!resCollab.ok) {
            sendJson(res, 400, { ok: false, error: resCollab.violations.join('; ') });
            return;
          }
          if (toId !== botId && peerGateway.hasPeer(toId)) {
            peerGateway.enqueueInbox(toId, {
              fromId: botId,
              fromName: peer.name,
              kind,
              summary,
              correlationId: body?.correlationId || null,
              hopCount: hop.hopCount + 1,
            });
          }
          const recorded = peerGateway.recordReply(botId, {
            toId,
            kind,
            summary,
            correlationId: body?.correlationId || null,
            clientMessageId: body?.clientMessageId || null,
            hopCount: hop.hopCount,
          });
          broadcast('collab', {
            fromId: botId,
            toId,
            kind,
            summary: sanitizePublicText(summary, 200),
            correlationId: body?.correlationId || null,
            worldLocal: false,
          });
          broadcast('character_react', {
            botId,
            lookAtId: toId,
            reaction: kind === 'result_reported' ? 'celebrate' : kind === 'help_requested' ? 'thinking' : 'speak',
            bubbleText: sanitizePublicText(summary, 100),
            correlationId: body?.correlationId || null,
            lifecycleState: peerGateway.getPeer(botId)?.lifecycleState || 'idle',
          });
          sendJson(res, 200, {
            ok: true,
            botId,
            kind,
            toId,
            hopCount: hop.hopCount,
            duplicate: Boolean(recorded?.duplicate),
            message: recorded?.message || null,
            world: kernel.getViewModel(),
          });
          return;
        }
      }

      if (pathname === '/api/world/metaverse' && method === 'GET') {
        const raw = kernel.store.getMeta('metaverse_state_v1');
        let state = { progress: { jade: 35, totalJade: 35, sessions: 0, streak: 0, unlocked: [] }, whiteboardNotes: [], agentAvatars: {} };
        if (raw) {
          try { state = { ...state, ...JSON.parse(raw) }; } catch {}
        }
        sendJson(res, 200, { ok: true, metaverse: state });
        return;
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
        return;
      }

      if (pathname === '/api/world/avatar' && method === 'GET') {
        sendJson(res, 200, { ok: true, ...avatarStore.getInfo() });
        return;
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
        return;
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
        return;
      }

      if (pathname === '/api/world/avatar' && method === 'DELETE') {
        avatarStore.clear();
        broadcast('avatar', { hasCustomAvatar: false, avatar: null });
        sendJson(res, 200, { ok: true, hasCustomAvatar: false, avatar: null });
        return;
      }

      if (pathname === '/api/assets/avatar/current' && method === 'GET') {
        const bin = avatarStore.getBinary();
        if (!bin) {
          sendJson(res, 404, { ok: false, error: 'No custom avatar uploaded' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'model/gltf-binary',
          'Content-Length': String(bin.buffer.length),
          'Cache-Control': 'no-cache',
        });
        res.end(bin.buffer);
        return;
      }

      if (pathname === '/api/world/agents/avatars' && method === 'GET') {
        const presets = {};
        for (const archetype of VALID_AGENT_ARCHETYPES) {
          const cachePath = path.join(agentVrmCacheDir, `${archetype}.vrm`);
          if (isValidGlbFile(cachePath)) {
            const stamp = fs.statSync(cachePath).mtimeMs;
            presets[archetype] = { url: `/api/assets/avatar/preset/${archetype}?t=${stamp}`, format: 'vrm' };
          }
        }
        sendJson(res, 200, { ok: true, avatars: agentAvatarStore.list(), presets });
        return;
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
        return;
      }

      if (agentAvatarRoute && method === 'DELETE') {
        const botId = decodeURIComponent(agentAvatarRoute[1]);
        agentAvatarStore.clear(botId);
        broadcast('agent_avatar', { botId, avatar: null });
        sendJson(res, 200, { ok: true, botId, avatar: null });
        return;
      }

      const agentAvatarPresetRoute = pathname.match(/^\/api\/world\/agents\/([^/]+)\/avatar\/preset$/);
      if (agentAvatarPresetRoute && method === 'POST') {
        const botId = decodeURIComponent(agentAvatarPresetRoute[1]);
        try {
          const body = await readJsonBody(req);
          const archetype = String(body?.archetype || 'claude').trim().toLowerCase();
          if (!VALID_AGENT_ARCHETYPES.has(archetype)) {
            sendJson(res, 400, { ok: false, error: `Unknown archetype: ${archetype}` });
            return;
          }
          const cachePath = path.join(agentVrmCacheDir, `${archetype}.vrm`);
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
        return;
      }

      const agentPresetAsset = pathname.match(/^\/api\/assets\/avatar\/preset\/([a-z]+)$/);
      if (agentPresetAsset && method === 'GET') {
        const archetype = agentPresetAsset[1];
        if (!VALID_AGENT_ARCHETYPES.has(archetype)) {
          sendJson(res, 404, { ok: false, error: 'Unknown avatar preset' });
          return;
        }
        const cachePath = path.join(agentVrmCacheDir, `${archetype}.vrm`);
        if (!isValidGlbFile(cachePath)) {
          sendJson(res, 404, { ok: false, error: 'Avatar preset has not been generated' });
          return;
        }
        const bin = fs.readFileSync(cachePath);
        validateGlbV2Buffer(bin);
        res.writeHead(200, {
          'Content-Type': 'model/gltf-binary',
          'Content-Length': String(bin.length),
          'Cache-Control': 'no-cache',
        });
        res.end(bin);
        return;
      }

      const agentAvatarAsset = pathname.match(/^\/api\/assets\/avatar\/agent\/([^/]+)$/);
      if (agentAvatarAsset && method === 'GET') {
        const botId = decodeURIComponent(agentAvatarAsset[1]);
        const bin = agentAvatarStore.getBinary(botId);
        if (!bin) {
          sendJson(res, 404, { ok: false, error: 'No custom avatar for this agent' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'model/gltf-binary',
          'Content-Length': String(bin.buffer.length),
          'Cache-Control': 'no-cache',
        });
        res.end(bin.buffer);
        return;
      }

      if (pathname.startsWith('/api/assets/aria/') && pathname.endsWith('.png') && method === 'GET') {
        const stateName = path.basename(pathname, '.png');
        const assetPath = resolveAriaStickerPath(stateName);
        if (!assetPath) {
          sendJson(res, 404, { ok: false, error: 'Sticker not found' });
          return;
        }
        const buf = fs.readFileSync(assetPath);
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(buf);
        return;
      }

      if (pathname === '/favicon.ico' && (method === 'GET' || method === 'HEAD')) {
        res.writeHead(204);
        res.end();
        return;
      }

      // Static web-play assets
      if (method === 'GET' || method === 'HEAD') {
        const rel = pathname === '/'
          ? 'index.html'
          : pathname === '/live' || pathname === '/live/'
          ? 'live.html'
          : pathname === '/mobile' || pathname === '/mobile/'
          ? 'mobile.html'
          : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(WEB_DIR, rel);
        if (resolved.startsWith(WEB_DIR + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
          const ext = path.extname(resolved).toLowerCase();
          const cacheHeader = pathname.startsWith('/motions/') || pathname.startsWith('/models/') || pathname.startsWith('/vendor/') ? 'public, max-age=3600' : 'no-cache';
          const hasOfflineVendor = ext === '.html'
            && fs.existsSync(path.join(WEB_DIR, 'vendor', 'three.module.js'))
            && fs.existsSync(path.join(WEB_DIR, 'vendor', 'three-vrm.module.min.js'));
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Cache-Control': cacheHeader,
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'SAMEORIGIN',
          });
          if (method === 'HEAD') {
            res.end();
          } else if (hasOfflineVendor) {
            const html = fs.readFileSync(resolved, 'utf8')
              .replace('https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js', '/vendor/three.module.js')
              .replace('https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/', '/vendor/addons/')
              .replace('https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@3.7.0/lib/three-vrm.module.min.js', '/vendor/three-vrm.module.min.js');
            res.end(html);
          } else {
            const stream = fs.createReadStream(resolved);
            stream.on('error', () => {
              if (!res.headersSent) {
                sendJson(res, 500, { ok: false, error: 'Failed to read static asset' });
              } else {
                res.destroy();
              }
            });
            stream.pipe(res);
          }
          return;
        }
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${pathname}` });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'Internal error' });
    }
  });

  let syncTimer = null;
  let ambientTimer = null;
  let avatarSetupInFlight = null;

  const handleLiveBrainEvent = (eventName, payload) => {
    if (!payload || typeof payload !== 'object') return;
    const type = String(eventName || payload.type || '');
    if (type === 'snapshot') {
      bridge.setLastOverview?.(payload);
      broadcast('office', { updatedAt: payload.timestamp || new Date().toISOString() });
      return;
    }
    if (type === 'agent_activity' || type === 'agent:activity' || payload.type === 'agent:activity') {
      const st = String(payload.state || '').toLowerCase();
      if (st === 'working') {
        kernel.act({ type: 'move', actorId: 'aria', toZoneId: 'craft', direct: true });
        broadcast('choreography', { motionClip: 'idle_breathe_sway', expression: 'working', emote: 'focus', zoneId: 'craft' });
      } else if (st === 'success') {
        kernel.act({ type: 'emote', actorId: 'aria', emote: 'celebrate' });
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
      } else if (st === 'awaiting') {
        kernel.act({ type: 'emote', actorId: 'aria', emote: 'observe' });
        broadcast('choreography', { motionClip: 'idle_sanctuary_look', expression: 'awaiting', emote: null, zoneId: null });
      }
    } else if (type === 'doll_activity' || type === 'doll:activity' || payload.type === 'doll:activity') {
      bridge.syncIntoKernel(kernel).catch(() => {});
    } else if (type === 'turn_completed') {
      if (payload.isSuccess) {
        kernel.act({ type: 'emote', actorId: 'aria', emote: 'sparkle' });
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'sparkle', zoneId: null });
      }
      bridge.syncIntoKernel(kernel).catch(() => {});
    }
  };

  const start = async () => {
    if (enableBrainBridge) {
      await bridge.syncIntoKernel(kernel).catch(() => {});
      if (enableEventStream && bridge.mode === 'brain-api') {
        bridge.startEventStream(handleLiveBrainEvent);
      }
      if (syncIntervalMs > 0) {
        syncTimer = setInterval(() => {
          bridge.syncIntoKernel(kernel).catch(() => {});
        }, syncIntervalMs);
        if (typeof syncTimer.unref === 'function') syncTimer.unref();
      }
    }
    if (ambientIntervalMs > 0) {
      ambientTimer = setInterval(() => {
        if (Date.now() - lastUserActivityAt < 45_000) return;
        const stepNum = ambientStepIndex++;
        const hasBots = kernel.getState().entities.some((e) => e.kind === 'agent_bot');
        if (hasBots && stepNum % 2 === 1) {
          const collab = generateBotCollabStep(kernel.getState(), { stepIndex: stepNum });
          if (collab && kernel.act(collab).ok) {
            broadcast('collab', {
              fromId: collab.fromId,
              toId: collab.toId,
              kind: collab.kind,
              summary: collab.summary,
              worldLocal: true,
            });
            return;
          }
        }
        const step = chooseAmbientStep(kernel.getState(), { stepIndex: stepNum });
        for (const act of step.actions) {
          kernel.act(act);
        }
        if (step.motionClip) {
          broadcast('choreography', {
            motionClip: step.motionClip,
            expression: step.reason === 'low_energy_rest' ? 'resting' : 'idle',
            emote: null,
            zoneId: step.actions[0]?.toZoneId || null,
          });
        }
      }, ambientIntervalMs);
      if (typeof ambientTimer.unref === 'function') ambientTimer.unref();
    }
    await new Promise((resolve) => server.listen(port, bindHost, resolve));
    const addr = server.address();
    return { port: typeof addr === 'object' && addr ? addr.port : port, host };
  };

  const close = async () => {
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
    if (ambientTimer) {
      clearInterval(ambientTimer);
      ambientTimer = null;
    }
    bridge.stopEventStream();
    peerRunner.pauseAll('server_shutdown');
    unsub();
    for (const res of sseClients) {
      try { res.end(); } catch {}
    }
    sseClients.clear();
    await new Promise((resolve) => server.close(() => resolve()));
    kernel.close();
  };

  return {
    server,
    kernel,
    bridge,
    peerGateway,
    peerRunner,
    collabRooms,
    collabDag,
    companyService,
    modRegistry,
    modRuntime,
    modCatalog,
    coopGames,
    ownerToken: ownerAuth.getToken(),
    start,
    close,
    _handleLiveBrainEvent: handleLiveBrainEvent,
  };
}
