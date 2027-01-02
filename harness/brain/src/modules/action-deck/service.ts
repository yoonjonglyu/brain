// src/modules/action-deck/service.ts
// Deterministic Action Deck application service (zero LLM calls on direct execution).

import crypto from 'crypto';
import auditLogger from '../../infra/audit-logger.js';
import { scrubSecretsFromText } from '../../infra/secret-scrubber.js';
import { ToolExecutionJournal } from '../../infra/tool-execution-journal.js';
import {
  ActionDeckStore,
  computeCanonicalSha256,
  type UpdateDeckActionSemanticsInput,
} from '../../infra/action-deck/store.js';
import {
  assertValidInputObject,
  cancelInvocationOp,
  invokeByTicketOp,
  invocationFingerprint,
  isLocalTrustedTransport,
  issueTicketOp,
  reconcileInvocationOp,
  rejectInvocationOp,
  SLUG_REGEX,
  type DeckOpResult,
} from './ticket-helpers.js';
import { assistActionDraftOp } from './draft-assist.js';
import {
  deleteProfileOp,
  deleteSequenceOp,
  getProfileOp,
  getSequenceOp,
  listProfilesOp,
  listSequencesOp,
  runSequenceOp,
  saveProfileOp,
  saveSequenceOp,
} from './profiles-and-sequences.js';
import {
  type DeckActionDefinition,
  type DeckActionDisplay,
  type DeckActionState,
  type DeckApprovalMode,
  type DeckBinding,
  type DeckDraftAssistProvider,
  type DeckDraftAssistRequest,
  type DeckDraftAssistResult,
  type DeckErrorCode,
  type DeckEventPayload,
  type DeckExecutionKind,
  type DeckHandlerAdapter,
  type DeckHandlerDescriptor,
  type DeckInvocationRecord,
  type DeckInvokeRequest,
  type DeckPrincipal,
  type DeckProfile,
  type DeckRole,
  type DeckSequenceDefinition,
  type DeckSequenceRunResult,
  type DeckTicketInvokeRequest,
  type DeckTransport,
  type IssueDeckTicketRequest,
  type IssuedDeckTicket,
  type SaveDeckProfileInput,
  type SaveDeckSequenceInput,
} from '../../kernel/contracts/action-deck.js';

export interface RegisterDeckActionInput {
  id?: string;
  slug: string;
  display?: Partial<DeckActionDisplay>;
  executionKind?: DeckExecutionKind;
  handlerId: string;
  input?: Record<string, unknown>;
  workspaceId?: string;
  resourceKeys?: readonly string[];
  accessPolicyId?: string;
  approvalMode?: DeckApprovalMode;
  timeoutMs?: number;
  enableImmediately?: boolean;
}

export type DeckOperationResult<T> = DeckOpResult<T>;

export class DeckUncertainOutcomeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeckUncertainOutcomeError';
  }
}

export class ActionDeckService {
  private readonly store: ActionDeckStore;
  private readonly journal: ToolExecutionJournal;
  private readonly handlers = new Map<string, DeckHandlerAdapter>();
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly eventListeners = new Set<(event: DeckEventPayload) => void>();
  private draftAssistProvider: DeckDraftAssistProvider | null = null;

  constructor(store?: ActionDeckStore, journal?: ToolExecutionJournal) {
    this.store = store || new ActionDeckStore();
    this.journal = journal || ToolExecutionJournal.getInstance();
  }

  public setDraftAssistProvider(provider: DeckDraftAssistProvider | null): void {
    this.draftAssistProvider = provider;
  }

