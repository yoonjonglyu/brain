// src/gateway/media-handler.ts
// Multi-Platform Gateway Attachment Extraction, Scratch Download & Voice Note / Audio STT Pipeline

import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import PATHS, { isTestEnvironment } from '../infra/paths.js';
import config from '../infra/config/index.js';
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
  isVideo?: boolean;
  durationSeconds?: number;
  transcript?: string;
  transcriptionError?: string;
  mediaSummary?: string;
  mediaAnalysisError?: string;
}

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15MB
const MAX_INLINE_AUDIO_BYTES = 15 * 1024 * 1024; // 15MB (Gemini inlineData safe cap)
const AUDIO_EXT_RE = /\.(ogg|oga|opus|mp3|wav|m4a|aac|flac|webm)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|avi|m4v|3gp)$/i;

export function inferVideoMimeType(filePathOrName: string, fallbackMime?: string): string {
  const ext = path.extname(String(filePathOrName || '')).toLowerCase();
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.avi') return 'video/x-msvideo';
  if (ext === '.3gp') return 'video/3gpp';
  const raw = String(fallbackMime || '').trim().toLowerCase();
  if (raw.startsWith('video/')) return raw;
  return 'video/mp4';
}

export function isVideoAttachment(att: Pick<GatewayAttachment, 'mimeType' | 'name' | 'isVideo'>): boolean {
  if (att.isVideo) return true;
  const mime = String(att.mimeType || '').toLowerCase();
  if (mime.startsWith('video/')) return true;
  return VIDEO_EXT_RE.test(String(att.name || ''));
}

