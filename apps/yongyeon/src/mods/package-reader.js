// apps/yongyeon/src/mods/package-reader.js
// [Zone B] Zero-dependency pure JS ZIP (.yymod) & directory reader/packer with ZIP-slip, bomb, and SHA-256 verification (RFC v0.3 §3.1, §9).

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { MOD_ERROR_CODES, createModError } from './errors.js';
import {
  MOD_BUDGETS,
  computePackDigest,
  normalizeModPath,
  sha256Hex,
  validateAssetBuffer,
  validateFileExtension,
  validateManifest,
} from './manifest.js';
import { buildCapabilityPreview } from './capabilities.js';
import { resolveSingleModContent } from './resolver.js';

// Precomputed standard IEEE 802.3 CRC-32 table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c = CRC32_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const SIG_LOCAL_HEADER = 0x04034b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_EOCD = 0x06054b50;

/**
 * Pure JS zero-dependency ZIP reader (Store=0 & Deflate=8 only).
 * Enforces dual-header validation, symlink rejection, ZIP-slip, case-collision, CRC32, and ZIP-bomb budgets.
 */
export function readZipBuffer(zipBuffer) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Invalid or truncated .yymod ZIP buffer');
  }
  if (zipBuffer.length > MOD_BUDGETS.maxCompressedBytes) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED,
      `Compressed .yymod exceeds ${MOD_BUDGETS.maxCompressedBytes} bytes`
    );
  }

  // Locate End of Central Directory (EOCD) scanning backwards up to 65557 bytes
  const minEocd = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minEocd; i--) {
    if (zipBuffer.readUInt32LE(i) === SIG_EOCD) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Missing ZIP End of Central Directory record');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (cdOffset + cdSize > eocdOffset) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Corrupt ZIP Central Directory bounds');
  }

  const filesMap = new Map();
  const lowerSeen = new Set();
  let totalUncompressed = 0;
  let fileCount = 0;
  let pos = cdOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (pos + 46 > cdOffset + cdSize || zipBuffer.readUInt32LE(pos) !== SIG_CENTRAL_DIR) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Corrupt ZIP Central Directory entry');
    }
    const gpFlags = zipBuffer.readUInt16LE(pos + 8);
    const method = zipBuffer.readUInt16LE(pos + 10);
    const expectedCrc = zipBuffer.readUInt32LE(pos + 16);
    const compSize = zipBuffer.readUInt32LE(pos + 20);
    const uncompSize = zipBuffer.readUInt32LE(pos + 24);
    const nameLen = zipBuffer.readUInt16LE(pos + 28);
    const extraLen = zipBuffer.readUInt16LE(pos + 30);
    const commentLen = zipBuffer.readUInt16LE(pos + 32);
    const externalAttr = zipBuffer.readUInt32LE(pos + 38);
    const localOffset = zipBuffer.readUInt32LE(pos + 42);

    const rawName = zipBuffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    // Skip explicit directory entries
    if (rawName.endsWith('/')) continue;

    // Reject encrypted entries
    if (gpFlags & 0x01) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Encrypted ZIP entry rejected: ${rawName}`);
    }
    // Reject Unix symlinks (mode 0120000)
    const unixMode = (externalAttr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP, `Symlink entry rejected in ZIP: ${rawName}`);
    }
    if (method !== 0 && method !== 8) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_SCHEMA,
        `Unsupported ZIP compression method ${method} (only Store/Deflate allowed): ${rawName}`
      );
    }

    const normPath = normalizeModPath(rawName);
    const lower = normPath.toLowerCase();
    if (lowerSeen.has(lower)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP, `Duplicate or case-colliding ZIP entry: ${normPath}`);
    }
    lowerSeen.add(lower);

    fileCount++;
    if (fileCount > MOD_BUDGETS.maxFiles + 1) {
      // +1 accounts for manifest.json
      throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `ZIP exceeds max file count (${MOD_BUDGETS.maxFiles})`);
    }
    if (compSize > 0 && uncompSize / compSize > MOD_BUDGETS.maxCompressionRatio) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED,
        `Suspicious ZIP compression ratio (> ${MOD_BUDGETS.maxCompressionRatio}:1) on ${normPath}`
      );
    }
    totalUncompressed += uncompSize;
    if (totalUncompressed > MOD_BUDGETS.maxUncompressedBytes) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED,
        `Uncompressed ZIP payload exceeds ${MOD_BUDGETS.maxUncompressedBytes} bytes`
      );
    }

    // Dual-header verification: cross-check Local File Header
    if (localOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localOffset) !== SIG_LOCAL_HEADER) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Corrupt Local File Header for ${normPath}`);
    }
    const localNameLen = zipBuffer.readUInt16LE(localOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBuffer.length) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Truncated ZIP entry payload for ${normPath}`);
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = Buffer.from(compressedSlice);
    } else {
      try {
        data = zlib.inflateRawSync(compressedSlice, { maxOutputLength: Math.min(uncompSize + 1024, MOD_BUDGETS.maxUncompressedBytes) });
      } catch {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `Failed to inflate ZIP entry (corrupt or bomb): ${normPath}`);
      }
    }

    if (data.length !== uncompSize) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH, `Uncompressed size mismatch for ${normPath}`);
    }
    if (crc32(data) !== expectedCrc) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH, `CRC-32 checksum mismatch for ${normPath}`);
    }

    filesMap.set(normPath, data);
  }

  return filesMap;
}

/**
 * Pure JS zero-dependency ZIP writer (Deflate=8 or Store=0).
 */
export function writeZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  for (const { path: rawPath, data } of sorted) {
    const normPath = normalizeModPath(rawPath);
    const nameBuf = Buffer.from(normPath, 'utf8');
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const checksum = crc32(rawBuf);
    const deflated = zlib.deflateRawSync(rawBuf, { level: 6 });
    const useDeflate = deflated.length < rawBuf.length;
    const method = useDeflate ? 8 : 0;
    const compBuf = useDeflate ? deflated : rawBuf;

    // Local File Header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(SIG_LOCAL_HEADER, 0);
    localHeader.writeUInt16LE(20, 4);        // version needed
    localHeader.writeUInt16LE(0x0800, 6);    // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, compBuf);

    // Central Directory Header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(SIG_CENTRAL_DIR, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

export function readModDirectory(dirPath) {
  const absRoot = path.resolve(dirPath);
  const filesMap = new Map();
  const lowerSeen = new Set();
  let totalBytes = 0;

  const walk = (curDir, relPrefix) => {
    for (const entry of fs.readdirSync(curDir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(curDir, entry.name);
      const lstat = fs.lstatSync(fullPath);
      if (lstat.isSymbolicLink()) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP, `Symlink rejected in mod directory: ${entry.name}`);
      }
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (lstat.isDirectory()) {
        walk(fullPath, rel);
      } else if (lstat.isFile()) {
        const normPath = normalizeModPath(rel);
        const lower = normPath.toLowerCase();
        if (lowerSeen.has(lower)) {
          throw createModError(MOD_ERROR_CODES.ERR_MOD_ZIP_SLIP, `Case-colliding file path: ${normPath}`);
        }
        lowerSeen.add(lower);
        if (filesMap.size + 1 > MOD_BUDGETS.maxFiles + 1) {
          throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `Mod directory exceeds ${MOD_BUDGETS.maxFiles} files`);
        }
        const buf = fs.readFileSync(fullPath);
        totalBytes += buf.length;
        if (totalBytes > MOD_BUDGETS.maxUncompressedBytes) {
          throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `Mod directory exceeds ${MOD_BUDGETS.maxUncompressedBytes} bytes`);
        }
        filesMap.set(normPath, buf);
      }
    }
  };

  walk(absRoot, '');
  return filesMap;
}

export function inspectModFilesMap(filesMap, opts = {}) {
  const trustTier = opts.trustTier || 'local_unsigned';
  const manifestBuf = filesMap.get('manifest.json');
  if (!manifestBuf) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Missing manifest.json at package root');
  }
  let rawManifest;
  try {
    rawManifest = JSON.parse(manifestBuf.toString('utf8'));
  } catch {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'manifest.json is not valid UTF-8 JSON');
  }

  const manifest = validateManifest(rawManifest);

  // Verify exact 1:1 match between filesMap (excluding manifest.json) and manifest.files
  const declaredMap = new Map(manifest.files.map((f) => [f.path, f]));
  for (const [relPath, buf] of filesMap.entries()) {
    if (relPath === 'manifest.json') continue;
    validateFileExtension(relPath);
    if (!declaredMap.has(relPath)) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH,
        `Undeclared extra file in package: ${relPath}`
      );
    }
    const spec = declaredMap.get(relPath);
    if (buf.length !== spec.bytes) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH,
        `Byte length mismatch for '${relPath}' (expected ${spec.bytes}, got ${buf.length})`
      );
    }
    const actualHash = sha256Hex(buf);
    if (actualHash !== spec.sha256) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH,
        `SHA-256 digest mismatch for '${relPath}'`
      );
    }
    validateAssetBuffer(relPath, buf);
  }

  for (const spec of manifest.files) {
    if (!filesMap.has(spec.path)) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH,
        `Declared file missing from package: ${spec.path}`
      );
    }
  }

  const resolved = resolveSingleModContent(manifest, filesMap);
  const packDigest = computePackDigest(manifestBuf, manifest.files);
  const preview = buildCapabilityPreview(manifest, resolved.summary, trustTier);

  return {
    ok: true,
    manifest,
    packDigest,
    trustTier,
    preview,
    resolved,
    files: filesMap,
  };
}

export function inspectModPackage(targetPath, opts = {}) {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Mod path not found: ${targetPath}`);
  }
  const stat = fs.statSync(abs);
  const filesMap = stat.isDirectory() ? readModDirectory(abs) : readZipBuffer(fs.readFileSync(abs));
  return inspectModFilesMap(filesMap, opts);
}

