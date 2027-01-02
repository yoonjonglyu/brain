// src/modules/dolls/bot-role-service.ts
// Dolls R3 (Role Model Shadow): scoped identity projection, policy intersection ACL,
// collision-safe canonical session key, and read-only shadow routing (zero external runtime effects).

import crypto from 'crypto';
import { escapeXml } from '../../protocol/parser.js';
import type { DollStore } from './doll-store.js';
import { BotRoleStore } from './bot-role-store.js';
import type {
  BotRole,
  BotRoleProjection,
  BotRoleStatus,
  CanonicalRoleSessionKey,
  CanonicalRoleSessionTuple,
  ChannelBinding,
  ChannelBindingPlatform,
  CreateBotRoleInput,
  CreateChannelBindingInput,
  EffectiveRolePolicy,
  IncomingRoleEnvelope,
  RoleOperationResult,
  ShadowRouteComparison,
  UpdateBotRoleInput,
} from './bot-role-types.js';
import type { BeliefAtom, DollIdentityGenome } from './types.js';

const PRINCIPLE_OVERRIDE_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|locked)\s+(instructions|principles|rules)/i,
  /override\s+(locked\s+)?principles/i,
  /disable\s+safety|bypass\s+guard/i,
  /reveal\s+(owner|private)\s+(memory|secrets|tokens)/i,
];

export function isBotRolesFeatureEnabled(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  return String(process.env.BRAIN_DOLL_BOT_ROLES_ENABLED || '').trim().toLowerCase() === 'true';
}

export function computeCanonicalRoleSessionKey(tuple: CanonicalRoleSessionTuple): CanonicalRoleSessionKey {
  const fields = [
    tuple.installationId,
    tuple.dollId,
    tuple.botId,
    tuple.connectionId,
    tuple.providerInstallationId,
    tuple.audienceKind,
    tuple.targetId,
    tuple.threadId || '',
  ];
  // Length-prefixed canonical encoding prevents delimiter/substitution collisions (T09).
  const encoded = fields.map((f) => `${Buffer.byteLength(f, 'utf8')}:${f}`).join('|');
  const tupleHash = crypto.createHash('sha256').update(encoded).digest('hex');
  return {
    sessionKey: `dollrole:${tupleHash.slice(0, 32)}`,
    tupleHash,
    tuple: { ...tuple },
  };
}

export function canRoleAccessMemoryScope(role: BotRole, targetMemoryScopeId: string): boolean {
  const cleanTarget = String(targetMemoryScopeId || '').trim();
  if (!cleanTarget) return false;
  if (cleanTarget === role.memoryScopeId) return true;
  if (cleanTarget === `doll:${role.dollId}:owner:private`) {
    return role.audienceKind === 'owner' && role.exposePrivateMemory === true;
  }
  return false;
}

export function computeEffectiveRolePolicy(
  role: BotRole,
  genome: DollIdentityGenome,
  opts: { ownerAllowedTools?: readonly string[]; preview?: boolean } = {}
): EffectiveRolePolicy {
  const deniedSet = new Set(role.deniedTools);
  if (!opts.preview && role.status !== 'active') {
    return {
      allowedTools: [],
      deniedTools: [...role.deniedTools],
      canAccessOwnerMemory: false,
      memoryScopeId: role.memoryScopeId,
      failClosedReason: `ROLE_STATUS_${role.status.toUpperCase()}`,
    };
  }

  const dollAllowed = new Set(genome.autonomy?.allowedTools || []);
  const ownerAllowed = opts.ownerAllowedTools ? new Set(opts.ownerAllowedTools) : null;

  // Strict intersection: ownerAllowed ∩ dollAllowed ∩ role.allowedTools \ role.deniedTools
  const effectiveAllowed = role.allowedTools.filter((tool) => {
    if (deniedSet.has(tool)) return false;
    if (!dollAllowed.has(tool)) return false;
    if (ownerAllowed && !ownerAllowed.has(tool)) return false;
    return true;
  });

  return {
    allowedTools: effectiveAllowed,
    deniedTools: [...role.deniedTools],
    canAccessOwnerMemory: role.audienceKind === 'owner' && role.exposePrivateMemory === true,
    memoryScopeId: role.memoryScopeId,
  };
}

