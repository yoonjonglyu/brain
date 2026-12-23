// src/gateway/media-handler.ts
// Multi-Platform Gateway Attachment Extraction & Scratch Download Pipeline

import fs from 'fs';
import path from 'path';
import PATHS from '../infra/paths.js';
import logger from '../infra/log/index.js';
import type { GatewayPlatform } from './providers/types.js';

export interface GatewayAttachment {
  platform: GatewayPlatform;
  name: string;
  mimeType: string;
  url?: string;
  fileId?: string;
  sizeBytes?: number;
  localPath?: string;
}

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15MB

export function extractAttachmentsFromMessage(
  platform: GatewayPlatform,
  msg: any
): GatewayAttachment[] {
  if (!msg || typeof msg !== 'object') return [];
  const results: GatewayAttachment[] = [];

  if (platform === 'telegram') {
    if (msg.document) {
      results.push({
        platform,
        name: msg.document.file_name || `telegram-doc-${msg.document.file_id || Date.now()}`,
        mimeType: msg.document.mime_type || 'application/octet-stream',
        fileId: msg.document.file_id,
        sizeBytes: msg.document.file_size,
      });
    }
    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      const largest = msg.photo[msg.photo.length - 1];
      results.push({
        platform,
        name: `telegram-photo-${largest.file_unique_id || largest.file_id || Date.now()}.jpg`,
        mimeType: 'image/jpeg',
        fileId: largest.file_id,
        sizeBytes: largest.file_size,
      });
    }
  } else if (platform === 'slack') {
    if (Array.isArray(msg.files)) {
      for (const f of msg.files) {
        if (!f) continue;
        results.push({
          platform,
          name: f.name || f.title || `slack-file-${f.id || Date.now()}`,
          mimeType: f.mimetype || 'application/octet-stream',
          url: f.url_private_download || f.url_private,
          fileId: f.id,
          sizeBytes: f.size,
        });
      }
    }
  } else if (platform === 'discord') {
    if (Array.isArray(msg.attachments)) {
      for (const a of msg.attachments) {
        if (!a) continue;
        results.push({
          platform,
          name: a.filename || `discord-attachment-${a.id || Date.now()}`,
          mimeType: a.content_type || 'application/octet-stream',
          url: a.url || a.proxy_url,
          fileId: a.id,
          sizeBytes: a.size,
        });
      }
    }
  }

  return results;
}

export async function downloadGatewayAttachment(
  att: GatewayAttachment,
  sessionId: string,
  authHeaders: Record<string, string> = {},
  options: { telegramBotToken?: string } = {}
): Promise<GatewayAttachment> {
  let downloadUrl = att.url;
  if (!downloadUrl && att.platform === 'telegram' && att.fileId && options.telegramBotToken) {
    try {
      const getFileUrl = `https://api.telegram.org/bot${options.telegramBotToken}/getFile?file_id=${encodeURIComponent(att.fileId)}`;
      const metaRes = await fetch(getFileUrl, { signal: AbortSignal.timeout(8000) });
      if (metaRes.ok) {
        const metaJson: any = await metaRes.json();
        const filePath = metaJson?.result?.file_path;
        if (typeof filePath === 'string' && filePath.trim()) {
          downloadUrl = `https://api.telegram.org/file/bot${options.telegramBotToken}/${filePath.trim()}`;
        }
      }
    } catch (err: any) {
      logger.warn(`[MediaHandler] Telegram getFile resolution failed for ${att.name}: ${err.message}`);
    }
  }

  if (!downloadUrl) return att;
  if (att.sizeBytes && att.sizeBytes > MAX_ATTACHMENT_BYTES) {
    logger.warn(`[MediaHandler] Attachment skipped (exceeds 15MB): ${att.name} (${att.sizeBytes} bytes)`);
    return att;
  }

  try {
    const res = await fetch(downloadUrl, { headers: authHeaders, signal: AbortSignal.timeout(12000) });
    if (!res.ok) {
      logger.warn(`[MediaHandler] Failed to download ${att.name}: HTTP ${res.status}`);
      return att;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_ATTACHMENT_BYTES) {
      logger.warn(`[MediaHandler] Downloaded buffer exceeds 15MB: ${att.name}`);
      return att;
    }

    const safeSession = String(sessionId || 'default').replace(/[^a-zA-Z0-9_.-]/g, '_');
    const safeName = path.basename(att.name || `file-${Date.now()}`).replace(/[^a-zA-Z0-9_.-]/g, '_');
    const dir = path.join(PATHS.scratch, 'gateway_media', safeSession);
    fs.mkdirSync(dir, { recursive: true });
    const destPath = path.join(dir, `${Date.now()}_${safeName}`);
    fs.writeFileSync(destPath, buf);

    return {
      ...att,
      sizeBytes: buf.length,
      localPath: destPath,
    };
  } catch (err: any) {
    logger.warn(`[MediaHandler] Download error for ${att.name}: ${err.message}`);
    return att;
  }
}

const VISION_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export function extractVisionImagesFromAttachments(
  attachments: GatewayAttachment[],
  maxImages: number = 2,
  maxBytes: number = 4 * 1024 * 1024
): Array<{ mimeType: string; base64: string; label: string }> {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const images: Array<{ mimeType: string; base64: string; label: string }> = [];
  for (const att of attachments) {
    if (images.length >= maxImages) break;
    const mime = String(att.mimeType || '').toLowerCase();
    if (!VISION_IMAGE_MIMES.has(mime) || !att.localPath) continue;
    try {
      const stat = fs.statSync(att.localPath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) continue;
      const base64 = fs.readFileSync(att.localPath).toString('base64');
      images.push({ mimeType: mime, base64, label: att.name || 'attachment' });
    } catch {}
  }
  return images;
}

export function formatAttachmentPromptContext(attachments: GatewayAttachment[]): string {
  if (!attachments || attachments.length === 0) return '';
  const lines = attachments.map((a, idx) => {
    const loc = a.localPath ? `saved=${a.localPath}` : a.url ? `url=${a.url}` : `fileId=${a.fileId || 'unknown'}`;
    return `  ${idx + 1}. ${a.name} (${a.mimeType}${a.sizeBytes ? `, ${a.sizeBytes}B` : ''}) [${loc}]`;
  });
  return `\n[Attached Files from User]\n${lines.join('\n')}`;
}
