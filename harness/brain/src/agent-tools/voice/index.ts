// src/agent-tools/voice/index.ts
// Phase 1 Local Voice I/O (TTS/STT) + Session Barge-In / Kill-Switch Registry

import { runLocalVoice } from '../../infra/local-voice.js';
import {
  getActiveAbortSignal,
  getLiveKillSwitchHooks,
  registerKillSwitchTrigger,
  registerLiveKillSwitchHook,
  runWithActiveAbortSignal,
} from '../../infra/abort-context.js';
import os from 'os';
import fs from 'fs';
import path from 'path';
import pathGuard from '../../guards/path-guard.js';
import config from '../../infra/config/index.js';
import logger from '../../infra/log/index.js';
import { isTestEnvironment } from '../../infra/paths.js';
import {
  analyzeVideoFilePathAsync,
  detectConfiguredCloudSttProvider,
  transcribeAudioFilePathAsync,
} from '../../infra/media-transcriber.js';
import { projectVoiceCapability } from '../../core/self-awareness/index.js';
import type { SelfCapabilitySnapshot } from '../../kernel/contracts/self-awareness.js';
import {
  ensureEdgeTtsInstalledAsync,
  probeEdgeTtsAsync,
  type EdgeTtsEnsureResult,
  type EdgeTtsProbeResult,
} from './edge-tts-installer.js';

export {
  ensureEdgeTtsInstalledAsync,
  getActiveAbortSignal,
  probeEdgeTtsAsync,
  registerLiveKillSwitchHook,
  runWithActiveAbortSignal,
  type EdgeTtsEnsureResult,
  type EdgeTtsProbeResult,
};

export type VoiceCommandRunner = (
  command: string,
  args: string[],
  options?: { timeout?: number }
) => Promise<{ stdout: string; stderr: string }>;

let customCommandRunner: VoiceCommandRunner | null = null;

export function setVoiceCommandRunnerForTest(runner: VoiceCommandRunner | null): void {
  customCommandRunner = runner;
}

async function runVoiceCommand(
  command: string,
  args: string[],
  timeoutMs: number = 15_000,
  signal = getActiveAbortSignal()
): Promise<{ stdout: string; stderr: string }> {
  if (customCommandRunner) {
    return customCommandRunner(command, args, { timeout: timeoutMs });
  }
  return runLocalVoice(command, args, timeoutMs, signal);
}

// ── Shared Session Abort / Kill-Switch Registry ──────────────────────────────
export interface KillSwitchRecord {
  triggeredAt: string;
  reason: string;
  abortedSessions: string[];
}

const activeSessionControllers = new Map<string, AbortController>();
const sessionChildrenMap = new Map<string, Set<string>>();
let lastKillSwitch: KillSwitchRecord | null = null;

export function registerSessionAbortController(
  sessionId: string,
  controller: AbortController,
  parentSessionIds: string[] = []
): void {
  if (!sessionId) return;
  activeSessionControllers.set(sessionId, controller);
  for (const parentId of parentSessionIds) {
    if (!parentId || parentId === sessionId) continue;
    let children = sessionChildrenMap.get(parentId);
    if (!children) {
      children = new Set<string>();
      sessionChildrenMap.set(parentId, children);
    }
    children.add(sessionId);
    const parentCtrl = activeSessionControllers.get(parentId);
    if (parentCtrl?.signal.aborted && !controller.signal.aborted) {
      controller.abort(parentCtrl.signal.reason || new Error(`Parent session aborted: ${parentId}`));
    }
  }
}

export function unregisterSessionAbortController(sessionId: string, controller?: AbortController): void {
  if (!sessionId) return;
  if (!controller || activeSessionControllers.get(sessionId) === controller) {
    activeSessionControllers.delete(sessionId);
    sessionChildrenMap.delete(sessionId);
    for (const children of sessionChildrenMap.values()) {
      children.delete(sessionId);
    }
  }
}

export function abortActiveSession(sessionId?: string, reason: string = 'barge-in'): string[] {
  const aborted: string[] = [];
  if (sessionId) {
    const queue = [sessionId];
    const visited = new Set<string>();
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      const ctrl = activeSessionControllers.get(current);
      if (ctrl && !ctrl.signal.aborted) {
        ctrl.abort(new Error(`Session aborted: ${reason}`));
        aborted.push(current);
      }
      const children = sessionChildrenMap.get(current);
      if (children) {
        for (const childId of children) {
          if (!visited.has(childId)) queue.push(childId);
        }
      }
    }
    return aborted;
  }

  for (const [sid, ctrl] of activeSessionControllers.entries()) {
    if (!ctrl.signal.aborted) {
      ctrl.abort(new Error(`Kill-switch triggered: ${reason}`));
      aborted.push(sid);
    }
  }
  return aborted;
}

