// src/agent-tools/voice/edge-tts-installer.ts
// Safe, non-shell probe & best-effort auto-installer for the optional `edge-tts` neural TTS package.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isTestEnvironment } from '../../infra/paths.js';
import { loadRuntimeDepsManifest } from '../../infra/runtime-deps.js';

function getPythonCandidates(): string[][] {
  const manifest = loadRuntimeDepsManifest();
  const py = manifest.optional.python.commands;
  return process.platform === 'win32' ? py.win32 : py.default;
}

const execFileAsync = promisify(execFile);

export interface EdgeTtsProbeResult {
  installed: boolean;
  mode: 'cli' | 'python' | null;
  command?: string;
  prefixArgs?: string[];
  version?: string;
}

export interface EdgeTtsEnsureResult {
  ok: boolean;
  alreadyInstalled: boolean;
  probe: EdgeTtsProbeResult;
  method?: string;
  error?: string;
}

function parseVersionText(stdout: string, stderr: string): string | undefined {
  const combined = `${stdout || ''}\n${stderr || ''}`.trim();
  const match = combined.match(/\b(\d+\.\d+(?:\.\d+)?)\b/);
  return match ? match[1] : undefined;
}

async function tryRun(
  cmd: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }> {
  try {
    const res = await execFileAsync(cmd, args, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 512 * 1024,
      ...(signal ? { signal } : {}),
    });
    return {
      ok: true,
      stdout: String(res.stdout || ''),
      stderr: String(res.stderr || ''),
    };
  } catch (err: any) {
    return {
      ok: false,
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || ''),
      error: err?.message || String(err),
    };
  }
}

export async function probeEdgeTtsAsync(signal?: AbortSignal): Promise<EdgeTtsProbeResult> {
  // 1. Direct CLI on PATH
  const cliCheck = await tryRun('edge-tts', ['--version'], 4_000, signal);
  if (cliCheck.ok) {
    return {
      installed: true,
      mode: 'cli',
      command: 'edge-tts',
      prefixArgs: [],
      version: parseVersionText(cliCheck.stdout, cliCheck.stderr),
    };
  }

  // 2. Python module fallback (handles Windows/Linux cases where Scripts/ isn't on PATH)
  const candidates = getPythonCandidates();
  for (const cand of candidates) {
    if (!Array.isArray(cand) || cand.length === 0) continue;
    const [pyCmd, ...pyArgs] = cand;
    const pyCheck = await tryRun(pyCmd, [...pyArgs, '-m', 'edge_tts', '--version'], 4_000, signal);
    if (pyCheck.ok) {
      return {
        installed: true,
        mode: 'python',
        command: pyCmd,
        prefixArgs: [...pyArgs, '-m', 'edge_tts'],
        version: parseVersionText(pyCheck.stdout, pyCheck.stderr),
      };
    }
  }

  return { installed: false, mode: null };
}

export async function ensureEdgeTtsInstalledAsync(
  opts: { signal?: AbortSignal } = {}
): Promise<EdgeTtsEnsureResult> {
  const initial = await probeEdgeTtsAsync(opts.signal);
  if (initial.installed) {
    return { ok: true, alreadyInstalled: true, probe: initial };
  }

  if (isTestEnvironment()) {
    return {
      ok: false,
      alreadyInstalled: false,
      probe: initial,
      error: 'Auto-install skipped in test environment.',
    };
  }

  const errors: string[] = [];
  const candidates = getPythonCandidates();
  for (const cand of candidates) {
    if (!Array.isArray(cand) || cand.length === 0) continue;
    if (opts.signal?.aborted) break;
    const [pyCmd, ...pyArgs] = cand;
    const pipRes = await tryRun(
      pyCmd,
      [...pyArgs, '-m', 'pip', 'install', '--quiet', 'edge-tts>=6.1.0'],
      90_000,
      opts.signal
    );
    if (pipRes.ok) {
      const verify = await probeEdgeTtsAsync(opts.signal);
      if (verify.installed) {
        return {
          ok: true,
          alreadyInstalled: false,
          probe: verify,
          method: `${cand.join(' ')} -m pip install edge-tts>=6.1.0`,
        };
      }
    } else if (pipRes.error) {
      errors.push(`${cand.join(' ')}: ${pipRes.error.slice(0, 120)}`);
    }
  }

  if (!opts.signal?.aborted) {
    const uvRes = await tryRun('uv', ['tool', 'install', 'edge-tts'], 90_000, opts.signal);
    if (uvRes.ok) {
      const verify = await probeEdgeTtsAsync(opts.signal);
      if (verify.installed) {
        return {
          ok: true,
          alreadyInstalled: false,
          probe: verify,
          method: 'uv tool install edge-tts',
        };
      }
    } else if (uvRes.error) {
      errors.push(`uv: ${uvRes.error.slice(0, 120)}`);
    }
  }

  const finalProbe = await probeEdgeTtsAsync(opts.signal);
  return {
    ok: finalProbe.installed,
    alreadyInstalled: false,
    probe: finalProbe,
    error: finalProbe.installed
      ? undefined
      : errors[0] || 'Could not install edge-tts automatically. Run: pip install "edge-tts>=6.1.0"',
  };
}
