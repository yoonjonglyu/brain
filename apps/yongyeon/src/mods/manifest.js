// apps/yongyeon/src/mods/manifest.js
// [Zone B] Declarative .yymod manifest v1 validator, path sanitizer, and binary asset guards (RFC v0.3 §3).

import crypto from 'node:crypto';
import { MOD_ERROR_CODES, createModError } from './errors.js';
import { validateCapabilities } from './capabilities.js';

export const SUPPORTED_SCHEMA_VERSION = 1;
export const SUPPORTED_ENGINE_API = '1';

export const ALLOWED_MOD_KINDS = Object.freeze(new Set(['world', 'avatar', 'quest', 'social', 'rules']));
export const ALLOWED_RATINGS = Object.freeze(new Set(['general', 'mature']));

export const ALLOWED_EXTENSIONS = Object.freeze(
  new Set(['.json', '.glb', '.vrm', '.png', '.webp', '.jpg', '.jpeg', '.ogg', '.wav', '.mp3', '.txt', '.md'])
);

export const FORBIDDEN_EXTENSIONS = Object.freeze(
  new Set([
    '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx',
    '.wasm', '.html', '.htm', '.svg', '.xhtml',
    '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd', '.vbs',
    '.exe', '.dll', '.so', '.dylib', '.node', '.py', '.rb', '.php',
  ])
);

export const MOD_BUDGETS = Object.freeze({
  maxCompressedBytes: 60 * 1024 * 1024,    // 60 MiB
  maxUncompressedBytes: 150 * 1024 * 1024, // 150 MiB
  maxFiles: 256,
  maxCompressionRatio: 100,
  maxGlbBytes: 25 * 1024 * 1024,           // 25 MiB
  maxImageBytes: 8 * 1024 * 1024,          // 8 MiB
  maxJsonBytes: 2 * 1024 * 1024,           // 2 MiB
});

export const MOD_ID_RE = /^[a-z0-9][a-z0-9-]{1,31}\.[a-z0-9][a-z0-9-]{1,47}$/;
export const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;

export function normalizeModPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP, 'Empty file path in mod package');
  }
  if (/[\x00-\x1f\x7f]/.test(rawPath)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP, `Control characters in path: ${rawPath}`);
  }
  if (rawPath.includes('\\') || rawPath.startsWith('/') || rawPath.startsWith('//') || rawPath.includes(':')) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP,
      `Unsafe path (absolute, backslash, UNC, or ADS colon): ${rawPath}`,
      { path: rawPath }
    );
  }
  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP,
        `Path traversal or empty segment rejected: ${rawPath}`,
        { path: rawPath }
      );
    }
  }
  return segments.join('/');
}

export function getLowerExtension(relPath) {
  const base = relPath.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot).toLowerCase();
}

export function validateFileExtension(relPath) {
  const ext = getLowerExtension(relPath);
  if (FORBIDDEN_EXTENSIONS.has(ext)) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_FORBIDDEN_EXT,
      `Executable or forbidden file extension '${ext}' is not allowed in v1 mods: ${relPath}`,
      { path: relPath, ext }
    );
  }
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_FORBIDDEN_EXT,
      `Unsupported file extension '${ext || '(none)'}' in mod package: ${relPath}`,
      { path: relPath, ext }
    );
  }
  return ext;
}

export function validateGlbV2Buffer(buffer, relPath = '<glb>') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20 || buffer.subarray(0, 4).toString('ascii') !== 'glTF') {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID, `Invalid GLB/VRM header: ${relPath}`);
  }
  if (buffer.length > MOD_BUDGETS.maxGlbBytes) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED,
      `GLB/VRM exceeds ${MOD_BUDGETS.maxGlbBytes} bytes: ${relPath}`,
      { path: relPath, bytes: buffer.length }
    );
  }
  const gltfVersion = buffer.readUInt32LE(4);
  const totalLen = buffer.readUInt32LE(8);
  if (gltfVersion !== 2 || totalLen !== buffer.length) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID, `Invalid GLB v2 length or version: ${relPath}`);
  }
  const chunk0Len = buffer.readUInt32LE(12);
  const chunk0Type = buffer.readUInt32LE(16);
  if (chunk0Type !== 0x4e4f534a || 20 + chunk0Len > buffer.length) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID, `Invalid GLB JSON chunk header: ${relPath}`);
  }
  let gltfJson;
  try {
    gltfJson = JSON.parse(buffer.subarray(20, 20 + chunk0Len).toString('utf8'));
  } catch {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID, `Corrupt GLB JSON chunk: ${relPath}`);
  }
  const hasExternalUri = (arr) =>
    Array.isArray(arr) &&
    arr.some((item) => typeof item?.uri === 'string' && !item.uri.startsWith('data:'));
  if (hasExternalUri(gltfJson?.buffers) || hasExternalUri(gltfJson?.images)) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID,
      `GLB/VRM with external buffer or image URIs is rejected: ${relPath}`,
      { path: relPath }
    );
  }
  return gltfJson;
}

