// src/kernel/contracts/action-deck.ts
// Pure immutable contracts for Brain Action Deck (zero infra/app dependencies).

export type DeckExecutionKind = 'direct' | 'model' | 'agent';

export type DeckActionState = 'draft' | 'enabled' | 'disabled' | 'revoked';

export type DeckApprovalMode = 'policy' | 'always_confirm';

export type DeckRole = 'owner' | 'admin' | 'operator' | 'viewer';

export type DeckTransport =
  | 'cli'
  | 'local-api'
  | 'telegram'
  | 'slack'
  | 'discord'
  | 'cockpit'
  | 'yongyeon';

export type DeckHandlerCategory =
  | 'builtin.read'
  | 'builtin.control'
  | 'model.transform'
  | 'agent.task';

export type DeckInvocationStatus =
  | 'received'
  | 'blocked'
  | 'awaiting_approval'
  | 'rejected'
  | 'queued'
  | 'executing'
  | 'cancelling'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'uncertain';

export const DECK_CALLBACK_PREFIX = 'deck:';

export type DeckErrorCode =
  | 'ACTION_NOT_FOUND'
  | 'ACTION_DISABLED'
  | 'ACTION_REVOKED'
  | 'ACTION_DRAFT'
  | 'ACTION_ID_REUSE_FORBIDDEN'
  | 'REVISION_CONFLICT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'ACTOR_UNBOUND'
  | 'PERMISSION_DENIED'
  | 'HANDLER_NOT_FOUND'
  | 'HANDLER_UNSUPPORTED'
  | 'INVALID_INPUT'
  | 'RESOURCE_BUSY'
  | 'APPROVAL_REQUIRED'
  | 'OUTCOME_UNKNOWN'
  | 'EXECUTION_FAILED'
  | 'EXECUTION_TIMEOUT'
  | 'EXECUTION_CANCELLED'
  | 'INVALID_STATE_TRANSITION'
  | 'TICKET_INVALID'
  | 'TICKET_EXPIRED'
  | 'TICKET_REVOKED'
  | 'TICKET_CONTEXT_MISMATCH';

export interface DeckPrincipal {
  readonly actorId: string;
  readonly role: DeckRole;
  readonly transport: DeckTransport;
  readonly ownerId?: string;
  readonly channelId?: string;
  readonly threadId?: string;
  readonly installationId?: string;
  readonly tenantId?: string;
}

export interface DeckActionDisplay {
  readonly label: string;
  readonly iconKey?: string;
  readonly description?: string;
}

export interface DeckActionDefinition {
  readonly id: string;
  readonly slug: string;
  readonly revision: number;
  readonly presentationRevision: number;
  readonly ownerId: string;
  readonly display: DeckActionDisplay;
  readonly executionKind: DeckExecutionKind;
  readonly handlerId: string;
  readonly handlerVersion: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly workspaceId?: string;
  readonly resourceKeys: readonly string[];
  readonly accessPolicyId: string;
  readonly approvalMode: DeckApprovalMode;
  readonly timeoutMs: number;
  readonly state: DeckActionState;
  readonly definitionHash: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly revokedAt?: string;
}

export interface DeckTile {
  readonly id: string;
  readonly actionId: string;
  readonly actionRevision: number;
  readonly row: number;
  readonly col: number;
}

