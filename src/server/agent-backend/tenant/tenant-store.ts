// src/server/agent-backend/tenant/tenant-store.ts
// SQLite WAL Multi-Tenant & API Key Storage Engine

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import { PATHS } from '../../../infra/paths';
import type { Tenant, ApiKeyRecord, TenantTier } from '../types';

export class TenantStore {
  private static instance: TenantStore | null = null;

  public static getInstance(dbDir?: string): TenantStore {
    if (!TenantStore.instance) {
      TenantStore.instance = new TenantStore(dbDir);
    }
    return TenantStore.instance;
  }

  private _dbDir: string;
  private _db: Database.Database | null = null;

  // In-memory rate limiting sliding window (tenantId -> timestamp[])
  private _rateWindows: Map<string, number[]> = new Map();

  constructor(dbDir?: string) {
    this._dbDir = dbDir || path.join(PATHS.data, 'backend');
  }

  public get db(): Database.Database {
    if (!this._db) {
      this._initDb();
    }
    return this._db!;
  }

  private _initDb(): void {
    if (!fs.existsSync(this._dbDir)) {
      fs.mkdirSync(this._dbDir, { recursive: true });
    }
    const dbPath = path.join(this._dbDir, 'tenants.db');
    this._db = new Database(dbPath);
    this._db.pragma('journal_mode = WAL');
    this._db.pragma('busy_timeout = 5000');
    this._db.pragma('synchronous = NORMAL');

    this._db.exec(`
      CREATE TABLE IF NOT EXISTS tenants (
        tenant_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        tier TEXT NOT NULL,
        rate_limits TEXT NOT NULL,
        quotas TEXT NOT NULL,
        metadata TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        key_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        hashed_key TEXT NOT NULL UNIQUE,
        prefix TEXT NOT NULL,
        label TEXT NOT NULL,
        scopes TEXT NOT NULL,
        expires_at TEXT,
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        FOREIGN KEY (tenant_id) REFERENCES tenants(tenant_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(hashed_key);
      CREATE INDEX IF NOT EXISTS idx_api_keys_tenant ON api_keys(tenant_id);
    `);

    // Ensure default system tenant exists for zero-config local operation
    this._ensureDefaultTenant();
  }

  private _ensureDefaultTenant(): void {
    const existing = this.getTenant('tenant_default');
    if (!existing) {
      this.createTenant({
        tenantId: 'tenant_default',
        name: 'Default System Tenant',
        tier: 'enterprise',
        rateLimits: { requestsPerMinute: 600, maxConcurrentJobs: 10 },
        quotas: { monthlyTokens: 100_000_000, usedTokens: 0 },
        metadata: { isDefault: true },
      });
    }
  }

