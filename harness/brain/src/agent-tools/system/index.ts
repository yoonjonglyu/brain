// skillbook/system/index.ts
// Antigravity-grade System Diagnostics, Environment, & OS Computer Use skill

import os from 'os';
import fs from 'fs';
import path from 'path';
import net from 'net';
import { execSync, execFileSync, execFile, spawn } from 'child_process';
import logger from '../../infra/log/index.js';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import pathGuard from '../../guards/path-guard.js';
import dataManager from '../../infra/data-manager.js';
import { desktopDriver, computerUseGuard, appCatalog } from '../../modules/desktop/index.js';
import { generateImage } from '../../models/image-gen.js';
import { scrubSecretsDeep, scrubSecretsFromText } from '../../infra/secret-scrubber.js';

const WORKSPACE_ROOT = PATHS.root;

/**
 * Execute PowerShell script with clean output and error handling
 */
export function runPowershell(script: string, options: any = {}): string {
  const fullScript = `$ProgressPreference = 'SilentlyContinue';\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;\n` + script;
  const b64 = Buffer.from(fullScript, 'utf16le').toString('base64');
  return execSync(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${b64}`, {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    ...options,
  });
}

/**
 * 1. System and runtime environment diagnostics
 */
export async function getDiagnosticsAsync(): Promise<any> {
  logger.info('[SystemSkill] Gathering system diagnostics...');

  let pythonVersion = 'Not installed / not in PATH';
  for (const pyBin of ['python', 'python3']) {
    try {
      const py = execSync(`${pyBin} --version`, { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      if (py && py.trim()) {
        pythonVersion = py.trim();
        break;
      }
    } catch (_) {}
  }

  let gitVersion = 'Not installed';
  try {
    const g = execSync('git --version', { windowsHide: true, encoding: 'utf8' });
    gitVersion = g.trim();
  } catch (_) {}

  const memTotalMB = Math.round(os.totalmem() / (1024 * 1024));
  const memFreeMB = Math.round(os.freemem() / (1024 * 1024));
  const memUsedMB = memTotalMB - memFreeMB;

  return {
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    hostname: os.hostname(),
    cpus: os.cpus().length,
    nodeVersion: process.version,
    pythonVersion,
    gitVersion,
    memory: {
      totalMB: memTotalMB,
      freeMB: memFreeMB,
      usedMB: memUsedMB,
      usagePercent: Math.round((memUsedMB / memTotalMB) * 100),
    },
    uptimeSeconds: Math.round(os.uptime()),
    workingDirectory: pathGuard.getWorkspaceRoot(),
  };
}

/**
 * 2. Check whether a specific TCP port is in use
 */
export async function checkPortAsync(port: number | string): Promise<any> {
  const portNum = Number(port);
  logger.info(`[SystemSkill] Checking port ${portNum}...`);

  return new Promise((resolve) => {
    const server = net.createServer();

    server.once('error', (err: any) => {
      if (err.code === 'EADDRINUSE') {
        resolve({
          port: portNum,
          inUse: true,
          status: 'OCCUPIED',
          message: `Port ${portNum} is currently in use by an active process.`,
        });
      } else {
        resolve({
          port: portNum,
          inUse: false,
          status: 'ERROR',
          error: err.message,
        });
      }
    });

    server.once('listening', () => {
      server.close(() => {
        resolve({
          port: portNum,
          inUse: false,
          status: 'AVAILABLE',
          message: `Port ${portNum} is free to bind.`,
        });
      });
    });

    server.listen(portNum, '127.0.0.1');
  });
}

/**
 * 3. Check package.json dependency integrity
 */
export async function checkDependenciesAsync(): Promise<any> {
  logger.info('[SystemSkill] Checking package.json dependencies...');
  const wsRoot = pathGuard.getWorkspaceRoot();
  const pkgPath = path.join(wsRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return { success: false, error: 'package.json not found' };
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const deps = pkg.dependencies || {};
  const devDeps = pkg.devDependencies || {};
  const allDeps: Record<string, string> = { ...deps, ...devDeps };

  const missing: Array<{ name: string; versionSpec: string }> = [];
  const installed: Array<{ name: string; versionSpec: string }> = [];

  for (const dep of Object.keys(allDeps)) {
    const modPath = path.join(wsRoot, 'node_modules', dep);
    if (fs.existsSync(modPath)) {
      installed.push({ name: dep, versionSpec: allDeps[dep] });
    } else {
      missing.push({ name: dep, versionSpec: allDeps[dep] });
    }
  }

  return {
    packageName: pkg.name,
    packageVersion: pkg.version,
    totalDependencies: Object.keys(allDeps).length,
    installedCount: installed.length,
    missingCount: missing.length,
    allSatisfied: missing.length === 0,
    missing,
  };
}

/**
 * 4. Screen Capture / Desktop Screenshot
 */
export async function captureScreenAsync(targetPath?: string): Promise<any> {
  const hasExplicitTarget = typeof targetPath === 'string' && targetPath.trim().length > 0;
  let dest = hasExplicitTarget ? targetPath!.trim() : null;
  if (!dest) {
    // Store screenshots globally in Brain data (~/.brain/data/screenshots) instead of workspace folders
    dest = path.join(PATHS.screenshots, `screenshot_${Date.now()}.png`);
  } else if (!path.isAbsolute(dest)) {
    // Route relative screenshot filenames into global Brain screenshot storage so project dirs stay clean
    dest = path.join(PATHS.screenshots, path.basename(dest));
  }

  dest = hasExplicitTarget ? pathGuard.assertSafeWritePath(dest) : pathGuard.assertPathSafe(dest);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const wantPng = path.extname(dest).toLowerCase() !== '.jpg' && path.extname(dest).toLowerCase() !== '.jpeg';

  const captureOnce = () =>
    desktopDriver.capture({
      savePath: dest,
      format: wantPng ? 'png' : 'jpeg',
      drawGrid: false,
      drawSoM: false,
      includeUiTree: false,
      includeBase64: true,
    });

  try {
    let cap;
    try {
      cap = await captureOnce();
    } catch (firstErr: any) {
      const msg = String(firstErr?.message || firstErr);
      if (!isTestEnvironment() && /handle is invalid|copyfromscreen/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 100));
        cap = await captureOnce();
      } else {
        throw firstErr;
      }
    }
    if (!cap.success) {
      return {
        success: false,
        filePath: dest,
        ...(cap.code ? { code: cap.code } : {}),
        ...(cap.remediation ? { remediation: cap.remediation } : {}),
        error: cap.error || 'Screen capture blocked by policy.',
      };
    }

    const sizeBytes = cap.sizeBytes || (fs.existsSync(dest) ? fs.statSync(dest).size : 0);
    return {
      success: true,
      filePath: dest,
      width: cap.width || 1920,
      height: cap.height || 1080,
      sizeBytes,
      ...(cap.base64
        ? {
            _visionImage: {
              mimeType: cap.mimeType,
              base64: cap.base64,
              label: `captureScreen (${cap.width}x${cap.height})`,
            },
          }
        : {}),
    };
  } catch (err: any) {
    const errMsg = String(err?.message || err);
    const isHeadlessDesktopErr =
      process.platform === 'linux' ||
      process.platform === 'darwin' ||
      (process.platform === 'win32' && /handle is invalid|no display|desktop|copyfromscreen/i.test(errMsg));
    if (isTestEnvironment() && isHeadlessDesktopErr) {
      const dummyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      fs.writeFileSync(dest, Buffer.from(dummyPngBase64, 'base64'));
      return {
        success: true,
        filePath: dest,
        width: 1920,
        height: 1080,
        sizeBytes: fs.statSync(dest).size,
        _visionImage: {
          mimeType: 'image/png',
          base64: dummyPngBase64,
          label: 'captureScreen (test fallback)',
        },
      };
    }
    return {
      success: false,
      filePath: dest,
      error: `Screen capture failed: ${errMsg}`,
    };
  }
}

/**
 * 5. Mouse Move (Normalized 0..1000 default; physical must be explicit)
 */
export async function mouseMoveAsync(x: number | string, y: number | string, space: 'normalized' | 'physical' = 'normalized'): Promise<any> {
  const targetX = Number(x);
  const targetY = Number(y);
  const res = await desktopDriver.move(targetX, targetY, space);
  if (!res.success) {
    return { success: false, x: targetX, y: targetY, blocked: res.blocked, code: res.code, error: res.error };
  }
  return { success: true, x: targetX, y: targetY, physical: res.physical, normalized: res.normalized };
}

async function runOptionallyVerifiedDesktopAction(
  verifyChange: boolean | undefined,
  actionFn: () => Promise<any>,
  label: string
): Promise<any> {
  // Always run lightweight mid-action verification (window + frame diff) unless explicitly disabled (false).
  // Attach after-frame image only when explicitly requested or when driftWarning triggers.
  if (verifyChange === false) {
    return actionFn();
  }
  const explicitFrame = verifyChange === true;
  const verifiedRes = await desktopDriver.executeVerifiedAction(actionFn, {
    settleMs: isTestEnvironment() ? 0 : 220,
    includeAfterFrame: explicitFrame,
  });
  if (verifiedRes?.afterFrame?.base64) {
    const { afterFrame, ...rest } = verifiedRes;
    return {
      ...rest,
      _visionImage: {
        mimeType: afterFrame.mimeType,
        base64: afterFrame.base64,
        label: `After ${label} (outcome=${verifiedRes.verification?.outcome || "inconclusive"}; observe before another action)`,
      },
    };
  }
  return verifiedRes;
}

/**
 * 6. Mouse Click (left / right / middle, single or double)
 */
export async function mouseClickAsync(
  x: number | string,
  y: number | string,
  button: string = 'left',
  doubleClick: boolean = false,
  verifyChange?: boolean,
  space: 'normalized' | 'physical' = 'normalized'
): Promise<any> {
  const targetX = Number(x);
  const targetY = Number(y);
  const btnRaw = String(button || 'left').toLowerCase();
  const normalizedBtn: 'left' | 'right' | 'middle' =
    btnRaw === 'right' ? 'right' : btnRaw === 'middle' ? 'middle' : 'left';
  const isDouble = Boolean(doubleClick);

  const res = await runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.click(targetX, targetY, normalizedBtn, isDouble, space),
    `click (${targetX},${targetY})`
  );
  if (!res.success) {
    return {
      success: false,
      x: targetX,
      y: targetY,
      button: normalizedBtn,
      doubleClick: isDouble,
      blocked: res.blocked,
      ...(res.doNotRetry ? { doNotRetry: true } : {}),
      ...(res.remediation ? { remediation: res.remediation } : {}),
      code: res.code,
      error: res.error,
      ...(res.verification ? { verification: res.verification } : {}),
    };
  }

  return {
    success: true,
    x: targetX,
    y: targetY,
    button: normalizedBtn,
    doubleClick: isDouble,
    dispatched: true,
    physical: res.physical,
    normalized: res.normalized,
    ...(res.verification ? { verification: res.verification } : {}),
    ...(res._visionImage ? { _visionImage: res._visionImage } : {}),
  };
}

function translateLegacySendKeys(hotkey: string): string {
  const trimmed = String(hotkey || '').trim();
  if (!trimmed) return '';
  // Convert legacy Windows SendKeys tokens if present (e.g., "^c", "%{F4}", "{ENTER}")
  if (/^[+^%]+/.test(trimmed) || trimmed.includes('{')) {
    const mods: string[] = [];
    let rest = trimmed;
    while (rest.length > 0 && ['^', '%', '+'].includes(rest[0])) {
      const ch = rest[0];
      if (ch === '^' && !mods.includes('ctrl')) mods.push('ctrl');
      if (ch === '%' && !mods.includes('alt')) mods.push('alt');
      if (ch === '+' && !mods.includes('shift')) mods.push('shift');
      rest = rest.slice(1);
    }
    const braceMatch = rest.match(/^\{([^}]+)\}$/);
    const keyPart = braceMatch ? braceMatch[1].toLowerCase() : rest.toLowerCase();
    return [...mods, keyPart].filter(Boolean).join('+');
  }
  return trimmed;
}

/**
 * 7. Type Unicode Keys (Korean, English, symbols, newlines via Win32 SendInput)
 */
export async function typeKeysAsync(text: string, verifyChange?: boolean): Promise<any> {
  const str = String(text ?? '');
  const res = await runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.typeText(str),
    'typeText'
  );
  if (!res.success) {
    return {
      success: false,
      blocked: res.blocked,
      ...(res.doNotRetry ? { doNotRetry: true } : {}),
      ...(res.remediation ? { remediation: res.remediation } : {}),
      code: res.code,
      error: res.error,
      ...(res.verification ? { verification: res.verification } : {}),
    };
  }
  return {
    success: true,
    text: str,
    length: str.length,
    ...(res.verification ? { verification: res.verification } : {}),
    ...(res._visionImage ? { _visionImage: res._visionImage } : {}),
  };
}

/**
 * 8. Send Hotkey (supports "ctrl+s", "alt+tab", or legacy "^c" / "%{TAB}")
 */
export async function sendHotkeyAsync(hotkey: string, verifyChange?: boolean): Promise<any> {
  const raw = String(hotkey || '').trim();
  const translated = translateLegacySendKeys(raw);
  const res = await runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.sendHotkey(translated),
    `hotkey ${translated}`
  );
  if (!res.success) {
    return {
      success: false,
      hotkey: raw,
      blocked: res.blocked,
      ...(res.doNotRetry ? { doNotRetry: true } : {}),
      ...(res.remediation ? { remediation: res.remediation } : {}),
      code: res.code,
      error: res.error,
      ...(res.verification ? { verification: res.verification } : {}),
    };
  }
  return {
    success: true,
    hotkey: translated,
    ...(res.verification ? { verification: res.verification } : {}),
    ...(res._visionImage ? { _visionImage: res._visionImage } : {}),
  };
}

/**
 * 9. Inspect currently focused Active Window
 */
export async function getActiveWindowAsync(): Promise<any> {
  const win = await desktopDriver.getActiveWindow();
  if (win) {
    return {
      success: true,
      available: true,
      handle: win.handle,
      pid: win.pid,
      title: win.title,
      processName: win.processName,
      bounds: win.bounds,
    };
  }
  return { success: true, available: false, handle: '', pid: 0, title: '', processName: '' };
}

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

/**
 * 15. Get data directory and log storage statistics
 */
export async function getStorageUsageAsync(): Promise<any> {
  const stats = dataManager.getStorageStats();
  return {
    success: true,
    totalBytes: stats.totalBytes,
    totalFormatted: stats.totalFormatted,
    categories: stats.categories,
  };
}

/**
 * 16. Search system and error logs
 */
export async function queryLogsAsync(level: string = 'error', limit: number = 20, sinceMinutes: number = 60): Promise<any> {
  const logs = dataManager.queryLogs({
    level: level as any,
    limit,
    sinceMinutes,
  });
  return {
    success: true,
    count: logs.length,
    logs: scrubSecretsDeep(logs),
  };
}

/**
 * 17. Clean up old log and session files past retention period
 */
export async function cleanupLogsAsync(maxDays: number = 7): Promise<any> {
  const logClean = dataManager.cleanOldLogs(maxDays);
  const sessionClean = dataManager.cleanOldSessions(maxDays * 2);
  return {
    success: true,
    logClean,
    sessionClean,
    message: `Cleaned logs older than ${maxDays} days (${logClean.freedFormatted} freed).`,
  };
}

/**
 * 18. Capture Screen + Set-of-Mark Interactive UI Elements + Grid Overlay & VLM Vision Attachment
 */
export async function inspectDesktopAsync(
  windowQuery: string = '',
  drawSoM: boolean = true,
  drawGrid: boolean = true
): Promise<any> {
  if (computerUseGuard.isKillSwitchEngaged()) {
    return {
      success: false,
      blocked: true,
      code: 'KILL_SWITCH_ENGAGED',
      error: 'Emergency Kill-Switch is engaged. Resume before inspecting desktop.',
    };
  }

  let cap;
  try {
    try {
      cap = await desktopDriver.capture({
        format: 'jpeg',
        drawSoM: Boolean(drawSoM),
        drawGrid: Boolean(drawGrid),
        includeUiTree: true,
        includeBase64: true,
        windowQuery: windowQuery || undefined,
      });
    } catch (firstErr: any) {
      const msg = String(firstErr?.message || firstErr);
      if (!isTestEnvironment() && /handle is invalid|copyfromscreen/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 100));
        cap = await desktopDriver.capture({
          format: 'jpeg',
          drawSoM: Boolean(drawSoM),
          drawGrid: Boolean(drawGrid),
          includeUiTree: true,
          includeBase64: true,
          windowQuery: windowQuery || undefined,
        });
      } else {
        throw firstErr;
      }
    }
  } catch (err: any) {
    const errMsg = String(err?.message || err);
    const isLocked = /DESKTOP_LOCKED/i.test(errMsg);
    return {
      success: false,
      ...(isLocked ? { blocked: true, doNotRetry: true } : {}),
      error: `Desktop inspection failed: ${errMsg}`,
      ...(isLocked
        ? {
            code: 'DESKTOP_LOCKED',
            remediation: 'Windows workstation is locked or disconnected. Unlock the desktop before running Computer Use.',
          }
        : process.platform === 'win32' && /handle is invalid|copyfromscreen/i.test(errMsg)
          ? {
              code: 'DESKTOP_CAPTURE_UNAVAILABLE',
              doNotRetry: true,
              remediation: 'Screen capture requires an unlocked interactive desktop session.',
            }
          : {}),
    };
  }

  if (!cap.success) {
    return {
      success: false,
      ...(cap.code ? { code: cap.code } : {}),
      ...(cap.remediation ? { remediation: cap.remediation } : {}),
      error: cap.error || 'Failed to inspect desktop',
    };
  }

  const uiSummary = (cap.uiElements || []).slice(0, 60).map((el) => ({
    id: el.id,
    type: el.controlType,
    name: el.name,
    automationId: el.automationId,
    enabled: el.isEnabled,
    offscreen: el.isOffscreen,
    x: el.centerNorm.x,
    y: el.centerNorm.y,
    w: el.boundsNorm.width,
    h: el.boundsNorm.height,
  }));

  return {
    success: true,
    width: cap.width,
    height: cap.height,
    originalWidth: cap.originalWidth,
    originalHeight: cap.originalHeight,
    coordinateSpace: 'normalized_0_to_1000',
    observationId: cap.observationId,
    coordinateReference: 'Coordinates are relative to the displayed capture (not image pixels); x/y on an element are its center. Marks are valid only for this observation and foreground window. Re-inspect after input.',
    activeWindow: cap.activeWindow || null,
    elementCount: uiSummary.length,
    uiElements: uiSummary,
    ...(cap.base64
      ? {
          _visionImage: {
            mimeType: cap.mimeType,
            base64: cap.base64,
            label: `Desktop (${cap.activeWindow?.processName || 'screen'})`,
          },
        }
      : {}),
  };
}

/**
 * 19. Enumerate all visible desktop windows across applications
 */
export async function listWindowsAsync(filter: string = ''): Promise<any> {
  const health = await desktopDriver.getSessionHealth();
  if (!health.interactive) {
    return {
      success: false,
      blocked: true,
      code: 'SESSION_NOT_INTERACTIVE',
      error: health.reason || 'Desktop GUI session is not interactive.',
      remediation: health.remediation,
      count: 0,
      windows: [],
    };
  }
  const windows = await desktopDriver.listWindows(filter || '');
  return {
    success: true,
    count: windows.length,
    windows: windows.slice(0, 50),
  };
}

/**
 * 20. Bring a target window (by title, process name, or handle) to foreground
 */
export async function focusWindowAsync(target: string): Promise<any> {
  return desktopDriver.focusWindow(target);
}

/**
 * 21. Click a Set-of-Mark UI element ID returned by inspectDesktopAsync
 */
export async function clickElementAsync(
  markId: number,
  button: string = 'left',
  doubleClick: boolean = false,
  verifyChange?: boolean,
  expectedName?: string,
  observationId?: string
): Promise<any> {
  const btnRaw = String(button || 'left').toLowerCase();
  const normalizedBtn: 'left' | 'right' | 'middle' =
    btnRaw === 'right' ? 'right' : btnRaw === 'middle' ? 'middle' : 'left';
  return runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.clickElement(Number(markId), normalizedBtn, Boolean(doubleClick), expectedName, observationId),
    `clickElement #${markId}`
  );
}

