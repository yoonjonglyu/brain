// apps/yongyeon/src/voice/tts-engine.js
// Local-first expressive pluggable TTS engine for Yongyeon Sanctuary & Aria Live Studio.
// Priority chain:
//   1. Custom configured TTS endpoint (YONGYEON_TTS_URL) or command (YONGYEON_TTS_CMD)
//   2. Expressive Gemini 2.5 Flash TTS (emotional Korean VTuber/anime acting via GEMINI_API_KEY)
//   3. edge-tts CLI (local neural Korean voice: ko-KR-SunHiNeural / InJoonNeural / HyunsuMultilingualNeural)
//   4. Windows SAPI WAV synthesis via System.Speech (zero-install on Windows)
//   5. Clean browser fallback signal ({ ok: false, fallback: 'browser' })
//
// Zero new npm dependencies. Secrets are NEVER logged or returned. User text is NEVER interpolated into shell strings.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

const MAX_SPEECH_CHARS = 420;
const DEFAULT_GEMINI_VOICE = 'Leda';
const DEFAULT_EDGE_VOICE = 'ko-KR-SunHiNeural';
const DEFAULT_TIMEOUT_MS = 18_000;
const MAX_CACHE_ENTRIES = 24;

const VALID_GEMINI_VOICES = new Set(['Leda', 'Aoede', 'Zephyr', 'Callirrhoe', 'Kore', 'Puck', 'Charon', 'Fenrir']);
const VALID_EDGE_VOICES = new Set([
  'ko-KR-SunHiNeural',
  'ko-KR-InJoonNeural',
  'ko-KR-HyunsuMultilingualNeural',
  'en-US-AriaNeural',
  'en-US-JennyNeural',
  'en-US-AvaMultilingualNeural',
]);

const EMOTION_ACTING_DIRECTIONS_EN = {
  happy: 'Bright, warm, and smiling young companion speaking naturally with lively intonation and genuine warmth.',
  shy: 'Soft, gentle, and slightly bashful young companion speaking tenderly with a light warm smile.',
  surprised: 'Lively, expressive, and playfully surprised young companion reacting spontaneously with bright energy.',
  thoughtful: 'Gentle, reflective, and affectionate companion speaking calmly as if gazing at moonlit water.',
  teasing: 'Playful, charming companion teasing a close friend with a light smile in her voice.',
  resting: 'Cozy, soothing, calm companion inviting a close friend to relax over warm tea.',
  idle: 'Natural, warm, cheerful, and friendly companion chatting casually and expressively.',
};