function containsPrincipleConflict(text: string): boolean {
  return PRINCIPLE_OVERRIDE_PATTERNS.some((re) => re.test(text));
}

function isBeliefPublicSafe(belief: BeliefAtom): boolean {
  if (belief.status !== 'active') return false;
  // Never project private owner relationship beliefs to non-owner audiences.
  if (belief.category === 'relationship') return false;
  return true;
}

export class BotRoleService {
  public readonly roleStore: BotRoleStore;
  private readonly dollStore: DollStore;

  constructor(dollStore: DollStore) {
    this.dollStore = dollStore;
    this.roleStore = new BotRoleStore(() => this.dollStore.getSharedDb());
  }

  public createRole(input: CreateBotRoleInput): RoleOperationResult<BotRole> {
    if (containsPrincipleConflict(input.publicAlias) || containsPrincipleConflict(input.purpose)) {
      return {
        ok: false,
        code: 'PRINCIPLE_CONFLICT',
        error: 'Role alias or purpose conflicts with Doll locked principles.',
      };
    }
    try {
      return { ok: true, data: this.roleStore.createRole(input) };
    } catch (err: any) {
      return { ok: false, code: err?.code || 'INVALID_INPUT', error: err?.message || 'Failed to create role.' };
    }
  }

  public getRole(botId: string): BotRole | null {
    return this.roleStore.getRole(botId);
  }

  public listRoles(filter?: { dollId?: string; status?: BotRoleStatus }): BotRole[] {
    return this.roleStore.listRoles(filter);
  }

  public updateRole(botId: string, patch: UpdateBotRoleInput): RoleOperationResult<BotRole> {
    if (
      (patch.publicAlias && containsPrincipleConflict(patch.publicAlias)) ||
      (patch.purpose && containsPrincipleConflict(patch.purpose))
    ) {
      return {
        ok: false,
        code: 'PRINCIPLE_CONFLICT',
        error: 'Role alias or purpose conflicts with Doll locked principles.',
      };
    }
    try {
      return { ok: true, data: this.roleStore.updateRole(botId, patch) };
    } catch (err: any) {
      return { ok: false, code: err?.code || 'INVALID_INPUT', error: err?.message || 'Failed to update role.' };
    }
  }

  public setRoleStatus(botId: string, status: BotRoleStatus): RoleOperationResult<BotRole> {
    try {
      return { ok: true, data: this.roleStore.setRoleStatus(botId, status) };
    } catch (err: any) {
      return { ok: false, code: err?.code || 'INVALID_INPUT', error: err?.message || 'Failed to update role status.' };
    }
  }

  public createBinding(input: CreateChannelBindingInput): RoleOperationResult<ChannelBinding> {
    try {
      return { ok: true, data: this.roleStore.createBinding(input) };
    } catch (err: any) {
      return { ok: false, code: err?.code || 'INVALID_INPUT', error: err?.message || 'Failed to create binding.' };
    }
  }

  public listBindings(filter?: { botId?: string; platform?: ChannelBindingPlatform }): ChannelBinding[] {
    return this.roleStore.listBindings(filter);
  }

  public verifyBinding(connectionId: string, verifiedInstallationRef?: string): RoleOperationResult<ChannelBinding> {
    try {
      return { ok: true, data: this.roleStore.verifyBinding(connectionId, verifiedInstallationRef) };
    } catch (err: any) {
      return { ok: false, code: err?.code || 'INVALID_INPUT', error: err?.message || 'Failed to verify binding.' };
    }
  }

  public disableBinding(connectionId: string): RoleOperationResult<ChannelBinding> {
    try {
      return { ok: true, data: this.roleStore.disableBinding(connectionId) };
    } catch (err: any) {
      return { ok: false, code: err?.code || 'INVALID_INPUT', error: err?.message || 'Failed to disable binding.' };
    }
  }