export function validateAssetBuffer(relPath, buffer) {
  const ext = validateFileExtension(relPath);
  if (ext === '.glb' || ext === '.vrm') {
    validateGlbV2Buffer(buffer, relPath);
    return;
  }
  if (ext === '.json') {
    if (buffer.length > MOD_BUDGETS.maxJsonBytes) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `JSON file exceeds 2 MiB: ${relPath}`);
    }
    try {
      JSON.parse(buffer.toString('utf8'));
    } catch {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Invalid UTF-8 JSON file: ${relPath}`);
    }
    return;
  }
  if (ext === '.png') {
    if (buffer.length > MOD_BUDGETS.maxImageBytes) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `PNG exceeds 8 MiB: ${relPath}`);
    }
    if (buffer.length < 8 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID, `Invalid PNG signature: ${relPath}`);
    }
    return;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    if (buffer.length > MOD_BUDGETS.maxImageBytes) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `JPEG exceeds 8 MiB: ${relPath}`);
    }
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID, `Invalid JPEG signature: ${relPath}`);
    }
    return;
  }
  if (ext === '.webp') {
    if (buffer.length > MOD_BUDGETS.maxImageBytes) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `WebP exceeds 8 MiB: ${relPath}`);
    }
    if (
      buffer.length < 12 ||
      buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_ASSET_INVALID, `Invalid WebP signature: ${relPath}`);
    }
  }
}

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function computePackDigest(manifestRawBytes, normalizedFiles) {
  const hash = crypto.createHash('sha256');
  hash.update(Buffer.isBuffer(manifestRawBytes) ? manifestRawBytes : Buffer.from(String(manifestRawBytes), 'utf8'));
  const sorted = [...normalizedFiles].sort((a, b) => a.path.localeCompare(b.path));
  for (const f of sorted) {
    hash.update(`\n${f.path}:${f.sha256}:${f.bytes}`);
  }
  return hash.digest('hex');
}

export function validateLocalizedText(val, fieldName) {
  if (typeof val === 'string' && val.trim().length > 0 && val.length <= 240) {
    return { ko: val.trim(), en: val.trim() };
  }
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const ko = typeof val.ko === 'string' ? val.ko.trim() : '';
    const en = typeof val.en === 'string' ? val.en.trim() : '';
    if ((ko || en) && ko.length <= 240 && en.length <= 240) {
      return { ko: ko || en, en: en || ko };
    }
  }
  throw createModError(
    MOD_ERROR_CODES.ERR_MOD_SCHEMA,
    `${fieldName} must be a non-empty string or { ko, en } object (<= 240 chars)`
  );
}

export function validateManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.json must be a JSON object');
  }
  if (raw.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_SCHEMA,
      `Unsupported manifest schemaVersion: ${raw.schemaVersion} (expected ${SUPPORTED_SCHEMA_VERSION})`
    );
  }
  if (typeof raw.id !== 'string' || !MOD_ID_RE.test(raw.id)) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_SCHEMA,
      `Invalid mod id '${raw.id}'. Must be lowercase reverse-DNS (e.g. ryuislabs.moon-garden)`
    );
  }
  if (typeof raw.version !== 'string' || !SEMVER_RE.test(raw.version)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Invalid semver version '${raw.version}'`);
  }
  if (String(raw.engineApi) !== SUPPORTED_ENGINE_API) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_SCHEMA,
      `Unsupported engineApi '${raw.engineApi}' (expected '${SUPPORTED_ENGINE_API}')`
    );
  }

  const title = validateLocalizedText(raw.title, 'manifest.title');
  const summary = raw.summary ? validateLocalizedText(raw.summary, 'manifest.summary') : title;

  if (!Array.isArray(raw.kind) || raw.kind.length === 0) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.kind must be a non-empty array');
  }
  const kind = [];
  for (const k of raw.kind) {
    if (typeof k !== 'string' || !ALLOWED_MOD_KINDS.has(k)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Invalid mod kind '${k}'`);
    }
    if (!kind.includes(k)) kind.push(k);
  }

  if (typeof raw.author !== 'string' || !raw.author.trim() || raw.author.length > 120) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.author must be a non-empty string (<= 120 chars)');
  }

  const rating = raw.rating || 'general';
  if (!ALLOWED_RATINGS.has(rating)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Invalid manifest.rating '${rating}'`);
  }

  if (!raw.license || typeof raw.license !== 'object') {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.license object is required');
  }
  if (typeof raw.license.content !== 'string' || !raw.license.content.trim()) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.license.content is required');
  }
  const noticePath = normalizeModPath(raw.license.notice);
  const provenancePath = normalizeModPath(raw.license.provenance);
  validateFileExtension(noticePath);
  validateFileExtension(provenancePath);

  const capabilities = validateCapabilities(raw.capabilities);

  // Dependencies (exact version pins only in v1)
  const requires = [];
  if (raw.requires !== undefined) {
    if (!Array.isArray(raw.requires)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.requires must be an array');
    }
    for (const dep of raw.requires) {
      if (!dep || typeof dep !== 'object' || !MOD_ID_RE.test(String(dep.id || '')) || !SEMVER_RE.test(String(dep.version || ''))) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_DEP_INVALID,
          'Each manifest.requires entry must specify exact reverse-DNS id and semver version'
        );
      }
      if (dep.id === raw.id) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_DEP_INVALID, `Mod '${raw.id}' cannot depend on itself`);
      }
      if (dep.digest !== undefined && !SHA256_RE.test(String(dep.digest))) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_DEP_INVALID, `Invalid dependency digest for '${dep.id}'`);
      }
      requires.push({ id: dep.id, version: dep.version, ...(dep.digest ? { digest: dep.digest } : {}) });
    }
  }

  // Entries map (world, quests, dialogues, avatars, games)
  const entries = {};
  const allowedEntryKeys = new Set(['world', 'quests', 'dialogues', 'avatars', 'games']);
  if (!raw.entries || typeof raw.entries !== 'object' || Array.isArray(raw.entries)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.entries object is required');
  }
  for (const [key, val] of Object.entries(raw.entries)) {
    if (!allowedEntryKeys.has(key)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Unknown manifest.entries key '${key}'`);
    }
    const norm = normalizeModPath(val);
    if (getLowerExtension(norm) !== '.json') {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Entry '${key}' must point to a .json file: ${norm}`);
    }
    entries[key] = norm;
  }
  if (Object.keys(entries).length === 0) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.entries must declare at least one content entry');
  }

  // Files integrity table
  if (!Array.isArray(raw.files) || raw.files.length === 0) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.files must be a non-empty array');
  }
  if (raw.files.length > MOD_BUDGETS.maxFiles) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED,
      `Too many files in manifest (${raw.files.length} > ${MOD_BUDGETS.maxFiles})`
    );
  }
  const files = [];
  const lowerSet = new Set();
  const pathSet = new Set();
  for (const entry of raw.files) {
    if (!entry || typeof entry !== 'object') {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Each manifest.files entry must be an object');
    }
    const normPath = normalizeModPath(entry.path);
    if (normPath.toLowerCase() === 'manifest.json') {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.json must not list itself in manifest.files');
    }
    validateFileExtension(normPath);
    const lower = normPath.toLowerCase();
    if (lowerSet.has(lower)) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP,
        `Duplicate or case-colliding file path in manifest.files: ${normPath}`
      );
    }
    if (typeof entry.sha256 !== 'string' || !SHA256_RE.test(entry.sha256)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Invalid sha256 for file '${normPath}'`);
    }
    if (!Number.isInteger(entry.bytes) || entry.bytes < 0) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Invalid byte count for file '${normPath}'`);
    }
    lowerSet.add(lower);
    pathSet.add(normPath);
    files.push({ path: normPath, sha256: entry.sha256, bytes: entry.bytes });
  }

  // Ensure license notice, provenance, and all declared entries exist in manifest.files
  for (const requiredPath of [noticePath, provenancePath, ...Object.values(entries)]) {
    if (!pathSet.has(requiredPath)) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_SCHEMA,
        `Referenced path '${requiredPath}' must be listed in manifest.files`
      );
    }
  }

  return {
    schemaVersion: SUPPORTED_SCHEMA_VERSION,
    id: raw.id,
    version: raw.version,
    title,
    summary,
    kind,
    engineApi: SUPPORTED_ENGINE_API,
    requires,
    author: raw.author.trim(),
    license: {
      content: raw.license.content.trim(),
      notice: noticePath,
      provenance: provenancePath,
    },
    rating,
    capabilities,
    entries,
    files,
  };
}