export function detectSpeechLang(text) {
  const s = String(text || '');
  if (/[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/.test(s)) return 'ko';
  if (/[A-Za-z]/.test(s)) return 'en';
  return 'ko';
}

const EMOTION_ACTING_DIRECTIONS = {
  happy: 'Bright, bubbly, smiling, and warm young Korean anime girl VTuber talking excitedly to a close friend. Let a genuine smile come through in your voice with lively intonation and natural pauses.',
  shy: 'Soft, slightly flustered, bashful, and adorable young Korean anime girl speaking gently with a tiny breathy giggle and tender warmth.',
  surprised: 'Lively, expressive, and playfully surprised young Korean anime girl reacting spontaneously with sparkling energy.',
  thoughtful: 'Gentle, affectionate, reflective young Korean anime girl speaking warmly and naturally as if gazing at moonlit water beside a close friend.',
  teasing: 'Playful, smugly cute, and charming young Korean anime girl teasing a close friend with a light mischievous smile in her voice.',
  resting: 'Cozy, soothing, calm, and softly caring young Korean anime girl inviting a close friend to relax over warm tea.',
  idle: 'Natural, warm, cheerful, and friendly young Korean anime girl VTuber chatting casually and expressively with a close friend.',
};

let cachedProbe = null;
const ttsAudioCache = new Map();

export function resetTtsProbeCache() {
  cachedProbe = null;
}

export function clearTtsAudioCache() {
  ttsAudioCache.clear();
}

export function sanitizeSpeechText(rawText) {
  let text = String(rawText || '');
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  text = text.replace(/\[(?:emotion|motion|choices|action)\s*:[^\]]*\]/gi, ' ');
  text = text.replace(/https?:\/\/\S+/gi, ' ');
  text = text.replace(/[`*_~#>]+/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > MAX_SPEECH_CHARS) {
    text = text.slice(0, MAX_SPEECH_CHARS).trim();
  }
  return text;
}

/**
 * Wraps raw little-endian linear PCM bytes into a standard playable RIFF/WAVE Buffer.
 */
export function pcmToWavBuffer(pcmBuffer, { sampleRate = 24000, channels = 1, bitsPerSample = 16 } = {}) {
  const pcm = Buffer.isBuffer(pcmBuffer) ? pcmBuffer : Buffer.from(pcmBuffer);
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * Builds an emotion-aware voice acting prompt for Gemini 2.5 Flash TTS (KO/EN auto-aware).
 */
export function buildGeminiActingPrompt(text, emotion = 'idle', lang) {
  const cleanText = sanitizeSpeechText(text);
  const key = String(emotion || 'idle').toLowerCase();
  const resolvedLang = lang === 'en' || lang === 'ko' ? lang : detectSpeechLang(cleanText);
  if (resolvedLang === 'en') {
    const direction = EMOTION_ACTING_DIRECTIONS_EN[key] || EMOTION_ACTING_DIRECTIONS_EN.idle;
    return `Perform the following English line aloud with natural human emotion and vocal charm. Do NOT read the direction itself.\nDirection: ${direction}\nLine: ${cleanText}`;
  }
  const direction = EMOTION_ACTING_DIRECTIONS[key] || EMOTION_ACTING_DIRECTIONS.idle;
  return `Perform the following Korean line aloud with natural human emotion and vocal charm. Do NOT read the direction itself.\nDirection: ${direction}\nLine: ${cleanText}`;
}

function readEnvFileKey(filePath, keyNames) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return '';
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const k = trimmed.slice(0, eq).trim();
      if (!keyNames.includes(k)) continue;
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val) return val;
    }
  } catch {
    // Ignore unreadable .env
  }
  return '';
}

const UNIFIED_VOICE_FIELD_MAP = Object.freeze({
  YONGYEON_TTS_PROVIDER: { brainEnv: 'BRAIN_TTS_PROVIDER', settingsPath: ['voice', 'tts', 'provider'] },
  YONGYEON_TTS_VOICE: { brainEnv: 'BRAIN_TTS_VOICE', settingsPath: ['voice', 'tts', 'voice'] },
  YONGYEON_TTS_URL: { brainEnv: 'BRAIN_TTS_URL', settingsPath: ['voice', 'tts', 'url'] },
  YONGYEON_TTS_PROTOCOL: { brainEnv: 'BRAIN_TTS_PROTOCOL', settingsPath: ['voice', 'tts', 'protocol'] },
  YONGYEON_TTS_MODEL: { brainEnv: 'BRAIN_TTS_MODEL', settingsPath: ['voice', 'tts', 'model'] },
  YONGYEON_TTS_CMD: { brainEnv: 'BRAIN_TTS_CMD', settingsPath: ['voice', 'tts', 'cmd'] },
  YONGYEON_TTS_API_KEY: { brainEnv: 'BRAIN_TTS_API_KEY', settingsPath: null },
});

function readNestedJsonString(filePath, keyPath) {
  try {
    if (!fs.existsSync(filePath)) return '';
    let cur = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    for (const seg of keyPath) {
      if (!cur || typeof cur !== 'object') return '';
      cur = cur[seg];
    }
    return typeof cur === 'string' ? cur.trim() : '';
  } catch {
    return '';
  }
}

function normalizeSharedProviderValue(name, val) {
  if (name !== 'YONGYEON_TTS_PROVIDER') return val;
  if (val === 'gemini') return 'gemini-tts';
  if (val === 'os:local') return process.platform === 'win32' ? 'windows-sapi' : 'browser:local';
  if (val === 'disabled') return 'silent';
  return val;
}

// Read only operator-owned voice configuration; a model API key never enables remote TTS automatically.
// Precedence: YONGYEON_TTS_* (env / ~/.brain/.env) -> BRAIN_TTS_* (env / ~/.brain/.env) -> ~/.brain/config/settings.json (voice.tts.*)
export function readTtsSetting(name, env = process.env) {
  if (!/^YONGYEON_TTS_[A-Z_]+$/.test(name)) return '';
  if (Object.prototype.hasOwnProperty.call(env, name)) {
    return normalizeSharedProviderValue(name, String(env[name] || '').trim());
  }
  const home = env.BRAIN_HOME || path.join(os.homedir(), '.brain');
  const envFilePath = path.join(home, '.env');
  const fromLegacyEnvFile = readEnvFileKey(envFilePath, [name]).trim();
  if (fromLegacyEnvFile) return normalizeSharedProviderValue(name, fromLegacyEnvFile);

  const mapped = UNIFIED_VOICE_FIELD_MAP[name];
  if (mapped?.brainEnv) {
    if (Object.prototype.hasOwnProperty.call(env, mapped.brainEnv)) {
      const val = String(env[mapped.brainEnv] || '').trim();
      if (val) return normalizeSharedProviderValue(name, val);
    }
    const fromSharedEnvFile = readEnvFileKey(envFilePath, [mapped.brainEnv]).trim();
    if (fromSharedEnvFile) return normalizeSharedProviderValue(name, fromSharedEnvFile);
  }
  if (mapped?.settingsPath) {
    const fromSettings = readNestedJsonString(path.join(home, 'config', 'settings.json'), mapped.settingsPath);
    if (fromSettings) return normalizeSharedProviderValue(name, fromSettings);
  }
  return '';
}

function resolveGeminiApiKey() {
  const direct = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (direct) return direct;
  const candidates = [
    process.env.BRAIN_HOME ? path.join(process.env.BRAIN_HOME, '.env') : null,
    path.join(os.homedir(), '.brain', '.env'),
  ].filter(Boolean);
  for (const p of candidates) {
    const found = readEnvFileKey(p, ['GEMINI_API_KEY', 'GOOGLE_API_KEY']);
    if (found) return found;
  }
  return '';
}

function detectEdgeTtsCmd() {
  const candidates = [];
  if (process.platform === 'win32') {
    const localBin = path.join(os.homedir(), '.local', 'bin', 'edge-tts.exe');
    if (fs.existsSync(localBin)) candidates.push([localBin, '--version']);
    const uvToolExe = path.join(os.homedir(), 'AppData', 'Roaming', 'uv', 'tools', 'edge-tts', 'Scripts', 'edge-tts.exe');
    if (fs.existsSync(uvToolExe)) candidates.push([uvToolExe, '--version']);
    candidates.push(
      ['edge-tts', '--version'],
      ['python', '-m', 'edge_tts', '--version'],
      ['py', '-3', '-m', 'edge_tts', '--version']
    );
  } else {
    const localBin = path.join(os.homedir(), '.local', 'bin', 'edge-tts');
    if (fs.existsSync(localBin)) candidates.push([localBin, '--version']);
    candidates.push(
      ['edge-tts', '--version'],
      ['python3', '-m', 'edge_tts', '--version'],
      ['python', '-m', 'edge_tts', '--version']
    );
  }

  for (const args of candidates) {
    try {
      const res = spawnSync(args[0], args.slice(1), {
        encoding: 'utf8',
        timeout: 3500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (res.status === 0) {
        return args.slice(0, -1);
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function detectWindowsSapi() {
  if (process.platform !== 'win32') return false;
  try {
    const res = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName System.Speech; [void](New-Object System.Speech.Synthesis.SpeechSynthesizer); Write-Output ok'],
      {
        encoding: 'utf8',
        timeout: 4500,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    return res.status === 0 && String(res.stdout || '').includes('ok');
  } catch {
    return false;
  }
}

function probeProviders() {
  if (cachedProbe) return cachedProbe;
  const customUrl = Boolean(readTtsSetting('YONGYEON_TTS_URL'));
  const customCmd = Boolean(readTtsSetting('YONGYEON_TTS_CMD'));
  const geminiKey = resolveGeminiApiKey();
  const edgeCmd = detectEdgeTtsCmd();
  const windowsSapi = detectWindowsSapi();
  cachedProbe = {
    customUrl,
    customCmd,
    geminiKey,
    edgeCmd,
    windowsSapi,
  };
  return cachedProbe;
}

function providerDefaults(provider) {
  const configured = readTtsSetting('YONGYEON_TTS_PROVIDER');
  const voice = configured === provider ? readTtsSetting('YONGYEON_TTS_VOICE') : '';
  if (provider === 'gemini-tts') {
    const model = configured === provider ? readTtsSetting('YONGYEON_TTS_MODEL') : '';
    return { model: (model || 'gemini-2.5-flash-preview-tts').replace(/^models\//, ''),
      voice: VALID_GEMINI_VOICES.has(voice) ? voice : DEFAULT_GEMINI_VOICE };
  }
  if (provider === 'edge-tts') return { voice: VALID_EDGE_VOICES.has(voice) ? voice : DEFAULT_EDGE_VOICE };
  return { voice: voice || 'default' };
}

export function getTtsStatus() {
  const probe = probeProviders();
  const provider = readTtsSetting('YONGYEON_TTS_PROVIDER') || 'browser:local';
  const available = Boolean({
    'custom-url': probe.customUrl, 'custom-cmd': probe.customCmd,
    'gemini-tts': probe.geminiKey, 'edge-tts': probe.edgeCmd,
    'windows-sapi': probe.windowsSapi, 'browser:local': true,
  }[provider]);
  const { voice, model } = providerDefaults(provider);

  return {
    available,
    provider,
    voice,
    ...(model ? { model } : {}),
    providers: {
      customUrl: probe.customUrl,
      customCmd: probe.customCmd,
      geminiTts: Boolean(probe.geminiKey),
      edgeTts: Boolean(probe.edgeCmd),
      windowsSapi: probe.windowsSapi,
      browserFallback: true,
    },
  };
}

function parseVoiceSpecifier(rawVoice) {
  const s = String(rawVoice || '').trim();
  if (!s) return { providerHint: null, voiceName: null };
  if (['browser:local', 'windows-sapi', 'custom-url', 'custom-cmd'].includes(s)) return { providerHint: s, voiceName: null };
  if (s.startsWith('gemini:')) {
    const v = s.slice('gemini:'.length).trim();
    return { providerHint: 'gemini-tts', voiceName: VALID_GEMINI_VOICES.has(v) ? v : DEFAULT_GEMINI_VOICE };
  }
  if (s.startsWith('edge:')) {
    const v = s.slice('edge:'.length).trim().split('@')[0];
    return { providerHint: 'edge-tts', voiceName: VALID_EDGE_VOICES.has(v) ? v : DEFAULT_EDGE_VOICE };
  }
  return { providerHint: null, voiceName: s.split('@')[0] };
}

function makeTempFile(ext) {
  const id = crypto.randomBytes(8).toString('hex');
  return path.join(os.tmpdir(), `yongyeon-tts-${id}.${ext}`);
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Best-effort cleanup
  }
}

async function runProcessWithTimeout(bin, args, { env, input, timeoutMs = DEFAULT_TIMEOUT_MS, captureStdout = false } = {}) {
  return await new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      env: env || process.env,
      windowsHide: true,
      stdio: [input !== undefined ? 'pipe' : 'ignore', captureStdout ? 'pipe' : 'ignore', 'pipe'],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error(`TTS process timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    if (captureStdout && child.stdout) {
      child.stdout.on('data', (c) => stdoutChunks.push(c));
    }
    if (child.stderr) {
      child.stderr.on('data', (c) => stderrChunks.push(c));
    }
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code,
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks).toString('utf8').trim(),
      });
    });

    if (input !== undefined && child.stdin) {
      child.stdin.write(input, 'utf8');
      child.stdin.end();
    }
  });
}

