// src/guards/approval-grants.ts
// Smart HITL Authorization: Persistent & Session-Scoped Approval Grants + Unattended Task Support

import path from 'path';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../infra/canonical-json.js';
import PATHS from '../infra/paths.js';
import logger from '../infra/log/index.js';
import { readJson, writeJsonAtomic } from '../infra/fs-utils.js';
import { classifyShellCommand } from './command-classifier.js';
import pathGuard from './path-guard.js';

export type ApprovalMode = 'manual' | 'auto' | 'turbo';
export type ApprovalScope = 'once' | 'session' | 'always';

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
    if (String(session?.sessionId || '').startsWith('saas_')) return 'manual';
    const sessionMode = session?.context?.approvalMode;
    if (sessionMode === 'manual' || sessionMode === 'auto' || sessionMode === 'turbo') {
      return sessionMode;
    }
    this._ensureLoaded();
    return this._mode;
  }

  public setMode(mode: ApprovalMode, session?: any, persistGlobal: boolean = true): ApprovalMode {
    if (String(session?.sessionId || '').startsWith('saas_')) return 'manual';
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
      const cls = classifyShellCommand(rawCmd);
      if (cls.risk === 'hardline_blocked') {
        return { blocked: true, reason: cls.reason };
      }
    }
    return { blocked: false };
  }

  /**
   * Computes deterministic exact, pattern, and tool-level signatures for HITL matching.
   * Uses the shared quote-aware command classifier so wrapped PowerShell read-only commands
   * (e.g. `powershell -Command "Get-ChildItem ..."`) reuse session grants safely.
   */
  public normalizeGrantSignature(
    tc: { skill: string; skillName: string; args?: any },
    session?: any
  ): GrantSignatures {
    const skill = String(tc?.skill || '').trim();
    const skillName = String(tc?.skillName || '').trim();
    const args = tc?.args || {};
    const toolSig = `${skill}.${skillName}`;

    if (String(session?.sessionId || '').startsWith('saas_')) {
      // Never reuse a path-only grant, folded shell text or unscoped local grants.
      const workspace = path.resolve(session.context?.workspaceRoot || pathGuard.getWorkspaceRoot() || '.');
      const payload = canonicalJson([session.context?.tenantId, session.sessionId, workspace,
        tc.skill, tc.skillName, tc.args]);
      const exactSig = 'saas-v3:' + createHash('sha256').update(payload).digest('hex');
      return { exactSig, patternSig: exactSig, toolSig };
    }

    if (skill === 'shell' && skillName === 'executeCommandAsync') {
      const rawCmd = String(args.command || args.cmd || '').trim().replace(/\s+/g, ' ');
      const wsRaw = String(session?.context?.workspaceRoot || pathGuard.getWorkspaceRoot() || '').trim();
      const wsScope = wsRaw ? path.resolve(wsRaw).toLowerCase() : '';
      const scopePrefix = wsScope ? `${toolSig}:ws=${wsScope}` : toolSig;
      const exactSig = `${scopePrefix}:${rawCmd}`;
      let patternSig = exactSig;

      if (rawCmd) {
        const cls = classifyShellCommand(rawCmd);
        const contextUnsafe =
          cls.context.cwdChanged ||
          cls.context.privilegeEscalated ||
          cls.context.hasSubshell ||
          cls.context.hasRedirection;
        const SAFE_BIN_PATTERN_EXECUTABLES = new Set(['git']);
        if (!contextUnsafe && cls.risk === 'read_only' && cls.primaryExecutable) {
          patternSig = `${scopePrefix}:read_only:${cls.primaryExecutable}`;
        } else if (
          !contextUnsafe &&
          cls.risk === 'safe_dev' &&
          cls.primaryExecutable &&
          SAFE_BIN_PATTERN_EXECUTABLES.has(cls.primaryExecutable.toLowerCase())
        ) {
          patternSig = `${scopePrefix}:bin:${cls.primaryExecutable}`;
        }
      }

      return { exactSig, patternSig, toolSig };
    }

    if (skill === 'file' && (skillName === 'deleteFileAsync' || skillName === 'writeFileAsync')) {
      const rawTarget = String(args.filePath || args.path || '').trim();
      const normPath = rawTarget ? path.normalize(rawTarget).toLowerCase() : '';
      const exactSig = `${toolSig}:path:${normPath}`;
      if (skillName === 'deleteFileAsync') {
        return { exactSig, patternSig: exactSig, toolSig };
      }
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
    if (String(session?.sessionId || '').startsWith('saas_')) {
      if (!ctx?.tenantId) return {authorized: false, blocked: true, reason: 'tenant_owner_unbound'};
      const {exactSig} = this.normalizeGrantSignature(tc, session);
      const scoped = Array.isArray(ctx.saasApprovedGrants) ? ctx.saasApprovedGrants : [];
      // Existing v2 grants prove only the exact old JSON ordering. Do not
      // broaden historical authorization or migrate a hash without its inputs.
      const workspace = path.resolve(ctx.workspaceRoot || pathGuard.getWorkspaceRoot() || '.');
      const legacy = 'saas-v2:' + createHash('sha256').update(JSON.stringify([
        ctx.tenantId, session.sessionId, workspace, tc.skill, tc.skillName, tc.args
      ])).digest('hex');
      return scoped.includes(exactSig) || scoped.includes(legacy)
        ? {authorized: true, reason: 'tenant_session_exact_grant'} : {authorized: false};
    }
    if (ctx?.unattendedDoll === true && !isDollToolAllowed(session, tc)) {
      return { authorized: false, blocked: true, reason: 'doll_tool_not_allowed' };
    }
    if (
      ctx &&
      ctx.requireHitl !== true &&
      (ctx.unattended === true || ctx.unattendedCron === true || ctx.autoApproveHitl === true)
    ) {
      if (tc.skill === 'shell' && tc.skillName === 'executeCommandAsync') {
        const rawCmd = String(tc.args?.command || tc.args?.cmd || '').trim();
        const cls = classifyShellCommand(rawCmd);
        if (cls.risk === 'critical') {
          return { authorized: false, reason: 'unattended_requires_confirm_critical' };
        }
      } else if (tc.skill === 'file' && (tc.skillName === 'deleteFileAsync' || tc.skillName === 'deleteDirAsync')) {
        return { authorized: false, reason: 'unattended_requires_confirm_delete' };
      }
      return { authorized: true, reason: 'unattended_task' };
    }

    const mode = this.getMode(session);
    if (mode === 'turbo' && ctx?.requireHitl !== true) {
      // Turbo mode still requires explicit confirmation for destructive/download/encoded-exec commands
      if (tc.skill === 'shell' && tc.skillName === 'executeCommandAsync') {
        const rawCmd = String(tc.args?.command || tc.args?.cmd || '').trim();
        const cls = classifyShellCommand(rawCmd);
        if (cls.risk === 'critical') {
          return { authorized: false, reason: 'turbo_requires_confirm_critical' };
        }
      } else if (tc.skill === 'file' && (tc.skillName === 'deleteFileAsync' || tc.skillName === 'deleteDirAsync')) {
        return { authorized: false, reason: 'turbo_requires_confirm_delete' };
      }
      return { authorized: true, reason: 'turbo_mode' };
    }

    const { exactSig, patternSig, toolSig } = this.normalizeGrantSignature(tc, session);
    const isCriticalShell =
      tc.skill === 'shell' &&
      tc.skillName === 'executeCommandAsync' &&
      classifyShellCommand(String(tc.args?.command || tc.args?.cmd || '').trim()).risk === 'critical';
    const sessionGrants = new Set<string>(
      Array.isArray(ctx?.approvedGrants) ? ctx.approvedGrants.map(String) : []
    );

    if (sessionGrants.has(exactSig) || (!isCriticalShell && (sessionGrants.has(patternSig) || sessionGrants.has(toolSig)))) {
      return { authorized: true, reason: 'session_or_persistent_grant' };
    }

    this._ensureLoaded();
    if (this._grants.has(exactSig) || (!isCriticalShell && (this._grants.has(patternSig) || this._grants.has(toolSig)))) {
      return { authorized: true, reason: 'session_or_persistent_grant' };
    }

    return { authorized: false };
  }

  /**
   * Records a user HITL approval according to scope:
   * - 'once' (default): single execution only, no grant stored
   * - 'session': stored in session.context.approvedGrants only
   * - 'always': stored in both session and persistent approval_grants.json
   */
  public recordApproval(
    session: any,
    tc: { skill: string; skillName: string; args?: any },
    feedback: string = '',
    scope?: ApprovalScope
  ): void {
    const fb = String(feedback || '').trim();
    let effectiveScope: ApprovalScope = scope || 'once';
    if (!scope) {
      if (/^(?:always|항상|영구)$/i.test(fb)) {
        effectiveScope = 'always';
      } else if (/^(?:session|세션|이번\s*세션)$/i.test(fb)) {
        effectiveScope = 'session';
      }
    }

    if (effectiveScope === 'once') {
      return;
    }

    const { exactSig, patternSig } = this.normalizeGrantSignature(tc, session);
    if (String(session?.sessionId || '').startsWith('saas_')) {
      if (!session.context?.tenantId || effectiveScope !== 'session') return;
      const existing = Array.isArray(session.context.saasApprovedGrants) ? session.context.saasApprovedGrants : [];
      session.context.saasApprovedGrants = Array.from(new Set([...existing, exactSig])).slice(-100);
      return;
    }
    const toGrant = [exactSig];
    if (patternSig !== exactSig) {
      toGrant.push(patternSig);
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
    if (String(session?.sessionId || '').startsWith('saas_')) {
      const grants: string[] = session.context?.saasApprovedGrants || [];
      if (!grants.includes(clean)) return { removed: null };
      session.context.saasApprovedGrants = grants.filter(g => g !== clean);
      return { removed: clean };
    }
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
    if (String(session?.sessionId || '').startsWith('saas_')) {
      const count = session.context?.saasApprovedGrants?.length || 0;
      if (session.context) session.context.saasApprovedGrants = [];
      return count;
    }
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