/**
 * Computes manifest.files[] SHA-256 digests from a source mod directory, validates everything,
 * and writes a verified .yymod ZIP archive.
 */
export function packModDirectory(dirPath, outPath) {
  const absDir = path.resolve(dirPath);
  const filesMap = readModDirectory(absDir);
  const manifestBuf = filesMap.get('manifest.json');
  if (!manifestBuf) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'Missing manifest.json in source directory');
  }
  const rawManifest = JSON.parse(manifestBuf.toString('utf8'));
  const fileEntries = [];
  for (const [relPath, buf] of [...filesMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (relPath === 'manifest.json') continue;
    validateFileExtension(relPath);
    fileEntries.push({
      path: relPath,
      sha256: sha256Hex(buf),
      bytes: buf.length,
    });
  }
  rawManifest.files = fileEntries;
  const updatedManifestBuf = Buffer.from(`${JSON.stringify(rawManifest, null, 2)}\n`, 'utf8');
  const nextFilesMap = new Map(filesMap);
  nextFilesMap.set('manifest.json', updatedManifestBuf);

  // Full validation before writing archive
  const inspected = inspectModFilesMap(nextFilesMap, { trustTier: 'local_unsigned' });
  const zipEntries = [...nextFilesMap.entries()].map(([p, data]) => ({ path: p, data }));
  const zipBuf = writeZipBuffer(zipEntries);

  const finalOut = outPath
    ? path.resolve(outPath)
    : path.join(path.dirname(absDir), `${inspected.manifest.id}-${inspected.manifest.version}.yymod`);
  fs.mkdirSync(path.dirname(finalOut), { recursive: true });
  fs.writeFileSync(finalOut, zipBuf);

  return {
    ok: true,
    outPath: finalOut,
    bytes: zipBuf.length,
    packDigest: inspected.packDigest,
    manifest: inspected.manifest,
    preview: inspected.preview,
  };
}