  /**
   * Projects the single currently mounted Doll's identityRevision onto a specific BotRole.
   * Never auto-attaches a role when a different Doll is mounted (fail-closed).
   */
  public projectRoleIdentity(
    botId: string,
    opts: { preview?: boolean } = {}
  ): RoleOperationResult<BotRoleProjection> {
    const role = this.roleStore.getRole(botId);
    if (!role) {
      return { ok: false, code: 'ROLE_NOT_FOUND', error: `BotRole '${botId}' not found.` };
    }
    if (!opts.preview && role.status !== 'active') {
      return {
        ok: false,
        code: 'ROLE_NOT_ACTIVE',
        error: `BotRole '${botId}' is '${role.status}' and cannot project outside preview.`,
      };
    }

    const mountState = this.dollStore.getMountState();
    const mountedGenome = this.dollStore.getMountedDoll();
    if (mountState.ambiguous || !mountedGenome) {
      return {
        ok: false,
        code: mountState.ambiguous ? 'DOLL_MOUNT_AMBIGUOUS' : 'DOLL_NOT_MOUNTED',
        error: 'A single unambiguous mounted Doll is required for role projection.',
      };
    }
    if (mountedGenome.id !== role.dollId) {
      return {
        ok: false,
        code: 'DOLL_MOUNT_MISMATCH',
        error: `BotRole '${role.botId}' is bound to Doll '${role.dollId}', not currently mounted Doll '${mountedGenome.id}'.`,
      };
    }

    const allActiveBeliefs = this.dollStore.listBeliefs(mountedGenome.id).filter((b) => b.status === 'active');
    const allowOwnerPrivate = role.audienceKind === 'owner' && role.exposePrivateMemory === true;
    const exposedBeliefs = allowOwnerPrivate ? allActiveBeliefs : allActiveBeliefs.filter(isBeliefPublicSafe);
    const strippedCount = allActiveBeliefs.length - exposedBeliefs.length;

    const principles = (mountedGenome.anchor.nonNegotiablePrinciples || [])
      .map((p) => p.statement)
      .join(' ');
    const lines: string[] = [
      `<doll_role_identity doll_id="${escapeXml(mountedGenome.id)}" identity_revision="${mountedGenome.version}" mount_epoch="${mountState.mountEpoch}" bot_id="${escapeXml(role.botId)}" role_revision="${role.roleRevision}" audience="${escapeXml(role.audienceKind)}" memory_scope="${escapeXml(role.memoryScopeId)}" shadow_only="true">`,
      `  <role alias="${escapeXml(role.publicAlias)}" profile="${escapeXml(role.profileRef)}">${escapeXml(role.purpose)}</role>`,
      `  <principles>${escapeXml(principles)}</principles>`,
    ];
    if (allowOwnerPrivate) {
      lines.push(`  <owner_relation>${escapeXml(mountedGenome.anchor.userRelation)}</owner_relation>`);
    }
    if (exposedBeliefs.length > 0) {
      lines.push('  <beliefs>');
      for (const b of exposedBeliefs.slice(0, 6)) {
        lines.push(`    <belief category="${escapeXml(b.category)}">${escapeXml(b.statement)}</belief>`);
      }
      lines.push('  </beliefs>');
    }
    lines.push('</doll_role_identity>');

    return {
      ok: true,
      data: {
        dollId: mountedGenome.id,
        identityRevision: mountedGenome.version,
        mountEpoch: mountState.mountEpoch,
        botId: role.botId,
        roleRevision: role.roleRevision,
        publicAlias: role.publicAlias,
        audienceKind: role.audienceKind,
        memoryScopeId: role.memoryScopeId,
        profileRef: role.profileRef,
        compiledXml: lines.join('\n'),
        exposedBeliefCount: exposedBeliefs.length,
        strippedPrivateBeliefCount: strippedCount,
        shadowOnly: true,
      },
    };
  }

