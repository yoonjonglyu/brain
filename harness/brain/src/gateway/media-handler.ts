// src/gateway/media-handler.ts
// Multi-Platform Gateway Attachment Extraction, Scratch Download & Voice Note STT Pipeline

import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import PATHS, { isTestEnvironment } from '../infra/paths.js';
import logger from '../infra/log/index.js';
import type { GatewayPlatform } from './providers/types.js';

const execFileAsync = promisify(execFile);

export interface GatewayAttachment {
  platform: GatewayPlatform;
  name: string;
  mimeType: string;
  url?: string;
  fileId?: string;
  sizeBytes?: number;
  localPath?: string;
  isAudio?: boolean;
  durationSeconds?: number;
  transcript?: string;
}

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15MB
const AUDIO_EXT_RE = /\.(ogg|oga|opus|mp3|wav|m4a|aac|flac|webm)$/i;

export function isAudioAttachment(att: Pick<GatewayAttachment, 'mimeType' | 'name' | 'isAudio'>): boolean {
  if (att.isAudio) return true;
  const mime = String(att.mimeType || '').toLowerCase();
  if (mime.startsWith('audio/')) return true;
  return AUDIO_EXT_RE.test(String(att.name || ''));
}

export function extractAttachmentsFromMessage(
  platform: GatewayPlatform,
  msg: any
): GatewayAttachment[] {
  if (!msg || typeof msg !== 'object') return [];
  const results: GatewayAttachment[] = [];

  if (platform === 'telegram') {
    if (msg.document) {
      const name = msg.document.file_name || `telegram-doc-${msg.document.file_id || Date.now()}`;
      const mimeType = msg.document.mime_type || 'application/octet-stream';
      results.push({
        platform,
        name,
        mimeType,
        fileId: msg.document.file_id,
        sizeBytes: msg.document.file_size,
        isAudio: isAudioAttachment({ name, mimeType }),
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
    if (msg.voice) {
      results.push({
        platform,
        name: `telegram-voice-${msg.voice.file_unique_id || msg.voice.file_id || Date.now()}.ogg`,
        mimeType: msg.voice.mime_type || 'audio/ogg',
        fileId: msg.voice.file_id,
        sizeBytes: msg.voice.file_size,
        durationSeconds: msg.voice.duration,
        isAudio: true,
      });
    }
    if (msg.audio) {
      const mimeType = msg.audio.mime_type || 'audio/mpeg';
      const name = msg.audio.file_name || `telegram-audio-${msg.audio.file_unique_id || msg.audio.file_id || Date.now()}.mp3`;
      results.push({
        platform,
        name,
        mimeType,
        fileId: msg.audio.file_id,
        sizeBytes: msg.audio.file_size,
        durationSeconds: msg.audio.duration,
        isAudio: true,
      });
    }
  } else if (platform === 'slack') {
    if (Array.isArray(msg.files)) {
      for (const f of msg.files) {
        if (!f) continue;
        const name = f.name || f.title || `slack-file-${f.id || Date.now()}`;
        const mimeType = f.mimetype || 'application/octet-stream';
        results.push({
          platform,
          name,
          mimeType,
          url: f.url_private_download || f.url_private,
          fileId: f.id,
          sizeBytes: f.size,
          isAudio: isAudioAttachment({ name, mimeType }),
        });
      }
    }
  } else if (platform === 'discord') {
    const isDiscordVoiceFlag = typeof msg.flags === 'number' && (msg.flags & (1 << 13)) !== 0;
    if (Array.isArray(msg.attachments)) {
      for (const a of msg.attachments) {
        if (!a) continue;
        const name = a.filename || `discord-attachment-${a.id || Date.now()}`;
        const mimeType = a.content_type || (isDiscordVoiceFlag ? 'audio/ogg' : 'application/octet-stream');
        results.push({
          platform,
          name,
          mimeType,
          url: a.url || a.proxy_url,
          fileId: a.id,
          sizeBytes: a.size,
          durationSeconds: typeof a.duration_secs === 'number' ? a.duration_secs : undefined,
          isAudio: isDiscordVoiceFlag || isAudioAttachment({ name, mimeType }),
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

// ── Audio Attachment / Voice Note Local STT Pipeline ─────────────────────────
export type MediaSttCommandRunner = (
  command: string,
  args: string[],
  options?: { timeout?: number }
) => Promise<{ stdout: string; stderr: string }>;

let customSttRunner: MediaSttCommandRunner | null = null;

export function setMediaSttRunnerForTest(runner: MediaSttCommandRunner | null): void {
  customSttRunner = runner;
}

export interface AudioTranscriptionResult {
  success: boolean;
  transcript: string;
  provider: string;
  error?: string;
}

/**
 * Transcribes a downloaded audio/voice note file using configured local STT CLI
 * (`BRAIN_STT_CMD` or `BRAIN_WHISPER_CMD`). Returns gracefully if unconfigured.
 */
export async function transcribeAudioAttachmentAsync(
  att: GatewayAttachment,
  options: { language?: string; sttCmd?: string; timeoutMs?: number } = {}
): Promise<AudioTranscriptionResult> {
  if (!isAudioAttachment(att) || !att.localPath) {
    return { success: false, transcript: '', provider: 'skipped', error: 'Not a downloaded audio attachment.' };
  }

  const rawCmd = (options.sttCmd ?? process.env.BRAIN_STT_CMD ?? process.env.BRAIN_WHISPER_CMD ?? '').trim();
  if (!rawCmd) {
    return {
      success: false,
      transcript: '',
      provider: 'unconfigured',
      error: 'Set BRAIN_STT_CMD or BRAIN_WHISPER_CMD to enable voice note transcription.',
    };
  }

  if (isTestEnvironment() && !customSttRunner) {
    return { success: false, transcript: '', provider: 'test-disabled', error: 'STT disabled in test mode without mock runner.' };
  }

  const safeLang = String(options.language || process.env.BRAIN_STT_LANG || 'ko-KR').replace(/[^a-zA-Z0-9-]/g, '') || 'ko-KR';
  const parts = rawCmd.split(/\s+/).filter(Boolean);
  const bin = parts[0];
  const args = [...parts.slice(1), '--file', att.localPath, '--language', safeLang];
  const timeoutMs = Math.max(5000, Math.min(120_000, options.timeoutMs ?? 45_000));

  try {
    const res = customSttRunner
      ? await customSttRunner(bin, args, { timeout: timeoutMs })
      : await execFileAsync(bin, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
    const transcript = String(res.stdout || '').trim();
    if (!transcript) {
      return { success: false, transcript: '', provider: 'local-stt', error: 'Empty transcription result.' };
    }
    return { success: true, transcript, provider: 'local-stt' };
  } catch (err: any) {
    logger.warn(`[MediaHandler] Audio transcription failed for ${att.name}: ${err?.message || err}`);
    return { success: false, transcript: '', provider: 'local-stt', error: err?.message || String(err) };
  }
}

export async function transcribeAudioAttachmentsAsync(
  attachments: GatewayAttachment[],
  options: { language?: string; sttCmd?: string; timeoutMs?: number } = {}
): Promise<{ attachments: GatewayAttachment[]; combinedTranscript: string }> {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return { attachments: [], combinedTranscript: '' };
  }

  const updated: GatewayAttachment[] = [];
  const transcripts: string[] = [];

  for (const att of attachments) {
    if (isAudioAttachment(att) && att.localPath) {
      const res = await transcribeAudioAttachmentAsync(att, options);
      if (res.success && res.transcript) {
        updated.push({ ...att, transcript: res.transcript });
        transcripts.push(res.transcript);
        continue;
      }
    }
    updated.push(att);
  }

  return {
    attachments: updated,
    combinedTranscript: transcripts.join('\n').trim(),
  };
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
    const dur = typeof a.durationSeconds === 'number' ? `, ${a.durationSeconds}s` : '';
    const transcriptNote = a.transcript ? `\n     transcript: "${a.transcript}"` : '';
    return `  ${idx + 1}. ${a.name} (${a.mimeType}${a.sizeBytes ? `, ${a.sizeBytes}B` : ''}${dur}) [${loc}]${transcriptNote}`;
  });
  return `\n[Attached Files from User]\n${lines.join('\n')}`;
}
