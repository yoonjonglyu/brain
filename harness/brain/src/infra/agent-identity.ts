// src/infra/agent-identity.ts
// Layer-1 SQLite WAL store for short-lived, scoped, individually revocable Agent Identities.
// Never stores raw tokens — only SHA-256 digests + short display prefix.

import crypto from 'crypto';
import path from 'path';
import PATHS from './paths.js';
import logger from './log/index.js';
import { createSqliteDatabase, safeCloseDatabase, type SqliteDatabase } from './sqlite.js';

export interface AgentIdentityRecord {
  identityId: string;
  label: string;
  tokenPrefix: string;
  owner: string;
  maxRiskTier: number;
  allowedSkills: string[] | null;
  allowedPaths: string[] | null;
  allowedDomains: string[] | null;
  expiresAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface IssueIdentityInput {
  label: string;
  owner?: string;
  ttlMinutes?: number;
  maxRiskTier?: number;
  allowedSkills?: string[] | null;
  allowedPaths?: string[] | null;
  allowedDomains?: string[] | null;
}

export interface IssuedIdentity {
  identity: AgentIdentityRecord;
  token: string;
}

export interface IdentityAuthRequest {
  skill: string;
  skillName: string;
  riskTier: number;
  args?: Record<string, unknown> | null;
}

export interface IdentityAuthResult {
  allowed: boolean;
  reason?: string;
  identity?: AgentIdentityRecord;
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(String(raw || '')).digest('hex');
}

function parseJsonArray(raw: unknown): string[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return null;
    const cleaned = parsed.map((v) => String(v || '').trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : null;
  } catch {
    return null;
  }
}

function mapRow(row: any): AgentIdentityRecord {
  return {
    identityId: row.identity_id,
    label: row.label,
    tokenPrefix: row.token_prefix,
    owner: row.owner || 'local',
    maxRiskTier: Number(row.max_risk_tier ?? 2),
    allowedSkills: parseJsonArray(row.allowed_skills),
    allowedPaths: parseJsonArray(row.allowed_paths),
    allowedDomains: parseJsonArray(row.allowed_domains),
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at ?? null,
    revokedReason: row.revoked_reason ?? null,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at ?? null,
  };
}

function matchesDomain(hostname: string, pattern: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const pat = pattern.toLowerCase().replace(/\.$/, '');
  if (!host || !pat) return false;
  if (pat === '*') return true;
  if (pat.startsWith('*.')) {
    const suffix = pat.slice(2);
    return host === suffix || host.endsWith(`.${suffix}`);
  }
  return host === pat;
}

function isWithinAllowedPath(candidate: string, allowedPrefixes: string[]): boolean {
  const resolved = path.resolve(candidate).toLowerCase();
  return allowedPrefixes.some((prefix) => {
    const norm = path.resolve(prefix).toLowerCase();
    return resolved === norm || resolved.startsWith(norm.endsWith(path.sep) ? norm : norm + path.sep);
  });
}

export class AgentIdentityStore {
  private static instance: AgentIdentityStore | null = null;

  public static getInstance(): AgentIdentityStore {
    if (!AgentIdentityStore.instance) {
      AgentIdentityStore.instance = new AgentIdentityStore();
    }
    return AgentIdentityStore.instance;
  }

  private db: SqliteDatabase | null = null;
  private customDbPath?: string;
  private openedPath?: string;

  constructor(customDbPath?: string) {
    this.customDbPath = customDbPath;
  }

  private resolveDbPath(): string {
    return this.customDbPath || path.join(PATHS.data, 'agent_identities.db');
  }