function sanitizeSpokenText(raw: string): string {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*_`#~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

/**
 * Speak a short confirmation or response using local OS TTS (no cloud audio API required).
 */
export async function speakAsync(
  text: string,
  rate?: number,
  language?: string
): Promise<{ success: boolean; provider: string; spokenChars: number; skipped?: boolean; error?: string }> {
  const clean = sanitizeSpokenText(text);
  if (!clean) {
    return { success: false, provider: 'none', spokenChars: 0, error: 'Empty text provided.' };
  }

  if (config.get('voice.channels.desktop.allowLocalSpeak', true) === false) {
    return { success: false, provider: 'disabled', spokenChars: 0, error: 'Desktop local speaker output is disabled by voice.channels.desktop.allowLocalSpeak.' };
  }

  const configuredRate = Number(config.get('voice.tts.rate', 0));
  const effectiveRate = rate !== undefined ? Number(rate) : (Number.isFinite(configuredRate) ? configuredRate : 0);
  const clampedRate = Math.max(-5, Math.min(5, Math.round(effectiveRate || 0)));
  const effectiveLang = language || String(config.get('voice.language', '') || '').trim() || undefined;
  const platform = os.platform();

  // Avoid playing audio on CI/test runs unless a mock runner is explicitly injected
  if (isTestEnvironment() && !customCommandRunner) {
    return { success: true, provider: `mock-${platform}`, spokenChars: clean.length, skipped: true };
  }

  try {
    if (platform === 'win32') {
      const safeText = clean.replace(/'/g, "''");
      const langHint = effectiveLang ? String(effectiveLang).replace(/[^a-zA-Z0-9-]/g, '') : '';
      const psScript = [
        'Add-Type -AssemblyName System.Speech;',
        '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
        `$s.Rate = ${clampedRate};`,
        langHint
          ? `$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like '${langHint}*' } | Select-Object -First 1; if ($v) { $s.SelectVoice($v.VoiceInfo.Name) };`
          : '',
        `$s.Speak('${safeText}');`,
        '$s.Dispose();',
      ].filter(Boolean).join(' ');

      await runVoiceCommand(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(psScript)],
        30_000
      );
      return { success: true, provider: 'windows-sapi', spokenChars: clean.length };
    }

    if (platform === 'darwin') {
      const wpm = Math.max(120, Math.min(280, 180 + clampedRate * 15));
      await runVoiceCommand('say', ['-r', String(wpm), clean], 30_000);
      return { success: true, provider: 'macos-say', spokenChars: clean.length };
    }

    await runVoiceCommand('espeak', [clean], 30_000);
    return { success: true, provider: 'linux-espeak', spokenChars: clean.length };
  } catch (err: any) {
    logger.warn(`[VoiceTool] speakAsync failed: ${err?.message || err}`);
    return {
      success: false,
      provider: platform === 'win32' ? 'windows-sapi' : platform,
      spokenChars: 0,
      error: err?.message || String(err),
    };
  }
}

function wrapPcm16ToWav(pcm: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const byteRate = sampleRate * channels * 2;
  const blockAlign = channels * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export interface SynthesizeAudioResult {
  success: boolean;
  provider: string;
  mimeType?: string;
  filename?: string;
  buffer?: Buffer;
  spokenChars: number;
  error?: string;
  fallbackUsed?: boolean;
  fallbackFrom?: string;
  originalError?: string;
}

async function synthesizeOsLocalAsync(
  clean: string,
  effectiveLang: string,
  clampedRate: number,
  tmpBase: string,
  signal?: AbortSignal
): Promise<SynthesizeAudioResult> {
  if (isTestEnvironment() && !customCommandRunner) {
    return {
      success: true,
      provider: `mock-${os.platform()}`,
      mimeType: 'audio/wav',
      filename: 'reply.wav',
      buffer: wrapPcm16ToWav(Buffer.alloc(32)),
      spokenChars: clean.length,
    };
  }
  const platform = os.platform();
  const outPath = `${tmpBase}-local.wav`;
  try {
    if (platform === 'win32') {
      const safeText = clean.replace(/'/g, "''");
      const safeOut = outPath.replace(/'/g, "''");
      const langHint = effectiveLang.replace(/[^a-zA-Z0-9-]/g, '');
      const psScript = [
        'Add-Type -AssemblyName System.Speech;',
        '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
        `$s.Rate = ${clampedRate};`,
        langHint
          ? `$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like '${langHint}*' } | Select-Object -First 1; if ($v) { $s.SelectVoice($v.VoiceInfo.Name) };`
          : '',
        `$s.SetOutputToWaveFile('${safeOut}');`,
        `$s.Speak('${safeText}');`,
        '$s.Dispose();',
      ].filter(Boolean).join(' ');
      await runVoiceCommand(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(psScript)],
        30_000,
        signal
      );
    } else if (platform === 'darwin') {
      const wpm = Math.max(120, Math.min(280, 180 + clampedRate * 15));
      await runVoiceCommand('say', ['-r', String(wpm), '-o', outPath, '--data-format=LEI16@22050', clean], 30_000, signal);
    } else {
      await runVoiceCommand('espeak', ['-w', outPath, clean], 30_000, signal);
    }
    const buf = fs.readFileSync(outPath);
    return {
      success: buf.length > 0,
      provider: platform === 'win32' ? 'windows-sapi' : platform === 'darwin' ? 'macos-say' : 'linux-espeak',
      mimeType: 'audio/wav',
      filename: 'reply.wav',
      buffer: buf,
      spokenChars: clean.length,
    };
  } finally {
    try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
  }
}

/**
 * Synthesize speech to an audio Buffer using the unified voice.tts.* configuration.
 * Designed for outbound remote channels (Telegram sendVoice/sendAudio, Slack, Discord)
 * without playing audio on the host PC speaker or silently falling back to cloud TTS.
 */
export async function synthesizeAudioFileAsync(
  text: string,
  options: {
    provider?: string;
    model?: string;
    voice?: string;
    rate?: number;
    language?: string;
    signal?: AbortSignal;
    fallbackToLocal?: boolean;
  } = {}
): Promise<SynthesizeAudioResult> {
  const clean = sanitizeSpokenText(text);
  if (!clean) {
    return { success: false, provider: 'none', spokenChars: 0, error: 'Empty text provided.' };
  }

  const rawProvider = String(options.provider || config.get('voice.tts.provider', 'os:local') || 'os:local')
    .trim()
    .toLowerCase();
  const normalizedProvider =
    rawProvider === 'gemini-tts' ? 'gemini'
      : rawProvider === 'windows-sapi' ? 'os:local'
      : rawProvider === 'silent' ? 'disabled'
      : rawProvider;

  if (normalizedProvider === 'disabled') {
    return { success: false, provider: 'disabled', spokenChars: 0, error: 'TTS is disabled by voice.tts.provider.' };
  }

  // Headless outbound channels cannot invoke browser Web Speech API; stay local (os:local) without silent cloud fallback
  const effectiveProvider = normalizedProvider === 'browser:local' ? 'os:local' : normalizedProvider;
  const configuredRate = Number(config.get('voice.tts.rate', 0));
  const effectiveRate = options.rate !== undefined ? Number(options.rate) : (Number.isFinite(configuredRate) ? configuredRate : 0);
  const clampedRate = Math.max(-5, Math.min(5, Math.round(effectiveRate || 0)));
  const effectiveLang = String(options.language || config.get('voice.language', 'ko-KR') || 'ko-KR').trim();
  const configuredVoice = String(options.voice || config.get('voice.tts.voice', '') || '').trim();
  const effectiveVoice = configuredVoice === 'default' ? '' : configuredVoice;
  const turn = getActiveAbortSignal();
  const signal = options.signal && turn ? AbortSignal.any([options.signal, turn]) : options.signal || turn;
  if (signal?.aborted) return { success: false, provider: effectiveProvider, spokenChars: 0, error: 'Speech cancelled' };
  const requestSignal = () => signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);
  const effectiveModel = String(options.model || config.get('voice.tts.model', '') || '').trim();
  const allowLocalFallback =
    options.fallbackToLocal !== undefined
      ? Boolean(options.fallbackToLocal)
      : config.get('voice.tts.fallbackToLocal', false) === true;

  const tmpBase = path.join(os.tmpdir(), `brain-tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const maybeFallbackToLocal = async (primary: SynthesizeAudioResult): Promise<SynthesizeAudioResult> => {
    if (
      primary.success ||
      !allowLocalFallback ||
      effectiveProvider === 'os:local' ||
      effectiveProvider === 'disabled' ||
      signal?.aborted
    ) {
      return primary;
    }
    try {
      const localRes = await synthesizeOsLocalAsync(clean, effectiveLang, clampedRate, tmpBase, signal);
      if (localRes.success && localRes.buffer?.length) {
        logger.warn(`[VoiceTool] TTS provider '${effectiveProvider}' failed; fell back to local (${localRes.provider}).`);
        return {
          ...localRes,
          fallbackUsed: true,
          fallbackFrom: effectiveProvider,
          originalError: primary.error,
        };
      }
    } catch {}
    return primary;
  };

  try {
    if (effectiveProvider === 'os:local') {
      return await synthesizeOsLocalAsync(clean, effectiveLang, clampedRate, tmpBase, signal);
    }

    if (effectiveProvider === 'edge-tts') {
      const outPath = `${tmpBase}.mp3`;
      const voiceName = effectiveVoice || (effectiveLang.toLowerCase().startsWith('ko') ? 'ko-KR-SunHiNeural' : 'en-US-AriaNeural');
      const ratePct = `${clampedRate >= 0 ? '+' : ''}${clampedRate * 10}%`;
      try {
        let cmd = 'edge-tts';
        let prefixArgs: string[] = [];
        if (!customCommandRunner) {
          let probe = await probeEdgeTtsAsync(signal);
          if (!probe.installed && !isTestEnvironment()) {
            const ensured = await ensureEdgeTtsInstalledAsync({ signal });
            probe = ensured.probe;
            if (!ensured.ok) {
              return await maybeFallbackToLocal({
                success: false,
                provider: 'edge-tts',
                spokenChars: 0,
                error: ensured.error || 'edge-tts is not installed.',
              });
            }
          }
          if (!probe.installed || !probe.command) {
            return await maybeFallbackToLocal({
              success: false,
              provider: 'edge-tts',
              spokenChars: 0,
              error: 'edge-tts is not installed. Run: pip install "edge-tts>=6.1.0"',
            });
          }
          cmd = probe.command;
          prefixArgs = probe.prefixArgs || [];
        }
        await runVoiceCommand(
          cmd,
          [...prefixArgs, '--voice', voiceName, `--rate=${ratePct}`, '--text', clean, '--write-media', outPath],
          30_000,
          signal
        );
        const buf = fs.readFileSync(outPath);
        if (buf.length > 0) {
          return {
            success: true,
            provider: 'edge-tts',
            mimeType: 'audio/mpeg',
            filename: 'reply.mp3',
            buffer: buf,
            spokenChars: clean.length,
          };
        }
        return await maybeFallbackToLocal({
          success: false,
          provider: 'edge-tts',
          spokenChars: 0,
          error: 'edge-tts returned an empty audio file.',
        });
      } finally {
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
      }
    }

    if (effectiveProvider === 'openai') {
      const apiKey = (process.env.OPENAI_API_KEY || String(config.get('OPENAI_API_KEY', '') || '')).trim();
      if (!apiKey) {
        return await maybeFallbackToLocal({ success: false, provider: 'openai', spokenChars: 0, error: 'OPENAI_API_KEY is required when voice.tts.provider=openai.' });
      }
      const model = effectiveModel || 'gpt-4o-mini-tts';
      const voice = effectiveVoice || 'alloy';
      const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          voice,
          input: clean,
          response_format: 'opus',
        }),
        signal: requestSignal(), redirect: 'error',
      });
      if (!res.ok) {
        return await maybeFallbackToLocal({ success: false, provider: 'openai', spokenChars: 0, error: `OpenAI TTS HTTP ${res.status}` });
      }
      if (!/^audio\//i.test(res.headers.get('content-type') || '')) throw new Error('Expected audio');
      const buf = Buffer.from(await res.arrayBuffer());
      signal?.throwIfAborted();
      return {
        success: buf.length > 0,
        provider: 'openai',
        mimeType: 'audio/ogg',
        filename: 'reply.ogg',
        buffer: buf,
        spokenChars: clean.length,
      };
    }

    if (effectiveProvider === 'gemini') {
      const apiKey = (process.env.GEMINI_API_KEY || String(config.get('GEMINI_API_KEY', '') || '')).trim();
      if (!apiKey) {
        return await maybeFallbackToLocal({ success: false, provider: 'gemini', spokenChars: 0, error: 'GEMINI_API_KEY is required when voice.tts.provider=gemini.' });
      }
      const model = (effectiveModel || 'gemini-2.5-flash-preview-tts').replace(/^models\//, '');
      const voice = effectiveVoice || 'Kore';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: clean }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: voice },
              },
            },
          },
        }),
        signal: requestSignal(), redirect: 'error',
      });
      if (!res.ok) {
        return await maybeFallbackToLocal({ success: false, provider: 'gemini', spokenChars: 0, error: `Gemini TTS HTTP ${res.status}` });
      }
      const data: any = await res.json();
      signal?.throwIfAborted();
      const part = data?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data &&
        /^audio\/(L16|pcm|wav|ogg|mpeg)(;|$)/i.test(p.inlineData.mimeType || ''));
      if (!part?.inlineData?.data) {
        return await maybeFallbackToLocal({ success: false, provider: 'gemini', spokenChars: 0, error: 'Gemini TTS returned no inline audio data.' });
      }
      const rawMime = String(part.inlineData.mimeType || 'audio/L16;rate=24000');
      const rawBuf = Buffer.from(part.inlineData.data, 'base64');
      if (!rawBuf.length) throw new Error('Empty audio');
      if (/^audio\/(L16|pcm)/i.test(rawMime)) {
        if (rawBuf.length % 2) throw new Error('Invalid PCM');
        const rateMatch = rawMime.match(/rate=(\d+)/i);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
        if (sampleRate < 8000 || sampleRate > 96000) throw new Error('Invalid PCM rate');
        return {
          success: true,
          provider: 'gemini',
          mimeType: 'audio/wav',
          filename: 'reply.wav',
          buffer: wrapPcm16ToWav(rawBuf, sampleRate, 1),
          spokenChars: clean.length,
        };
      }
      const ext = rawMime.includes('ogg') ? 'ogg' : rawMime.includes('mpeg') ? 'mp3' : 'wav';
      return {
        success: true,
        provider: 'gemini',
        mimeType: rawMime.split(';')[0],
        filename: `reply.${ext}`,
        buffer: rawBuf,
        spokenChars: clean.length,
      };
    }

    if (['custom', 'custom-url', 'custom-cmd'].includes(effectiveProvider)) {
      const customUrl = effectiveProvider === 'custom-cmd' ? '' :
        String(config.get('voice.tts.url', '') || config.get('voice.tts.customUrl', '') || '').trim();
      const customCmd = effectiveProvider === 'custom-url' ? '' :
        String(config.get('voice.tts.cmd', '') || config.get('voice.tts.customCmd', '') || '').trim();
      if (customUrl) {
        const endpoint = new URL(customUrl);
        if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Error('Invalid endpoint');
        const protocol = String(config.get('voice.tts.protocol', 'generic') || 'generic').trim();
        const speed = 1 + clampedRate / 10;
        const voice = effectiveVoice || 'default';
        let body;
        if (protocol === 'openai-compatible' || protocol === 'openai') {
          if (!effectiveModel) throw new Error('Missing model');
          body = { model: effectiveModel, input: clean, voice, speed, response_format: 'wav' };
        } else if (protocol === 'generic') {
          body = { input: clean, text: clean, voice, speed, language: effectiveLang, rate: clampedRate };
        } else throw new Error('Unsupported protocol');
        const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'audio/*' };
        const key = process.env.BRAIN_TTS_API_KEY?.trim();
        if (key) {
          if (endpoint.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) throw new Error('Unsafe endpoint');
          headers.Authorization = 'Bearer ' + key;
        }
        const res = await fetch(endpoint.href, {
          method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: requestSignal(),
        });
        if (!res.ok) {
          return { success: false, provider: 'custom', spokenChars: 0, error: `Custom TTS HTTP ${res.status}` };
        }
        const mimeType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!mimeType.startsWith('audio/')) throw new Error('Expected audio');
        const buffer = Buffer.from(await res.arrayBuffer());
        signal?.throwIfAborted();
        if (!buffer.length) throw new Error('Empty audio');
        const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('wav') ? 'wav' : 'mp3';
        return {
          success: true,
          provider: 'custom',
          mimeType,
          filename: `reply.${ext}`,
          buffer,
          spokenChars: clean.length,
        };
      }
      if (customCmd) {
        const outPath = `${tmpBase}.wav`;
        try {
          const parts = customCmd.split(/\s+/).filter(Boolean);
          await runVoiceCommand(parts[0], [...parts.slice(1), '--text', clean, '--out', outPath], 30_000, signal);
          const buf = fs.readFileSync(outPath);
          return {
            success: buf.length > 0,
            provider: 'custom',
            mimeType: 'audio/wav',
            filename: 'reply.wav',
            buffer: buf,
            spokenChars: clean.length,
          };
        } finally {
          try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
        }
      }
      return { success: false, provider: 'custom', spokenChars: 0, error: 'Check voice.tts.url or voice.tts.cmd for the selected custom TTS provider.' };
    }

    return await maybeFallbackToLocal({ success: false, provider: effectiveProvider, spokenChars: 0, error: `Unsupported TTS provider '${effectiveProvider}'.` });
  } catch {
    // Provider exceptions may contain URLs, credentials or spoken text.
    return await maybeFallbackToLocal({
      success: false, provider: effectiveProvider, spokenChars: 0,
      error: signal?.aborted ? 'Speech cancelled' : 'TTS synthesis failed. Check the selected provider and audio format.',
    });
  }
}

