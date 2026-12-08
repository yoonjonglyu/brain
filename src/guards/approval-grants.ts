// src/guards/approval-grants.ts
// Smart HITL Authorization: Persistent & Session-Scoped Approval Grants + Unattended Task Support

import path from 'path';
import PATHS from '../infra/paths.js';
import logger from '../infra/log/index.js';
import { readJson, writeJsonAtomic } from '../infra/fs-utils.js';
import { defaultShellSecurityPolicy } from './policies/shell-policy.js';

const SAFE_DEV_SHELL_BINARIES = new Set([
  'node',
  'npm',
  'pnpm',
  'npx',
  'tsx',
  'tsc',
  'python',
  'python3',
  'pytest',
  'pip',
  'uv',
  'cargo',
  'go',
  'git',
  'rg',
  'get-childitem',
  'select-object',
  'test-path',
  'write-output',
  'tasklist',
  'where',
  'which',
  'ps',
  'hostname',
]);

const INTERPRETER_BINARIES = new Set(['node', 'python', 'python3', 'npx', 'tsx']);
const SAFE_INTERPRETER_ARGS = /^(?:--?v(?:ersion)?|--?h(?:elp)?|--check)$/i;

const SAFE_PIPE_FILTER_BINARIES = new Set([
  'grep',
  'findstr',
  'head',
  'tail',
  'wc',
  'sort',
  'uniq',
  'find',
  'cat',
  'type',
  'more',
  'select-string',
  'select-object',
  'measure-object',
  'format-table',
  'format-list',
]);