  private ensureDb(): SqliteDatabase {
    const targetPath = this.resolveDbPath();
    if (this.db && (this.db as any).open !== false && this.openedPath === targetPath) {
      return this.db;
    }
    if (this.db) {
      safeCloseDatabase(this.db, 'AgentIdentityStore');
      this.db = null;
    }
    this.db = createSqliteDatabase(targetPath);
    this.openedPath = targetPath;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_identities (
        identity_id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        token_prefix TEXT NOT NULL,
        owner TEXT NOT NULL DEFAULT 'local',
        max_risk_tier INTEGER NOT NULL DEFAULT 2,
        allowed_skills TEXT,
        allowed_paths TEXT,
        allowed_domains TEXT,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        revoked_reason TEXT,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_agent_id_hash ON agent_identities(token_hash);
      CREATE INDEX IF NOT EXISTS idx_agent_id_expires ON agent_identities(expires_at);
    `);
    return this.db;
  }

  public issueIdentity(input: IssueIdentityInput): IssuedIdentity {
    const db = this.ensureDb();
    const label = String(input.label || '').trim() || 'agent';
    const owner = String(input.owner || 'local').trim() || 'local';
    const ttlMinutes = Math.min(10080, Math.max(1, Number(input.ttlMinutes) || 60));
    const maxRiskTier = Math.min(4, Math.max(0, Number.isFinite(input.maxRiskTier) ? Number(input.maxRiskTier) : 2));
    const identityId = `id_${crypto.randomBytes(6).toString('hex')}`;
    const token = `bid_${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = hashToken(token);
    const tokenPrefix = token.slice(0, 10);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();

    const cleanArr = (arr?: string[] | null): string | null => {
      if (!Array.isArray(arr)) return null;
      const cleaned = Array.from(new Set(arr.map((v) => String(v || '').trim()).filter(Boolean)));
      return cleaned.length > 0 ? JSON.stringify(cleaned) : null;
    };

    db.prepare(`
      INSERT INTO agent_identities (
        identity_id, label, token_hash, token_prefix, owner, max_risk_tier,
        allowed_skills, allowed_paths, allowed_domains, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      identityId,
      label,
      tokenHash,
      tokenPrefix,
      owner,
      maxRiskTier,
      cleanArr(input.allowedSkills),
      cleanArr(input.allowedPaths),
      cleanArr(input.allowedDomains),
      expiresAt,
      now.toISOString()
    );

    return {
      identity: this.getIdentity(identityId)!,
      token,
    };
  }

  public getIdentity(identityId: string): AgentIdentityRecord | null {
    if (!identityId) return null;
    try {
      const db = this.ensureDb();
      const row = db
        .prepare('SELECT * FROM agent_identities WHERE identity_id = ?')
        .get(identityId) as any;
      return row ? mapRow(row) : null;
    } catch {
      return null;
    }
  }

  public listIdentities(includeRevoked: boolean = true): AgentIdentityRecord[] {
    try {
      const db = this.ensureDb();
      const rows = (
        includeRevoked
          ? db.prepare('SELECT * FROM agent_identities ORDER BY created_at DESC').all()
          : db.prepare('SELECT * FROM agent_identities WHERE revoked_at IS NULL ORDER BY created_at DESC').all()
      ) as any[];
      return rows.map(mapRow);
    } catch {
      return [];
    }
  }

  public verifyToken(rawToken: string): { valid: boolean; identity?: AgentIdentityRecord; reason?: string } {
    if (!rawToken || !rawToken.startsWith('bid_')) {
      return { valid: false, reason: 'invalid_token_format' };
    }
    try {
      const db = this.ensureDb();
      const row = db
        .prepare('SELECT * FROM agent_identities WHERE token_hash = ?')
        .get(hashToken(rawToken)) as any;
      if (!row) return { valid: false, reason: 'identity_not_found' };
      const id = mapRow(row);
      if (id.revokedAt) return { valid: false, identity: id, reason: 'identity_revoked' };
      if (Date.parse(id.expiresAt) <= Date.now()) {
        return { valid: false, identity: id, reason: 'identity_expired' };
      }
      db.prepare('UPDATE agent_identities SET last_used_at = ? WHERE identity_id = ?').run(
        new Date().toISOString(),
        id.identityId
      );
      return { valid: true, identity: this.getIdentity(id.identityId) || id };
    } catch (err: any) {
      logger.debug(`[AgentIdentityStore] verifyToken failed: ${err?.message || err}`);
      return { valid: false, reason: 'verification_error' };
    }
  }

  public revokeIdentity(identityId: string, reason: string = 'revoked_by_owner'): boolean {
    try {
      const db = this.ensureDb();
      const res = db
        .prepare('UPDATE agent_identities SET revoked_at = ?, revoked_reason = ? WHERE identity_id = ? AND revoked_at IS NULL')
        .run(new Date().toISOString(), String(reason || 'revoked_by_owner').slice(0, 200), identityId);
      return Number(res.changes || 0) > 0;
    } catch {
      return false;
    }
  }

  public checkAuthorization(identityId: string, req: IdentityAuthRequest): IdentityAuthResult {
    const identity = this.getIdentity(identityId);
    if (!identity) {
      return { allowed: false, reason: `Agent identity '${identityId}' does not exist.` };
    }
    if (identity.revokedAt) {
      return {
        allowed: false,
        identity,
        reason: `Agent identity '${identityId}' has been revoked (${identity.revokedReason || 'revoked'}).`,
      };
    }
    if (Date.parse(identity.expiresAt) <= Date.now()) {
      return {
        allowed: false,
        identity,
        reason: `Agent identity '${identityId}' expired at ${identity.expiresAt}.`,
      };
    }
    if (req.riskTier > identity.maxRiskTier) {
      return {
        allowed: false,
        identity,
        reason: `Agent identity '${identityId}' maxRiskTier=${identity.maxRiskTier} cannot execute Tier ${req.riskTier} tool '${req.skill}.${req.skillName}'.`,
      };
    }
    if (identity.allowedSkills && identity.allowedSkills.length > 0) {
      const fullKey = `${req.skill}.${req.skillName}`;
      const permitted =
        identity.allowedSkills.includes('*') ||
        identity.allowedSkills.includes(req.skill) ||
        identity.allowedSkills.includes(fullKey);
      if (!permitted) {
        return {
          allowed: false,
          identity,
          reason: `Agent identity '${identityId}' is not permitted to invoke '${fullKey}' (allowed: [${identity.allowedSkills.join(', ')}]).`,
        };
      }
    }
    const args = req.args && typeof req.args === 'object' ? req.args : {};
    if (identity.allowedPaths && identity.allowedPaths.length > 0) {
      const pathKeys = ['filePath', 'path', 'dirPath', 'targetPath', 'destPath', 'destination'];
      for (const key of pathKeys) {
        const val = (args as Record<string, unknown>)[key];
        if (typeof val === 'string' && val.trim() && !isWithinAllowedPath(val, identity.allowedPaths)) {
          return {
            allowed: false,
            identity,
            reason: `Agent identity '${identityId}' denied path '${val}' outside allowed scope [${identity.allowedPaths.join(', ')}].`,
          };
        }
      }
    }
    if (identity.allowedDomains && identity.allowedDomains.length > 0) {
      const urlKeys = ['url', 'targetUrl', 'link', 'fileUrl'];
      for (const key of urlKeys) {
        const val = (args as Record<string, unknown>)[key];
        if (typeof val === 'string' && /^https?:\/\//i.test(val.trim())) {
          try {
            const host = new URL(val.trim()).hostname.toLowerCase();
            if (!identity.allowedDomains.some((pat) => matchesDomain(host, pat))) {
              return {
                allowed: false,
                identity,
                reason: `Agent identity '${identityId}' denied domain '${host}' outside allowed scope [${identity.allowedDomains.join(', ')}].`,
              };
            }
          } catch {
            return {
              allowed: false,
              identity,
              reason: `Agent identity '${identityId}' denied invalid URL '${val}'.`,
            };
          }
        }
      }
    }

    try {
      const db = this.ensureDb();
      db.prepare('UPDATE agent_identities SET last_used_at = ? WHERE identity_id = ?').run(
        new Date().toISOString(),
        identity.identityId
      );
    } catch {}
    return { allowed: true, identity };
  }

  public close(): void {
    safeCloseDatabase(this.db, 'AgentIdentityStore');
    this.db = null;
    this.openedPath = undefined;
  }
}

export const agentIdentityStore = AgentIdentityStore.getInstance();
export default agentIdentityStore;
