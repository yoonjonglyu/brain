// apps/yongyeon/src/domains/play/social/photo-gallery.js
// Persistent Photo Booth Gallery with strict PNG/JPEG/WebP magic-byte guards and SQLite metadata.
// Architectural invariant: MUST NOT import domains/work, peers, company, or kernel/rules.js.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizePublicText } from '../../../kernel/rules/helpers.js';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const VALID_FILTERS = new Set(['clean', 'ink', 'dreamy', 'film', 'neon', 'aurora']);
const VALID_ZONES = new Set(['pond', 'nest', 'archive', 'craft', 'observatory', 'courtyard']);
const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/i;

export function detectSafePhotoFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
    return { mimeType: 'image/png', ext: 'png' };
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }
  // WebP: RIFF....WEBP
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mimeType: 'image/webp', ext: 'webp' };
  }
  return null;
}

export function createPhotoGalleryService({
  db,
  dbPath = ':memory:',
  progression = null,
  eventBus = null,
} = {}) {
  if (!db) throw new Error('createPhotoGalleryService requires a SQLite db instance');

  const isMemory = !dbPath || dbPath === ':memory:';
  const galleryDir = isMemory ? null : path.join(path.dirname(path.resolve(dbPath)), 'gallery');
  const memBlobs = new Map();

  const rowToPhoto = (row) => ({
    id: row.id,
    caption: row.caption,
    filter: row.filter,
    zoneId: row.zone_id,
    mimeType: row.mime_type,
    ext: row.ext,
    sizeBytes: Number(row.size_bytes || 0),
    sha256: row.sha256,
    createdAt: row.created_at,
    imageUrl: `/api/play/photos/${encodeURIComponent(row.id)}/image`,
  });

  const savePhoto = ({
    dataUrl = null,
    buffer = null,
    caption = '',
    filter = 'clean',
    zoneId = 'pond',
  } = {}) => {
    let rawBuf = null;
    if (Buffer.isBuffer(buffer)) {
      rawBuf = buffer;
    } else if (typeof dataUrl === 'string' && dataUrl.trim()) {
      const m = dataUrl.trim().match(DATA_URL_RE);
      if (!m) {
        return {
          ok: false,
          statusCode: 400,
          code: 'INVALID_IMAGE',
          error: 'Only base64 PNG, JPEG, or WebP data URLs are allowed',
        };
      }
      rawBuf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    } else {
      return { ok: false, statusCode: 400, code: 'INVALID_IMAGE', error: 'dataUrl or buffer is required' };
    }

    if (rawBuf.length === 0 || rawBuf.length > MAX_PHOTO_BYTES) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_IMAGE',
        error: `Image size must be between 1 and ${MAX_PHOTO_BYTES} bytes`,
      };
    }

    const fmt = detectSafePhotoFormat(rawBuf);
    if (!fmt) {
      return {
        ok: false,
        statusCode: 400,
        code: 'INVALID_IMAGE',
        error: 'Unsupported or corrupted image signature (expected PNG/JPEG/WebP)',
      };
    }

    const id = `photo_${crypto.randomUUID().slice(0, 10)}`;
    const safeCaption = sanitizePublicText(String(caption || '').trim() || 'Photo Booth Snapshot', 120);
    const safeFilter = VALID_FILTERS.has(String(filter || '').trim()) ? String(filter).trim() : 'clean';
    const safeZone = VALID_ZONES.has(String(zoneId || '').trim()) ? String(zoneId).trim() : 'pond';
    const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
    const createdAt = new Date().toISOString();

    if (isMemory) {
      memBlobs.set(id, Buffer.from(rawBuf));
    } else {
      fs.mkdirSync(galleryDir, { recursive: true });
      const target = path.join(galleryDir, `${id}.${fmt.ext}`);
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, rawBuf);
      fs.renameSync(tmp, target);
    }

    db.prepare(`
      INSERT INTO play_photo_gallery (id, caption, filter, zone_id, mime_type, ext, size_bytes, sha256, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, safeCaption, safeFilter, safeZone, fmt.mimeType, fmt.ext, rawBuf.length, sha256, createdAt);

    if (progression?.creditReward) {
      progression.creditReward({
        sourceRef: 'photo:first_snap',
        sourceKind: 'photo_gallery',
        jadeDelta: 10,
        codexEntry: {
          entryId: 'milestone:photo_gallery',
          category: 'milestone',
          title: { ko: '포토부스 갤러리 첫 기록', en: 'First Photo Gallery Memory' },
          rarity: 'common',
        },
        detail: { photoId: id },
      });
    }

    const photo = rowToPhoto({
      id,
      caption: safeCaption,
      filter: safeFilter,
      zone_id: safeZone,
      mime_type: fmt.mimeType,
      ext: fmt.ext,
      size_bytes: rawBuf.length,
      sha256,
      created_at: createdAt,
    });

    eventBus?.publish?.('play.photo.saved', {
      photoId: photo.id,
      filter: photo.filter,
      zoneId: photo.zoneId,
    });

    return { ok: true, photo };
  };

  const listPhotos = ({ limit = 30 } = {}) => {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const rows = db.prepare('SELECT * FROM play_photo_gallery ORDER BY created_at DESC LIMIT ?').all(safeLimit);
    return rows.map(rowToPhoto);
  };

  const getPhotoBinary = (id) => {
    const safeId = String(id || '').trim();
    if (!/^photo_[a-f0-9-]{6,24}$/i.test(safeId)) return null;
    const row = db.prepare('SELECT * FROM play_photo_gallery WHERE id = ?').get(safeId);
    if (!row) return null;
    let buf = null;
    if (isMemory) {
      buf = memBlobs.get(safeId) || null;
    } else {
      const target = path.join(galleryDir, `${row.id}.${row.ext}`);
      if (!fs.existsSync(target)) return null;
      buf = fs.readFileSync(target);
    }
    if (!buf) return null;
    return { buffer: buf, mimeType: row.mime_type, photo: rowToPhoto(row) };
  };

  const deletePhoto = (id) => {
    const safeId = String(id || '').trim();
    const row = db.prepare('SELECT * FROM play_photo_gallery WHERE id = ?').get(safeId);
    if (!row) {
      return { ok: false, statusCode: 404, code: 'PHOTO_NOT_FOUND', error: `Photo '${safeId}' not found` };
    }
    db.prepare('DELETE FROM play_photo_gallery WHERE id = ?').run(safeId);
    if (isMemory) {
      memBlobs.delete(safeId);
    } else {
      const target = path.join(galleryDir, `${row.id}.${row.ext}`);
      if (fs.existsSync(target)) {
        try { fs.unlinkSync(target); } catch {}
      }
    }
    return { ok: true, id: safeId };
  };

  return {
    savePhoto,
    listPhotos,
    getPhotoBinary,
    deletePhoto,
  };
}
