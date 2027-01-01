// src/gateway/media-handler.ts
// Multi-Platform Gateway Attachment Extraction, Scratch Download & Voice Note / Audio STT Pipeline

import fs from 'fs';
import path from 'path';
import { PATHS,isTestEnvironment } from 'ryuis-brain/runtime';
import { config } from 'ryuis-brain/runtime';
import { logger } from 'ryuis-brain/runtime';
import type { GatewayPlatform } from './providers/types.js';

export interface GatewayAttachment {
  platform: GatewayPlatform;
  name: string;
  mimeType: string;
  url?: string;
  fileId?: string;
  sizeBytes?: number;
  localPath?: string;
  isAudio?: boolean;
  isVideo?: boolean;
  durationSeconds?: number;
  transcript?: string;
  transcriptionError?: string;
  mediaSummary?: string;
  mediaAnalysisError?: string;
}

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15MB
import {
  inferVideoMimeType,
  isVideoAttachment,
  inferAudioMimeType,
  isAudioAttachment,
  transcribeAudioFilePathAsync,
  analyzeVideoFilePathAsync,
  type AudioTranscriptionOptions,
  type AudioTranscriptionResult,
  type VideoAnalysisResult,
} from 'ryuis-brain/runtime';
export {
  inferVideoMimeType,
  isVideoAttachment,
  inferAudioMimeType,
  isAudioAttachment,
  setMediaSttRunnerForTest,
  setAudioFetchForTest,
  detectConfiguredCloudSttProvider,
  transcribeAudioFilePathAsync,
  analyzeVideoFilePathAsync,
  type MediaSttCommandRunner,
  type AudioTranscriptionResult,
  type AudioTranscriptionOptions,
  type VideoAnalysisResult,
} from 'ryuis-brain/runtime';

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
      const isVid = isVideoAttachment({ name, mimeType });
      results.push({ platform, name,
        mimeType,
        fileId: msg.document.file_id,
        sizeBytes: msg.document.file_size,
        isAudio: !isVid && isAudioAttachment({ name, mimeType }),
        isVideo: isVid,
      });
    }
    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      const largest = msg.photo[msg.photo.length - 1];
      results.push({ platform, name: `telegram-photo-${largest.file_unique_id || largest.file_id || Date.now()}.jpg`,
        mimeType: 'image/jpeg',
        fileId: largest.file_id,
        sizeBytes: largest.file_size,
      });
    }
    if (msg.voice) {
      results.push({ platform, name: `telegram-voice-${msg.voice.file_unique_id || msg.voice.file_id || Date.now()}.ogg`,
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
      results.push({ platform, name,
        mimeType,
        fileId: msg.audio.file_id,
        sizeBytes: msg.audio.file_size,
        durationSeconds: msg.audio.duration,
        isAudio: true,
      });
    }
    if (msg.video) {
      const mimeType = msg.video.mime_type || 'video/mp4';
      const name = msg.video.file_name || `telegram-video-${msg.video.file_unique_id || msg.video.file_id || Date.now()}.mp4`;
      results.push({ platform, name,
        mimeType,
        fileId: msg.video.file_id,
        sizeBytes: msg.video.file_size,
        durationSeconds: msg.video.duration,
        isVideo: true,
      });
    }
    if (msg.video_note) {
      results.push({ platform, name: `telegram-videonote-${msg.video_note.file_unique_id || msg.video_note.file_id || Date.now()}.mp4`,
        mimeType: 'video/mp4',
        fileId: msg.video_note.file_id,
        sizeBytes: msg.video_note.file_size,
        durationSeconds: msg.video_note.duration,
        isVideo: true,
      });
    }
  } else if (platform === 'slack') {
    if (Array.isArray(msg.files)) {
      for (const f of msg.files) {
        if (!f) continue;
        const name = f.name || f.title || `slack-file-${f.id || Date.now()}`;
        const mimeType = f.mimetype || 'application/octet-stream';
        const isVid = isVideoAttachment({ name, mimeType });
        results.push({ platform, name,
          mimeType,
          url: f.url_private_download || f.url_private,
          fileId: f.id,
          sizeBytes: f.size,
          isAudio: !isVid && isAudioAttachment({ name, mimeType }),
          isVideo: isVid,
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
        const isVid = !isDiscordVoiceFlag && isVideoAttachment({ name, mimeType });
        results.push({ platform, name,
          mimeType,
          url: a.url || a.proxy_url,
          fileId: a.id,
          sizeBytes: a.size,
          durationSeconds: typeof a.duration_secs === 'number' ? a.duration_secs : undefined,
          isAudio: isDiscordVoiceFlag || (!isVid && isAudioAttachment({ name, mimeType })),
          isVideo: isVid,
        });
      }
    }
  }

  return results;
}

function combineAbortSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

export function isInboundSttEnabledForPlatform(
  platform?: GatewayPlatform,
  override?: boolean
): boolean {
  if (override !== undefined) return Boolean(override);
  if (!platform) return true;
  return config.get(`voice.channels.${platform}.inboundStt`, true) !== false;
}

export async function downloadGatewayAttachment(
  att: GatewayAttachment,
  sessionId: string,
  authHeaders: Record<string, string> = {},
  options: { telegramBotToken?: string; signal?: AbortSignal } = {}
): Promise<GatewayAttachment> {
  if (options.signal?.aborted) return att;
  let downloadUrl = att.url;
  let resolvedName = att.name;
  if (!downloadUrl && att.platform === 'telegram' && att.fileId && options.telegramBotToken) {
    try {
      const getFileUrl = `https://api.telegram.org/bot${options.telegramBotToken}/getFile?file_id=${encodeURIComponent(att.fileId)}`;
      const metaRes = await fetch(getFileUrl, { signal: combineAbortSignal(8000, options.signal) });
      if (options.signal?.aborted) return att;
      if (metaRes.ok) {
        const metaJson: any = await metaRes.json();
        const filePath = metaJson?.result?.file_path;
        if (typeof filePath === 'string' && filePath.trim()) {
          const cleanFilePath = filePath.trim();
          downloadUrl = `https://api.telegram.org/file/bot${options.telegramBotToken}/${cleanFilePath}`;
          if (!path.extname(resolvedName) && path.extname(cleanFilePath)) {
            resolvedName = `${resolvedName}${path.extname(cleanFilePath)}`;
          }
        }
      }
    } catch (err: any) {
      if (options.signal?.aborted) return att;
      logger.warn(`[MediaHandler] Telegram getFile resolution failed for ${att.name}: ${err.message}`);
    }
  }

  if (options.signal?.aborted || !downloadUrl) return att;
  if (att.sizeBytes && att.sizeBytes > MAX_ATTACHMENT_BYTES) {
    logger.warn(`[MediaHandler] Attachment skipped (exceeds 15MB): ${att.name} (${att.sizeBytes} bytes)`);
    return att;
  }

  try {
    const res = await fetch(downloadUrl, {
      headers: authHeaders,
      signal: combineAbortSignal(15000, options.signal),
    });
    if (options.signal?.aborted) return att;
    if (!res.ok) {
      logger.warn(`[MediaHandler] Failed to download ${att.name}: HTTP ${res.status}`);
      return att;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (options.signal?.aborted) return att;
    if (buf.length > MAX_ATTACHMENT_BYTES) {
      logger.warn(`[MediaHandler] Downloaded buffer exceeds 15MB: ${att.name}`);
      return att;
    }

    const safeSession = String(sessionId || 'default').replace(/[^a-zA-Z0-9_.-]/g, '_');
    const safeName = path.basename(resolvedName || `file-${Date.now()}`).replace(/[^a-zA-Z0-9_.-]/g, '_');
    const dir = path.join(PATHS.scratch, 'gateway_media', safeSession);
    fs.mkdirSync(dir, { recursive: true });
    const destPath = path.join(dir, `${Date.now()}_${safeName}`);
    fs.writeFileSync(destPath, buf);

    return {
      ...att,
      name: resolvedName,
      sizeBytes: buf.length,
      localPath: destPath,
    };
  } catch (err: any) {
    if (options.signal?.aborted) return att;
    logger.warn(`[MediaHandler] Download error for ${att.name}: ${err.message}`);
    return att;
  }
}

/**
 * Transcribes a downloaded gateway audio/voice note attachment.
 */
export async function transcribeAudioAttachmentAsync(
  att: GatewayAttachment,
  options: AudioTranscriptionOptions = {}
): Promise<AudioTranscriptionResult> {
  if (!isAudioAttachment(att) || !att.localPath) {
    return { success: false, transcript: '', provider: 'skipped', error: 'Not a downloaded audio attachment.' };
  }
  return transcribeAudioFilePathAsync(att.localPath, {
    ...options,
    mimeType: att.mimeType,
    displayName: att.name,
  });
}

export async function transcribeAudioAttachmentsAsync(
  attachments: GatewayAttachment[],
  options: AudioTranscriptionOptions & { platform?: GatewayPlatform; inboundSttEnabled?: boolean } = {}
): Promise<{ attachments: GatewayAttachment[]; combinedTranscript: string }> {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return { attachments: [], combinedTranscript: '' };
  }

  const updated: GatewayAttachment[] = [];
  const transcripts: string[] = [];

  for (const att of attachments) {
    if (options.signal?.aborted) {
      updated.push(att);
      continue;
    }
    if (isAudioAttachment(att) && att.localPath) {
      const targetPlatform = options.platform || att.platform;
      if (!isInboundSttEnabledForPlatform(targetPlatform, options.inboundSttEnabled)) {
        logger.info(`[MediaHandler] Inbound STT disabled for ${targetPlatform}; skipping transcription for ${att.name}.`);
        updated.push({
          ...att,
          transcriptionError: `Inbound STT is disabled for ${targetPlatform} (voice.channels.${targetPlatform}.inboundStt=false).`,
        });
        continue;
      }
      const res = await transcribeAudioAttachmentAsync(att, options);
      if (res.success && res.transcript) {
        updated.push({ ...att, transcript: res.transcript });
        transcripts.push(res.transcript);
        continue;
      }
      updated.push({ ...att, transcriptionError: res.error || 'Audio transcription failed.' });
      continue;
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


export async function analyzeVideoAttachmentsAsync(
  attachments: GatewayAttachment[],
  options: AudioTranscriptionOptions = {}
): Promise<{ attachments: GatewayAttachment[]; combinedSummary: string }> {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return { attachments: [], combinedSummary: '' };
  }
  const updated: GatewayAttachment[] = [];
  const summaries: string[] = [];

  for (const att of attachments) {
    if (options.signal?.aborted) {
      updated.push(att);
      continue;
    }
    if (isVideoAttachment(att) && att.localPath) {
      const res = await analyzeVideoFilePathAsync(att.localPath, {
        ...options,
        mimeType: att.mimeType,
      });
      if (res.success && res.summary) {
        updated.push({ ...att, mediaSummary: res.summary });
        summaries.push(res.summary);
        continue;
      }
      updated.push({ ...att, mediaAnalysisError: res.error || 'Video analysis failed.' });
      continue;
    }
    updated.push(att);
  }

  return {
    attachments: updated,
    combinedSummary: summaries.join('\n').trim(),
  };
}

export function formatAttachmentPromptContext(attachments: GatewayAttachment[]): string {
  if (!attachments || attachments.length === 0) return '';
  const lines = attachments.map((a, idx) => {
    const loc = a.localPath ? `saved=${a.localPath}` : a.url ? `url=${a.url}` : `fileId=${a.fileId || 'unknown'}`;
    const dur = typeof a.durationSeconds === 'number' ? `, ${a.durationSeconds}s` : '';
    const transcriptNote = a.transcript
      ? `\n     transcript: "${a.transcript}"`
      : a.transcriptionError
        ? `\n     transcription_error: "${a.transcriptionError}"`
        : '';
    const videoNote = a.mediaSummary
      ? `\n     video_summary: "${a.mediaSummary}"`
      : a.mediaAnalysisError
        ? `\n     video_error: "${a.mediaAnalysisError}"`
        : '';
    return `  ${idx + 1}. ${a.name} (${a.mimeType}${a.sizeBytes ? `, ${a.sizeBytes}B` : ''}${dur}) [${loc}]${transcriptNote}${videoNote}`;
  });
  return `\n[Attached Files from User]\n${lines.join('\n')}`;
}
