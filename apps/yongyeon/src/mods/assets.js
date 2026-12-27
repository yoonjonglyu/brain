// apps/yongyeon/src/mods/assets.js
// [Zone B] Magic-byte MIME detector and strict isolated headers for /api/mods/assets/:sha256 (RFC v0.3 §5).

import { SHA256_RE } from './manifest.js';

export function isValidAssetDigest(sha256) {
  return typeof sha256 === 'string' && SHA256_RE.test(sha256);
}

/**
 * Detects a safe static MIME type strictly from magic bytes (never from filenames or HTML/SVG).
 */
export function detectSafeAssetMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return 'application/octet-stream';
  }
  // GLB / VRM (glTF binary v2)
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'glTF') {
    return 'model/gltf-binary';
  }
  // PNG
  if (buffer.length >= 8 && buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
    return 'image/png';
  }
  // JPEG
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  // OGG
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return 'audio/ogg';
  }
  // WAV
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return 'audio/wav';
  }
  // MP3 (ID3 or MPEG sync)
  if (
    (buffer.length >= 3 && buffer.subarray(0, 3).toString('ascii') === 'ID3') ||
    (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
  ) {
    return 'audio/mpeg';
  }
  // Check JSON (reject HTML/SVG/XML tags explicitly)
  const head = buffer.subarray(0, Math.min(buffer.length, 64)).toString('utf8').trimStart();
  if (head.startsWith('{') || head.startsWith('[')) {
    try {
      JSON.parse(buffer.toString('utf8'));
      return 'application/json; charset=utf-8';
    } catch {}
  }
  if (head.startsWith('<')) {
    return 'application/octet-stream';
  }
  return 'text/plain; charset=utf-8';
}

export function buildAssetResponseHeaders(mime, byteLength) {
  return {
    'Content-Type': mime,
    'Content-Length': String(byteLength),
    'Content-Security-Policy': "default-src 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'public, max-age=31536000, immutable',
  };
}