/**
 * Capture a single spoken utterance via configured local STT command (BRAIN_STT_CMD)
 * or Windows System.Speech.Recognition.SpeechRecognitionEngine.
 */
export async function listenOnceAsync(
  timeoutSeconds?: number,
  language?: string
): Promise<{
  success: boolean;
  transcript: string;
  provider: string;
  durationMs: number;
  error?: string;
}> {
  const startedAt = Date.now();
  const defaultTimeout = Number(config.get('voice.stt.timeoutSec', 10)) || 10;
  const clampedTimeoutSec = Math.max(2, Math.min(30, Math.round(Number(timeoutSeconds ?? defaultTimeout) || 8)));
  const defaultLang = String(config.get('voice.stt.language', config.get('voice.language', 'ko-KR')) || 'ko-KR');
  const safeLang = String(language || defaultLang).replace(/[^a-zA-Z0-9-]/g, '') || 'ko-KR';
  const customSttCmd = (process.env.BRAIN_STT_CMD || String(config.get('voice.stt.cmd', '') || '')).trim();

  if (isTestEnvironment() && !customCommandRunner) {
    return {
      success: false,
      transcript: '',
      provider: 'test-disabled',
      durationMs: Date.now() - startedAt,
      error: 'Microphone capture is disabled in test mode without a mock runner.',
    };
  }

  try {
    if (customSttCmd) {
      const parts = customSttCmd.split(/\s+/).filter(Boolean);
      const bin = parts[0];
      const args = [...parts.slice(1), '--timeout', String(clampedTimeoutSec), '--language', safeLang];
      const res = await runVoiceCommand(bin, args, (clampedTimeoutSec + 10) * 1000);
      const transcript = res.stdout.trim();
      return {
        success: transcript.length > 0,
        transcript,
        provider: 'custom-stt',
        durationMs: Date.now() - startedAt,
        ...(transcript.length === 0 ? { error: 'No speech detected.' } : {}),
      };
    }

    if (os.platform() === 'win32') {
      const psScript = [
        'Add-Type -AssemblyName System.Speech;',
        `$culture = New-Object System.Globalization.CultureInfo('${safeLang}');`,
        'try { $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture) } catch { $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine };',
        '$rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar));',
        '$rec.SetInputToDefaultAudioDevice();',
        `$res = $rec.Recognize([TimeSpan]::FromSeconds(${clampedTimeoutSec}));`,
        '$rec.Dispose();',
        'if ($res -and $res.Text) { [Console]::Out.Write($res.Text) }',
      ].join(' ');

      const res = await runVoiceCommand(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(psScript)],
        (clampedTimeoutSec + 10) * 1000
      );
      const transcript = res.stdout.trim();
      return {
        success: transcript.length > 0,
        transcript,
        provider: 'windows-sapi-stt',
        durationMs: Date.now() - startedAt,
        ...(transcript.length === 0 ? { error: 'No speech recognized within timeout.' } : {}),
      };
    }

    return {
      success: false,
      transcript: '',
      provider: 'unconfigured',
      durationMs: Date.now() - startedAt,
      error: 'Set BRAIN_STT_CMD (e.g. local whisper CLI wrapper) to enable STT on this OS.',
    };
  } catch (err: any) {
    logger.warn(`[VoiceTool] listenOnceAsync failed: ${err?.message || err}`);
    return {
      success: false,
      transcript: '',
      provider: customSttCmd ? 'custom-stt' : os.platform(),
      durationMs: Date.now() - startedAt,
      error: err?.message || String(err),
    };
  }
}

