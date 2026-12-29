// apps/yongyeon/src/server/avatar-store.js
// GLB v2 security validation, CC0 VRM forge helpers, and persisted/in-memory avatar stores.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PRESET_CACHE_PATH = path.join(os.homedir(), '.cache', 'yongyeon', 'aria-vrm-shibu-v1.1.vrm');

export const VALID_AGENT_ARCHETYPES = new Set([
  'claude', 'codex', 'gemini', 'deepseek', 'llama', 'qwen', 'mistral', 'gemma', 'grok',
]);

export function isValidGlbFile(filePath) {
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

export async function runAriaForgeToCache(cachePath) {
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

export async function runAgentVrmForgeToCache(archetype, cachePath) {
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

export function sanitizeAvatarFilename(rawHeader) {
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

export function validateGlbV2Buffer(buffer) {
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

export function sanitizeAgentAvatarId(raw) {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64);
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  return cleaned;
}

export function createAvatarStore(dbPath) {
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

export function createAgentAvatarStore(dbPath) {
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
