// src/modules/webhooks/webhook-store.ts
// SQLite WAL Inbound Webhook Registry & HMAC-SHA256 Verification

import path from 'path';
import crypto from 'crypto';
import PATHS from '../../infra/paths.js';
import { createSqliteDatabase, safeCloseDatabase, type SqliteDatabase } from '../../infra/sqlite.js';

export interface WebhookDefinition {
  id: string;
  name: string;
  secret: string;
  targetPlatform: string;
  targetChannelId: string;
  promptTemplate: string;
  enabled: boolean;
  createdAt: string;
}

export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  headers: Record<string, string | string[] | undefined>
): boolean {
  if (!secret || !secret.trim()) return false;

  const directSecret = headers['x-brain-webhook-secret'];
  if (typeof directSecret === 'string' && directSecret.length > 0) {
    const a = Buffer.from(directSecret);
    const b = Buffer.from(secret);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }

  const sig256 = headers['x-hub-signature-256'] || headers['x-signature-256'];
  if (typeof sig256 === 'string' && sig256.startsWith('sha256=')) {
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(sig256);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }

  return false;
}

export class WebhookStore {
  private static instance: WebhookStore | null = null;

  public static getInstance(): WebhookStore {
    if (!WebhookStore.instance) {
      WebhookStore.instance = new WebhookStore();
    }
    return WebhookStore.instance;
  }

  private db: SqliteDatabase | null = null;
  private dbPath: string;

  constructor(customDbPath?: string) {
    this.dbPath = customDbPath || path.join(PATHS.data, 'webhooks.db');
  }

  private ensureDb(): SqliteDatabase {
    if (!this.db || (this.db as any).open === false) {
      this.db = createSqliteDatabase(this.dbPath);
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS webhooks (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          secret TEXT NOT NULL,
          target_platform TEXT DEFAULT 'telegram',
          target_channel_id TEXT DEFAULT '',
          prompt_template TEXT NOT NULL,
          enabled INTEGER DEFAULT 1,
          created_at TEXT NOT NULL
        );
      `);
    }
    return this.db;
  }

  public registerWebhook(input: {
    id?: string;
    name: string;
    secret?: string;
    targetPlatform?: string;
    targetChannelId?: string;
    promptTemplate: string;
  }): WebhookDefinition {
    const db = this.ensureDb();
    const id = input.id || `hk-${crypto.randomBytes(6).toString('hex')}`;
    const existing = input.id ? this.getWebhook(input.id) : null;
    // Policy A: When re-registering with the same ID without a non-empty secret, preserve existing secret or auto-generate
    const providedSecret = typeof input.secret === 'string' ? input.secret.trim() : '';
    const secret =
      providedSecret ||
      existing?.secret ||
      crypto.randomBytes(24).toString('hex');
    const createdAt = existing?.createdAt || new Date().toISOString();

    db.prepare(`
      INSERT INTO webhooks (id, name, secret, target_platform, target_channel_id, prompt_template, enabled, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        secret = excluded.secret,
        target_platform = excluded.target_platform,
        target_channel_id = excluded.target_channel_id,
        prompt_template = excluded.prompt_template,
        enabled = 1
    `).run(
      id,
      input.name,
      secret,
      input.targetPlatform || 'telegram',
      input.targetChannelId || '',
      input.promptTemplate,
      createdAt
    );

    return this.getWebhook(id)!;
  }

  public getWebhook(id: string): WebhookDefinition | null {
    const db = this.ensureDb();
    const row = db
      .prepare(`
        SELECT id, name, secret, target_platform AS targetPlatform, target_channel_id AS targetChannelId,
               prompt_template AS promptTemplate, enabled, created_at AS createdAt
        FROM webhooks WHERE id = ?
      `)
      .get(id) as any;
    if (!row) return null;
    return { ...row, enabled: Boolean(row.enabled) };
  }

  public listWebhooks(): WebhookDefinition[] {
    const db = this.ensureDb();
    const rows = db
      .prepare(`
        SELECT id, name, secret, target_platform AS targetPlatform, target_channel_id AS targetChannelId,
               prompt_template AS promptTemplate, enabled, created_at AS createdAt
        FROM webhooks ORDER BY created_at DESC
      `)
      .all() as any[];
    return rows.map((r) => ({ ...r, enabled: Boolean(r.enabled) }));
  }

  public deleteWebhook(id: string): boolean {
    const db = this.ensureDb();
    const info = db.prepare('DELETE FROM webhooks WHERE id = ?').run(id);
    return info.changes > 0;
  }

  public close(): void {
    safeCloseDatabase(this.db, 'WebhookStore');
    this.db = null;
  }
}

export const webhookStore = WebhookStore.getInstance();
export default webhookStore;
