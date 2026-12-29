// src/agent-tools/system/process-app-ops.ts
// Process management, clipboard IO, verified app launching, and app discovery

import fs from 'fs';
import path from 'path';
import { execSync, execFileSync, execFile, spawn } from 'child_process';
import logger from '../../infra/log/index.js';
import { isTestEnvironment } from '../../infra/paths.js';
import pathGuard from '../../guards/path-guard.js';
import { desktopDriver, computerUseGuard, appCatalog } from '../../modules/desktop/index.js';
import { scrubSecretsFromText } from '../../infra/secret-scrubber.js';
import { runPowershell } from './diagnostics-ops.js';

/**
 * 10. List running processes
 */
export async function listProcessesAsync(filter: string = ''): Promise<any> {
  const query = String(filter || '').trim().toLowerCase();
  if (process.platform === 'win32') {
    const psScript = `
Get-Process | Select-Object -Property Id, ProcessName, @{Name="MemoryMB"; Expression={[math]::Round($_.WorkingSet64 / 1MB, 2)}} | ConvertTo-Json -Compress
`;
    const raw = runPowershell(psScript).trim();
    let list: any[] = [];
    try {
      const parsed = JSON.parse(raw);
      list = Array.isArray(parsed) ? parsed : [parsed];
    } catch (_) {}

    const mapped = list
      .map((p) => ({
        pid: p.Id,
        name: p.ProcessName,
        memoryMB: p.MemoryMB || 0,
      }))
      .filter((p) => !query || p.name.toLowerCase().includes(query));

    return {
      success: true,
      count: mapped.length,
      processes: mapped.slice(0, 100),
    };
  } else {
    return {
      success: true,
      count: 1,
      processes: [{ pid: process.pid, name: 'node', memoryMB: 0 }],
    };
  }
}

/**
 * 11. Kill Process
 */
export async function killProcessAsync(pidOrName: string | number): Promise<any> {
  const target = String(pidOrName).trim();
  if (!target) throw new Error('pidOrName is required');

  // Security: block shell metacharacters and command injection (allow only alphanumeric, _, -, .)
  if (!/^[a-zA-Z0-9_.\-]+$/.test(target)) {
    throw new Error(`Security Violation: Invalid process name or PID [${target}]. Metacharacters are prohibited.`);
  }

  if (process.platform === 'win32') {
    if (/^\d+$/.test(target)) {
      execFileSync('taskkill', ['/F', '/PID', target], { stdio: 'ignore', windowsHide: true });
    } else {
      const imName = target.endsWith('.exe') ? target : `${target}.exe`;
      execFileSync('taskkill', ['/F', '/IM', imName], { stdio: 'ignore', windowsHide: true });
    }
  } else {
    if (/^\d+$/.test(target)) {
      execFileSync('kill', ['-9', target], { stdio: 'ignore' });
    } else {
      execFileSync('pkill', ['-9', '-f', target], { stdio: 'ignore' });
    }
  }

  return { success: true, target, message: `Terminated process ${target}` };
}

let memoryClipboard = '';

/**
 * 12. Get Clipboard
 */
export async function getClipboardAsync(): Promise<any> {
  let content = '';
  if (!isTestEnvironment() && process.platform === 'win32') {
    try {
      content = runPowershell(`Get-Clipboard`).trim();
    } catch (_) {
      content = memoryClipboard;
    }
  } else {
    content = memoryClipboard;
  }
  return { success: true, content: scrubSecretsFromText(content || memoryClipboard) };
}

/**
 * 13. Set Clipboard
 */