  public createTenant(data: {
    tenantId?: string;
    name: string;
    tier?: TenantTier;
    rateLimits?: { requestsPerMinute: number; maxConcurrentJobs: number };
    quotas?: { monthlyTokens: number; usedTokens?: number };
    metadata?: Record<string, any>;
  }): Tenant {
    const now = new Date().toISOString();
    const tenant: Tenant = {
      tenantId: data.tenantId || `tenant_${crypto.randomBytes(6).toString('hex')}`,
      name: data.name,
      tier: data.tier || 'pro',
      rateLimits: data.rateLimits || { requestsPerMinute: 120, maxConcurrentJobs: 3 },
      quotas: {
        monthlyTokens: data.quotas?.monthlyTokens || 10_000_000,
        usedTokens: data.quotas?.usedTokens || 0,
      },
      metadata: data.metadata || {},
      createdAt: now,
      updatedAt: now,
    };

    const stmt = this.db.prepare(`
      INSERT INTO tenants (tenant_id, name, tier, rate_limits, quotas, metadata, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      tenant.tenantId,
      tenant.name,
      tenant.tier,
      JSON.stringify(tenant.rateLimits),
      JSON.stringify(tenant.quotas),
      JSON.stringify(tenant.metadata),
      tenant.createdAt,
      tenant.updatedAt
    );

    return tenant;
  }

  public getTenant(tenantId: string): Tenant | null {
    const row = this.db.prepare('SELECT * FROM tenants WHERE tenant_id = ?').get(tenantId) as any;
    if (!row) return null;
    return this._mapRowToTenant(row);
  }

  public listTenants(): Tenant[] {
    const rows = this.db.prepare('SELECT * FROM tenants ORDER BY created_at DESC').all() as any[];
    return rows.map((r) => this._mapRowToTenant(r));
  }

  public updateTenantQuotas(tenantId: string, usedTokensDelta: number): Tenant | null {
    const tenant = this.getTenant(tenantId);
    if (!tenant) return null;

    tenant.quotas.usedTokens += usedTokensDelta;
    tenant.updatedAt = new Date().toISOString();

    this.db.prepare(`
      UPDATE tenants SET quotas = ?, updated_at = ? WHERE tenant_id = ?
    `).run(JSON.stringify(tenant.quotas), tenant.updatedAt, tenantId);

    return tenant;
  }

  public createApiKey(options: {
    tenantId: string;
    label: string;
    scopes?: string[];
    expiresInDays?: number;
  }): { rawKey: string; record: ApiKeyRecord } {
    const tenant = this.getTenant(options.tenantId);
    if (!tenant) {
      throw new Error(`Tenant '${options.tenantId}' not found.`);
    }

    const rawSecret = crypto.randomBytes(24).toString('base64url');
    const rawKey = `bk_live_${rawSecret}`;
    const prefix = rawKey.substring(0, 12);
    const hashedKey = crypto.createHash('sha256').update(rawKey).digest('hex');
    const keyId = `key_${crypto.randomBytes(8).toString('hex')}`;
    const now = new Date();
    const expiresAt = options.expiresInDays
      ? new Date(now.getTime() + options.expiresInDays * 86400000).toISOString()
      : null;

    const record: ApiKeyRecord = {
      keyId,
      tenantId: options.tenantId,
      hashedKey,
      prefix,
      label: options.label,
      scopes: options.scopes || ['chat', 'jobs'],
      expiresAt,
      createdAt: now.toISOString(),
      lastUsedAt: null,
    };

    this.db.prepare(`
      INSERT INTO api_keys (key_id, tenant_id, hashed_key, prefix, label, scopes, expires_at, created_at, last_used_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.keyId,
      record.tenantId,
      record.hashedKey,
      record.prefix,
      record.label,
      JSON.stringify(record.scopes),
      record.expiresAt,
      record.createdAt,
      record.lastUsedAt
    );

    return { rawKey, record };
  }

  public verifyApiKey(rawKey: string): { tenant: Tenant; apiKey: ApiKeyRecord } | null {
    const hashedKey = crypto.createHash('sha256').update(rawKey).digest('hex');
    const keyRow = this.db.prepare('SELECT * FROM api_keys WHERE hashed_key = ?').get(hashedKey) as any;
    if (!keyRow) return null;

    // Check expiration
    if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() < Date.now()) {
      return null;
    }

    const tenant = this.getTenant(keyRow.tenant_id);
    if (!tenant) return null;

    // Update last used timestamp
    const now = new Date().toISOString();
    this.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE key_id = ?').run(now, keyRow.key_id);

    const apiKey: ApiKeyRecord = {
      keyId: keyRow.key_id,
      tenantId: keyRow.tenant_id,
      hashedKey: keyRow.hashed_key,
      prefix: keyRow.prefix,
      label: keyRow.label,
      scopes: JSON.parse(keyRow.scopes),
      expiresAt: keyRow.expires_at,
      createdAt: keyRow.created_at,
      lastUsedAt: now,
    };

    return { tenant, apiKey };
  }

  public checkRateLimit(tenantId: string): { allowed: boolean; retryAfterSec?: number } {
    const tenant = this.getTenant(tenantId);
    if (!tenant) return { allowed: false, retryAfterSec: 60 };

    const maxRpm = tenant.rateLimits.requestsPerMinute || 60;
    const now = Date.now();
    const windowStart = now - 60_000;

    let timestamps = this._rateWindows.get(tenantId) || [];
    timestamps = timestamps.filter((t) => t > windowStart);

    if (timestamps.length >= maxRpm) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    timestamps.push(now);
    this._rateWindows.set(tenantId, timestamps);
    return { allowed: true };
  }

  private _mapRowToTenant(row: any): Tenant {
    return {
      tenantId: row.tenant_id,
      name: row.name,
      tier: row.tier as TenantTier,
      rateLimits: JSON.parse(row.rate_limits),
      quotas: JSON.parse(row.quotas),
      metadata: row.metadata ? JSON.parse(row.metadata) : {},
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public close(): void {
    if (this._db) {
      try {
        this._db.close();
      } catch (_) {}
      this._db = null;
    }
  }
}

export default TenantStore;

