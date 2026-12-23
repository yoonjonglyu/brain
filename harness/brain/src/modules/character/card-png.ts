// src/modules/character/card-png.ts
// Zero-Dependency PNG Character Card v2/v3 Chunk Parser, Writer & Avatar Store

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import orchestrator from '../../core/skills/orchestrator.js';
import { ensureDir } from '../../infra/fs-utils.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Standard IEEE 802.3 CRC-32 lookup table for valid PNG chunk generation
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function isValidPng(buffer: Buffer): boolean {
  return Buffer.isBuffer(buffer) && buffer.length > 24 && buffer.subarray(0, 8).equals(PNG_SIGNATURE);
}

function decodeBase64Json(payload: string): Record<string, any> | null {
  const clean = payload.trim();
  if (!clean) return null;
  try {
    const jsonText = Buffer.from(clean, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonText);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    try {
      const direct = JSON.parse(clean);
      return direct && typeof direct === 'object' ? direct : null;
    } catch {
      return null;
    }
  }
}

/**
 * Extracts embedded SillyTavern / RisuAI Character Card v2 (`chara`) or v3 (`ccv3`) JSON
 * from PNG `tEXt`, `zTXt`, or `iTXt` ancillary chunks.
 */
export function extractCharaJsonFromPng(pngBuffer: Buffer): Record<string, any> {
  if (!isValidPng(pngBuffer)) {
    throw new Error('Invalid PNG file: missing PNG signature.');
  }

  let offset = 8;
  const candidates: Record<string, Record<string, any>> = {};

  while (offset + 12 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > pngBuffer.length) break;

    const chunkData = pngBuffer.subarray(dataStart, dataEnd);

    if (type === 'tEXt') {
      const nullIdx = chunkData.indexOf(0);
      if (nullIdx > 0) {
        const keyword = chunkData.toString('latin1', 0, nullIdx).trim().toLowerCase();
        if (keyword === 'chara' || keyword === 'ccv3') {
          const parsed = decodeBase64Json(chunkData.toString('utf8', nullIdx + 1));
          if (parsed) candidates[keyword] = parsed;
        }
      }
    } else if (type === 'zTXt') {
      const nullIdx = chunkData.indexOf(0);
      if (nullIdx > 0 && nullIdx + 2 <= chunkData.length) {
        const keyword = chunkData.toString('latin1', 0, nullIdx).trim().toLowerCase();
        const method = chunkData[nullIdx + 1];
        if ((keyword === 'chara' || keyword === 'ccv3') && method === 0) {
          try {
            const inflated = zlib.inflateSync(chunkData.subarray(nullIdx + 2), { maxOutputLength: 2 * 1024 * 1024 }).toString('utf8');
            const parsed = decodeBase64Json(inflated);
            if (parsed) candidates[keyword] = parsed;
          } catch {}
        }
      }
    } else if (type === 'iTXt') {
      const kwNull = chunkData.indexOf(0);
      if (kwNull > 0 && kwNull + 3 <= chunkData.length) {
        const keyword = chunkData.toString('latin1', 0, kwNull).trim().toLowerCase();
        if (keyword === 'chara' || keyword === 'ccv3') {
          const compFlag = chunkData[kwNull + 1];
          const compMethod = chunkData[kwNull + 2];
          let pos = kwNull + 3;
          const langNull = chunkData.indexOf(0, pos);
          if (langNull !== -1) {
            pos = langNull + 1;
            const transNull = chunkData.indexOf(0, pos);
            if (transNull !== -1) {
              pos = transNull + 1;
              const rawTextBuf = chunkData.subarray(pos);
              try {
                const textStr = compFlag === 1 && compMethod === 0
                  ? zlib.inflateSync(rawTextBuf, { maxOutputLength: 2 * 1024 * 1024 }).toString('utf8')
                  : rawTextBuf.toString('utf8');
                const parsed = decodeBase64Json(textStr);
                if (parsed) candidates[keyword] = parsed;
              } catch {}
            }
          }
        }
      }
    }

    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }

  const chosen = candidates.ccv3 || candidates.chara;
  if (!chosen) {
    throw new Error('No Character Card v2/v3 metadata ("chara" or "ccv3" chunk) found in PNG.');
  }
  return chosen;
}

/**
 * Creates a valid PNG buffer with embedded `tEXt` metadata before the `IEND` chunk.
 */
export function embedCharaJsonIntoPng(
  pngBuffer: Buffer,
  cardJson: Record<string, any>,
  keyword: 'chara' | 'ccv3' = 'chara'
): Buffer {
  if (!isValidPng(pngBuffer)) {
    throw new Error('Invalid PNG buffer.');
  }
  const b64 = Buffer.from(JSON.stringify(cardJson), 'utf8').toString('base64');
  const payload = Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(b64, 'latin1')]);
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const typeBuf = Buffer.from('tEXt', 'ascii');
  const crcVal = crc32(Buffer.concat([typeBuf, payload]));
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crcVal, 0);
  const newChunk = Buffer.concat([lenBuf, typeBuf, payload, crcBuf]);

  // Locate final IEND chunk to insert right before it
  let offset = 8;
  let iendOffset = -1;
  while (offset + 12 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString('ascii', offset + 4, offset + 8);
    if (type === 'IEND') {
      iendOffset = offset;
      break;
    }
    const next = offset + 12 + length;
    if (next <= offset || next > pngBuffer.length) break;
    offset = next;
  }

  if (iendOffset === -1) {
    return Buffer.concat([pngBuffer, newChunk]);
  }
  return Buffer.concat([pngBuffer.subarray(0, iendOffset), newChunk, pngBuffer.subarray(iendOffset)]);
}

/**
 * Generates a minimal valid 1x1 transparent PNG buffer (useful for cards or tests).
 */
export function createMinimalPngBuffer(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
}

export function getAvatarsDir(): string {
  return path.join(orchestrator.getUserProfilesDir(), 'avatars');
}

function sanitizeAvatarId(profileId: string): string {
  return String(profileId || 'character')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '_')
    .slice(0, 64);
}

export function saveProfileAvatar(profileId: string, pngBuffer: Buffer): string {
  if (!isValidPng(pngBuffer)) {
    throw new Error('Avatar buffer must be a valid PNG.');
  }
  const safeId = sanitizeAvatarId(profileId);
  const dir = getAvatarsDir();
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, `${safeId}.png`), pngBuffer);
  return `/v1/profiles/${encodeURIComponent(safeId)}/avatar`;
}

export function getProfileAvatarPath(profileId: string): string | null {
  const safeId = sanitizeAvatarId(profileId);
  const filePath = path.join(getAvatarsDir(), `${safeId}.png`);
  return fs.existsSync(filePath) ? filePath : null;
}

export function deleteProfileAvatar(profileId: string): void {
  const p = getProfileAvatarPath(profileId);
  if (p) {
    try {
      fs.unlinkSync(p);
    } catch (_) {}
  }
}