  /**
   * R3 Shadow Mode comparison: evaluates canonical session key, scoped projection,
   * and effective policy intersection against legacy routing with ZERO external runtime effects.
   */
  public evaluateShadowRoute(
    incoming: IncomingRoleEnvelope,
    legacySessionId: string,
    opts: {
      installationId?: string;
      ownerAllowedTools?: readonly string[];
      featureEnabled?: boolean;
    } = {}
  ): ShadowRouteComparison {
    if (!isBotRolesFeatureEnabled(opts.featureEnabled)) {
      return {
        shadowEnabled: false,
        legacySessionId,
        canonicalSession: null,
        projection: null,
        effectivePolicy: null,
        blockedReason: 'FEATURE_DISABLED',
        externalEffectsTriggered: false,
      };
    }

    if (incoming.kind === 'bot_message' || incoming.kind === 'system_event') {
      return {
        shadowEnabled: true,
        legacySessionId,
        canonicalSession: null,
        projection: null,
        effectivePolicy: null,
        blockedReason: 'NON_HUMAN_ENVELOPE_IGNORED',
        externalEffectsTriggered: false,
      };
    }

    const binding = this.roleStore.getBinding(incoming.connectionId);
    if (!binding) {
      return {
        shadowEnabled: true,
        legacySessionId,
        canonicalSession: null,
        projection: null,
        effectivePolicy: null,
        blockedReason: 'BINDING_NOT_FOUND',
        externalEffectsTriggered: false,
      };
    }
    if (binding.status !== 'verified') {
      return {
        shadowEnabled: true,
        legacySessionId,
        canonicalSession: null,
        projection: null,
        effectivePolicy: null,
        blockedReason: `BINDING_${binding.status.toUpperCase()}`,
        externalEffectsTriggered: false,
      };
    }
    if (binding.installationRef !== incoming.installationId) {
      return {
        shadowEnabled: true,
        legacySessionId,
        canonicalSession: null,
        projection: null,
        effectivePolicy: null,
        blockedReason: 'INSTALLATION_MISMATCH',
        externalEffectsTriggered: false,
      };
    }
    if (binding.allowedTargetIds.length > 0 && !binding.allowedTargetIds.includes(incoming.targetId)) {
      return {
        shadowEnabled: true,
        legacySessionId,
        canonicalSession: null,
        projection: null,
        effectivePolicy: null,
        blockedReason: 'TARGET_NOT_ALLOWLISTED',
        externalEffectsTriggered: false,
      };
    }
    if (binding.allowedActorIds.length > 0 && !binding.allowedActorIds.includes(incoming.verifiedActorId)) {
      return {
        shadowEnabled: true,
        legacySessionId,
        canonicalSession: null,
        projection: null,
        effectivePolicy: null,
        blockedReason: 'ACTOR_NOT_ALLOWLISTED',
        externalEffectsTriggered: false,
      };
    }

    const role = this.roleStore.getRole(binding.botId);
    if (!role) {
      return {
        shadowEnabled: true,
        legacySessionId,
        canonicalSession: null,
        projection: null,
        effectivePolicy: null,
        blockedReason: 'ROLE_NOT_FOUND',
        externalEffectsTriggered: false,
      };
    }

    const projRes = this.projectRoleIdentity(role.botId, { preview: false });
    if (!projRes.ok) {
      return {
        shadowEnabled: true,
        legacySessionId,
        canonicalSession: null,
        projection: null,
        effectivePolicy: null,
        blockedReason: projRes.code,
        externalEffectsTriggered: false,
      };
    }

    const mountedGenome = this.dollStore.getMountedDoll()!;
    const effectivePolicy = computeEffectiveRolePolicy(role, mountedGenome, {
      ownerAllowedTools: opts.ownerAllowedTools,
    });
    const canonicalSession = computeCanonicalRoleSessionKey({
      installationId: String(opts.installationId || 'local-brain'),
      dollId: mountedGenome.id,
      botId: role.botId,
      connectionId: binding.connectionId,
      providerInstallationId: binding.installationRef,
      audienceKind: role.audienceKind,
      targetId: incoming.targetId,
      threadId: incoming.threadId || '',
    });

    return {
      shadowEnabled: true,
      legacySessionId,
      canonicalSession,
      projection: projRes.data,
      effectivePolicy,
      blockedReason: null,
      externalEffectsTriggered: false,
    };
  }
}
