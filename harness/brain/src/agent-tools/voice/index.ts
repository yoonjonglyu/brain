// src/agent-tools/voice/index.ts
// Phase 1 Local Voice I/O (TTS/STT) + Session Barge-In / Kill-Switch Registry

import { AsyncLocalStorage } from 'async_hooks';
import { execFile } from 'child_process';
import { promisify } from 'util';
import os from 'os';
import fs from 'fs';
import path from 'path';
import pathGuard from '../../guards/path-guard.js';
import logger from '../../infra/log/index.js';
import { isTestEnvironment } from '../../infra/paths.js';
import {
  analyzeVideoFilePathAsync,
  detectConfiguredCloudSttProvider,
  transcribeAudioFilePathAsync,
} from '../../gateway/media-handler.js';

const execFileAsync = promisify(execFile);
const activeAbortSignalStorage = new AsyncLocalStorage<AbortSignal | undefined>();

export function runWithActiveAbortSignal<T>(signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
  return activeAbortSignalStorage.run(signal, fn);
}

export function getActiveAbortSignal(): AbortSignal | undefined {
  return activeAbortSignalStorage.getStore();
}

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
  timeoutMs: number = 15_000
): Promise<{ stdout: string; stderr: string }> {
  if (customCommandRunner) {
    return customCommandRunner(command, args, { timeout: timeoutMs });
  }
  const { stdout, stderr } = await execFileAsync(command, args, {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
  });
  return { stdout: String(stdout || ''), stderr: String(stderr || '') };
}

// ── Shared Session Abort / Kill-Switch Registry ──────────────────────────────
export interface KillSwitchRecord {
  triggeredAt: string;
  reason: string;
  abortedSessions: string[];
}

const activeSessionControllers = new Map<string, AbortController>();
const sessionChildrenMap = new Map<string, Set<string>>();
const liveStopCallbacks = new Set<(reason: string) => void | Promise<void>>();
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

export function registerLiveKillSwitchHook(cb: (reason: string) => void | Promise<void>): () => void {
  liveStopCallbacks.add(cb);
  return () => liveStopCallbacks.delete(cb);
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
  rate: number = 0,
  language?: string
): Promise<{ success: boolean; provider: string; spokenChars: number; skipped?: boolean; error?: string }> {
  const clean = sanitizeSpokenText(text);
  if (!clean) {
    return { success: false, provider: 'none', spokenChars: 0, error: 'Empty text provided.' };
  }

  const clampedRate = Math.max(-5, Math.min(5, Math.round(Number(rate) || 0)));
  const platform = os.platform();

  // Avoid playing audio on CI/test runs unless a mock runner is explicitly injected
  if (isTestEnvironment() && !customCommandRunner) {
    return { success: true, provider: `mock-${platform}`, spokenChars: clean.length, skipped: true };
  }

  try {
    if (platform === 'win32') {
      const safeText = clean.replace(/'/g, "''");
      const langHint = language ? String(language).replace(/[^a-zA-Z0-9-]/g, '') : '';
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

/**
 * Capture a single spoken utterance via configured local STT command (BRAIN_STT_CMD)
 * or Windows System.Speech.Recognition.SpeechRecognitionEngine.
 */
export async function listenOnceAsync(
  timeoutSeconds: number = 8,
  language: string = 'ko-KR'
): Promise<{
  success: boolean;
  transcript: string;
  provider: string;
  durationMs: number;
  error?: string;
}> {
  const startedAt = Date.now();
  const clampedTimeoutSec = Math.max(2, Math.min(30, Math.round(Number(timeoutSeconds) || 8)));
  const safeLang = String(language || 'ko-KR').replace(/[^a-zA-Z0-9-]/g, '') || 'ko-KR';
  const customSttCmd = process.env.BRAIN_STT_CMD?.trim();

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
 * Emergency stop / Barge-in kill-switch: aborts active agent loops and stops any live-control session.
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

  for (const hook of Array.from(liveStopCallbacks)) {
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
  ttsProvider: string;
  sttProvider: string;
  fileSttProvider: string;
  activeTrackedSessions: number;
  liveHooksRegistered: number;
  lastKillSwitch: KillSwitchRecord | null;
}> {
  const platform = os.platform();
  const ttsProvider = platform === 'win32' ? 'windows-sapi' : platform === 'darwin' ? 'macos-say' : 'linux-espeak';
  const cloudStt = detectConfiguredCloudSttProvider();
  const sttProvider = process.env.BRAIN_STT_CMD?.trim()
    ? 'custom-stt'
    : cloudStt || (platform === 'win32' ? 'windows-sapi-stt' : 'unconfigured');
  const fileSttProvider = process.env.BRAIN_STT_CMD?.trim() || process.env.BRAIN_WHISPER_CMD?.trim()
    ? 'local-stt'
    : cloudStt || 'unconfigured';

  return {
    platform,
    ttsProvider,
    sttProvider,
    fileSttProvider,
    activeTrackedSessions: activeSessionControllers.size,
    liveHooksRegistered: liveStopCallbacks.size,
    lastKillSwitch,
  };
}

import { defaultSessionRuntime } from '../../core/session/index.js';

defaultSessionRuntime.setAbortHooks({
  register: registerSessionAbortController,
  unregister: unregisterSessionAbortController,
  abort: abortActiveSession,
});

export default {
  speakAsync,
  listenOnceAsync,
  transcribeAudioFileAsync,
  analyzeVideoFileAsync,
  triggerKillSwitchAsync,
  getVoiceStatusAsync,
};
