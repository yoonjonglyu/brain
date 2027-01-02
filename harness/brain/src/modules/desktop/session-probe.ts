// src/modules/desktop/session-probe.ts
// Single Responsibility: Interactive GUI Session Health Probe across Windows / macOS / Linux
// Detects isolated non-interactive service contexts (e.g., Windows Session 0 LocalSystem)
// before attempting GUI capture, window inspection, input injection, or desktop app launches.

import os from 'os';
import { execFile } from 'child_process';

export interface DesktopSessionHealth {
  interactive: boolean;
  platform: NodeJS.Platform;
  sessionId: number | null;
  userName: string;
  isSystemAccount: boolean;
  reason?: string;
  remediation?: string;
  checkedAt: number;
}

export interface WindowsSessionSnapshot {
  sessionId: number | null;
  userInteractive: boolean;
  userName: string;
  userProfile: string;
}

const DEFAULT_CACHE_TTL_MS = 30_000;
const SYSTEM_ACCOUNT_REGEX = /^(?:SYSTEM|LOCAL SERVICE|NETWORK SERVICE|.*\$)$/i;
const SYSTEM_PROFILE_REGEX = /[\\/]system32[\\/]config[\\/]systemprofile/i;

/**
 * Pure evaluation of Windows session interactivity for deterministic testing and probe reuse.
 */
export function evaluateWindowsSessionState(
  snapshot: WindowsSessionSnapshot,
  checkedAt: number = Date.now()
): DesktopSessionHealth {
  const userName = String(snapshot.userName || '').trim();
  const userProfile = String(snapshot.userProfile || '').trim();
  const isSystemAccount =
    SYSTEM_ACCOUNT_REGEX.test(userName) || SYSTEM_PROFILE_REGEX.test(userProfile);
  const isSessionZero = snapshot.sessionId === 0;
  const verifiedSession = typeof snapshot.sessionId === 'number' && Number.isInteger(snapshot.sessionId) && snapshot.sessionId > 0;
  // An ordinary username is not evidence of access to an interactive desktop.
  const interactive = snapshot.userInteractive === true && verifiedSession && !isSystemAccount;

  if (interactive) {
    return {
      interactive: true,
      platform: 'win32',
      sessionId: snapshot.sessionId,
      userName: userName || 'user',
      isSystemAccount: false,
      checkedAt,
    };
  }

  const reasons: string[] = [];
  if (isSessionZero) reasons.push('Windows Session 0 isolation');
  if (isSystemAccount) reasons.push(`service/system account (${userName || 'SYSTEM'})`);
  if (!snapshot.userInteractive) reasons.push('Environment.UserInteractive=false');

  return {
    interactive: false,
    platform: 'win32',
    sessionId: snapshot.sessionId,
    userName: userName || 'SYSTEM',
    isSystemAccount,
    reason: !verifiedSession && !isSessionZero && !isSystemAccount
      ? "Windows session probe could not verify access to the logged-in user's desktop."
      : `Gateway is running in isolated ${reasons.join(', ') || 'non-interactive Windows Session 0'} with no access to the logged-in user's desktop.`,
    remediation:
      "Switch gateway to interactive user logon mode: run 'brain gateway shutdown' then 'brain gateway startup' (uses Interactive Task Scheduler by default).",
    checkedAt,
  };
}

function queryWindowsSessionSnapshotOnce(): Promise<{ snapshot: WindowsSessionSnapshot; transientError: boolean }> {
  const script =
    "$p=[System.Diagnostics.Process]::GetCurrentProcess();@{sessionId=$p.SessionId;userInteractive=[Environment]::UserInteractive;userName=[Environment]::UserName}|ConvertTo-Json -Compress";
  const b64 = Buffer.from(script, 'utf16le').toString('base64');

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', b64],
      { timeout: 10_000, windowsHide: true },
      (err, stdout) => {
        const userProfile = process.env.USERPROFILE || '';
        const envUser = process.env.USERNAME || os.userInfo().username || '';
        if (err || !stdout) {
          const isSys = SYSTEM_ACCOUNT_REGEX.test(envUser) || SYSTEM_PROFILE_REGEX.test(userProfile);
          resolve({
            snapshot: {
              sessionId: isSys ? 0 : null,
              userInteractive: false,
              userName: envUser,
              userProfile,
            },
            transientError: !isSys,
          });
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout).trim());
          resolve({
            snapshot: {
              sessionId: typeof parsed.sessionId === 'number' ? parsed.sessionId : null,
              userInteractive: parsed.userInteractive === true,
              userName: String(parsed.userName || envUser),
              userProfile,
            },
            transientError: false,
          });
        } catch {
          const isSys = SYSTEM_ACCOUNT_REGEX.test(envUser) || SYSTEM_PROFILE_REGEX.test(userProfile);
          resolve({
            snapshot: {
              sessionId: isSys ? 0 : null,
              userInteractive: false,
              userName: envUser,
              userProfile,
            },
            transientError: !isSys,
          });
        }
      }
    );
  });
}