/**
 * Emergency stop / Barge-in kill-switch: aborts active agent loops and notifies registered live/external hooks.
 */
export async function triggerKillSwitchAsync(
  sessionId?: string,
  reason: string = 'user-kill-switch'
): Promise<{
  success: boolean;
  abortedSessions: string[];
  liveHooksNotified: number;
  triggeredAt: string;
}> {
  const abortedSessions = abortActiveSession(sessionId, reason);
  let liveHooksNotified = 0;

  for (const hook of getLiveKillSwitchHooks()) {
    try {
      await hook(reason);
      liveHooksNotified++;
    } catch (err: any) {
      logger.debug(`[VoiceTool] Live kill-switch hook error: ${err?.message || err}`);
    }
  }

  const triggeredAt = new Date().toISOString();
  lastKillSwitch = { triggeredAt, reason, abortedSessions };
  logger.warn(`[VoiceTool] Kill-switch triggered (${reason}). Aborted sessions: ${abortedSessions.length}, live hooks: ${liveHooksNotified}.`);

  return {
    success: true,
    abortedSessions,
    liveHooksNotified,
    triggeredAt,
  };
}

function authorizeMediaPath(filePath: string, extensions: RegExp): string {
  if (!filePath) throw new Error('Media file path is required');
  const target = fs.realpathSync(pathGuard.assertSafePath(filePath));
  const workspace = fs.realpathSync(pathGuard.getWorkspaceRoot());
  const relative = path.relative(workspace, target);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('Media file must be inside the active workspace');
  }
  if (!extensions.test(path.extname(target)) || !fs.statSync(target).isFile()) {
    throw new Error('Expected a supported regular media file');
  }
  return target;
}