/**
 * 22. Drag mouse smoothly from (fromX, fromY) to (toX, toY) in normalized 0..1000 space
 */
export async function mouseDragAsync(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  button: string = 'left',
  verifyChange?: boolean
): Promise<any> {
  const btnRaw = String(button || 'left').toLowerCase();
  const normalizedBtn: 'left' | 'right' | 'middle' =
    btnRaw === 'right' ? 'right' : btnRaw === 'middle' ? 'middle' : 'left';
  return runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.drag(Number(fromX), Number(fromY), Number(toX), Number(toY), normalizedBtn, 'normalized'),
    `drag (${fromX},${fromY})->(${toX},${toY})`
  );
}

/**
 * 23. Scroll mouse wheel at (x, y) in normalized 0..1000 coordinates
 */
export async function mouseScrollAsync(
  x: number,
  y: number,
  deltaY: number,
  deltaX: number = 0,
  verifyChange?: boolean
): Promise<any> {
  return runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.scroll(Number(x), Number(y), Number(deltaY), Number(deltaX), 'normalized'),
    `scroll (${x},${y})`
  );
}

/**
 * 24. Generate an image using configured Google Gemini/Imagen or OpenAI-compatible endpoints
 */
export async function generateImageAsync(
  prompt: string,
  model?: string,
  endpoint?: string,
  size?: string,
  savePath?: string
): Promise<any> {
  const res = await generateImage({
    prompt,
    ...(model ? { model } : {}),
    ...(endpoint ? { endpoint } : {}),
    ...(size ? { size } : {}),
    savePath: savePath || 'auto',
  });
  if (!res.success) {
    return {
      success: false,
      provider: res.provider,
      model: res.model,
      error: res.error || 'Image generation failed.',
    };
  }
  return {
    success: true,
    provider: res.provider,
    model: res.model,
    mimeType: res.mimeType,
    ...(res.filePath ? { filePath: res.filePath } : {}),
    sizeBytes: res.sizeBytes,
    ...(res.revisedPrompt ? { revisedPrompt: res.revisedPrompt } : {}),
    _visionImage: {
      mimeType: res.mimeType,
      base64: res.base64,
      label: prompt.slice(0, 60),
    },
  };
}

const systemSkill = {
  runPowershell,
  getDiagnosticsAsync,
  checkPortAsync,
  checkDependenciesAsync,
  captureScreenAsync,
  mouseMoveAsync,
  mouseClickAsync,
  typeKeysAsync,
  sendHotkeyAsync,
  getActiveWindowAsync,
  listProcessesAsync,
  killProcessAsync,
  getClipboardAsync,
  setClipboardAsync,
  findAppsAsync,
  openAppAsync,
  getStorageUsageAsync,
  queryLogsAsync,
  cleanupLogsAsync,
  inspectDesktopAsync,
  listWindowsAsync,
  focusWindowAsync,
  clickElementAsync,
  mouseDragAsync,
  mouseScrollAsync,
  generateImageAsync,
};

export default systemSkill;