function rateToEdgePercent(rate) {
  const num = Number(rate);
  if (!Number.isFinite(num)) return '+0%';
  const clamped = Math.max(0.6, Math.min(1.6, num));
  const pct = Math.round((clamped - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

function pitchToEdgeHz(pitch) {
  const num = Number(pitch);
  if (!Number.isFinite(num)) return '+0Hz';
  const clamped = Math.max(0.7, Math.min(1.4, num));
  const hz = Math.round((clamped - 1) * 40);
  return `${hz >= 0 ? '+' : ''}${hz}Hz`;
}

function rateToSapiInt(rate) {
  const num = Number(rate);
  if (!Number.isFinite(num)) return 0;
  return Math.max(-3, Math.min(3, Math.round((num - 1) * 5)));
}

function detectAudioContentType(buf) {
  if (!buf || buf.length < 4) return 'audio/mpeg';
  const ascii4 = buf.subarray(0, 4).toString('ascii');
  if (ascii4 === 'RIFF') return 'audio/wav';
  if (ascii4 === 'OggS') return 'audio/ogg';
  if (ascii4 === 'fLaC') return 'audio/flac';
  return 'audio/mpeg';
}

function getCache(key) {
  if (!ttsAudioCache.has(key)) return null;
  const val = ttsAudioCache.get(key);
  ttsAudioCache.delete(key);
  ttsAudioCache.set(key, val);
  return val;
}

function setCache(key, val) {
  if (ttsAudioCache.has(key)) ttsAudioCache.delete(key);
  ttsAudioCache.set(key, val);
  while (ttsAudioCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = ttsAudioCache.keys().next().value;
    ttsAudioCache.delete(oldestKey);
  }
}

export function buildCustomTtsRequest(text, { voice, rate, env = process.env } = {}) {
  const url = readTtsSetting('YONGYEON_TTS_URL', env);
  if (!url) return null;
  const endpoint = new URL(url);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw new Error('Invalid Custom TTS URL');
  const chosenVoice = voice || readTtsSetting('YONGYEON_TTS_VOICE', env) || 'default';
  const speed = Number.isFinite(Number(rate)) ? Number(rate) : 1.0;
  const headers = { 'Content-Type': 'application/json', Accept: 'audio/*' };
  const apiKey = readTtsSetting('YONGYEON_TTS_API_KEY', env);
  if (apiKey) {
    if (endpoint.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)) throw new Error('Custom TTS credentials require HTTPS or loopback');
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const protocol = readTtsSetting('YONGYEON_TTS_PROTOCOL', env) || 'generic';
  let body;
  if (protocol === 'openai-compatible' || protocol === 'openai') {
    const model = readTtsSetting('YONGYEON_TTS_MODEL', env);
    if (!model) throw new Error('Custom TTS model is required for openai-compatible protocol');
    body = { model, input: text, voice: chosenVoice, speed, response_format: 'wav' };
  } else if (protocol === 'generic') {
    body = { input: text, text, voice: chosenVoice, speed };
  } else throw new Error('Unsupported Custom TTS protocol');
  return { url: endpoint.href, headers, body, voice: chosenVoice };
}

async function synthesizeCustomUrl(text, { voice, rate, timeoutMs, signal }) {
  const req = buildCustomTtsRequest(text, { voice, rate });
  if (!req) return null;
  const { url, headers, body, voice: chosenVoice } = req;
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]),
  });
  if (!res.ok) throw new Error(`Custom TTS URL returned HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 64) throw new Error('Custom TTS URL returned empty audio');
  const headerCt = String(res.headers.get('content-type') || '').split(';')[0].trim();
  const contentType = headerCt.startsWith('audio/') ? headerCt : detectAudioContentType(buf);
  return { ok: true, provider: 'custom-url', contentType, buffer: buf, voice: chosenVoice };
}

async function synthesizeCustomCmd(text, { timeoutMs }) {
  const rawCmd = readTtsSetting('YONGYEON_TTS_CMD');
  if (!rawCmd) return null;
  const outPath = makeTempFile('wav');
  try {
    // Avoid interpolating untrusted paths into cmd.exe/sh; pass YONGYEON_TTS_OUT & YONGYEON_TTS_TEXT via env only.
    const usesOut = rawCmd.includes('{out}');
    const cmdText = usesOut
      ? rawCmd.replaceAll('{out}', process.platform === 'win32' ? '"%YONGYEON_TTS_OUT%"' : '"$YONGYEON_TTS_OUT"')
      : rawCmd;
    const isWin = process.platform === 'win32';
    const res = await runProcessWithTimeout(
      isWin ? 'cmd.exe' : 'sh',
      isWin ? ['/d', '/s', '/c', cmdText] : ['-c', cmdText],
      {
        env: { ...process.env, YONGYEON_TTS_TEXT: text, YONGYEON_TTS_OUT: outPath },
        input: text,
        timeoutMs,
        captureStdout: !usesOut,
      }
    );
    if (res.code !== 0) throw new Error(res.stderr || `Custom TTS command exited ${res.code}`);
    const buf = usesOut && fs.existsSync(outPath) ? fs.readFileSync(outPath) : res.stdout;
    if (!buf || buf.length < 64) throw new Error('Custom TTS command produced no audio');
    return {
      ok: true,
      provider: 'custom-cmd',
      contentType: detectAudioContentType(buf),
      buffer: buf,
      voice: readTtsSetting('YONGYEON_TTS_VOICE') || 'custom',
    };
  } finally {
    safeUnlink(outPath);
  }
}

async function synthesizeGeminiTts(text, apiKey, { model, signal, voice, emotion = 'idle', lang, timeoutMs = 20_000 }) {
  const chosenVoice = VALID_GEMINI_VOICES.has(voice) ? voice : DEFAULT_GEMINI_VOICE;
  const prompt = buildGeminiActingPrompt(text, emotion, lang);
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: chosenVoice },
            },
          },
        },
      }),
      redirect: 'error',
      signal: AbortSignal.any([AbortSignal.timeout(Math.max(12_000, timeoutMs)), signal]),
    }
  );
  if (!res.ok) {
    throw new Error(`Gemini TTS returned HTTP ${res.status}`);
  }
  const data = await res.json();
  const part = data?.candidates?.[0]?.content?.parts?.find(p =>
    p?.inlineData?.data && /^audio\/(?:L16|pcm|wav)(?:;|$)/i.test(p.inlineData.mimeType || ''))?.inlineData;
  if (!part?.data) {
    throw new Error('Gemini TTS returned no audio inlineData');
  }
  const pcmBuf = Buffer.from(part.data, 'base64');
  if (pcmBuf.length < 128) {
    throw new Error('Gemini TTS returned empty PCM audio');
  }
  const mime = String(part.mimeType || '');
  const rateMatch = mime.match(/rate=(\d+)/i);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(48000, Number(rateMatch[1]))) : 24000;
  const wavBuf = mime.includes('wav') ? pcmBuf : pcmToWavBuffer(pcmBuf, { sampleRate });
  return {
    ok: true,
    provider: 'gemini-tts',
    contentType: 'audio/wav',
    buffer: wavBuf,
    voice: chosenVoice,
  };
}

async function synthesizeEdgeTts(text, edgeCmd, { voice, rate, pitch, timeoutMs }) {
  const configuredVoice = readTtsSetting('YONGYEON_TTS_VOICE');
  const chosenVoice = VALID_EDGE_VOICES.has(voice)
    ? voice
    : configuredVoice && VALID_EDGE_VOICES.has(configuredVoice)
    ? configuredVoice
    : DEFAULT_EDGE_VOICE;
  const effRate = rate === undefined || rate === null || Number(rate) === 1.0 ? 1.04 : rate;
  const effPitch = pitch === undefined || pitch === null || Number(pitch) === 1.0 ? 1.12 : pitch;
  const outPath = makeTempFile('mp3');
  try {
    const args = [
      ...edgeCmd.slice(1),
      '--voice', chosenVoice,
      '--rate', rateToEdgePercent(effRate),
      '--pitch', pitchToEdgeHz(effPitch),
      `--text=${text}`,
      '--write-media', outPath,
    ];
    const res = await runProcessWithTimeout(edgeCmd[0], args, { timeoutMs });
    if (res.code !== 0 || !fs.existsSync(outPath)) {
      throw new Error(res.stderr || `edge-tts exited ${res.code}`);
    }
    const buf = fs.readFileSync(outPath);
    if (buf.length < 64) throw new Error('edge-tts produced empty audio');
    return { ok: true, provider: 'edge-tts', contentType: 'audio/mpeg', buffer: buf, voice: chosenVoice };
  } finally {
    safeUnlink(outPath);
  }
}

async function synthesizeWindowsSapi(text, { rate, lang, timeoutMs }) {
  const outPath = makeTempFile('wav');
  const sapiRate = rateToSapiInt(rate);
  const targetLang = lang === 'en' || lang === 'ko' ? lang : detectSpeechLang(text);
  const sapiLangPattern = targetLang === 'en' ? 'en*' : 'ko*';
  const psScript = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Speech',
    '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    'try {',
    '  $match = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like $env:YONGYEON_SAPI_LANG } | Select-Object -First 1',
    '  if ($match) { $synth.SelectVoice($match.VoiceInfo.Name); $chosen = $match.VoiceInfo.Name } else { $chosen = $synth.Voice.Name }',
    '  $synth.Rate = [int]$env:YONGYEON_SAPI_RATE',
    '  $synth.SetOutputToWaveFile($env:YONGYEON_SAPI_OUT)',
    '  $synth.Speak($env:YONGYEON_SAPI_TEXT)',
    '  Write-Output $chosen',
    '} finally {',
    '  $synth.Dispose()',
    '}',
  ].join('; ');

  try {
    const res = await runProcessWithTimeout(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        env: {
          ...process.env,
          YONGYEON_SAPI_TEXT: text,
          YONGYEON_SAPI_OUT: outPath,
          YONGYEON_SAPI_RATE: String(sapiRate),
          YONGYEON_SAPI_LANG: sapiLangPattern,
        },
        timeoutMs,
        captureStdout: true,
      }
    );
    if (res.code !== 0 || !fs.existsSync(outPath)) {
      throw new Error(res.stderr || `Windows SAPI exited ${res.code}`);
    }
    const buf = fs.readFileSync(outPath);
    if (buf.length < 128) throw new Error('Windows SAPI produced empty WAV');
    const voiceName = res.stdout.toString('utf8').trim() || 'windows-sapi';
    return { ok: true, provider: 'windows-sapi', contentType: 'audio/wav', buffer: buf, voice: voiceName };
  } finally {
    safeUnlink(outPath);
  }
}

// A configured key is not consent to transmit text to that provider.
export function resolveTtsSelection({ voice, forceProvider, configuredProvider, rate, pitch, emotion, text } = {}) {
  const { providerHint, voiceName } = parseVoiceSpecifier(voice);
  const provider = forceProvider || providerHint || configuredProvider || 'browser:local';
  const normalize = (value) => Math.max(0.5, Math.min(2, Number.isFinite(Number(value)) ? Number(value) : 1));
  const normalizedRate = normalize(rate ?? 1);
  const normalizedPitch = normalize(pitch ?? 1);
  const normalizedEmotion = String(emotion || 'idle').toLowerCase();
  return { provider, voiceName, rate: normalizedRate, pitch: normalizedPitch, emotion: normalizedEmotion,
    key: JSON.stringify([provider, voiceName || 'default', normalizedEmotion, normalizedRate, normalizedPitch, text]) };
}

export async function synthesizeSpeech({
  text,
  voice,
  emotion = 'idle',
  rate = 1.0,
  pitch = 1.0,
  lang,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  forceProvider = null,
  signal = new AbortController().signal,
} = {}) {
  signal.throwIfAborted();
  const cleanText = sanitizeSpeechText(text);
  if (!cleanText) {
    return { ok: false, fallback: 'browser', reason: 'empty_text' };
  }

  const resolvedLang = lang === 'en' || lang === 'ko' ? lang : undefined;
  const selected = resolveTtsSelection({ voice, forceProvider, configuredProvider: readTtsSetting('YONGYEON_TTS_PROVIDER'),
    rate, pitch, emotion, text: cleanText });
  const { emotion: cleanEmotion } = selected;
  const defaults = providerDefaults(selected.provider);
  const voiceName = selected.voiceName || (['gemini-tts', 'edge-tts'].includes(selected.provider) ? defaults.voice : null);
  const model = defaults.model;
  const cacheKey = JSON.stringify([selected.key, resolvedLang, voiceName, model]);
  rate = selected.rate;
  pitch = selected.pitch;
  if (selected.provider === 'browser:local') return { ok: false, fallback: 'browser-local', reason: 'browser_local_selected' };
  const geminiKey = selected.provider === 'gemini-tts' ? resolveGeminiApiKey() : '';
  // Custom endpoints and commands can change independently of the voice name.
  const cacheable = !selected.provider.startsWith('custom-') && (selected.provider !== 'gemini-tts' || !!geminiKey);
  const cached = cacheable && getCache(cacheKey);
  if (cached) return { ...cached, cached: true };

  const probe = ['windows-sapi', 'edge-tts'].includes(selected.provider) ? probeProviders() : {};
  const attempts = [selected.provider];

  let lastReason = 'no_local_tts_provider';
  for (const name of attempts) {
    try {
      let out = null;
      if (name === 'custom-url') {
        out = await synthesizeCustomUrl(cleanText, { voice: voiceName, rate, timeoutMs, signal });
      } else if (name === 'custom-cmd') {
        out = await synthesizeCustomCmd(cleanText, { timeoutMs });
      } else if (name === 'gemini-tts' && geminiKey) {
        out = await synthesizeGeminiTts(cleanText, geminiKey, { model, signal, voice: voiceName, emotion: cleanEmotion, lang: resolvedLang, timeoutMs });
      } else if (name === 'edge-tts' && probe.edgeCmd) {
        out = await synthesizeEdgeTts(cleanText, probe.edgeCmd, { voice: voiceName, rate, pitch, timeoutMs });
      } else if (name === 'windows-sapi' && probe.windowsSapi) {
        out = await synthesizeWindowsSapi(cleanText, { rate, lang: resolvedLang, timeoutMs });
      }
      if (out?.ok) {
        signal.throwIfAborted();
        if (cacheable) setCache(cacheKey, out);
        return out;
      }
    } catch (err) {
      signal.throwIfAborted();
      lastReason = name + ': synthesis_failed';
    }
  }

  return { ok: false, fallback: 'silent', reason: lastReason };
}