const DESTRUCTIVE_SHELL_PATTERN =
  /(?:rm\s+-r[f]?|del\s+\/f|remove-item\s+.*-recurse|format\s+|mkfs\b|shutdown\b|reboot\b|&&|\|\||[;&`]|\$\(|>>?)/i;

function extractShellBinName(stage: string): string {
  const firstToken = stage.trim().split(/\s+/)[0] || '';
  return path
    .basename(firstToken.replace(/^["']|["']$/g, ''))
    .replace(/\.(exe|cmd|bat)$/i, '')
    .toLowerCase();
}

export type ApprovalMode = 'manual' | 'auto' | 'turbo';
export type ApprovalScope = 'once' | 'session' | 'always';

const HARDLINE_SHELL_BLOCKLIST: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /(?:^|[;&|]\s*)rm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/(?:\*|\s|$)|~\/?(?:\s|$)|\$HOME\/?(?:\s|$)|[a-z]:[\\/]{1,2}(?:\*|\s|$))/i,
    reason: 'Catastrophic recursive root/home deletion (rm -rf)',
  },
  {
    pattern: /(?:^|[;&|]\s*)(?:rd|rmdir)\s+\/s\s+\/q\s+[a-z]:[\\/]{1,2}(?:\s|$)/i,
    reason: 'Catastrophic recursive drive deletion (rd /s /q)',
  },
  {
    pattern: /(?:^|[;&|]\s*)remove-item\s+.*-recurse.*(?:[a-z]:[\\/]{1,2}(?:["'\s]|$)|\$env:userprofile)/i,
    reason: 'Catastrophic PowerShell recursive root/profile deletion',
  },
  {
    pattern: /(?:^|[;&|]\s*)(?:mkfs(?:\.[a-z0-9]+)?|format\s+[a-z]:|dd\s+if=.*\bof=\/dev\/(?:sd|nvme|hd|disk))/i,
    reason: 'Raw disk formatting or block device overwrite',
  },
  {
    pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
    reason: 'Shell fork bomb',
  },
  {
    pattern: /(?:^|[;&|]\s*)(?:shutdown|reboot|poweroff|halt)\b/i,
    reason: 'Host system shutdown or reboot',
  },
  {
    pattern: /(?:curl|wget)\s+[^|]+\|\s*(?:sudo\s+)?(?:sh|bash|zsh|pwsh|powershell)\b/i,
    reason: 'Unverified remote script pipe-to-shell execution',
  },
  {
    pattern: /\b(?:iex|invoke-expression)\s*\(\s*(?:irm|iwr|invoke-restmethod|invoke-webrequest)\b/i,
    reason: 'Unverified remote PowerShell script execution (iex/irm)',
  },
];

export interface GrantSignatures {
  exactSig: string;
  patternSig: string;
  toolSig: string;
}

export interface PersistentGrantStore {
  updatedAt: string;
  mode?: ApprovalMode;
  grants: string[];
}

/**
 * Enforces the Doll autonomous sandbox allowlist (fail-closed when unattendedDoll is true).
 */
export function isDollToolAllowed(
  session: any,
  tc: { skill?: string; skillName?: string }
): boolean {
  if (session?.context?.unattendedDoll !== true) {
    return true;
  }
  const allowed = session?.context?.dollAllowedTools;
  if (!Array.isArray(allowed) || allowed.length === 0) {
    return false;
  }
  const skillKey = String(tc?.skill || '').trim();
  const fnKey = String(tc?.skillName || '').trim();
  if (!skillKey) return false;
  const fullKey = fnKey ? `${skillKey}.${fnKey}` : skillKey;
  for (const rawEntry of allowed) {
    const entry = String(rawEntry || '').trim();
    if (!entry) continue;
    if (entry === fullKey || entry === skillKey || entry === `${skillKey}.*`) {
      return true;
    }
  }
  return false;
}

function stableArgsString(args: any): string {
  if (!args || typeof args !== 'object') return String(args ?? '');
  const sortedKeys = Object.keys(args).sort();
  const normalized: Record<string, any> = {};
  for (const k of sortedKeys) {
    normalized[k] = args[k];
  }
  return JSON.stringify(normalized);
}

export class ApprovalGrantManager {
  private static instance: ApprovalGrantManager | null = null;
  private _customFilePath?: string;
  private _loadedPath?: string;
  private _grants = new Set<string>();
  private _mode: ApprovalMode = 'auto';

  public static getInstance(): ApprovalGrantManager {
    if (!ApprovalGrantManager.instance) {
      ApprovalGrantManager.instance = new ApprovalGrantManager();
    }
    return ApprovalGrantManager.instance;
  }

  get filePath(): string {
    return this._customFilePath || path.join(PATHS.data, 'approval_grants.json');
  }

  set filePath(p: string) {
    this._customFilePath = p;
    this._loadedPath = undefined;
    this._grants.clear();
    this._mode = 'auto';
  }

  private _ensureLoaded(): void {
    const targetPath = this.filePath;
    if (this._loadedPath === targetPath) return;

    this._loadedPath = targetPath;
    this._grants.clear();
    this._mode = 'auto';
    try {
      const data = readJson<PersistentGrantStore>(targetPath);
      if (data && (data.mode === 'manual' || data.mode === 'auto' || data.mode === 'turbo')) {
        this._mode = data.mode;
      }
      if (data && Array.isArray(data.grants)) {
        for (const g of data.grants) {
          if (typeof g === 'string' && g.trim()) {
            this._grants.add(g.trim());
          }
        }
      }
    } catch (err: any) {
      logger.debug(`[ApprovalGrants] Failed loading grants from ${targetPath}: ${err?.message || err}`);
    }
  }

  private _persist(): void {
    const targetPath = this.filePath;
    try {
      const payload: PersistentGrantStore = {
        updatedAt: new Date().toISOString(),
        mode: this._mode,
        grants: Array.from(this._grants).slice(-200),
      };
      writeJsonAtomic(targetPath, payload);
    } catch (err: any) {
      logger.debug(`[ApprovalGrants] Failed saving grants to ${targetPath}: ${err?.message || err}`);
    }
  }

  public normalizeMode(raw: string): ApprovalMode | null {
    const v = String(raw || '').trim().toLowerCase();
    if (v === 'manual' || v === 'strict' || v === 'review') return 'manual';
    if (v === 'auto' || v === 'smart' || v === 'default') return 'auto';
    if (v === 'turbo' || v === 'yolo' || v === 'off') return 'turbo';
    return null;
  }

  public getMode(session?: any): ApprovalMode {
    const sessionMode = session?.context?.approvalMode;
    if (sessionMode === 'manual' || sessionMode === 'auto' || sessionMode === 'turbo') {
      return sessionMode;
    }
    this._ensureLoaded();
    return this._mode;
  }

  public setMode(mode: ApprovalMode, session?: any, persistGlobal: boolean = true): ApprovalMode {
    if (session && typeof session === 'object') {
      if (!session.context) session.context = {};
      session.context.approvalMode = mode;
    }
    if (persistGlobal) {
      this._ensureLoaded();
      this._mode = mode;
      this._persist();
    }
    return mode;
  }

  /**
   * Unconditional hardline blocklist evaluated BEFORE any mode (including turbo/yolo),
   * allowlist, or unattended cron policy. Cannot be overridden.
   */
  public checkHardlineBlock(tc: { skill: string; skillName: string; args?: any }): {
    blocked: boolean;
    reason?: string;
  } {
    if (!tc) return { blocked: false };
    if (tc.skill === 'shell' && tc.skillName === 'executeCommandAsync') {
      const rawCmd = String(tc.args?.command || tc.args?.cmd || '').trim();
      if (!rawCmd) return { blocked: false };
      for (const rule of HARDLINE_SHELL_BLOCKLIST) {
        if (rule.pattern.test(rawCmd)) {
          return { blocked: true, reason: rule.reason };
        }
      }
    }
    return { blocked: false };
  }

  /**
   * Computes deterministic exact, pattern, and tool-level signatures for HITL matching.
   */
  public normalizeGrantSignature(tc: { skill: string; skillName: string; args?: any }): GrantSignatures {
    const skill = String(tc?.skill || '').trim();
    const skillName = String(tc?.skillName || '').trim();
    const args = tc?.args || {};
    const toolSig = `${skill}.${skillName}`;

    if (skill === 'shell' && skillName === 'executeCommandAsync') {
      const rawCmd = String(args.command || args.cmd || '').trim().replace(/\s+/g, ' ');
      const exactSig = `${toolSig}:${rawCmd}`;
      let patternSig = exactSig;

      if (rawCmd && !DESTRUCTIVE_SHELL_PATTERN.test(rawCmd)) {
        const stages = rawCmd.split('|').map((s) => s.trim()).filter(Boolean);
        if (stages.length > 0) {
          const firstBin = extractShellBinName(stages[0]);
          const tailSafe = stages.slice(1).every((stage) => {
            const bin = extractShellBinName(stage);
            return Boolean(bin) && (SAFE_DEV_SHELL_BINARIES.has(bin) || SAFE_PIPE_FILTER_BINARIES.has(bin));
          });
          if (firstBin && SAFE_DEV_SHELL_BINARIES.has(firstBin) && tailSafe) {
            const firstStageTokens = stages[0].trim().split(/\s+/).slice(1);
            const gitSafe = firstBin !== 'git' || !defaultShellSecurityPolicy.disallowedGitArgs.test(rawCmd);
            const interpSafe =
              !INTERPRETER_BINARIES.has(firstBin) ||
              (firstStageTokens.length > 0 && firstStageTokens.every((tok) => SAFE_INTERPRETER_ARGS.test(tok)));
            if (gitSafe && interpSafe) {
              patternSig = `${toolSig}:bin:${firstBin}`;
            }
          }
        }
      }

      return { exactSig, patternSig, toolSig };
    }

    if (skill === 'file' && (skillName === 'deleteFileAsync' || skillName === 'writeFileAsync')) {
      const rawTarget = String(args.filePath || args.path || '').trim();
      const normPath = rawTarget ? path.normalize(rawTarget).toLowerCase() : '';
      const exactSig = `${toolSig}:path:${normPath}`;
      const parentDir = normPath ? path.dirname(normPath) : '';
      const patternSig = parentDir && parentDir !== '.' ? `${toolSig}:dir:${parentDir}` : exactSig;
      return { exactSig, patternSig, toolSig };
    }

    const exactSig = `${toolSig}:${stableArgsString(args)}`;
    return { exactSig, patternSig: exactSig, toolSig };
  }

  /**
   * Checks whether a tool call is pre-authorized via approval mode, unattended execution policy, or prior approvals.
   */
  public isPreAuthorized(session: any, tc: { skill: string; skillName: string; args?: any }): {
    authorized: boolean;
    blocked?: boolean;
    reason?: string;
  } {
    const hardline = this.checkHardlineBlock(tc);
    if (hardline.blocked) {
      return { authorized: false, blocked: true, reason: hardline.reason };
    }

    const ctx = session?.context;
    if (ctx?.unattendedDoll === true && !isDollToolAllowed(session, tc)) {
      return { authorized: false, blocked: true, reason: 'doll_tool_not_allowed' };
    }
    if (
      ctx &&
      ctx.requireHitl !== true &&
      (ctx.unattended === true || ctx.unattendedCron === true || ctx.autoApproveHitl === true)
    ) {
      return { authorized: true, reason: 'unattended_task' };
    }

    const mode = this.getMode(session);
    if (mode === 'turbo' && ctx?.requireHitl !== true) {
      return { authorized: true, reason: 'turbo_mode' };
    }

    const { exactSig, patternSig, toolSig } = this.normalizeGrantSignature(tc);
    const sessionGrants = new Set<string>(
      Array.isArray(ctx?.approvedGrants) ? ctx.approvedGrants.map(String) : []
    );

    if (sessionGrants.has(exactSig) || sessionGrants.has(patternSig) || sessionGrants.has(toolSig)) {
      return { authorized: true, reason: 'session_or_persistent_grant' };
    }

    this._ensureLoaded();
    if (this._grants.has(exactSig) || this._grants.has(patternSig) || this._grants.has(toolSig)) {
      return { authorized: true, reason: 'session_or_persistent_grant' };
    }

    return { authorized: false };
  }

  /**
   * Records a user HITL approval according to scope:
   * - 'once': single execution only, no grant stored
   * - 'session': stored in session.context.approvedGrants only
   * - 'always' (default): stored in both session and persistent approval_grants.json
   */
  public recordApproval(
    session: any,
    tc: { skill: string; skillName: string; args?: any },
    feedback: string = '',
    scope?: ApprovalScope
  ): void {
    const fb = String(feedback || '').trim();
    let effectiveScope: ApprovalScope = scope || 'always';
    if (!scope) {
      if (/^(?:once|1회|이번만)$/i.test(fb)) {
        effectiveScope = 'once';
      } else if (/^(?:session|세션|이번\s*세션)$/i.test(fb)) {
        effectiveScope = 'session';
      }
    }

    if (effectiveScope === 'once') {
      return;
    }

    const { exactSig, patternSig, toolSig } = this.normalizeGrantSignature(tc);
    const toGrant = [exactSig];
    if (patternSig !== exactSig) {
      toGrant.push(patternSig);
    }
    if (/(?:\b(always|all)\b|항상|계속)/i.test(fb)) {
      toGrant.push(toolSig);
    }

    if (session && typeof session === 'object') {
      if (!session.context) session.context = {};
      const existing: string[] = Array.isArray(session.context.approvedGrants)
        ? session.context.approvedGrants
        : [];
      session.context.approvedGrants = Array.from(new Set([...existing, ...toGrant])).slice(-100);
    }

    if (effectiveScope === 'session') {
      return;
    }

    this._ensureLoaded();
    let changed = false;
    for (const g of toGrant) {
      if (!this._grants.has(g)) {
        this._grants.add(g);
        changed = true;
      }
    }
    if (changed) {
      this._persist();
    }
  }

  public listGrants(): string[] {
    this._ensureLoaded();
    return Array.from(this._grants);
  }

  public revokeGrant(target: string, session?: any): { removed: string | null } {
    const clean = String(target || '').trim();
    if (!clean) return { removed: null };
    this._ensureLoaded();

    const list = Array.from(this._grants);
    let matched: string | null = null;
    if (/^\d+$/.test(clean)) {
      const idx = Number(clean) - 1;
      if (idx >= 0 && idx < list.length) {
        matched = list[idx];
      }
    } else {
      matched = list.find((g) => g === clean) || list.find((g) => g.toLowerCase().includes(clean.toLowerCase())) || null;
    }

    if (matched) {
      this._grants.delete(matched);
      this._persist();
    }
    if (session?.context && Array.isArray(session.context.approvedGrants)) {
      const targetToRemove = matched || clean;
      session.context.approvedGrants = session.context.approvedGrants.filter(
        (g: string) => g !== targetToRemove && (!matched ? !g.toLowerCase().includes(clean.toLowerCase()) : true)
      );
    }
    return { removed: matched };
  }

  public clearGrants(session?: any): number {
    this._ensureLoaded();
    const count = this._grants.size;
    this._grants.clear();
    this._persist();
    if (session?.context && Array.isArray(session.context.approvedGrants)) {
      session.context.approvedGrants = [];
    }
    return count;
  }
}

export const approvalGrantManager = ApprovalGrantManager.getInstance();
export default approvalGrantManager;
