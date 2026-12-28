// apps/yongyeon/src/avatars/cc0-catalog.js
// License-verified CC0 3D avatar catalog & safe installer for Yongyeon (GPLv3).
// Enforces strict CC0 filtering (blocks CC-BY, QAL, Mixamo, and non-CC0 presets)
// and validates glTF 2.0 / VRM 0.x / VRM 1.0 headers + SHA-256 digests on install.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const OSA_PROJECTS_URL =
  'https://raw.githubusercontent.com/ToxSam/open-source-avatars/main/data/projects.json';
export const OSA_GALLERY_URL = 'https://www.opensourceavatars.com/';

export const CURATED_CC0_SOURCES = Object.freeze([
  {
    id: 'osa',
    name: 'Open Source Avatars (ToxSam CC0 Registry)',
    license: 'CC0-1.0',
    format: 'vrm',
    role: 'Curated VRM avatar registry with strict CC0 collection filtering (100Avatars R1-R3, etc.)',
    sourceUrl: 'https://www.opensourceavatars.com/',
  },
  {
    id: 'seedsan',
    name: 'Seed-san (VRM 1.0 Official CC0 Sample)',
    license: 'CC0-1.0',
    format: 'vrm',
    role: 'VRM 1.0 blendshape & lip-sync benchmark (download locally and pass --source local --input)',
    sourceUrl: 'https://github.com/madjin/vrm-samples',
  },
  {
    id: 'kaykit-adventurers',
    name: 'KayKit Character Pack: Adventurers + Animations',
    license: 'CC0-1.0',
    format: 'gltf',
    role: 'Stylized low-poly NPC & co-op minigame base (150+ free animations)',
    sourceUrl: 'https://kaylousberg.itch.io/kaykit-adventurers',
  },
]);

export const DISALLOWED_LICENSE_NOTES = Object.freeze([
  { name: 'Quaternius (QAL 2026-08-28+)', reason: 'Forbids standalone asset/pack redistribution (Section 3a)' },
  { name: 'Mixamo', reason: 'Forbids redistributing raw character/motion files in open-source repos' },
  { name: 'VRoidPreset_A-Z / AvatarSample_A-C', reason: 'Not CC0; pixiv retains copyright with conditions of use' },
]);

export function isStrictCc0License(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const norm = raw.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  return (
    norm === 'cc0' ||
    norm === 'cc0 1.0' ||
    norm === 'cc0 1.0 universal' ||
    norm === 'creative commons zero' ||
    norm === 'creative commons zero v1.0 universal' ||
    norm === 'public domain'
  );
}

export function extractVrmMetadata(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) {
    return null;
  }
  const magic = buffer.readUInt32LE(0);
  const version = buffer.readUInt32LE(4);
  if (magic !== 0x46546c67 || version !== 2) {
    return null;
  }
  const chunk0Len = buffer.readUInt32LE(12);
  const chunk0Type = buffer.readUInt32LE(16);
  // 0x4E4F534A === 'JSON'
  if (chunk0Type !== 0x4e4f534a || 20 + chunk0Len > buffer.length) {
    return null;
  }
  try {
    const jsonText = buffer.subarray(20, 20 + chunk0Len).toString('utf8').replace(/\0+$/, '');
    const gltf = JSON.parse(jsonText);
    const vrm1 = gltf?.extensions?.VRMC_vrm?.meta;
    if (vrm1) {
      return {
        specVersion: '1.0',
        title: vrm1.name || null,
        authors: Array.isArray(vrm1.authors) ? vrm1.authors : [],
        licenseUrl: vrm1.licenseUrl || null,
        commercialUsage: vrm1.commercialUsage || null,
        allowRedistribution: vrm1.allowRedistribution ?? null,
      };
    }
    const vrm0 = gltf?.extensions?.VRM?.meta;
    if (vrm0) {
      return {
        specVersion: '0.x',
        title: vrm0.title || null,
        authors: vrm0.author ? [vrm0.author] : [],
        licenseUrl: vrm0.otherLicenseUrl || vrm0.licenseName || null,
        commercialUsage: vrm0.commercialUssageName || null,
        allowRedistribution: null,
      };
    }
    return {
      specVersion: 'glb',
      title: gltf?.asset?.generator || null,
      authors: [],
      licenseUrl: null,
      commercialUsage: null,
      allowRedistribution: null,
    };
  } catch {
    return null;
  }
}