  public subscribeEvents(listener: (event: DeckEventPayload) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  private emitEvent(event: DeckEventPayload): void {
    for (const listener of Array.from(this.eventListeners)) {
      try {
        listener(event);
      } catch {
        // Never allow an SSE/observer error to disrupt deterministic execution
      }
    }
  }

  public getStore(): ActionDeckStore {
    return this.store;
  }

  public close(): void {
    this.store.close();
  }

  public registerHandler(adapter: DeckHandlerAdapter): void {
    this.handlers.set(adapter.descriptor.id, adapter);
  }

  public listHandlers(): DeckHandlerDescriptor[] {
    return Array.from(this.handlers.values())
      .map((h) => h.descriptor)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  public getHandler(handlerId: string): DeckHandlerAdapter | undefined {
    return this.handlers.get(handlerId);
  }

  private resolveEffectiveRole(
    principal: DeckPrincipal,
    actionId?: string
  ): { ok: true; role: DeckRole; ownerId: string; bindingId?: string } | { ok: false; errorCode: DeckErrorCode; message: string } {
    if (!principal || !principal.actorId || !principal.actorId.trim()) {
      return { ok: false, errorCode: 'ACTOR_UNBOUND', message: 'Unmapped or missing principal actorId.' };
    }

    // Remote transports require explicit server-side binding; never trust ambient/default admin.
    if (!isLocalTrustedTransport(principal.transport)) {
      const bindings = this.store.findMatchingBindings({
        actorId: principal.actorId,
        transport: principal.transport,
        actionId,
        installationId: principal.installationId,
        channelId: principal.channelId,
        threadId: principal.threadId,
      });
      if (bindings.length === 0) {
        return {
          ok: false,
          errorCode: 'ACTOR_UNBOUND',
          message: `Actor '${principal.actorId}' on '${principal.transport}' has no active deck binding.`,
        };
      }
      // Intersect requested role with lowest-privilege bound role precedence
      const roleRank: Record<DeckRole, number> = { viewer: 1, operator: 2, admin: 3, owner: 4 };
      const bestBinding = bindings.reduce<DeckBinding>(
        (best, b) => (roleRank[b.allowedRole] > roleRank[best.allowedRole] ? b : best),
        bindings[0]
      );
      const effective = roleRank[principal.role] < roleRank[bestBinding.allowedRole] ? principal.role : bestBinding.allowedRole;
      return { ok: true, role: effective, ownerId: principal.ownerId || principal.actorId, bindingId: bestBinding.id };
    }

    return { ok: true, role: principal.role, ownerId: principal.ownerId || principal.actorId };
  }

  private requireAdminPrincipal(
    principal: DeckPrincipal
  ): { ok: true; ownerId: string } | { ok: false; errorCode: DeckErrorCode; message: string } {
    if (!principal || !principal.actorId?.trim()) {
      return { ok: false, errorCode: 'ACTOR_UNBOUND', message: 'Missing principal actorId.' };
    }
    if (!isLocalTrustedTransport(principal.transport)) {
      return {
        ok: false,
        errorCode: 'PERMISSION_DENIED',
        message: 'Deck registration and lifecycle changes are restricted to local CLI/API in Phase 1.',
      };
    }
    if (principal.role !== 'owner' && principal.role !== 'admin') {
      return {
        ok: false,
        errorCode: 'PERMISSION_DENIED',
        message: `Role '${principal.role}' is not permitted to manage Action Deck definitions.`,
      };
    }
    return { ok: true, ownerId: principal.ownerId || principal.actorId };
  }

  private safeAudit(
    principal: DeckPrincipal,
    actionName: string,
    decision: 'allow' | 'deny' | 'error',
    detail: string
  ): void {
    try {
      auditLogger.log({
        platform: principal?.transport || 'cli',
        userId: principal?.actorId || '',
        role: principal?.role || 'unknown',
        sessionId: principal?.channelId || 'action-deck',
        actionType: 'command',
        actionName: `deck:${actionName}`,
        decision,
        detail: scrubSecretsFromText(detail),
      });
    } catch {
      // Degraded-safe: audit write failure must not corrupt settled invocation state.
    }
  }

  public addBinding(
    principal: DeckPrincipal,
    binding: {
      id?: string;
      profileId: string;
      actionId?: string;
      actorId: string;
      transport: DeckTransport;
      installationId?: string;
      channelId?: string;
      threadId?: string;
      allowedRole: DeckRole;
    }
  ): DeckOperationResult<DeckBinding> {
    const auth = this.requireAdminPrincipal(principal);
    if (!auth.ok) return auth;
    const created = this.store.addBinding({
      ...binding,
      id: binding.id || `bind_${crypto.randomBytes(6).toString('hex')}`,
    });
    return { ok: true, data: created };
  }

  /** Local CLI/API binding ingress. Canonicalize and validate before persistence. */
  public bindActor(principal: DeckPrincipal, input: {
    actorId: string;
    transport: DeckTransport;
    allowedRole: DeckRole;
    profileId?: string;
    actionId?: string;
    channelId?: string;
    threadId?: string;
    installationId?: string;
  }): DeckOperationResult<DeckBinding> {
    const auth = this.requireAdminPrincipal(principal);
    if (!auth.ok) return auth;
    const actorId = String(input.actorId || '').trim();
    if (!actorId || !['telegram', 'slack', 'discord', 'cockpit', 'yongyeon'].includes(input.transport)
      || !['viewer', 'operator', 'admin'].includes(input.allowedRole)) {
      return { ok: false, errorCode: 'INVALID_INPUT', message: 'A remote actor, transport and valid role are required.' };
    }
    const action = input.actionId ? this.store.getActionByIdOrSlug(input.actionId) : null;
    if (input.actionId && !action) {
      return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: 'Binding target does not exist.' };
    }
    try {
      const bound = this.addBinding(principal, {
        actorId, transport: input.transport, allowedRole: input.allowedRole,
        profileId: input.profileId?.trim() || 'default',
        ...(action ? { actionId: action.id } : {}),
        ...(input.channelId?.trim() ? { channelId: input.channelId.trim() } : {}),
        ...(input.threadId?.trim() ? { threadId: input.threadId.trim() } : {}),
        ...(input.installationId?.trim() ? { installationId: input.installationId.trim() } : {}),
      });
      if (bound.ok) this.safeAudit(principal, 'bind', 'allow', `Bound ${bound.data.transport} actor ${bound.data.actorId} (${bound.data.id})`);
      return bound;
    } catch (error) {
      return { ok: false, errorCode: 'INVALID_INPUT', message: scrubSecretsFromText(error instanceof Error ? error.message : String(error)) };
    }
  }

  public registerAction(
    principal: DeckPrincipal,
    input: RegisterDeckActionInput
  ): DeckOperationResult<DeckActionDefinition> {
    const auth = this.requireAdminPrincipal(principal);
    if (!auth.ok) {
      this.safeAudit(principal, 'register', 'deny', auth.message);
      return auth;
    }

    const slug = String(input.slug || '').trim().toLowerCase();
    if (!SLUG_REGEX.test(slug)) {
      return {
        ok: false,
        errorCode: 'INVALID_INPUT',
        message: 'Action slug must be 2–64 chars of lowercase alphanumeric, dot, underscore, or hyphen.',
      };
    }

    const handler = this.handlers.get(input.handlerId);
    if (!handler) {
      return {
        ok: false,
        errorCode: 'HANDLER_NOT_FOUND',
        message: `Unknown Action Deck handler '${input.handlerId}'.`,
      };
    }

    if (input.executionKind && input.executionKind !== handler.descriptor.executionKind) {
      return {
        ok: false,
        errorCode: 'HANDLER_UNSUPPORTED',
        message: `Handler '${handler.descriptor.id}' requires executionKind '${handler.descriptor.executionKind}', not '${input.executionKind}'.`,
      };
    }

    const safeInput = assertValidInputObject(input.input);
    if (!safeInput.ok) {
      return { ok: false, errorCode: 'INVALID_INPUT', message: safeInput.error };
    }
    let validatedInput = safeInput.value;
    if (handler.validateInput) {
      const hCheck = handler.validateInput(validatedInput);
      if (!hCheck.ok) {
        return { ok: false, errorCode: 'INVALID_INPUT', message: hCheck.error };
      }
      validatedInput = hCheck.value;
    }

    const timeoutMs = Math.max(
      500,
      Math.min(120_000, Number(input.timeoutMs ?? handler.descriptor.defaultTimeoutMs))
    );
    const id = (input.id || `act_${crypto.randomBytes(6).toString('hex')}`).trim();
    const state: DeckActionState = input.enableImmediately ? 'enabled' : 'draft';

    try {
      const created = this.store.createAction({
        id,
        slug,
        ownerId: auth.ownerId,
        display: {
          label: String(input.display?.label || slug).trim().slice(0, 80),
          ...(input.display?.iconKey ? { iconKey: String(input.display.iconKey).slice(0, 32) } : {}),
          ...(input.display?.description ? { description: String(input.display.description).slice(0, 240) } : {}),
        },
        executionKind: handler.descriptor.executionKind,
        handlerId: handler.descriptor.id,
        handlerVersion: handler.descriptor.version,
        input: validatedInput,
        workspaceId: input.workspaceId,
        resourceKeys: Array.isArray(input.resourceKeys) ? [...input.resourceKeys] : [],
        accessPolicyId: input.accessPolicyId || 'default-local',
        approvalMode: input.approvalMode || 'policy',
        timeoutMs,
        state,
      });
      this.safeAudit(principal, 'register', 'allow', `Registered ${created.slug} (${created.id} rev=${created.revision} state=${created.state})`);
      this.emitEvent({ type: 'action_updated', timestamp: new Date().toISOString(), action: created });
      return { ok: true, data: created };
    } catch (err: any) {
      const code: DeckErrorCode = err?.code || 'INVALID_INPUT';
      this.safeAudit(principal, 'register', 'deny', err?.message || 'Registration failed');
      return { ok: false, errorCode: code, message: err?.message || 'Failed to register action.' };
    }
  }

  public updateAction(
    principal: DeckPrincipal,
    idOrSlug: string,
    expectedRevision: number,
    patch: UpdateDeckActionSemanticsInput
  ): DeckOperationResult<DeckActionDefinition> {
    const auth = this.requireAdminPrincipal(principal);
    if (!auth.ok) {
      this.safeAudit(principal, 'update', 'deny', auth.message);
      return auth;
    }

    let handler: DeckHandlerAdapter | undefined;
    if (patch.handlerId !== undefined) {
      handler = this.handlers.get(patch.handlerId);
      if (!handler) {
        return { ok: false, errorCode: 'HANDLER_NOT_FOUND', message: `Unknown handler '${patch.handlerId}'.` };
      }
    }

    let normalizedPatch: UpdateDeckActionSemanticsInput = { ...patch };
    if (patch.input !== undefined) {
      const safeInput = assertValidInputObject(patch.input);
      if (!safeInput.ok) {
        return { ok: false, errorCode: 'INVALID_INPUT', message: safeInput.error };
      }
      const existing = this.store.getActionByIdOrSlug(idOrSlug);
      const targetHandler = handler || (existing ? this.handlers.get(existing.handlerId) : undefined);
      let validatedInput = safeInput.value;
      if (targetHandler?.validateInput) {
        const hCheck = targetHandler.validateInput(validatedInput);
        if (!hCheck.ok) return { ok: false, errorCode: 'INVALID_INPUT', message: hCheck.error };
        validatedInput = hCheck.value;
      }
      normalizedPatch = { ...normalizedPatch, input: validatedInput };
    }
    if (handler) {
      normalizedPatch = { ...normalizedPatch, handlerVersion: handler.descriptor.version };
    }

    try {
      const updated = this.store.updateAction(idOrSlug, expectedRevision, normalizedPatch);
      this.safeAudit(principal, 'update', 'allow', `Updated ${updated.slug} rev=${updated.revision} state=${updated.state}`);
      this.emitEvent({ type: 'action_updated', timestamp: new Date().toISOString(), action: updated });
      return { ok: true, data: updated };
    } catch (err: any) {
      const code: DeckErrorCode = err?.code || 'INVALID_INPUT';
      return { ok: false, errorCode: code, message: err?.message || 'Failed to update action.' };
    }
  }

  public setActionState(
    principal: DeckPrincipal,
    idOrSlug: string,
    nextState: 'enabled' | 'disabled' | 'revoked'
  ): DeckOperationResult<DeckActionDefinition> {
    const auth = this.requireAdminPrincipal(principal);
    if (!auth.ok) {
      this.safeAudit(principal, nextState, 'deny', auth.message);
      return auth;
    }
    try {
      const updated = this.store.setActionState(idOrSlug, nextState);
      this.safeAudit(principal, nextState, 'allow', `Action ${updated.slug} -> ${nextState}`);
      this.emitEvent({ type: 'action_updated', timestamp: new Date().toISOString(), action: updated });
      return { ok: true, data: updated };
    } catch (err: any) {
      const code: DeckErrorCode = err?.code || 'ACTION_NOT_FOUND';
      return { ok: false, errorCode: code, message: err?.message || 'State transition failed.' };
    }
  }

  public deleteDraftAction(principal: DeckPrincipal, idOrSlug: string): DeckOperationResult<boolean> {
    const auth = this.requireAdminPrincipal(principal);
    if (!auth.ok) return auth;
    try {
      const deleted = this.store.deleteDraftAction(idOrSlug);
      return { ok: true, data: deleted };
    } catch (err: any) {
      return { ok: false, errorCode: err?.code || 'PERMISSION_DENIED', message: err?.message || 'Delete failed.' };
    }
  }

  public listActions(
    principal: DeckPrincipal,
    options?: { includeRevoked?: boolean; state?: DeckActionState }
  ): DeckOperationResult<DeckActionDefinition[]> {
    const auth = this.resolveEffectiveRole(principal);
    if (!auth.ok) return auth;

    const all = this.store.listActions({
      includeRevoked: options?.includeRevoked && (auth.role === 'owner' || auth.role === 'admin'),
      state: options?.state,
    });

    if (isLocalTrustedTransport(principal.transport) && (auth.role === 'owner' || auth.role === 'admin')) {
      return { ok: true, data: all };
    }

    // Operators/viewers only see enabled actions explicitly bound to them (viewers: builtin.read only).
    const bindings = this.store.findMatchingBindings({
      actorId: principal.actorId,
      transport: principal.transport,
      installationId: principal.installationId,
      channelId: principal.channelId,
      threadId: principal.threadId,
    });
    const allowedActionIds = new Set(bindings.map((b) => b.actionId).filter(Boolean));
    const hasWildcardBinding = bindings.some((b) => !b.actionId);

    const visible = all.filter((action) => {
      if (action.state !== 'enabled') return false;
      if (!hasWildcardBinding && !allowedActionIds.has(action.id)) return false;
      const scoped = this.resolveEffectiveRole(principal, action.id);
      if (!scoped.ok) return false;
      if (scoped.role === 'viewer') {
        const handler = this.handlers.get(action.handlerId);
        return handler?.descriptor.category === 'builtin.read';
      }
      return true;
    });
    return { ok: true, data: visible };
  }

  public getAction(principal: DeckPrincipal, idOrSlug: string): DeckOperationResult<DeckActionDefinition> {
    const listRes = this.listActions(principal, { includeRevoked: true });
    if (!listRes.ok) return listRes;
    const found = listRes.data.find((a) => a.id === idOrSlug || a.slug === idOrSlug);
    if (!found) {
      return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Action not found or not accessible: ${idOrSlug}` };
    }
    return { ok: true, data: found };
  }

  public listInvocations(
    principal: DeckPrincipal,
    filter?: { actionId?: string; limit?: number }
  ): DeckOperationResult<DeckInvocationRecord[]> {
    const auth = this.resolveEffectiveRole(principal);
    if (!auth.ok) return auth;
    const records = this.store.listInvocations({
      actionId: filter?.actionId,
      actorId: isLocalTrustedTransport(principal.transport) && (auth.role === 'owner' || auth.role === 'admin') ? undefined : principal.actorId,
      limit: filter?.limit,
    });
    return { ok: true, data: isLocalTrustedTransport(principal.transport) ? records : records.filter(record =>
      record.transport === principal.transport && this.resolveEffectiveRole(principal, record.actionId).ok) };
  }

  public getInvocation(principal: DeckPrincipal, invocationId: string): DeckOperationResult<DeckInvocationRecord> {
    const auth = this.resolveEffectiveRole(principal);
    if (!auth.ok) return auth;
    const rec = this.store.getInvocation(invocationId);
    if (!rec) {
      return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Invocation not found: ${invocationId}` };
    }
    if ((!isLocalTrustedTransport(principal.transport) && (rec.actorId !== principal.actorId || rec.transport !== principal.transport || !this.resolveEffectiveRole(principal, rec.actionId).ok)) ||
        (auth.role !== 'owner' && auth.role !== 'admin' && rec.actorId !== principal.actorId)) {
      return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Not permitted to inspect this invocation.' };
    }
    return { ok: true, data: rec };
  }

