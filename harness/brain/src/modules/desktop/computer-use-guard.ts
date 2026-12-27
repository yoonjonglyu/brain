// src/modules/desktop/computer-use-guard.ts
// Safety Policy Engine for Remote & Agentic Desktop Computer Use
// Enforces Emergency Kill-Switch, Window Scope Lock (allowApps), Sensitive Window Blocklist,
// Risky Hotkey Gating, and Human Takeover Cursor-Jump Detection.

import path from 'path';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import { readJson, writeJsonAtomic } from '../../infra/fs-utils.js';
import type { DesktopPolicyConfig, GuardDecision } from './types.js';

// Defensive blocklist of password-manager & privileged OS process names (not credentials)
const DEFAULT_BLOCKED_APPS = [
  '1password',
  'keepass',
  'keepassxc',
  'bitwarden',
  'lastpass',
  'dashlane',
  'taskmgr',
  'regedit',
  'mmc',
  'consent',
  'credentialuibroker',
];

const DEFAULT_BLOCKED_TITLE_PATTERNS = [
  'password',
  'passcode',
  'credit card',
  'checkout',
  'payment',
  '결제',
  '비밀번호',
  '보안 경고',
  'user account control',
  '사용자 계정 컨트롤',
  'authenticator',
  'seed phrase',
  'recovery key',
  'private key',
];

const RISKY_HOTKEY_TOKENS = new Set([
  'ctrl+alt+del',
  'ctrl+alt+delete',
  'ctrl+shift+esc',
  'win+l',
  'win+r',
  'win+x',
  'win+e',
  'win+space',
  'win+q',
  'alt+win+esc',
  'alt+f4',
]);

export function normalizeHotkeyCombo(keys: string): string {
  const aliasMap: Record<string, string> = {
    control: 'ctrl',
    ctl: 'ctrl',
    menu: 'alt',
    meta: 'win',
    super: 'win',
    cmd: 'win',
    command: 'win',
    windows: 'win',
    return: 'enter',
    escape: 'esc',
    del: 'delete',
  };

  const rawParts = String(keys || '')
    .toLowerCase()
    .split(/[+\s]+/)
    .map((p) => aliasMap[p.trim()] || p.trim())
    .filter(Boolean);

  const modOrder = ['ctrl', 'alt', 'shift', 'win'];
  const mods = modOrder.filter((m) => rawParts.includes(m));
  const rest = rawParts.filter((p) => !modOrder.includes(p));
  return [...mods, ...rest].join('+');
}

export class ComputerUseGuard {
  private static instance: ComputerUseGuard | null = null;

  private policy: DesktopPolicyConfig;
  private lastAgentCursor: { x: number; y: number; at: number } | null = null;
  private takeoverPausedUntil: number = 0;
  private forceTakeoverCheckForTests: boolean = false;
  private customPolicyFilePath: string | null = null;

  private constructor() {
    this.policy = this.createDefaultPolicy();
    if (!isTestEnvironment()) {
      this.loadPersistedPolicy();
    }
  }

  private getEffectivePolicyPath(): string | null {
    if (this.customPolicyFilePath !== null) {
      return this.customPolicyFilePath || null;
    }
    if (isTestEnvironment()) {
      return null;
    }
    return path.join(PATHS.userHome, 'desktop-policy.json');
  }

  public setPolicyFilePath(filePath: string | null): void {
    this.customPolicyFilePath = filePath;
  }