export function validateGlbOrVrmBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) {
    throw new Error('Invalid avatar binary: file is too small to be a glTF 2.0 / VRM container.');
  }
  const magic = buffer.readUInt32LE(0);
  const version = buffer.readUInt32LE(4);
  const declaredLen = buffer.readUInt32LE(8);
  if (magic !== 0x46546c67 || version !== 2) {
    throw new Error('Invalid avatar binary: missing glTF 2.0 magic header.');
  }
  if (declaredLen < 20 || declaredLen !== buffer.length) {
    throw new Error(`Invalid avatar binary: header length (${declaredLen}) mismatches buffer (${buffer.length}).`);
  }
  const jsonLength = buffer.readUInt32LE(12);
  if (buffer.readUInt32LE(16) !== 0x4e4f534a || 20 + jsonLength > buffer.length) throw new Error('Invalid avatar JSON chunk');
  let json;
  try { json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8').replace(/\0+$/, '')); }
  catch { throw new Error('Invalid avatar JSON'); }
  if ([...(json?.buffers || []), ...(json?.images || [])].some(x => typeof x?.uri === 'string' && !x.uri.startsWith('data:'))) {
    throw new Error('External buffer or image URI is not allowed');
  }
  const meta = extractVrmMetadata(buffer);
  if (!meta) throw new Error('Invalid avatar metadata');
  if (meta.allowRedistribution === false) throw new Error('Avatar metadata prohibits redistribution');
  return meta;
}

export async function fetchOsaCc0Collections({ fetchImpl = globalThis.fetch, projectsUrl = OSA_PROJECTS_URL } = {}) {
  const res = await fetchImpl(projectsUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch Open Source Avatars catalog (${res.status})`);
  }
  const raw = await res.json();
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.projects) ? raw.projects : [];
  const baseDirUrl = projectsUrl.replace(/\/[^/]+$/, '');
  return list
    .filter((p) => p && p.is_public !== false && isStrictCc0License(p.license) && p.avatar_data_file)
    .map((p) => ({
      id: String(p.id),
      name: String(p.name || p.id),
      license: String(p.license),
      creator: String(p.creator_id || 'Unknown'),
      avatarDataFile: String(p.avatar_data_file),
      dataUrl: `${baseDirUrl}/${String(p.avatar_data_file).replace(/^\/+/, '')}`,
    }));
}

export async function fetchOsaCollectionAvatars(collection, { fetchImpl = globalThis.fetch, limit = 12 } = {}) {
  if (!collection?.dataUrl) {
    throw new Error('Collection entry is missing dataUrl.');
  }
  if (!isStrictCc0License(collection.license)) {
    throw new Error(`Refusing non-CC0 collection '${collection.id}' (license=${collection.license}).`);
  }
  const res = await fetchImpl(collection.dataUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch collection '${collection.id}' (${res.status})`);
  }
  const raw = await res.json();
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.avatars) ? raw.avatars : [];
  const filtered = list
    .filter((a) => a && a.is_draft !== true && a.model_file_url)
    .map((a, index) => ({
      index,
      id: String(a.id || `${collection.id}-${index}`),
      name: String(a.name || `${collection.name} #${index + 1}`),
      collectionId: collection.id,
      license: collection.license,
      format: String(a.format || 'VRM').toLowerCase() === 'glb' ? 'glb' : 'vrm',
      modelUrl: String(a.model_file_url),
      thumbnailUrl: a.thumbnail_url ? String(a.thumbnail_url) : null,
    }));
  return Number.isFinite(limit) && limit > 0 ? filtered.slice(0, limit) : filtered;
}

export async function downloadAvatarBinary(urls, { fetchImpl = globalThis.fetch } = {}) {
  const candidates = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
  let lastErr = null;
  for (const url of candidates) {
    try {
      const res = await fetchImpl(url);
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status} fetching ${url}`);
        continue;
      }
      const arr = await res.arrayBuffer();
      return { buffer: Buffer.from(arr), resolvedUrl: url };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('No downloadable URL succeeded.');
}

export function installCc0AvatarBinary({
  buffer,
  filename,
  avatarsDir,
  license = 'CC0-1.0',
  source = 'local',
  sourceUrl = null,
}) {
  if (!isStrictCc0License(license)) {
    throw new Error(`Blocked non-CC0 avatar install (license='${license}'). Only CC0 or self-authored models are allowed.`);
  }
  const vrmMeta = validateGlbOrVrmBuffer(buffer);
  const safeName = path.basename(String(filename || 'avatar.vrm')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const format = safeName.toLowerCase().endsWith('.glb') ? 'glb' : 'vrm';
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  fs.mkdirSync(avatarsDir, { recursive: true });
  const targetBin = path.join(avatarsDir, `aria.${format}`);
  const altBin = path.join(avatarsDir, `aria.${format === 'glb' ? 'vrm' : 'glb'}`);
  const tmpBin = `${targetBin}.tmp`;
  fs.writeFileSync(tmpBin, buffer);
  fs.renameSync(tmpBin, targetBin);
  if (fs.existsSync(altBin)) {
    try { fs.unlinkSync(altBin); } catch {}
  }

  const meta = {
    filename: safeName,
    format,
    size: buffer.length,
    sizeBytes: buffer.length,
    sha256,
    license,
    source,
    sourceUrl,
    vrmMeta,
    uploadedAt: new Date().toISOString(),
  };
  const metaPath = path.join(avatarsDir, 'avatar.meta.json');
  const tmpMeta = `${metaPath}.tmp`;
  fs.writeFileSync(tmpMeta, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpMeta, metaPath);

  return { binPath: targetBin, metaPath, meta };
}
