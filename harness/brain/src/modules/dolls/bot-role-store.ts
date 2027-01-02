// src/modules/dolls/bot-role-store.ts
// SQLite WAL persistence for Dolls R3 BotRole & ChannelBinding metadata inside dolls.db.
// Additive-only schema: existing users with 0 roles experience zero migration side effects.

import type Database from 'better-sqlite3';
import type {
  BotAudienceKind,
  BotRole,
  BotRoleStatus,
  ChannelBinding,
  ChannelBindingPlatform,
  ChannelBindingStatus,
  CreateBotRoleInput,
  CreateChannelBindingInput,
  UpdateBotRoleInput,
} from './bot-role-types.js';

const ID_REGEX = /^[a-z0-9][a-z0-9._:-]{1,63}$/i;
const VALID_AUDIENCES = new Set<BotAudienceKind>(['owner', 'private_dm', 'team', 'public_community']);
const VALID_PLATFORMS = new Set<ChannelBindingPlatform>(['telegram', 'slack', 'discord']);
const VALID_ROLE_STATUSES = new Set<BotRoleStatus>(['draft', 'active', 'paused', 'archived']);

// Reject raw provider secrets if accidentally passed instead of a secret/env reference.
const RAW_SECRET_PATTERNS = [
  /^\d{6,12}:[A-Za-z0-9_-]{20,}$/, // Telegram bot token
  /^xox[baprs]-[A-Za-z0-9-]+$/i,   // Slack token
  /^xapp-\d+-[A-Za-z0-9-]+$/i,     // Slack app-level token
  /^sk-[A-Za-z0-9_-]{16,}$/,       // OpenAI/API key
  /^[MN][A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{20,}$/, // Discord bot token
];

export function isRawSecretLike(value: string): boolean {
  const trimmed = String(value || '').trim();
  if (!trimmed) return false;
  return RAW_SECRET_PATTERNS.some((re) => re.test(trimmed));
}

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function uniqueSorted(items: readonly string[] | undefined): string[] {
  if (!Array.isArray(items)) return [];
  return Array.from(new Set(items.map((v) => String(v || '').trim()).filter(Boolean))).sort();
}

export function ensureBotRoleTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doll_bot_roles (
      bot_id TEXT PRIMARY KEY,
      doll_id TEXT NOT NULL,
      role_revision INTEGER NOT NULL DEFAULT 1,
      profile_ref TEXT NOT NULL,
      public_alias TEXT NOT NULL,
      purpose TEXT NOT NULL,
      memory_scope_id TEXT NOT NULL UNIQUE,
      audience_kind TEXT NOT NULL DEFAULT 'public_community',
      capability_policy_ref TEXT NOT NULL DEFAULT 'deny-all',
      autonomy_policy_ref TEXT NOT NULL DEFAULT 'disabled',
      allowed_tools_json TEXT NOT NULL DEFAULT '[]',
      denied_tools_json TEXT NOT NULL DEFAULT '[]',
      expose_private_memory INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_bot_roles_doll ON doll_bot_roles(doll_id, status);

    CREATE TABLE IF NOT EXISTS doll_channel_bindings (
      connection_id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      installation_ref TEXT NOT NULL,
      credential_ref TEXT NOT NULL,
      audience_policy_ref TEXT NOT NULL DEFAULT 'allowlist-only',
      allowed_target_ids_json TEXT NOT NULL DEFAULT '[]',
      allowed_actor_ids_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending',
      verified_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (bot_id) REFERENCES doll_bot_roles(bot_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_doll_channel_bindings_bot ON doll_channel_bindings(bot_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_doll_channel_binding_cred
      ON doll_channel_bindings(platform, credential_ref)
      WHERE status != 'disabled';
  `);
}

export class BotRoleStore {
  private readonly getDb: () => Database.Database;
  private initialized = false;

  constructor(getDb: () => Database.Database) {
    this.getDb = getDb;
  }

  private ensureDb(): Database.Database {
    const db = this.getDb();
    if (!this.initialized) {
      ensureBotRoleTables(db);
      this.initialized = true;
    }
    return db;
  }

  private mapRoleRow(row: any): BotRole {
    return {
      botId: String(row.bot_id),
      dollId: String(row.doll_id),
      roleRevision: Number(row.role_revision),
      profileRef: String(row.profile_ref),
      publicAlias: String(row.public_alias),
      purpose: String(row.purpose),
      memoryScopeId: String(row.memory_scope_id),
      audienceKind: (VALID_AUDIENCES.has(row.audience_kind) ? row.audience_kind : 'public_community') as BotAudienceKind,
      capabilityPolicyRef: String(row.capability_policy_ref),
      autonomyPolicyRef: String(row.autonomy_policy_ref),
      allowedTools: parseStringArray(row.allowed_tools_json),
      deniedTools: parseStringArray(row.denied_tools_json),
      exposePrivateMemory: Boolean(row.expose_private_memory),
      status: (VALID_ROLE_STATUSES.has(row.status) ? row.status : 'draft') as BotRoleStatus,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapBindingRow(row: any): ChannelBinding {
    return {
      connectionId: String(row.connection_id),
      botId: String(row.bot_id),
      platform: row.platform as ChannelBindingPlatform,
      installationRef: String(row.installation_ref),
      credentialRef: String(row.credential_ref),
      audiencePolicyRef: String(row.audience_policy_ref),
      allowedTargetIds: parseStringArray(row.allowed_target_ids_json),
      allowedActorIds: parseStringArray(row.allowed_actor_ids_json),
      status: row.status as ChannelBindingStatus,
      verifiedAt: row.verified_at ? String(row.verified_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public createRole(input: CreateBotRoleInput): BotRole {
    const db = this.ensureDb();
    const botId = String(input.botId || '').trim();
    const dollId = String(input.dollId || '').trim();
    const profileRef = String(input.profileRef || '').trim();
    const publicAlias = String(input.publicAlias || '').trim().slice(0, 64);
    const purpose = String(input.purpose || '').trim().slice(0, 280);
    if (!ID_REGEX.test(botId) || !ID_REGEX.test(dollId)) {
      const err: any = new Error('Valid botId and dollId are required.');
      err.code = 'INVALID_INPUT';
      throw err;
    }
    if (!profileRef || !publicAlias || !purpose) {
      const err: any = new Error('profileRef, publicAlias, and purpose are required.');
      err.code = 'INVALID_INPUT';
      throw err;
    }

    const dollExists = db.prepare('SELECT id FROM dolls WHERE id = ? LIMIT 1').get(dollId);
    if (!dollExists) {
      const err: any = new Error(`Target Doll '${dollId}' does not exist.`);
      err.code = 'DOLL_NOT_FOUND';
      throw err;
    }

    const audienceKind: BotAudienceKind = VALID_AUDIENCES.has(input.audienceKind as BotAudienceKind)
      ? (input.audienceKind as BotAudienceKind)
      : 'public_community';
    // Strict default: private memory can ONLY be exposed to 'owner' audience
    const exposePrivateMemory = audienceKind === 'owner' && input.exposePrivateMemory === true;
    const memoryScopeId = String(input.memoryScopeId || `doll:${dollId}:role:${botId}`).trim();
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO doll_bot_roles (
        bot_id, doll_id, role_revision, profile_ref, public_alias, purpose,
        memory_scope_id, audience_kind, capability_policy_ref, autonomy_policy_ref,
        allowed_tools_json, denied_tools_json, expose_private_memory, status,
        created_at, updated_at
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)
    `).run(
      botId,
      dollId,
      profileRef,
      publicAlias,
      purpose,
      memoryScopeId,
      audienceKind,
      String(input.capabilityPolicyRef || 'deny-all').trim(),
      String(input.autonomyPolicyRef || 'disabled').trim(),
      JSON.stringify(uniqueSorted(input.allowedTools)),
      JSON.stringify(uniqueSorted(input.deniedTools)),
      exposePrivateMemory ? 1 : 0,
      now,
      now
    );

    return this.getRole(botId)!;
  }

  public getRole(botId: string): BotRole | null {
    const db = this.ensureDb();
    const row = db.prepare('SELECT * FROM doll_bot_roles WHERE bot_id = ? LIMIT 1').get(String(botId || '').trim());
    return row ? this.mapRoleRow(row) : null;
  }

  public listRoles(filter?: { dollId?: string; status?: BotRoleStatus }): BotRole[] {
    const db = this.ensureDb();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.dollId) {
      clauses.push('doll_id = ?');
      params.push(filter.dollId);
    }
    if (filter?.status) {
      clauses.push('status = ?');
      params.push(filter.status);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT * FROM doll_bot_roles ${where} ORDER BY created_at ASC`).all(...params);
    return rows.map((r) => this.mapRoleRow(r));
  }

  public updateRole(botId: string, patch: UpdateBotRoleInput): BotRole {
    const db = this.ensureDb();
    const current = this.getRole(botId);
    if (!current) {
      const err: any = new Error(`BotRole '${botId}' not found.`);
      err.code = 'ROLE_NOT_FOUND';
      throw err;
    }

    const nextAudience = patch.audienceKind && VALID_AUDIENCES.has(patch.audienceKind)
      ? patch.audienceKind
      : current.audienceKind;
    const nextExposePrivate =
      nextAudience === 'owner'
        ? (patch.exposePrivateMemory !== undefined ? patch.exposePrivateMemory : current.exposePrivateMemory)
        : false;
    const nextProfileRef = patch.profileRef !== undefined ? String(patch.profileRef).trim() : current.profileRef;
    const nextPublicAlias = patch.publicAlias !== undefined ? String(patch.publicAlias).trim().slice(0, 64) : current.publicAlias;
    const nextPurpose = patch.purpose !== undefined ? String(patch.purpose).trim().slice(0, 280) : current.purpose;
    const nextCapRef = patch.capabilityPolicyRef !== undefined ? String(patch.capabilityPolicyRef).trim() : current.capabilityPolicyRef;
    const nextAutoRef = patch.autonomyPolicyRef !== undefined ? String(patch.autonomyPolicyRef).trim() : current.autonomyPolicyRef;
    const nextAllowed = patch.allowedTools !== undefined ? uniqueSorted(patch.allowedTools) : current.allowedTools;
    const nextDenied = patch.deniedTools !== undefined ? uniqueSorted(patch.deniedTools) : current.deniedTools;

    const semanticsChanged =
      nextProfileRef !== current.profileRef ||
      nextAudience !== current.audienceKind ||
      nextCapRef !== current.capabilityPolicyRef ||
      nextAutoRef !== current.autonomyPolicyRef ||
      nextExposePrivate !== current.exposePrivateMemory ||
      JSON.stringify(nextAllowed) !== JSON.stringify(current.allowedTools) ||
      JSON.stringify(nextDenied) !== JSON.stringify(current.deniedTools);

    const nextRevision = semanticsChanged ? current.roleRevision + 1 : current.roleRevision;
    // Active roles whose semantics change drop back to draft for re-approval
    const nextStatus: BotRoleStatus = semanticsChanged && current.status === 'active' ? 'draft' : current.status;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE doll_bot_roles
      SET role_revision = ?,
          profile_ref = ?,
          public_alias = ?,
          purpose = ?,
          audience_kind = ?,
          capability_policy_ref = ?,
          autonomy_policy_ref = ?,
          allowed_tools_json = ?,
          denied_tools_json = ?,
          expose_private_memory = ?,
          status = ?,
          updated_at = ?
      WHERE bot_id = ?
    `).run(
      nextRevision,
      nextProfileRef,
      nextPublicAlias,
      nextPurpose,
      nextAudience,
      nextCapRef,
      nextAutoRef,
      JSON.stringify(nextAllowed),
      JSON.stringify(nextDenied),
      nextExposePrivate ? 1 : 0,
      nextStatus,
      now,
      current.botId
    );

    return this.getRole(current.botId)!;
  }

  public setRoleStatus(botId: string, status: BotRoleStatus): BotRole {
    const db = this.ensureDb();
    if (!VALID_ROLE_STATUSES.has(status)) {
      const err: any = new Error(`Invalid role status: ${status}`);
      err.code = 'INVALID_INPUT';
      throw err;
    }
    const current = this.getRole(botId);
    if (!current) {
      const err: any = new Error(`BotRole '${botId}' not found.`);
      err.code = 'ROLE_NOT_FOUND';
      throw err;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE doll_bot_roles SET status = ?, updated_at = ? WHERE bot_id = ?').run(status, now, current.botId);
    return this.getRole(current.botId)!;
  }

  public createBinding(input: CreateChannelBindingInput): ChannelBinding {
    const db = this.ensureDb();
    const connectionId = String(input.connectionId || '').trim();
    const botId = String(input.botId || '').trim();
    const installationRef = String(input.installationRef || '').trim();
    const credentialRef = String(input.credentialRef || '').trim();
    if (!ID_REGEX.test(connectionId) || !botId || !VALID_PLATFORMS.has(input.platform)) {
      const err: any = new Error('Valid connectionId, botId, and platform (telegram|slack|discord) are required.');
      err.code = 'INVALID_INPUT';
      throw err;
    }
    if (!installationRef || !credentialRef) {
      const err: any = new Error('installationRef and credentialRef are required.');
      err.code = 'INVALID_INPUT';
      throw err;
    }
    if (isRawSecretLike(credentialRef)) {
      const err: any = new Error('credentialRef must be a secret/env reference name, never a raw provider token.');
      err.code = 'RAW_SECRET_FORBIDDEN';
      throw err;
    }
    if (!this.getRole(botId)) {
      const err: any = new Error(`BotRole '${botId}' not found.`);
      err.code = 'ROLE_NOT_FOUND';
      throw err;
    }

    const dup = db
      .prepare("SELECT connection_id FROM doll_channel_bindings WHERE platform = ? AND credential_ref = ? AND status != 'disabled' LIMIT 1")
      .get(input.platform, credentialRef) as { connection_id: string } | undefined;
    if (dup) {
      const err: any = new Error(
        `Credential reference '${credentialRef}' on '${input.platform}' is already owned by connection '${dup.connection_id}'.`
      );
      err.code = 'DUPLICATE_CREDENTIAL_REF';
      throw err;
    }

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO doll_channel_bindings (
        connection_id, bot_id, platform, installation_ref, credential_ref,
        audience_policy_ref, allowed_target_ids_json, allowed_actor_ids_json,
        status, verified_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)
    `).run(
      connectionId,
      botId,
      input.platform,
      installationRef,
      credentialRef,
      String(input.audiencePolicyRef || 'allowlist-only').trim(),
      JSON.stringify(uniqueSorted(input.allowedTargetIds)),
      JSON.stringify(uniqueSorted(input.allowedActorIds)),
      now,
      now
    );

    return this.getBinding(connectionId)!;
  }

  public getBinding(connectionId: string): ChannelBinding | null {
    const db = this.ensureDb();
    const row = db
      .prepare('SELECT * FROM doll_channel_bindings WHERE connection_id = ? LIMIT 1')
      .get(String(connectionId || '').trim());
    return row ? this.mapBindingRow(row) : null;
  }

  public listBindings(filter?: { botId?: string; platform?: ChannelBindingPlatform }): ChannelBinding[] {
    const db = this.ensureDb();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.botId) {
      clauses.push('bot_id = ?');
      params.push(filter.botId);
    }
    if (filter?.platform) {
      clauses.push('platform = ?');
      params.push(filter.platform);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT * FROM doll_channel_bindings ${where} ORDER BY created_at ASC`).all(...params);
    return rows.map((r) => this.mapBindingRow(r));
  }

  public verifyBinding(connectionId: string, verifiedInstallationRef?: string): ChannelBinding {
    const db = this.ensureDb();
    const current = this.getBinding(connectionId);
    if (!current) {
      const err: any = new Error(`ChannelBinding '${connectionId}' not found.`);
      err.code = 'BINDING_NOT_FOUND';
      throw err;
    }
    const now = new Date().toISOString();
    const nextInst = verifiedInstallationRef ? String(verifiedInstallationRef).trim() : current.installationRef;
    db.prepare(
      "UPDATE doll_channel_bindings SET status = 'verified', installation_ref = ?, verified_at = ?, updated_at = ? WHERE connection_id = ?"
    ).run(nextInst, now, now, current.connectionId);
    return this.getBinding(current.connectionId)!;
  }

  public disableBinding(connectionId: string): ChannelBinding {
    const db = this.ensureDb();
    const current = this.getBinding(connectionId);
    if (!current) {
      const err: any = new Error(`ChannelBinding '${connectionId}' not found.`);
      err.code = 'BINDING_NOT_FOUND';
      throw err;
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE doll_channel_bindings SET status = 'disabled', updated_at = ? WHERE connection_id = ?").run(
      now,
      current.connectionId
    );
    return this.getBinding(current.connectionId)!;
  }
}