  public loadPersistedPolicy(): DesktopPolicyConfig {
    const filePath = this.getEffectivePolicyPath();
    if (!filePath) return this.getPolicy();
    try {
      const saved = readJson<Partial<DesktopPolicyConfig>>(filePath);
      if (saved && typeof saved === 'object') {
        const next = { ...this.createDefaultPolicy() };
        if (Array.isArray(saved.allowApps)) {
          next.allowApps = saved.allowApps.map((a) => String(a || '').trim()).filter(Boolean);
        }
        if (Array.isArray(saved.blockedApps)) {
          next.blockedApps = saved.blockedApps.map((a) => String(a || '').toLowerCase().trim()).filter(Boolean);
        }
        if (Array.isArray(saved.blockedTitlePatterns)) {
          next.blockedTitlePatterns = saved.blockedTitlePatterns.map((p) => String(p || '').toLowerCase().trim()).filter(Boolean);
        }
        if (typeof saved.humanTakeoverThresholdPx === 'number' && Number.isFinite(saved.humanTakeoverThresholdPx)) {
          next.humanTakeoverThresholdPx = Math.max(40, Math.min(2000, saved.humanTakeoverThresholdPx));
        }
        if (typeof saved.humanTakeoverCooldownMs === 'number' && Number.isFinite(saved.humanTakeoverCooldownMs)) {
          next.humanTakeoverCooldownMs = Math.max(500, Math.min(300_000, saved.humanTakeoverCooldownMs));
        }
        if (typeof saved.maxFrameWidth === 'number' && Number.isFinite(saved.maxFrameWidth)) {
          next.maxFrameWidth = Math.max(320, Math.min(3840, Math.round(saved.maxFrameWidth)));
        }
        if (typeof saved.jpegQuality === 'number' && Number.isFinite(saved.jpegQuality)) {
          next.jpegQuality = Math.max(20, Math.min(95, Math.round(saved.jpegQuality)));
        }
        // Never restore killSwitchEngaged across process restarts automatically
        this.policy = next;
      }
    } catch {}
    return this.getPolicy();
  }

  private savePersistedPolicy(): void {
    const filePath = this.getEffectivePolicyPath();
    if (!filePath) return;
    try {
      const durable = {
        allowApps: this.policy.allowApps,
        blockedApps: this.policy.blockedApps,
        blockedTitlePatterns: this.policy.blockedTitlePatterns,
        humanTakeoverThresholdPx: this.policy.humanTakeoverThresholdPx,
        humanTakeoverCooldownMs: this.policy.humanTakeoverCooldownMs,
        maxFrameWidth: this.policy.maxFrameWidth,
        jpegQuality: this.policy.jpegQuality,
      };
      writeJsonAtomic(filePath, durable);
    } catch {}
  }

  public static getInstance(): ComputerUseGuard {
    if (!ComputerUseGuard.instance) {
      ComputerUseGuard.instance = new ComputerUseGuard();
    }
    return ComputerUseGuard.instance;
  }

  private createDefaultPolicy(): DesktopPolicyConfig {
    return {
      killSwitchEngaged: false,
      allowApps: [],
      blockedApps: [...DEFAULT_BLOCKED_APPS],
      blockedTitlePatterns: [...DEFAULT_BLOCKED_TITLE_PATTERNS],
      humanTakeoverThresholdPx: 180,
      humanTakeoverCooldownMs: 10_000,
      maxFrameWidth: 1280,
      jpegQuality: 70,
    };
  }

  public reset(): void {
    this.policy = this.createDefaultPolicy();
    this.lastAgentCursor = null;
    this.takeoverPausedUntil = 0;
    this.forceTakeoverCheckForTests = false;
    this.customPolicyFilePath = null;
  }

  public setForceTakeoverCheckForTests(enabled: boolean): void {
    this.forceTakeoverCheckForTests = Boolean(enabled);
  }

  public engageKillSwitch(reason: string = 'Manual emergency stop'): DesktopPolicyConfig {
    this.policy.killSwitchEngaged = true;
    this.policy.killSwitchReason = String(reason || 'Manual emergency stop');
    this.policy.killSwitchUpdatedAt = new Date().toISOString();
    return this.getPolicy();
  }

  public resumeKillSwitch(): DesktopPolicyConfig {
    this.policy.killSwitchEngaged = false;
    this.policy.killSwitchReason = undefined;
    this.policy.killSwitchUpdatedAt = new Date().toISOString();
    this.takeoverPausedUntil = 0;
    this.lastAgentCursor = null;
    return this.getPolicy();
  }

  public isKillSwitchEngaged(): boolean {
    return this.policy.killSwitchEngaged;
  }

  public getPolicy(): DesktopPolicyConfig {
    return {
      ...this.policy,
      allowApps: [...this.policy.allowApps],
      blockedApps: [...this.policy.blockedApps],
      blockedTitlePatterns: [...this.policy.blockedTitlePatterns],
    };
  }