/**
 * Transcribe or analyze an audio/voice/music file on disk (.ogg, .mp3, .wav, .m4a, .flac, .aac, .webm).
 * Uses local STT CLI if configured, otherwise falls back automatically to Gemini Audio / OpenAI Whisper / Groq Whisper.
 */
export async function transcribeAudioFileAsync(
  filePath: string,
  language: string = 'ko-KR',
  prompt?: string
): Promise<{
  success: boolean;
  transcript: string;
  provider: string;
  filePath: string;
  error?: string;
}> {
  const res = await transcribeAudioFilePathAsync(authorizeMediaPath(filePath, /^\.(ogg|mp3|wav|m4a|flac|aac|webm|opus)$/i), {
    signal: getActiveAbortSignal(),
    language,
    prompt,
  });
  return {
    ...res,
    filePath,
  };
}

/**
 * Analyze and transcribe a local video file (.mp4, .webm, .mov, etc., <= 15MB) via Gemini multimodal video.
 */
export async function analyzeVideoFileAsync(
  filePath: string,
  language: string = 'ko-KR',
  prompt?: string
): Promise<{
  success: boolean;
  summary: string;
  provider: string;
  filePath: string;
  error?: string;
}> {
  const res = await analyzeVideoFilePathAsync(authorizeMediaPath(filePath, /^\.(mp4|webm|mov|mkv|avi|mpeg|mpg|3gp)$/i), {
    language,
    prompt,
  });
  return {
    ...res,
    filePath,
  };
}