async function queryWindowsSessionSnapshot(): Promise<WindowsSessionSnapshot> {
  const first = await queryWindowsSessionSnapshotOnce();
  if (!first.transientError) return first.snapshot;
  const second = await queryWindowsSessionSnapshotOnce();
  return second.snapshot;
}

/**
 * Returns true when a Windows probe result indicates an unverified/transient failure
 * that should NOT be negatively cached for the full TTL.
 */
export function isTransientProbeFailure(health: DesktopSessionHealth): boolean {
  return (
    health.platform === 'win32' &&
    !health.interactive &&
    health.sessionId === null &&
    !health.isSystemAccount
  );
}

function checkDarwinWindowServer(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('launchctl', ['managername'], { timeout: 2000 }, (err, stdout) => {
      if (err) {
        resolve(false);
        return;
      }
      resolve(String(stdout || '').trim().toLowerCase() === 'aqua');
    });
  });
}

export class DesktopSessionProbe {
  private static instance: DesktopSessionProbe | null = null;
  private cache: DesktopSessionHealth | null = null;
  private cacheTtlMs: number;
  private customProbe: (() => Promise<DesktopSessionHealth>) | null = null;

  constructor(cacheTtlMs: number = DEFAULT_CACHE_TTL_MS) {
    this.cacheTtlMs = cacheTtlMs;
  }

  public static getInstance(): DesktopSessionProbe {
    if (!DesktopSessionProbe.instance) {
      DesktopSessionProbe.instance = new DesktopSessionProbe();
    }
    return DesktopSessionProbe.instance;
  }

  public setCustomProbeForTests(fn: (() => Promise<DesktopSessionHealth>) | null): void {
    this.customProbe = fn;
    this.cache = null;
  }

  public clearCache(): void {
    this.cache = null;
  }

  public async probe(forceRefresh: boolean = false): Promise<DesktopSessionHealth> {
    const now = Date.now();
    if (!forceRefresh && this.cache && now - this.cache.checkedAt < this.cacheTtlMs) {
      return this.cache;
    }

    let result: DesktopSessionHealth;
    if (this.customProbe) {
      result = await this.customProbe();
    } else if (process.platform === 'win32') {
      const snap = await queryWindowsSessionSnapshot();
      result = evaluateWindowsSessionState(snap, now);
    } else if (process.platform === 'darwin') {
      const userName = process.env.USER || os.userInfo().username || 'user';
      const hasTerm = Boolean(process.env.TERM_PROGRAM || process.env.__CFBundleIdentifier);
      if (process.env.SSH_CONNECTION && !hasTerm) {
        const hasAqua = await checkDarwinWindowServer();
        result = hasAqua
          ? {
              interactive: true,
              platform: 'darwin',
              sessionId: 1,
              userName,
              isSystemAccount: false,
              checkedAt: now,
            }
          : {
              interactive: false,
              platform: 'darwin',
              sessionId: null,
              userName,
              isSystemAccount: false,
              reason: 'macOS WindowServer (Aqua) session is unavailable from headless SSH.',
              remediation: 'Run the gateway inside an active macOS GUI user session (LaunchAgent/Terminal).',
              checkedAt: now,
            };
      } else {
        result = {
          interactive: true,
          platform: 'darwin',
          sessionId: 1,
          userName,
          isSystemAccount: false,
          checkedAt: now,
        };
      }
    } else {
      const userName = process.env.USER || os.userInfo().username || 'user';
      const hasDisplay = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
      result = hasDisplay
        ? {
            interactive: true,
            platform: process.platform,
            sessionId: 1,
            userName,
            isSystemAccount: false,
            checkedAt: now,
          }
        : {
            interactive: false,
            platform: process.platform,
            sessionId: null,
            userName,
            isSystemAccount: process.geteuid ? process.geteuid() === 0 : false,
            reason: 'No X11 (DISPLAY) or Wayland (WAYLAND_DISPLAY) graphical session detected.',
            remediation: 'Start the gateway inside an active desktop user session or configure DISPLAY/WAYLAND_DISPLAY.',
            checkedAt: now,
          };
    }

    if (!isTransientProbeFailure(result)) {
      this.cache = result;
    } else {
      this.cache = null;
    }
    return result;
  }
}

export const desktopSessionProbe = DesktopSessionProbe.getInstance();
export default desktopSessionProbe;
