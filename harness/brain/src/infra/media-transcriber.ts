// src/infra/media-transcriber.ts
// Zone B / Layer-1 Pure Media Helper: audio/video MIME helpers, multi-tier STT (local CLI, Gemini, OpenAI, Groq)
// and Gemini multimodal video analysis. Keeps voice tools decoupled from the standalone gateway app.

import fs from 'fs';
import path from 'path';
import { runLocalVoice } from './local-voice.js';
import { isTestEnvironment } from './paths.js';
import config from './config/index.js';
import logger from './log/index.js';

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

export function isVideoAttachment(att: { mimeType?: string; name?: string; isVideo?: boolean }): boolean {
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

export function isAudioAttachment(att: { mimeType?: string; name?: string; isAudio?: boolean }): boolean {
  if (att.isAudio) return true;
  const mime = String(att.mimeType || '').toLowerCase();
  if (mime.startsWith('audio/')) return true;
  return AUDIO_EXT_RE.test(String(att.name || ''));
}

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
  signal?: AbortSignal;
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

function buildFetchSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

async function transcribeViaGeminiAsync(
  filePath: string,
  mimeType: string,
  apiKey: string,
  options: { language: string; prompt?: string; timeoutMs: number; fetchFn: typeof fetch; signal?: AbortSignal }
): Promise<AudioTranscriptionResult> {
  if (options.signal?.aborted) {
    return { success: false, transcript: '', provider: 'aborted', error: 'Transcription aborted.' };
  }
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
    if (options.signal?.aborted) {
      return { success: false, transcript: '', provider: 'aborted', error: 'Transcription aborted.' };
    }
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
      signal: buildFetchSignal(options.timeoutMs, options.signal),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      lastError = `Gemini audio HTTP ${res.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`;
      if (res.status === 404 && i < candidates.length - 1) {
        logger.warn(`[MediaTranscriber] Gemini audio model '${model}' returned 404; retrying fallback '${candidates[i + 1]}'.`);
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
  options: { language: string; prompt?: string; timeoutMs: number; fetchFn: typeof fetch; signal?: AbortSignal }
): Promise<AudioTranscriptionResult> {
  if (options.signal?.aborted) {
    return { success: false, transcript: '', provider: 'aborted', error: 'Transcription aborted.' };
  }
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
    signal: buildFetchSignal(options.timeoutMs, options.signal),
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
  if (options.signal?.aborted) {
    return { success: false, transcript: '', provider: 'aborted', error: 'Transcription aborted.' };
  }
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
        : await runLocalVoice(bin, args, timeoutMs, options.signal);
      const transcript = String(res.stdout || '').trim();
      if (transcript) {
        return { success: true, transcript, provider: 'local-stt' };
      }
      errors.push('local-stt: Empty transcription result.');
    } catch (err: any) {
      const msg = err?.message || String(err);
      logger.warn(`[MediaTranscriber] Local STT failed for ${options.displayName || path.basename(filePath)}: ${msg}`);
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

  const geminiKey = resolveApiKey(options.geminiApiKey, 'keys.gemini', 'GEMINI_API_KEY');
  if (provider === 'gemini' && geminiKey) {
    try {
      const gemRes = await transcribeViaGeminiAsync(filePath, mimeType, geminiKey, {
        language: safeLang,
        prompt: options.prompt,
        timeoutMs,
        fetchFn,
        signal: options.signal,
      });
      if (gemRes.success || gemRes.provider === 'aborted') return gemRes;
      if (gemRes.error) errors.push(gemRes.error);
    } catch (err: any) {
      if (options.signal?.aborted) {
        return { success: false, transcript: '', provider: 'aborted', error: 'Transcription aborted.' };
      }
      const msg = err?.message || String(err);
      logger.warn(`[MediaTranscriber] Gemini audio STT failed: ${msg}`);
      errors.push(`gemini-audio: ${msg}`);
    }
  }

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
        { language: safeLang, prompt: options.prompt, timeoutMs, fetchFn, signal: options.signal }
      );
      if (oaiRes.success || oaiRes.provider === 'aborted') return oaiRes;
      if (oaiRes.error) errors.push(oaiRes.error);
    } catch (err: any) {
      if (options.signal?.aborted) {
        return { success: false, transcript: '', provider: 'aborted', error: 'Transcription aborted.' };
      }
      const msg = err?.message || String(err);
      logger.warn(`[MediaTranscriber] OpenAI Whisper STT failed: ${msg}`);
      errors.push(`openai-whisper: ${msg}`);
    }
  }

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
        { language: safeLang, prompt: options.prompt, timeoutMs, fetchFn, signal: options.signal }
      );
      if (groqRes.success || groqRes.provider === 'aborted') return groqRes;
      if (groqRes.error) errors.push(groqRes.error);
    } catch (err: any) {
      if (options.signal?.aborted) {
        return { success: false, transcript: '', provider: 'aborted', error: 'Transcription aborted.' };
      }
      const msg = err?.message || String(err);
      logger.warn(`[MediaTranscriber] Groq Whisper STT failed: ${msg}`);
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
  if (options.signal?.aborted) {
    return { success: false, summary: '', provider: 'aborted', error: 'Video analysis aborted.' };
  }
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
    signal: options.signal,
  });
  return {
    success: res.success,
    summary: res.transcript,
    provider: res.success ? 'gemini-video' : res.provider,
    ...(res.error ? { error: res.error } : {}),
  };
}