export interface DeckProfile {
  readonly id: string;
  readonly ownerId: string;
  readonly revision: number;
  readonly label: string;
  readonly tiles: readonly DeckTile[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DeckBinding {
  readonly id: string;
  readonly profileId: string;
  readonly actionId?: string;
  readonly actorId: string;
  readonly transport: DeckTransport;
  readonly installationId?: string;
  readonly channelId?: string;
  readonly threadId?: string;
  readonly allowedRole: DeckRole;
  readonly enabled: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DeckInvokeRequest {
  readonly actionId: string;
  readonly revision?: number;
  readonly invocationId?: string;
  readonly eventKey?: string;
  readonly clientIdempotencyKey?: string;
  readonly input?: Record<string, unknown>;
}

export interface DeckInvocationRecord {
  readonly invocationId: string;
  readonly actionId: string;
  readonly actionSlug: string;
  readonly actionRevision: number;
  readonly ownerId: string;
  readonly actorId: string;
  readonly transport: DeckTransport;
  readonly installationId?: string;
  readonly eventKey?: string;
  readonly clientIdempotencyKey?: string;
  readonly requestFingerprint: string;
  readonly status: DeckInvocationStatus;
  readonly errorCode?: DeckErrorCode;
  readonly summary?: string;
  readonly output?: Record<string, unknown>;
  readonly toolJournalRef?: string;
  readonly fenceToken: number;
  readonly deduped?: boolean;
  readonly createdAt: string;
  readonly settledAt?: string;
  readonly durationMs?: number;
}

export interface DeckHandlerDescriptor {
  readonly id: string;
  readonly version: string;
  readonly category: DeckHandlerCategory;
  readonly executionKind: DeckExecutionKind;
  readonly description: string;
  /** Optional presentation-only Korean description. */
  readonly descriptionKo?: string;
  readonly riskTier: 1 | 2 | 3 | 4;
  readonly exclusiveResourceLock?: boolean;
  readonly defaultTimeoutMs: number;
  /** Opt-in starter metadata; wizard accepts only direct tier-1 built-in reads. */
  readonly starter?: Readonly<{ slug: string; label: string; labelKo: string }>;
}

export interface DeckHandlerContext {
  readonly invocationId: string;
  readonly action: DeckActionDefinition;
  readonly principal: DeckPrincipal;
  readonly input: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignal;
}

export interface DeckHandlerResult {
  readonly summary: string;
  readonly data?: Record<string, unknown>;
  readonly toolJournalRef?: string;
}

export interface DeckHandlerAdapter {
  readonly descriptor: DeckHandlerDescriptor;
  validateInput?(input: Record<string, unknown>): { ok: true; value: Record<string, unknown> } | { ok: false; error: string };
  execute(ctx: DeckHandlerContext): Promise<DeckHandlerResult>;
}

export interface DeckTicketRecord {
  readonly tokenHash: string;
  readonly bindingId: string;
  readonly actorId: string;
  readonly transport: DeckTransport;
  readonly channelId: string;
  readonly threadId: string;
  readonly actionId: string;
  readonly actionRevision: number;
  readonly messageRef: string;
  readonly expiresAt: string;
  readonly revoked: boolean;
  readonly createdAt: string;
}

export interface IssueDeckTicketRequest {
  readonly actionId: string;
  readonly actionRevision?: number;
  readonly messageRef?: string;
  readonly ttlMs?: number;
}

export interface IssuedDeckTicket {
  readonly token: string;
  readonly callbackData: string;
  readonly actionId: string;
  readonly actionSlug: string;
  readonly actionRevision: number;
  readonly label: string;
  readonly expiresAt: string;
}

export interface DeckTicketInvokeRequest {
  readonly token: string;
  readonly eventKey?: string;
  readonly messageRef?: string;
}

export interface DeckDraftAssistRequest {
  readonly prompt: string;
  readonly targetActionId?: string;
  readonly preferredExecutionKind?: DeckExecutionKind;
}

export interface DeckDraftProposal {
  readonly slug: string;
  readonly display: DeckActionDisplay;
  readonly executionKind: DeckExecutionKind;
  readonly handlerId: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly approvalMode: DeckApprovalMode;
  readonly resourceKeys: readonly string[];
  readonly timeoutMs: number;
}

export interface DeckDraftDiffEntry {
  readonly field: string;
  readonly before: unknown;
  readonly after: unknown;
}

export interface DeckDraftAssistResult {
  readonly draft: DeckDraftProposal;
  readonly diff: readonly DeckDraftDiffEntry[];
  readonly warnings: readonly string[];
  readonly source: 'model' | 'heuristic';
  readonly readOnly: true;
}

export interface DeckDraftAssistProvider {
  proposeDraft(params: {
    prompt: string;
    availableHandlers: readonly DeckHandlerDescriptor[];
    existingAction?: DeckActionDefinition;
    preferredExecutionKind?: DeckExecutionKind;
  }): Promise<{
    slug?: string;
    display?: Partial<DeckActionDisplay>;
    executionKind?: DeckExecutionKind;
    handlerId: string;
    input?: Record<string, unknown>;
    approvalMode?: DeckApprovalMode;
    resourceKeys?: readonly string[];
    timeoutMs?: number;
    warnings?: readonly string[];
  }>;
}

export interface DeckTileInput {
  readonly id?: string;
  readonly actionId: string;
  readonly actionRevision?: number;
  readonly row: number;
  readonly col: number;
}

export interface SaveDeckProfileInput {
  readonly id: string;
  readonly label: string;
  readonly expectedRevision?: number;
  readonly tiles: readonly DeckTileInput[];
}

export type DeckEventType =
  | 'snapshot'
  | 'action_updated'
  | 'invocation_updated'
  | 'profile_updated'
  | 'profile_deleted'
  | 'sequence_updated'
  | 'sequence_deleted';

export interface DeckSequenceStep {
  readonly actionId: string;
  readonly actionRevision?: number;
  readonly label?: string;
  readonly continueOnError?: boolean;
}

export interface DeckSequenceDefinition {
  readonly id: string;
  readonly ownerId: string;
  readonly revision: number;
  readonly label: string;
  readonly description?: string;
  readonly steps: readonly DeckSequenceStep[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SaveDeckSequenceInput {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly expectedRevision?: number;
  readonly steps: readonly DeckSequenceStep[];
}

export interface DeckSequenceStepResult {
  readonly stepIndex: number;
  readonly actionId: string;
  readonly status: 'succeeded' | 'failed' | 'awaiting_approval' | 'uncertain' | 'rejected' | 'cancelled' | 'error';
  readonly invocationId?: string;
  readonly errorCode?: DeckErrorCode;
  readonly summary?: string;
}

export interface DeckSequenceRunResult {
  readonly sequenceId: string;
  readonly sequenceRevision: number;
  readonly status: 'succeeded' | 'failed' | 'paused_for_approval' | 'uncertain';
  readonly pausedAtStepIndex?: number;
  readonly steps: readonly DeckSequenceStepResult[];
  readonly durationMs: number;
}

export interface DeckEventPayload {
  readonly type: DeckEventType;
  readonly timestamp: string;
  readonly action?: DeckActionDefinition;
  readonly invocation?: DeckInvocationRecord;
  readonly profile?: DeckProfile;
  readonly profileId?: string;
  readonly sequence?: DeckSequenceDefinition;
  readonly sequenceId?: string;
}