  public async invoke(
    principal: DeckPrincipal,
    request: DeckInvokeRequest
  ): Promise<DeckOperationResult<DeckInvocationRecord>> {
    const preAction = this.store.getActionByIdOrSlug(request.actionId);
    const auth = this.resolveEffectiveRole(principal, preAction?.id);
    if (!auth.ok) {
      this.safeAudit(principal, `invoke:${request.actionId}`, 'deny', auth.message);
      return auth;
    }

    if (!preAction) {
      this.safeAudit(principal, `invoke:${request.actionId}`, 'deny', 'ACTION_NOT_FOUND');
      return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Action not found: ${request.actionId}` };
    }

    const handler = this.handlers.get(preAction.handlerId);
    if (!handler) {
      return {
        ok: false,
        errorCode: 'HANDLER_NOT_FOUND',
        message: `Handler '${preAction.handlerId}' is not installed.`,
      };
    }

    if (handler.descriptor.version !== preAction.handlerVersion) {
      return { ok: false, errorCode: 'REVISION_CONFLICT', message: 'Registered handler version changed; update the action and re-enable it.' };
    }
    if (handler.descriptor.executionKind !== preAction.executionKind) {
      return {
        ok: false,
        errorCode: 'HANDLER_UNSUPPORTED',
        message: `Action '${preAction.slug}' executionKind '${preAction.executionKind}' does not match handler '${handler.descriptor.id}' (${handler.descriptor.executionKind}).`,
      };
    }

    if (auth.role === 'viewer' && handler.descriptor.category !== 'builtin.read') {
      this.safeAudit(principal, `invoke:${preAction.slug}`, 'deny', 'Viewer cannot invoke non-read handler');
      return {
        ok: false,
        errorCode: 'PERMISSION_DENIED',
        message: 'Viewers may only invoke builtin.read actions.',
      };
    }

    // Validate optional runtime override input safely
    const safeRuntimeInput = assertValidInputObject(request.input);
    if (!safeRuntimeInput.ok) {
      return { ok: false, errorCode: 'INVALID_INPUT', message: safeRuntimeInput.error };
    }
    let mergedInput: Record<string, unknown> = { ...preAction.input, ...safeRuntimeInput.value };
    if (handler.validateInput) {
      const hCheck = handler.validateInput(mergedInput);
      if (!hCheck.ok) {
        return { ok: false, errorCode: 'INVALID_INPUT', message: hCheck.error };
      }
      mergedInput = hCheck.value;
    }

    const invocationId = request.invocationId || `inv_${crypto.randomBytes(8).toString('hex')}`;
    const requestFingerprint = invocationFingerprint(preAction, request.revision ?? preAction.revision, mergedInput);
    const requiresApproval = preAction.approvalMode === 'always_confirm' || handler.descriptor.riskTier >= 4;
    // Pending rows do not persist the runtime override body. Never approve a different input.
    if (requiresApproval && computeCanonicalSha256(mergedInput) !== computeCanonicalSha256(preAction.input)) {
      return { ok: false, errorCode: 'INVALID_INPUT', message: 'Approval-required actions must use their registered input. Update the action definition before invoking.' };
    }

    // Atomic DB reservation, idempotency check, revision/state revalidation, and resource lock claim
    const reserved = this.store.reserveAndClaimInvocation({
      invocationId,
      actionIdOrSlug: preAction.id,
      expectedRevision: request.revision ?? preAction.revision,
      ownerId: preAction.ownerId,
      actorId: principal.actorId,
      transport: principal.transport,
      installationId: principal.installationId,
      eventKey: request.eventKey,
      clientIdempotencyKey: request.clientIdempotencyKey,
      requestFingerprint,
      exclusiveResourceLock: Boolean(handler.descriptor.exclusiveResourceLock || preAction.resourceKeys.length > 0),
      initialStatus: requiresApproval ? 'awaiting_approval' : 'executing',
      toolJournalRef: invocationId,
      ...(requiresApproval
        ? {
            initialErrorCode: 'APPROVAL_REQUIRED' as DeckErrorCode,
            initialSummary: `Approval required before executing '${preAction.slug}'.`,
          }
        : {}),
    });

    if (!reserved.ok) {
      this.safeAudit(principal, `invoke:${preAction.slug}`, 'deny', `${reserved.errorCode}: ${reserved.message}`);
      return {
        ok: false,
        errorCode: reserved.errorCode,
        message: reserved.message,
        ...(reserved.existing ? { existing: reserved.existing } : {}),
      };
    }

    if (reserved.deduped) {
      return { ok: true, data: reserved.record };
    }

    // Record attempt in unified ToolExecutionJournal (degraded-safe)
    try {
      this.journal.recordAttempt({
        toolCallId: reserved.record.invocationId,
        sessionId: principal.channelId || 'action-deck',
        skill: 'action-deck',
        skillName: reserved.action.handlerId,
        args: mergedInput,
        riskTier: handler.descriptor.riskTier,
        actorId: principal.actorId,
      });
    } catch {
      // Journal failure never invalidates durable action-deck claim
    }

    if (requiresApproval) {
      try {
        this.journal.markAwaitingApproval(reserved.record.invocationId, reserved.record.invocationId);
      } catch {}
      this.safeAudit(principal, `invoke:${preAction.slug}`, 'allow', `Queued awaiting_approval (${reserved.record.invocationId})`);
      this.emitEvent({ type: 'invocation_updated', timestamp: new Date().toISOString(), invocation: reserved.record });
      return { ok: true, data: reserved.record };
    }

    return this.executeClaimedInvocation(principal, reserved.record, reserved.action, handler, mergedInput);
  }

  private async executeClaimedInvocation(
    principal: DeckPrincipal,
    record: DeckInvocationRecord,
    action: DeckActionDefinition,
    handler: DeckHandlerAdapter,
    mergedInput: Record<string, unknown>
  ): Promise<DeckOperationResult<DeckInvocationRecord>> {
    const startedAt = Date.now();
    const cancelController = new AbortController();
    const timeoutSignal = AbortSignal.timeout(action.timeoutMs);
    const combinedSignal = AbortSignal.any([cancelController.signal, timeoutSignal]);
    this.activeControllers.set(record.invocationId, cancelController);

    try {
      this.journal.markExecuting(record.invocationId);
    } catch {}

    try {
      const result = await handler.execute({
        invocationId: record.invocationId,
        action,
        principal,
        input: Object.freeze({ ...mergedInput }),
        signal: combinedSignal,
      });
      const durationMs = Date.now() - startedAt;
      const scrubbedSummary = scrubSecretsFromText(String(result.summary || 'Completed.')).slice(0, 1000);
      const settled =
        this.store.settleInvocation(record.invocationId, record.fenceToken, 'succeeded', {
          summary: scrubbedSummary,
          output: result.data,
          toolJournalRef: result.toolJournalRef || record.invocationId,
          durationMs,
        }) || this.store.getInvocation(record.invocationId)!;

      try {
        this.journal.markOutcome(record.invocationId, {
          status: 'succeeded',
          summary: scrubbedSummary,
          executionMs: durationMs,
          policyDecision: 'allow',
        });
      } catch {}

      this.safeAudit(principal, `invoke:${action.slug}`, 'allow', `Succeeded (${settled.invocationId}, ${durationMs}ms)`);
      this.emitEvent({ type: 'invocation_updated', timestamp: new Date().toISOString(), invocation: settled });
      return { ok: true, data: settled };
    } catch (err: any) {
      const durationMs = Date.now() - startedAt;
      const isUncertain = err instanceof DeckUncertainOutcomeError || err?.name === 'DeckUncertainOutcomeError';
      const isCancelled = !isUncertain && cancelController.signal.aborted;
      const isTimeout = !isUncertain && !isCancelled && (timeoutSignal.aborted || err?.name === 'TimeoutError');

      const finalStatus: 'uncertain' | 'cancelled' | 'failed' = isUncertain
        ? 'uncertain'
        : isCancelled
          ? 'cancelled'
          : 'failed';
      const errorCode: DeckErrorCode = isUncertain
        ? 'OUTCOME_UNKNOWN'
        : isCancelled
          ? 'EXECUTION_CANCELLED'
          : isTimeout
            ? 'EXECUTION_TIMEOUT'
            : 'EXECUTION_FAILED';
      const scrubbedMsg = scrubSecretsFromText(err?.message || String(err)).slice(0, 500);

      const settled =
        this.store.settleInvocation(record.invocationId, record.fenceToken, finalStatus, {
          errorCode,
          summary: scrubbedMsg,
          toolJournalRef: record.invocationId,
          durationMs,
        }) || this.store.getInvocation(record.invocationId)!;

      try {
        this.journal.markOutcome(record.invocationId, {
          status: finalStatus === 'uncertain' ? 'uncertain' : 'failed',
          error: scrubbedMsg,
          executionMs: durationMs,
          policyDecision: finalStatus,
        });
      } catch {}

      this.safeAudit(
        principal,
        `invoke:${action.slug}`,
        'error',
        `${finalStatus.toUpperCase()} ${errorCode} (${settled.invocationId}): ${scrubbedMsg}`
      );
      this.emitEvent({ type: 'invocation_updated', timestamp: new Date().toISOString(), invocation: settled });
      return { ok: true, data: settled };
    } finally {
      this.activeControllers.delete(record.invocationId);
    }
  }

  public async approveInvocation(
    principal: DeckPrincipal,
    invocationId: string
  ): Promise<DeckOperationResult<DeckInvocationRecord>> {
    const auth = this.resolveEffectiveRole(principal);
    if (!auth.ok) return auth;
    if (auth.role !== 'owner' && auth.role !== 'admin') {
      this.safeAudit(principal, `approve:${invocationId}`, 'deny', `Role '${auth.role}' cannot approve invocations`);
      return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Only owner or admin can approve pending invocations.' };
    }

    if (!isLocalTrustedTransport(principal.transport)) {
      return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Approval is available through the local CLI/API only.' };
    }
    const pending = this.store.getInvocation(invocationId);
    if (pending?.status === 'awaiting_approval') {
      const action = this.store.getActionByIdOrSlug(pending.actionId);
      const installed = action ? this.handlers.get(action.handlerId) : undefined;
      if (action && installed && (installed.descriptor.version !== action.handlerVersion ||
          installed.descriptor.executionKind !== action.executionKind ||
          invocationFingerprint(action, pending.actionRevision, { ...action.input }) !== pending.requestFingerprint)) {
        return { ok: false, errorCode: 'REVISION_CONFLICT', message: 'Pending input or handler version changed; reject and re-invoke a reviewed action.' };
      }
    }
    const claimed = this.store.claimAwaitingApproval(invocationId);
    if (!claimed.ok) {
      this.safeAudit(principal, `approve:${invocationId}`, 'deny', `${claimed.errorCode}: ${claimed.message}`);
      return {
        ok: false,
        errorCode: claimed.errorCode,
        message: claimed.message,
        ...(claimed.existing ? { existing: claimed.existing } : {}),
      };
    }

    const handler = this.handlers.get(claimed.action.handlerId);
    if (!handler) {
      this.store.settleInvocation(claimed.record.invocationId, claimed.record.fenceToken, 'failed', {
        errorCode: 'HANDLER_NOT_FOUND',
        summary: `Handler '${claimed.action.handlerId}' is not installed.`,
      });
      return {
        ok: false,
        errorCode: 'HANDLER_NOT_FOUND',
        message: `Handler '${claimed.action.handlerId}' is not installed.`,
      };
    }

    try {
      this.journal.markApprovalDecision(invocationId, true, 'once', `Approved by ${principal.actorId}`);
    } catch {}
    this.safeAudit(principal, `approve:${claimed.action.slug}`, 'allow', `Approved invocation ${invocationId}`);

    return this.executeClaimedInvocation(principal, claimed.record, claimed.action, handler, { ...claimed.action.input });
  }

  private controlDeps() {
    return {
      store: this.store,
      journal: this.journal,
      activeControllers: this.activeControllers,
      resolveEffectiveRole: this.resolveEffectiveRole.bind(this),
      requireAdminPrincipal: this.requireAdminPrincipal.bind(this),
      safeAudit: this.safeAudit.bind(this),
      emitEvent: this.emitEvent.bind(this),
    };
  }

  public rejectInvocation(principal: DeckPrincipal, invocationId: string, reason?: string): DeckOperationResult<DeckInvocationRecord> {
    return rejectInvocationOp(this.controlDeps(), principal, invocationId, reason);
  }

  public cancelInvocation(principal: DeckPrincipal, invocationId: string, reason?: string): DeckOperationResult<DeckInvocationRecord> {
    return cancelInvocationOp(this.controlDeps(), principal, invocationId, reason);
  }

  public reconcileInvocation(
    principal: DeckPrincipal,
    invocationId: string,
    finalStatus: 'succeeded' | 'failed' | 'cancelled',
    note?: string
  ): DeckOperationResult<DeckInvocationRecord> {
    return reconcileInvocationOp(this.controlDeps(), principal, invocationId, finalStatus, note);
  }

  public recoverInterruptedInvocations(): number {
    return this.store.recoverInterruptedInvocations();
  }

  public pruneExpiredTickets(nowIso?: string): number {
    return this.store.pruneExpiredTickets(nowIso);
  }

  public listBindings(
    principal: DeckPrincipal,
    filter?: { transport?: DeckTransport; actorId?: string; includeDisabled?: boolean }
  ): DeckOperationResult<DeckBinding[]> {
    const admin = this.requireAdminPrincipal(principal);
    if (!admin.ok) return admin;
    return { ok: true, data: this.store.listBindings(filter) };
  }

  public revokeBinding(principal: DeckPrincipal, bindingId: string): DeckOperationResult<{ revoked: boolean }> {
    const admin = this.requireAdminPrincipal(principal);
    if (!admin.ok) return admin;
    const revoked = this.store.revokeBinding(bindingId);
    this.safeAudit(principal, `unbind:${bindingId}`, revoked ? 'allow' : 'deny', revoked ? 'Binding revoked' : 'Binding not found');
    return { ok: true, data: { revoked } };
  }

  /**
   * Issues an opaque, short, unforgeable callback ticket bound to
   * (bindingId, actorId, transport, channelId, threadId, actionId, actionRevision).
   * Only the SHA-256 hash of the raw token is stored in SQLite.
   */
  private ticketDeps() {
    return {
      store: this.store,
      handlers: this.handlers,
      resolveEffectiveRole: this.resolveEffectiveRole.bind(this),
      safeAudit: this.safeAudit.bind(this),
      invoke: this.invoke.bind(this),
    };
  }

  private profileSequenceDeps() {
    return {
      store: this.store,
      resolveEffectiveRole: this.resolveEffectiveRole.bind(this),
      requireAdminPrincipal: this.requireAdminPrincipal.bind(this),
      safeAudit: this.safeAudit.bind(this),
      emitEvent: this.emitEvent.bind(this),
      invoke: this.invoke.bind(this),
    };
  }

  public issueTicket(
    principal: DeckPrincipal,
    request: IssueDeckTicketRequest
  ): DeckOperationResult<IssuedDeckTicket> {
    return issueTicketOp(this.ticketDeps(), principal, request);
  }

  public bindTicketMessageRef(rawToken: string, messageRef: string): boolean {
    return this.store.updateTicketMessageRef(rawToken, messageRef);
  }

  public revokeTicket(rawToken: string): boolean {
    return this.store.revokeTicket(rawToken);
  }

  public async invokeByTicket(
    principal: DeckPrincipal,
    request: DeckTicketInvokeRequest
  ): Promise<DeckOperationResult<DeckInvocationRecord>> {
    return invokeByTicketOp(this.ticketDeps(), principal, request);
  }

  public async assistActionDraft(
    principal: DeckPrincipal,
    request: DeckDraftAssistRequest
  ): Promise<DeckOperationResult<DeckDraftAssistResult>> {
    return assistActionDraftOp(
      {
        store: this.store,
        handlers: this.handlers,
        listHandlers: this.listHandlers.bind(this),
        draftAssistProvider: this.draftAssistProvider,
        requireAdminPrincipal: this.requireAdminPrincipal.bind(this),
        safeAudit: this.safeAudit.bind(this),
      },
      principal,
      request
    );
  }

  public listProfiles(principal: DeckPrincipal): DeckOperationResult<DeckProfile[]> {
    return listProfilesOp(this.profileSequenceDeps(), principal);
  }

  public getProfile(principal: DeckPrincipal, profileId: string): DeckOperationResult<DeckProfile> {
    return getProfileOp(this.profileSequenceDeps(), principal, profileId);
  }

  public saveProfile(principal: DeckPrincipal, input: SaveDeckProfileInput): DeckOperationResult<DeckProfile> {
    return saveProfileOp(this.profileSequenceDeps(), principal, input);
  }

  public deleteProfile(principal: DeckPrincipal, profileId: string): DeckOperationResult<{ deleted: boolean }> {
    return deleteProfileOp(this.profileSequenceDeps(), principal, profileId);
  }

  public listSequences(principal: DeckPrincipal): DeckOperationResult<DeckSequenceDefinition[]> {
    return listSequencesOp(this.profileSequenceDeps(), principal);
  }

  public getSequence(principal: DeckPrincipal, sequenceId: string): DeckOperationResult<DeckSequenceDefinition> {
    return getSequenceOp(this.profileSequenceDeps(), principal, sequenceId);
  }

  public saveSequence(
    principal: DeckPrincipal,
    input: SaveDeckSequenceInput
  ): DeckOperationResult<DeckSequenceDefinition> {
    return saveSequenceOp(this.profileSequenceDeps(), principal, input);
  }

  public deleteSequence(principal: DeckPrincipal, sequenceId: string): DeckOperationResult<{ deleted: boolean }> {
    return deleteSequenceOp(this.profileSequenceDeps(), principal, sequenceId);
  }

  public async runSequence(
    principal: DeckPrincipal,
    sequenceId: string,
    options?: { clientIdempotencyKey?: string; eventKey?: string; expectedRevision?: number }
  ): Promise<DeckOperationResult<DeckSequenceRunResult>> {
    return runSequenceOp(this.profileSequenceDeps(), principal, sequenceId, options);
  }
}

export const defaultActionDeck = new ActionDeckService();

export default defaultActionDeck;