/**
 * Report local voice capabilities and kill-switch state.
 */
export async function getVoiceStatusAsync(): Promise<{
  platform: string;
  voiceEnabled: boolean;
  language: string;
  ttsProvider: string;
  sttProvider: string;
  fileSttProvider: string;
  configuredSttProvider: string;
  configuredTtsModel: string;
  configuredTtsVoice: string;
  configuredTtsProtocol: string;
  hasCustomTtsUrl: boolean;
  hasCustomTtsCmd: boolean;
  activeTrackedSessions: number;
  liveHooksRegistered: number;
  lastKillSwitch: KillSwitchRecord | null;
  channels: {
    desktopLocalSpeak: boolean;
    telegramInboundStt: boolean;
    telegramOutboundVoiceSupported: boolean;
    telegramOutboundVoiceReply: string;
    telegramBlockLocalSpeakerFallback: boolean;
    slackInboundStt: boolean;
    slackOutboundVoiceSupported: boolean;
    slackOutboundVoiceReply: string;
    discordInboundStt: boolean;
    discordOutboundVoiceSupported: boolean;
    discordOutboundVoiceReply: string;
    configuredTtsProvider: string;
    allowSilentCloudFallback: boolean;
    webCockpit: { liveStudioEnabled: boolean; mode: string };
    yongyeon: { voiceEnabled: boolean; idleMonologue: boolean; lipSyncEnabled: boolean };
  };
  capabilitySnapshots: Record<'desktop' | 'telegram' | 'slack' | 'discord', SelfCapabilitySnapshot>;
}> {
  const platform = os.platform();
  const ttsProvider = platform === 'win32' ? 'windows-sapi' : platform === 'darwin' ? 'macos-say' : 'linux-espeak';
  const cloudStt = detectConfiguredCloudSttProvider();
  const configuredSttCmd = (process.env.BRAIN_STT_CMD || String(config.get('voice.stt.cmd', '') || '')).trim();
  const sttProvider = configuredSttCmd
    ? 'custom-stt'
    : cloudStt || (platform === 'win32' ? 'windows-sapi-stt' : 'unconfigured');
  const fileSttProvider = configuredSttCmd || process.env.BRAIN_WHISPER_CMD?.trim()
    ? 'local-stt'
    : cloudStt || 'unconfigured';

  return {
    platform,
    voiceEnabled: Boolean(config.get('voice.enabled', false)),
    language: String(config.get('voice.language', 'ko-KR') || 'ko-KR'),
    ttsProvider,
    sttProvider,
    fileSttProvider,
    configuredSttProvider: String(config.get('voice.stt.provider', 'auto') || 'auto'),
    configuredTtsModel: String(config.get('voice.tts.model', '') || ''),
    configuredTtsVoice: String(config.get('voice.tts.voice', 'default') || 'default'),
    configuredTtsProtocol: String(config.get('voice.tts.protocol', 'generic') || 'generic'),
    hasCustomTtsUrl: Boolean(String(config.get('voice.tts.url', '') || config.get('voice.tts.customUrl', '') || '').trim()),
    hasCustomTtsCmd: Boolean(String(config.get('voice.tts.cmd', '') || config.get('voice.tts.customCmd', '') || '').trim()),
    activeTrackedSessions: activeSessionControllers.size,
    liveHooksRegistered: getLiveKillSwitchHooks().length,
    lastKillSwitch,
    channels: {
      desktopLocalSpeak: config.get('voice.channels.desktop.allowLocalSpeak', true) !== false,
      telegramInboundStt: config.get('voice.channels.telegram.inboundStt', true) !== false,
      telegramOutboundVoiceSupported: true,
      telegramOutboundVoiceReply: String(config.get('voice.channels.telegram.outboundVoiceReply', 'disabled')),
      telegramBlockLocalSpeakerFallback: config.get('voice.channels.telegram.blockLocalSpeakerFallback', true) !== false,
      slackInboundStt: config.get('voice.channels.slack.inboundStt', true) !== false,
      slackOutboundVoiceSupported: true,
      slackOutboundVoiceReply: String(config.get('voice.channels.slack.outboundVoiceReply', 'disabled')),
      discordInboundStt: config.get('voice.channels.discord.inboundStt', true) !== false,
      discordOutboundVoiceSupported: true,
      discordOutboundVoiceReply: String(config.get('voice.channels.discord.outboundVoiceReply', 'disabled')),
      configuredTtsProvider: String(config.get('voice.tts.provider', 'browser:local')),
      allowSilentCloudFallback: Boolean(config.get('voice.safety.allowSilentCloudFallback', false)),
      webCockpit: {
        liveStudioEnabled: Boolean(config.get('voice.channels.webCockpit.liveStudioEnabled', false)),
        mode: String(config.get('voice.channels.webCockpit.mode', 'ptt') || 'ptt'),
      },
      yongyeon: {
        voiceEnabled: Boolean(config.get('voice.channels.yongyeon.voiceEnabled', false)),
        idleMonologue: config.get('voice.channels.yongyeon.idleMonologue', true) !== false,
        lipSyncEnabled: config.get('voice.channels.yongyeon.lipSyncEnabled', true) !== false,
      },
    },
    capabilitySnapshots: {
      desktop: projectVoiceCapability({ channel: 'desktop' }),
      telegram: projectVoiceCapability({ channel: 'telegram' }),
      slack: projectVoiceCapability({ channel: 'slack' }),
      discord: projectVoiceCapability({ channel: 'discord' }),
    },
  };
}

import { defaultSessionRuntime } from '../../core/session/index.js';

defaultSessionRuntime.setAbortHooks({
  register: registerSessionAbortController,
  unregister: unregisterSessionAbortController,
  abort: abortActiveSession,
});
registerKillSwitchTrigger(triggerKillSwitchAsync);

export default {
  speakAsync,
  synthesizeAudioFileAsync,
  listenOnceAsync,
  transcribeAudioFileAsync,
  analyzeVideoFileAsync,
  triggerKillSwitchAsync,
  getVoiceStatusAsync,
};