export function inferAudioMimeType(filePathOrName: string, fallbackMime?: string): string {
  const ext = path.extname(String(filePathOrName || '')).toLowerCase();
  if (ext === '.ogg' || ext === '.oga' || ext === '.opus') return 'audio/ogg';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
  if (ext === '.aac') return 'audio/aac';
  if (ext === '.flac') return 'audio/flac';
  if (ext === '.webm') return 'audio/webm';
  const raw = String(fallbackMime || '').trim().toLowerCase();
  if (raw.startsWith('audio/')) {
    if (raw === 'audio/opus' || raw === 'audio/x-opus+ogg') return 'audio/ogg';
    if (raw === 'audio/mp3') return 'audio/mpeg';
    if (raw === 'audio/x-m4a') return 'audio/mp4';
    return raw;
  }
  return 'audio/ogg';
}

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
      const isVid = isVideoAttachment({ name, mimeType });
      results.push({
        platform,
        name,
        mimeType,
        fileId: msg.document.file_id,
        sizeBytes: msg.document.file_size,
        isAudio: !isVid && isAudioAttachment({ name, mimeType }),
        isVideo: isVid,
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
    if (msg.video) {
      const mimeType = msg.video.mime_type || 'video/mp4';
      const name = msg.video.file_name || `telegram-video-${msg.video.file_unique_id || msg.video.file_id || Date.now()}.mp4`;
      results.push({
        platform,
        name,
        mimeType,
        fileId: msg.video.file_id,
        sizeBytes: msg.video.file_size,
        durationSeconds: msg.video.duration,
        isVideo: true,
      });
    }
    if (msg.video_note) {
      results.push({
        platform,
        name: `telegram-videonote-${msg.video_note.file_unique_id || msg.video_note.file_id || Date.now()}.mp4`,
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
        results.push({
          platform,
          name,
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
        results.push({
          platform,
          name,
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

export async function downloadGatewayAttachment(
  att: GatewayAttachment,
  sessionId: string,
  authHeaders: Record<string, string> = {},
  options: { telegramBotToken?: string } = {}
): Promise<GatewayAttachment> {
  let downloadUrl = att.url;
  let resolvedName = att.name;
  if (!downloadUrl && att.platform === 'telegram' && att.fileId && options.telegramBotToken) {
    try {
      const getFileUrl = `https://api.telegram.org/bot${options.telegramBotToken}/getFile?file_id=${encodeURIComponent(att.fileId)}`;
      const metaRes = await fetch(getFileUrl, { signal: AbortSignal.timeout(8000) });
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
      logger.warn(`[MediaHandler] Telegram getFile resolution failed for ${att.name}: ${err.message}`);
    }
  }

  if (!downloadUrl) return att;
  if (att.sizeBytes && att.sizeBytes > MAX_ATTACHMENT_BYTES) {
    logger.warn(`[MediaHandler] Attachment skipped (exceeds 15MB): ${att.name} (${att.sizeBytes} bytes)`);
    return att;
  }

  try {
    const res = await fetch(downloadUrl, { headers: authHeaders, signal: AbortSignal.timeout(15000) });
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
    logger.warn(`[MediaHandler] Download error for ${att.name}: ${err.message}`);
    return att;
  }
}

// ── Audio Attachment / Voice Note Multi-Tier STT Pipeline ────────────────────
export type MediaSttCommandRunner = (
  command: string,
  args: string[],
  options?: { timeout?: number }
) => Promise<{ stdout: string; stderr: string }>;

let customSttRunner: MediaSttCommandRunner | null = null;
let customAudioFetch: typeof fetch | null = null;

export function setMediaSttRunnerForTest(runner: MediaSttCommandRunner | null): void {
  customSttRunner = runner;
}

export function setAudioFetchForTest(fetchFn: typeof fetch | null): void {
  customAudioFetch = fetchFn;
}

export interface AudioTranscriptionResult {
  success: boolean;
  transcript: string;
  provider: string;
  error?: string;
}

export interface AudioTranscriptionOptions {
  language?: string;
  sttCmd?: string;
  timeoutMs?: number;
  prompt?: string;
  geminiApiKey?: string;
  openaiApiKey?: string;
  groqApiKey?: string;
  fetchFn?: typeof fetch;
  provider?: string;
}

function resolveApiKey(explicit: string | undefined, configKey: string, envVar: string): string {
  if (typeof explicit === 'string') return explicit.trim() === 'EMPTY' ? '' : explicit.trim();
  const cfgVal = config.get(configKey);
  if (typeof cfgVal === 'string' && cfgVal.trim() && cfgVal.trim() !== 'EMPTY') return cfgVal.trim();
  const envVal = process.env[envVar];
  if (typeof envVal === 'string' && envVal.trim() && envVal.trim() !== 'EMPTY') return envVal.trim();
  return '';
}

type SttProvider = 'local' | 'gemini' | 'openai' | 'groq' | 'disabled';

function resolveSttProvider(options: AudioTranscriptionOptions = {}): SttProvider {
  const requested = String(options.provider ?? process.env.BRAIN_STT_PROVIDER ?? config.get('media.sttProvider', 'auto')).trim().toLowerCase();
  if (requested === 'google') return 'gemini';
  if (requested !== 'auto' && requested !== '') {
    return ['local', 'gemini', 'openai', 'groq', 'disabled'].includes(requested) ? requested as SttProvider : 'disabled';
  }
  if ((options.sttCmd ?? process.env.BRAIN_STT_CMD ?? process.env.BRAIN_WHISPER_CMD ?? '').trim()) return 'local';
  const available: SttProvider[] = [];
  if (resolveApiKey(options.geminiApiKey, 'keys.gemini', 'GEMINI_API_KEY')) available.push('gemini');
  if (resolveApiKey(options.openaiApiKey, 'keys.openai', 'OPENAI_API_KEY')) available.push('openai');
  if (resolveApiKey(options.groqApiKey, 'keys.groq', 'GROQ_API_KEY')) available.push('groq');
  return available.length === 1 ? available[0] : 'disabled';
}

export function detectConfiguredCloudSttProvider(): string | null {
  const provider = resolveSttProvider();
  if (provider === 'gemini' && resolveApiKey(undefined, 'keys.gemini', 'GEMINI_API_KEY')) return 'gemini-audio';
  if (provider === 'openai' && resolveApiKey(undefined, 'keys.openai', 'OPENAI_API_KEY')) return 'openai-whisper';
  if (provider === 'groq' && resolveApiKey(undefined, 'keys.groq', 'GROQ_API_KEY')) return 'groq-whisper';
  return null;
}

async function transcribeViaGeminiAsync(
  filePath: string,
  mimeType: string,
  apiKey: string,
  options: { language: string; prompt?: string; timeoutMs: number; fetchFn: typeof fetch }
): Promise<AudioTranscriptionResult> {
  const buf = fs.readFileSync(filePath);
  if (buf.length === 0) {
    return { success: false, transcript: '', provider: 'gemini-audio', error: 'Audio file is empty.' };
  }
  if (buf.length > MAX_INLINE_AUDIO_BYTES) {
    return {
      success: false,
      transcript: '',
      provider: 'gemini-audio',
      error: `Audio file exceeds 15MB inline limit (${buf.length} bytes).`,
    };
  }

  const explicitModel = (process.env.BRAIN_AUDIO_MODEL || '').trim();
  const candidates = Array.from(
    new Set(
      [explicitModel, 'gemini-3.5-flash-lite', 'gemini-3.8-flash'].filter(Boolean)
    )
  );
  const instruction =
    options.prompt?.trim() ||
    `Transcribe the spoken audio accurately in its original language (hint: ${options.language}). If it is music or contains non-speech audio without clear speech, briefly describe what is heard and transcribe any lyrics. Return only the transcription/description without extra preamble.`;

  let lastError = 'Gemini audio request failed.';
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await options.fetchFn(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: instruction },
              {
                inlineData: {
                  mimeType,
                  data: buf.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
        },
      }),
      signal: AbortSignal.timeout(options.timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      lastError = `Gemini audio HTTP ${res.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`;
      if (res.status === 404 && i < candidates.length - 1) {
        logger.warn(`[MediaHandler] Gemini audio model '${model}' returned 404; retrying fallback '${candidates[i + 1]}'.`);
        continue;
      }
      return {
        success: false,
        transcript: '',
        provider: 'gemini-audio',
        error: lastError,
      };
    }

    const data: any = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts;
    const transcript = Array.isArray(parts)
      ? parts
          .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
          .join('\n')
          .trim()
      : '';
    if (!transcript) {
      return { success: false, transcript: '', provider: 'gemini-audio', error: 'Empty Gemini audio transcription.' };
    }
    return { success: true, transcript, provider: 'gemini-audio' };
  }

  return {
    success: false,
    transcript: '',
    provider: 'gemini-audio',
    error: lastError,
  };
}

async function transcribeViaWhisperApiAsync(
  filePath: string,
  mimeType: string,
  apiKey: string,
  endpointUrl: string,
  model: string,
  providerLabel: string,
  options: { language: string; prompt?: string; timeoutMs: number; fetchFn: typeof fetch }
): Promise<AudioTranscriptionResult> {
  const buf = fs.readFileSync(filePath);
  if (buf.length === 0) {
    return { success: false, transcript: '', provider: providerLabel, error: 'Audio file is empty.' };
  }

  const form = new FormData();
  const filename = path.basename(filePath) || 'audio.ogg';
  form.append('file', new Blob([new Uint8Array(buf)], { type: mimeType }), filename);
  form.append('model', model);
  const isoLang = options.language.split('-')[0]?.toLowerCase();
  if (isoLang && isoLang.length === 2) {
    form.append('language', isoLang);
  }
  if (options.prompt?.trim()) {
    form.append('prompt', options.prompt.trim().slice(0, 500));
  }

  const res = await options.fetchFn(endpointUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
    signal: AbortSignal.timeout(options.timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    return {
      success: false,
      transcript: '',
      provider: providerLabel,
      error: `${providerLabel} HTTP ${res.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`,
    };
  }

  const data: any = await res.json();
  const transcript = String(data?.text || '').trim();
  if (!transcript) {
    return { success: false, transcript: '', provider: providerLabel, error: `Empty ${providerLabel} transcription.` };
  }
  return { success: true, transcript, provider: providerLabel };
}

/**
 * Transcribes any local audio/voice/music file using:
 * 1) Explicit local STT CLI (`BRAIN_STT_CMD` or `BRAIN_WHISPER_CMD`)
 * 2) A single explicitly selected or uniquely configured cloud provider:
 *    Gemini multimodal audio, OpenAI Whisper, or Groq Whisper. No cross-provider fallback.
 */
export async function transcribeAudioFilePathAsync(
  filePath: string,
  options: AudioTranscriptionOptions & { mimeType?: string; displayName?: string } = {}
): Promise<AudioTranscriptionResult> {
  if (!filePath || !fs.existsSync(filePath)) {
    return { success: false, transcript: '', provider: 'skipped', error: `Audio file not found: ${filePath}` };
  }

  const safeLang = String(options.language || process.env.BRAIN_STT_LANG || 'ko-KR').replace(/[^a-zA-Z0-9-]/g, '') || 'ko-KR';
  const timeoutMs = Math.max(5000, Math.min(120_000, options.timeoutMs ?? 45_000));
  const rawCmd = (options.sttCmd ?? process.env.BRAIN_STT_CMD ?? process.env.BRAIN_WHISPER_CMD ?? '').trim();
  const fetchFn = options.fetchFn || customAudioFetch || fetch;
  const hasTestInjection = Boolean(customSttRunner || options.fetchFn || customAudioFetch);
  const errors: string[] = [];
  const provider = resolveSttProvider(options);

  // 1. Local STT CLI (when configured)
  if (provider === 'local' && rawCmd) {
    if (isTestEnvironment() && !customSttRunner) {
      return { success: false, transcript: '', provider: 'test-disabled', error: 'STT disabled in test mode without mock runner.' };
    }
    const parts = rawCmd.split(/\s+/).filter(Boolean);
    const bin = parts[0];
    const args = [...parts.slice(1), '--file', filePath, '--language', safeLang];
    try {
      const res = customSttRunner
        ? await customSttRunner(bin, args, { timeout: timeoutMs })
        : await execFileAsync(bin, args, {
            timeout: timeoutMs,
            windowsHide: true,
            maxBuffer: 2 * 1024 * 1024,
            env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
          });
      const transcript = String(res.stdout || '').trim();
      if (transcript) {
        return { success: true, transcript, provider: 'local-stt' };
      }
      errors.push('local-stt: Empty transcription result.');
    } catch (err: any) {
      const msg = err?.message || String(err);
      logger.warn(`[MediaHandler] Local STT failed for ${options.displayName || path.basename(filePath)}: ${msg}`);
      errors.push(`local-stt: ${msg}`);
    }
  }

  if (provider === 'local' || provider === 'disabled') {
    return { success: false, transcript: '', provider: provider === 'local' ? 'local-stt' : 'unconfigured', error: errors.join(' | ') || 'Selected STT provider is unavailable. No cloud fallback attempted.' };
  }

  if (isTestEnvironment() && !hasTestInjection) {
    return {
      success: false,
      transcript: '',
      provider: 'test-disabled',
      error: 'Cloud audio STT disabled in test mode without mock fetchFn.',
    };
  }

  const mimeType = inferAudioMimeType(filePath, options.mimeType);

  // 2. Gemini Multimodal Audio API (natively handles ogg/opus/mp3/wav/m4a/flac/aac/webm)
  const geminiKey = resolveApiKey(options.geminiApiKey, 'keys.gemini', 'GEMINI_API_KEY');
  if (provider === 'gemini' && geminiKey) {
    try {
      const gemRes = await transcribeViaGeminiAsync(filePath, mimeType, geminiKey, {
        language: safeLang,
        prompt: options.prompt,
        timeoutMs,
        fetchFn,
      });
      if (gemRes.success) return gemRes;
      if (gemRes.error) errors.push(gemRes.error);
    } catch (err: any) {
      const msg = err?.message || String(err);
      logger.warn(`[MediaHandler] Gemini audio STT failed: ${msg}`);
      errors.push(`gemini-audio: ${msg}`);
    }
  }

  // 3. OpenAI Whisper API
  const openaiKey = resolveApiKey(options.openaiApiKey, 'keys.openai', 'OPENAI_API_KEY');
  if (provider === 'openai' && openaiKey) {
    try {
      const oaiRes = await transcribeViaWhisperApiAsync(
        filePath,
        mimeType,
        openaiKey,
        'https://api.openai.com/v1/audio/transcriptions',
        (process.env.BRAIN_OPENAI_STT_MODEL || 'whisper-1').trim(),
        'openai-whisper',
        { language: safeLang, prompt: options.prompt, timeoutMs, fetchFn }
      );
      if (oaiRes.success) return oaiRes;
      if (oaiRes.error) errors.push(oaiRes.error);
    } catch (err: any) {
      const msg = err?.message || String(err);
      logger.warn(`[MediaHandler] OpenAI Whisper STT failed: ${msg}`);
      errors.push(`openai-whisper: ${msg}`);
    }
  }

  // 4. Groq Whisper API
  const groqKey = resolveApiKey(options.groqApiKey, 'keys.groq', 'GROQ_API_KEY');
  if (provider === 'groq' && groqKey) {
    try {
      const groqRes = await transcribeViaWhisperApiAsync(
        filePath,
        mimeType,
        groqKey,
        'https://api.groq.com/openai/v1/audio/transcriptions',
        (process.env.BRAIN_GROQ_STT_MODEL || 'whisper-large-v3-turbo').trim(),
        'groq-whisper',
        { language: safeLang, prompt: options.prompt, timeoutMs, fetchFn }
      );
      if (groqRes.success) return groqRes;
      if (groqRes.error) errors.push(groqRes.error);
    } catch (err: any) {
      const msg = err?.message || String(err);
      logger.warn(`[MediaHandler] Groq Whisper STT failed: ${msg}`);
      errors.push(`groq-whisper: ${msg}`);
    }
  }

  if (errors.length > 0) {
    return {
      success: false,
      transcript: '',
      provider: 'failed',
      error: errors.join(' | '),
    };
  }

  return {
    success: false,
    transcript: '',
    provider: 'unconfigured',
    error: 'Selected audio STT provider unavailable. Configure BRAIN_STT_PROVIDER and its credentials or local command.',
  };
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
  options: AudioTranscriptionOptions = {}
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

export interface VideoAnalysisResult {
  success: boolean;
  summary: string;
  provider: string;
  error?: string;
}

/**
 * Analyzes a local video file (.mp4, .webm, .mov, etc., <= 15MB) via Gemini multimodal inlineData,
 * returning both spoken transcript and visual scene summary.
 */
export async function analyzeVideoFilePathAsync(
  filePath: string,
  options: AudioTranscriptionOptions & { mimeType?: string } = {}
): Promise<VideoAnalysisResult> {
  if (!filePath || !fs.existsSync(filePath)) {
    return { success: false, summary: '', provider: 'skipped', error: `Video file not found: ${filePath}` };
  }
  const fetchFn = options.fetchFn || customAudioFetch || fetch;
  const hasTestInjection = Boolean(options.fetchFn || customAudioFetch);
  if (isTestEnvironment() && !hasTestInjection) {
    return { success: false, summary: '', provider: 'test-disabled', error: 'Video analysis disabled in test mode without mock fetchFn.' };
  }
  const videoProvider = String(options.provider ?? process.env.BRAIN_VIDEO_PROVIDER ?? config.get('media.videoProvider', 'auto')).trim().toLowerCase();
  if (!['auto', 'gemini', 'google', ''].includes(videoProvider)) {
    return { success: false, summary: '', provider: 'unavailable', error: 'Selected video provider does not have an implemented video-analysis adapter. No alternate provider was called.' };
  }
  const geminiKey = resolveApiKey(options.geminiApiKey, 'keys.gemini', 'GEMINI_API_KEY');
  if (!geminiKey) {
    return {
      success: false,
      summary: '',
      provider: 'unconfigured',
      error: 'GEMINI_API_KEY is required to analyze video files.',
    };
  }
  const safeLang = String(options.language || process.env.BRAIN_STT_LANG || 'ko-KR').replace(/[^a-zA-Z0-9-]/g, '') || 'ko-KR';
  const timeoutMs = Math.max(10_000, Math.min(120_000, options.timeoutMs ?? 60_000));
  const mimeType = inferVideoMimeType(filePath, options.mimeType);
  const instruction =
    options.prompt?.trim() ||
    `Analyze this video concisely in ${safeLang}: 1) Transcribe any spoken audio/dialogue accurately, and 2) Briefly describe the key visual content and actions shown.`;

  const res = await transcribeViaGeminiAsync(filePath, mimeType, geminiKey, {
    language: safeLang,
    prompt: instruction,
    timeoutMs,
    fetchFn,
  });
  return {
    success: res.success,
    summary: res.transcript,
    provider: res.success ? 'gemini-video' : res.provider,
    ...(res.error ? { error: res.error } : {}),
  };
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