export async function setClipboardAsync(text: string): Promise<any> {
  const content = String(text ?? '');
  memoryClipboard = content;
  if (!isTestEnvironment() && process.platform === 'win32') {
    try {
      const escaped = content.replace(/'/g, "''");
      runPowershell(`Set-Clipboard -Value '${escaped}'`);
    } catch (_) {}
  }
  return { success: true, length: content.length };
}

async function launchTargetVerified(resolvedTarget: string): Promise<{
  launched: boolean;
  pid?: number | null;
  processName?: string;
  delegated?: boolean;
  error?: string;
}> {
  if (process.platform === 'win32') {
    const escaped = resolvedTarget.replace(/'/g, "''");
    const psScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  $p = Start-Process -FilePath '${escaped}' -PassThru -ErrorAction Stop
  if ($p) {
    @{ launched = $true; pid = $p.Id; processName = $p.ProcessName } | ConvertTo-Json -Compress
  } else {
    @{ launched = $true; pid = $null; delegated = $true } | ConvertTo-Json -Compress
  }
} catch {
  @{ launched = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
}
`;
    const b64 = Buffer.from(psScript, 'utf16le').toString('base64');
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', b64],
        { timeout: 10_000, windowsHide: true },
        (err, stdout) => {
          const raw = String(stdout || '').trim();
          if (raw) {
            try {
              const parsed = JSON.parse(raw);
              resolve(parsed);
              return;
            } catch {}
          }
          resolve({ launched: !err, error: err?.message });
        }
      );
    });
  }

  if (process.platform === 'darwin') {
    return new Promise((resolve) => {
      execFile('open', [resolvedTarget], { timeout: 8000 }, (err) => {
        if (err) resolve({ launched: false, error: err.message });
        else resolve({ launched: true, delegated: true });
      });
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    const child = spawn('xdg-open', [resolvedTarget], { detached: true, stdio: 'ignore' });
    child.once('error', (err) => {
      if (!settled) {
        settled = true;
        resolve({ launched: false, error: err.message });
      }
    });
    child.unref();
    setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ launched: true, pid: child.pid || null, delegated: true });
      }
    }, 150);
  });
}

/**
 * 14. Search installed applications dynamically from OS catalogs (tier 1, read-only)
 */
export async function findAppsAsync(
  query: string = '',
  limit: number = 20,
  refresh: boolean = false
): Promise<any> {
  const cleanQuery = String(query || '').trim();
  const maxItems = Math.max(1, Math.min(50, Number(limit) || 20));
  const [matches, sessionHealth] = await Promise.all([
    appCatalog.search(cleanQuery, { limit: maxItems, refresh: Boolean(refresh) }),
    desktopDriver.getSessionHealth().catch(() => null),
  ]);

  return {
    success: true,
    query: cleanQuery,
    count: matches.length,
    apps: matches.map((m) => ({
      name: m.entry.name,
      executablePath: m.entry.executablePath,
      source: m.entry.source,
      score: m.score,
    })),
    ...(sessionHealth && !sessionHealth.interactive
      ? {
          sessionWarning: sessionHealth.reason,
          remediation: sessionHealth.remediation,
        }
      : {}),
  };
}

/**
 * 14b. Open App / File / URL with OS-catalog resolution and verified launch
 */
export async function openAppAsync(target: string): Promise<any> {
  const item = String(target || '').trim();
  if (!item) throw new Error('Target is required');

  // Security: block shell metacharacters (pipe, ampersand, semicolon, backtick, quotes, env expansion %, !, etc.)
  if (/[\r\n&|;`$<>^"%!]/.test(item)) {
    throw new Error(`Security Violation: Unsafe target string in openAppAsync: [${item}] contains shell metacharacters.`);
  }

  if (computerUseGuard.isKillSwitchEngaged()) {
    return {
      success: false,
      blocked: true,
      code: 'KILL_SWITCH_ENGAGED',
      target: item,
      error: 'Emergency Kill-Switch is engaged. Resume before opening apps or URLs.',
    };
  }

  const isHttpUrl = /^https?:\/\//i.test(item);
  if (!isHttpUrl) {
    // Verify raw user/model target against protected OS directories & sensitive secret files
    pathGuard.assertPathSafe(item);
    const winDecision = computerUseGuard.checkWindowAllowed({
      processName: path.basename(item, path.extname(item)),
      title: item,
    });
    if (!winDecision.allowed) {
      return {
        success: false,
        blocked: true,
        code: winDecision.code,
        target: item,
        error: winDecision.reason,
      };
    }
  }

  const sessionHealth = await desktopDriver.getSessionHealth();
  if (!isHttpUrl && !sessionHealth.interactive) {
    return {
      success: false,
      blocked: true,
      code: 'SESSION_NOT_INTERACTIVE',
      target: item,
      error: sessionHealth.reason || 'Desktop GUI session is not interactive.',
      remediation: sessionHealth.remediation,
    };
  }

  let resolvedPath = item;
  let resolvedName: string | undefined;
  let resolutionSource = isHttpUrl ? 'url' : 'direct_path';

  if (!isHttpUrl) {
    const wsRoot = pathGuard.getWorkspaceRoot();
    const absCandidate = path.isAbsolute(item) ? path.normalize(item) : path.resolve(wsRoot, item);
    if (fs.existsSync(absCandidate)) {
      resolvedPath = absCandidate;
    } else {
      const resolution = await appCatalog.resolve(item);
      if (!resolution.best) {
        return {
          success: false,
          target: item,
          error: `Application or file not found: "${item}".`,
          candidates: resolution.candidates.map((c) => ({
            name: c.entry.name,
            executablePath: c.entry.executablePath,
            score: c.score,
          })),
          hint: 'Use system.findAppsAsync to search installed applications cleanly.',
        };
      }
      resolvedPath = resolution.best.entry.executablePath;
      resolvedName = resolution.best.entry.name;
      resolutionSource = resolution.best.entry.source;
      const protCheck = pathGuard.isProtectedFile(resolvedPath);
      if (protCheck.isProtected) {
        throw new Error(`Security Violation: ${protCheck.reason}`);
      }
    }
  }

  const launchRes = await launchTargetVerified(resolvedPath);
  if (!launchRes.launched) {
    return {
      success: false,
      target: item,
      resolvedPath,
      ...(resolvedName ? { resolvedName } : {}),
      resolutionSource,
      error: launchRes.error || `Failed to launch "${resolvedPath}".`,
    };
  }

  return {
    success: true,
    target: item,
    resolvedPath,
    ...(resolvedName ? { resolvedName } : {}),
    resolutionSource,
    pid: launchRes.pid ?? null,
    ...(launchRes.processName ? { processName: launchRes.processName } : {}),
    verified: Boolean(launchRes.pid || launchRes.delegated || isHttpUrl),
    message: `Launched ${resolvedName || resolvedPath}${launchRes.pid ? ` (PID: ${launchRes.pid})` : ''}`,
  };
}
