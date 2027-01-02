// src/modules/dolls/bot-role-types.ts
// Dolls R3 (Role Model Shadow) contracts: one mounted Doll, many bounded BotRoles & ChannelBindings.

export type BotRoleStatus = 'draft' | 'active' | 'paused' | 'archived';

export type BotAudienceKind = 'owner' | 'private_dm' | 'team' | 'public_community';

export type ChannelBindingPlatform = 'telegram' | 'slack' | 'discord';

export type ChannelBindingStatus = 'pending' | 'verified' | 'disabled';

export interface BotRole {
  botId: string;
  dollId: string;
  roleRevision: number;
  profileRef: string;
  publicAlias: string;
  purpose: string;
  memoryScopeId: string;
  audienceKind: BotAudienceKind;
  capabilityPolicyRef: string;
  autonomyPolicyRef: string;
  allowedTools: string[];
  deniedTools: string[];
  exposePrivateMemory: boolean;
  status: BotRoleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBotRoleInput {
  botId: string;
  dollId: string;
  profileRef: string;
  publicAlias: string;
  purpose: string;
  memoryScopeId?: string;
  audienceKind?: BotAudienceKind;
  capabilityPolicyRef?: string;
  autonomyPolicyRef?: string;
  allowedTools?: string[];
  deniedTools?: string[];
  exposePrivateMemory?: boolean;
}

export interface UpdateBotRoleInput {
  profileRef?: string;
  publicAlias?: string;
  purpose?: string;
  audienceKind?: BotAudienceKind;
  capabilityPolicyRef?: string;
  autonomyPolicyRef?: string;
  allowedTools?: string[];
  deniedTools?: string[];
  exposePrivateMemory?: boolean;
}

export interface ChannelBinding {
  connectionId: string;
  botId: string;
  platform: ChannelBindingPlatform;
  installationRef: string;
  credentialRef: string;
  audiencePolicyRef: string;
  allowedTargetIds: string[];
  allowedActorIds: string[];
  status: ChannelBindingStatus;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateChannelBindingInput {
  connectionId: string;
  botId: string;
  platform: ChannelBindingPlatform;
  installationRef: string;
  credentialRef: string;
  audiencePolicyRef?: string;
  allowedTargetIds?: string[];
  allowedActorIds?: string[];
}

export interface IncomingRoleEnvelope {
  connectionId: string;
  providerEventId: string;
  installationId: string;
  targetId: string;
  threadId?: string;
  verifiedActorId: string;
  kind: 'human_message' | 'bot_message' | 'system_event' | 'approval_callback';
}

export interface BotRoleProjection {
  dollId: string;
  identityRevision: number;
  mountEpoch: number;
  botId: string;
  roleRevision: number;
  publicAlias: string;
  audienceKind: BotAudienceKind;
  memoryScopeId: string;
  profileRef: string;
  compiledXml: string;
  exposedBeliefCount: number;
  strippedPrivateBeliefCount: number;
  shadowOnly: true;
}

export interface EffectiveRolePolicy {
  allowedTools: string[];
  deniedTools: string[];
  canAccessOwnerMemory: boolean;
  memoryScopeId: string;
  failClosedReason?: string;
}

export interface CanonicalRoleSessionTuple {
  installationId: string;
  dollId: string;
  botId: string;
  connectionId: string;
  providerInstallationId: string;
  audienceKind: BotAudienceKind;
  targetId: string;
  threadId: string;
}

export interface CanonicalRoleSessionKey {
  sessionKey: string;
  tupleHash: string;
  tuple: CanonicalRoleSessionTuple;
}

export type RoleOperationResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface ShadowRouteComparison {
  shadowEnabled: boolean;
  legacySessionId: string;
  canonicalSession: CanonicalRoleSessionKey | null;
  projection: BotRoleProjection | null;
  effectivePolicy: EffectiveRolePolicy | null;
  blockedReason: string | null;
  externalEffectsTriggered: false;
}