  public setAllowApps(apps: string[]): DesktopPolicyConfig {
    this.policy.allowApps = Array.isArray(apps)
      ? apps.map((a) => String(a || '').trim()).filter(Boolean)
      : [];
    this.savePersistedPolicy();
    return this.getPolicy();
  }

  public setPolicy(partial: Partial<DesktopPolicyConfig>): DesktopPolicyConfig {
    if (!partial || typeof partial !== 'object') return this.getPolicy();
    if (typeof partial.killSwitchEngaged === 'boolean') {
      if (partial.killSwitchEngaged) {
        this.engageKillSwitch(partial.killSwitchReason || 'Updated by policy');
      } else {
        this.resumeKillSwitch();
      }
    }
    if (Array.isArray(partial.allowApps)) {
      this.policy.allowApps = partial.allowApps.map((a) => String(a || '').trim()).filter(Boolean);
    }
    if (Array.isArray(partial.blockedApps)) {
      this.policy.blockedApps = partial.blockedApps.map((a) => String(a || '').toLowerCase().trim()).filter(Boolean);
    }
    if (Array.isArray(partial.blockedTitlePatterns)) {
      this.policy.blockedTitlePatterns = partial.blockedTitlePatterns.map((p) => String(p || '').toLowerCase().trim()).filter(Boolean);
    }
    if (typeof partial.humanTakeoverThresholdPx === 'number' && Number.isFinite(partial.humanTakeoverThresholdPx)) {
      this.policy.humanTakeoverThresholdPx = Math.max(40, Math.min(2000, partial.humanTakeoverThresholdPx));
    }
    if (typeof partial.humanTakeoverCooldownMs === 'number' && Number.isFinite(partial.humanTakeoverCooldownMs)) {
      this.policy.humanTakeoverCooldownMs = Math.max(500, Math.min(300_000, partial.humanTakeoverCooldownMs));
    }
    if (typeof partial.maxFrameWidth === 'number' && Number.isFinite(partial.maxFrameWidth)) {
      this.policy.maxFrameWidth = Math.max(320, Math.min(3840, Math.round(partial.maxFrameWidth)));
    }
    if (typeof partial.jpegQuality === 'number' && Number.isFinite(partial.jpegQuality)) {
      this.policy.jpegQuality = Math.max(20, Math.min(95, Math.round(partial.jpegQuality)));
    }
    this.savePersistedPolicy();
    return this.getPolicy();
  }

  public checkSensitiveWindow(win: { processName?: string; title?: string } | null | undefined): GuardDecision {
    if (!win) return { allowed: true };
    const proc = String(win.processName || '').toLowerCase();
    const title = String(win.title || '').toLowerCase();

    for (const blockedApp of this.policy.blockedApps) {
      if (!blockedApp) continue;
      if (proc === blockedApp || proc.includes(blockedApp)) {
        return {
          allowed: false,
          code: 'SENSITIVE_APP_BLOCKED',
          reason: `Blocked sensitive application "${win.processName}" from desktop automation.`,
        };
      }
    }

    const isBrowser = /(chrome|msedge|edge|firefox|brave|whale|opera|vivaldi|chromium)/.test(proc);
    const isWebmailTitle = isBrowser && /(?:-\s*gmail\s*-\s*|\boutlook\b.*\bmail\b|\bnaver\s*mail\b|받은편지함)/i.test(title);
    const webmailSubjectExempt = new Set(['결제', 'payment']);

    for (const pattern of this.policy.blockedTitlePatterns) {
      if (!pattern) continue;
      if (isWebmailTitle && webmailSubjectExempt.has(pattern)) continue;
      if (title.includes(pattern)) {
        return {
          allowed: false,
          code: 'SENSITIVE_APP_BLOCKED',
          reason: `Blocked sensitive window title matching "${pattern}" ("${win.title}").`,
        };
      }
    }

    return { allowed: true };
  }

  public checkWindowAllowed(win: { processName?: string; title?: string } | null | undefined): GuardDecision {
    if (this.policy.killSwitchEngaged) {
      return {
        allowed: false,
        code: 'KILL_SWITCH_ENGAGED',
        reason: `Emergency Kill-Switch is engaged (${this.policy.killSwitchReason || 'stopped'}). Resume before controlling desktop.`,
      };
    }

    const sensitiveCheck = this.checkSensitiveWindow(win);
    if (!sensitiveCheck.allowed) {
      return sensitiveCheck;
    }

    if (this.policy.allowApps.length > 0) {
      if (!win) {
        return {
          allowed: false,
          code: 'SCOPE_LOCK_VIOLATION',
          reason: `Window Scope Lock is active ([${this.policy.allowApps.join(', ')}]), but no active window could be identified.`,
        };
      }
      const proc = String(win.processName || '').toLowerCase();
      const title = String(win.title || '').toLowerCase();
      const matched = this.policy.allowApps.some((allow) => {
        const needle = allow.toLowerCase();
        return proc.includes(needle) || title.includes(needle);
      });
      if (!matched) {
        return {
          allowed: false,
          code: 'SCOPE_LOCK_VIOLATION',
          reason: `Active window "${win.processName || win.title}" (${win.title || 'untitled'}) is outside Window Scope Lock [${this.policy.allowApps.join(', ')}].`,
        };
      }
    }

    return { allowed: true };
  }

  public checkHotkeyAllowed(keys: string, allowRisky: boolean = false): GuardDecision {
    if (this.policy.killSwitchEngaged) {
      return {
        allowed: false,
        code: 'KILL_SWITCH_ENGAGED',
        reason: `Emergency Kill-Switch is engaged (${this.policy.killSwitchReason || 'stopped'}).`,
      };
    }

    const normalized = normalizeHotkeyCombo(keys);
    if (!allowRisky && RISKY_HOTKEY_TOKENS.has(normalized)) {
      return {
        allowed: false,
        code: 'RISKY_HOTKEY_BLOCKED',
        reason: `Risky system hotkey "${normalized}" is blocked by default safety policy.`,
      };
    }

    return { allowed: true };
  }

  public recordAgentCursorMove(pxX: number, pxY: number): void {
    this.lastAgentCursor = {
      x: pxX,
      y: pxY,
      at: Date.now(),
    };
  }

  public checkHumanTakeover(
    currentCursor: { x: number; y: number } | null,
    opts?: { mode?: 'pointer' | 'keyboard' }
  ): GuardDecision {
    if (this.policy.killSwitchEngaged) {
      return {
        allowed: false,
        code: 'KILL_SWITCH_ENGAGED',
        reason: `Emergency Kill-Switch is engaged (${this.policy.killSwitchReason || 'stopped'}).`,
      };
    }

    const now = Date.now();
    if (this.takeoverPausedUntil > now) {
      const waitSec = Math.ceil((this.takeoverPausedUntil - now) / 1000);
      return {
        allowed: false,
        code: 'HUMAN_TAKEOVER_DETECTED',
        reason: `Human mouse takeover detected; automation paused for ${waitSec}s (or call resume).`,
      };
    }

    // Keyboard input (typeText / sendHotkey) does not depend on cursor coordinates; avoid dual-monitor false lockouts
    // while keeping active takeover cooldown & window checks enforced above.
    if (opts?.mode === 'keyboard') {
      return { allowed: true };
    }

    if (isTestEnvironment() && !this.forceTakeoverCheckForTests) {
      return { allowed: true };
    }

    if (!currentCursor || !this.lastAgentCursor) {
      return { allowed: true };
    }

    // Only treat unexpected cursor movement inside a recent 4-second automation window as human takeover
    if (now - this.lastAgentCursor.at <= 4000) {
      const dist = Math.hypot(currentCursor.x - this.lastAgentCursor.x, currentCursor.y - this.lastAgentCursor.y);
      if (dist > this.policy.humanTakeoverThresholdPx) {
        this.takeoverPausedUntil = now + this.policy.humanTakeoverCooldownMs;
        return {
          allowed: false,
          code: 'HUMAN_TAKEOVER_DETECTED',
          reason: `Human mouse takeover detected (cursor moved ${Math.round(dist)}px unexpectedly). Pausing automation for ${Math.round(this.policy.humanTakeoverCooldownMs / 1000)}s.`,
        };
      }
    }

    return { allowed: true };
  }
}

export const computerUseGuard = ComputerUseGuard.getInstance();
export default computerUseGuard;
