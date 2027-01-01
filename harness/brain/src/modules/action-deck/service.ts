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
  DECK_CALLBACK_PREFIX,
  type DeckActionDefinition,
  type DeckActionDisplay,
  type DeckActionState,
  type DeckApprovalMode,
  type DeckBinding,
  type DeckErrorCode,
  type DeckHandlerAdapter,
  type DeckHandlerDescriptor,
  type DeckInvocationRecord,
  type DeckInvokeRequest,
  type DeckPrincipal,
  type DeckRole,
  type DeckTicketInvokeRequest,
  type DeckTransport,
  type IssueDeckTicketRequest,
  type IssuedDeckTicket,
} from '../../kernel/contracts/action-deck.js';

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_INPUT_DEPTH = 8;
const MAX_INPUT_JSON_BYTES = 16_384;
const SLUG_REGEX = /^[a-z0-9][a-z0-9._-]{1,63}$/;

export interface RegisterDeckActionInput {
  id?: string;
  slug: string;
  display?: Partial<DeckActionDisplay>;
  handlerId: string;
  input?: Record<string, unknown>;
  workspaceId?: string;
  resourceKeys?: readonly string[];
  accessPolicyId?: string;
  approvalMode?: DeckApprovalMode;
  timeoutMs?: number;
  enableImmediately?: boolean;
}

export type DeckOperationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errorCode: DeckErrorCode; message: string; existing?: DeckInvocationRecord };

function validateSafeJsonInput(
  value: unknown,
  depth: number = 0
): { ok: true } | { ok: false; error: string } {
  if (depth > MAX_INPUT_DEPTH) {
    return { ok: false, error: `Input exceeds maximum nesting depth (${MAX_INPUT_DEPTH}).` };
  }
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return { ok: true };
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const check = validateSafeJsonInput(item, depth + 1);
      if (!check.ok) return check;
    }
    return { ok: true };
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>);
    for (const key of keys) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        return { ok: false, error: `Forbidden input key '${key}'.` };
      }
      const check = validateSafeJsonInput((value as Record<string, unknown>)[key], depth + 1);
      if (!check.ok) return check;
    }
    return { ok: true };
  }
  return { ok: false, error: `Unsupported input type '${typeof value}'.` };
}

function assertValidInputObject(input: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (input === undefined || input === null) {
    return { ok: true, value: {} };
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Action input must be a plain JSON object.' };
  }
  const safeCheck = validateSafeJsonInput(input);
  if (!safeCheck.ok) return safeCheck;
  try {
    const serialized = JSON.stringify(input);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_INPUT_JSON_BYTES) {
      return { ok: false, error: `Action input exceeds ${MAX_INPUT_JSON_BYTES} bytes.` };
    }
    // Check raw keys including own non-enumerable or prototype keys
    for (const k of Object.getOwnPropertyNames(input)) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) {
        return { ok: false, error: `Forbidden input key '${k}'.` };
      }
    }
  } catch {
    return { ok: false, error: 'Action input is not valid JSON.' };
  }
  return { ok: true, value: input as Record<string, unknown> };
}

function isLocalTrustedTransport(transport: DeckTransport): boolean {
  return transport === 'cli' || transport === 'local-api';
}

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

  constructor(store?: ActionDeckStore, journal?: ToolExecutionJournal) {
    this.store = store || new ActionDeckStore();
    this.journal = journal || ToolExecutionJournal.getInstance();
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

    if (auth.role === 'owner' || auth.role === 'admin') {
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
      if (auth.role === 'viewer') {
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
      actorId: auth.role === 'owner' || auth.role === 'admin' ? undefined : principal.actorId,
      limit: filter?.limit,
    });
    return { ok: true, data: records };
  }

  public getInvocation(principal: DeckPrincipal, invocationId: string): DeckOperationResult<DeckInvocationRecord> {
    const auth = this.resolveEffectiveRole(principal);
    if (!auth.ok) return auth;
    const rec = this.store.getInvocation(invocationId);
    if (!rec) {
      return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Invocation not found: ${invocationId}` };
    }
    if (auth.role !== 'owner' && auth.role !== 'admin' && rec.actorId !== principal.actorId) {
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

    if (preAction.executionKind !== 'direct') {
      return {
        ok: false,
        errorCode: 'HANDLER_UNSUPPORTED',
        message: `Execution kind '${preAction.executionKind}' is not enabled in Phase 1.`,
      };
    }

    const handler = this.handlers.get(preAction.handlerId);
    if (!handler) {
      return {
        ok: false,
        errorCode: 'HANDLER_NOT_FOUND',
        message: `Handler '${preAction.handlerId}' is not installed.`,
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
    const requestFingerprint = computeCanonicalSha256({
      actionId: preAction.id,
      revision: request.revision ?? preAction.revision,
      handlerId: preAction.handlerId,
      handlerVersion: preAction.handlerVersion,
      workspaceId: preAction.workspaceId || null,
      accessPolicyId: preAction.accessPolicyId,
      input: mergedInput,
    });

    const requiresApproval = preAction.approvalMode === 'always_confirm' || handler.descriptor.riskTier >= 4;

    // Atomic DB reservation, idempotency check, revision/state revalidation, and resource lock claim
    const reserved = this.store.reserveAndClaimInvocation({
      invocationId,
      actionIdOrSlug: preAction.id,
      expectedRevision: request.revision,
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

  public rejectInvocation(
    principal: DeckPrincipal,
    invocationId: string,
    reason?: string
  ): DeckOperationResult<DeckInvocationRecord> {
    const auth = this.resolveEffectiveRole(principal);
    if (!auth.ok) return auth;
    if (auth.role !== 'owner' && auth.role !== 'admin') {
      this.safeAudit(principal, `reject:${invocationId}`, 'deny', `Role '${auth.role}' cannot reject invocations`);
      return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Only owner or admin can reject pending invocations.' };
    }
    const cleanReason = scrubSecretsFromText(reason || `Rejected by ${principal.actorId}`).slice(0, 500);
    const res = this.store.rejectAwaitingApproval(invocationId, cleanReason);
    if (!res.ok) {
      this.safeAudit(principal, `reject:${invocationId}`, 'deny', `${res.errorCode}: ${res.message}`);
      return res;
    }
    try {
      this.journal.markApprovalDecision(invocationId, false, 'once', cleanReason);
    } catch {}
    this.safeAudit(principal, `reject:${res.record.actionSlug}`, 'allow', `Rejected ${invocationId}: ${cleanReason}`);
    return { ok: true, data: res.record };
  }

  public cancelInvocation(
    principal: DeckPrincipal,
    invocationId: string,
    reason?: string
  ): DeckOperationResult<DeckInvocationRecord> {
    const auth = this.resolveEffectiveRole(principal);
    if (!auth.ok) return auth;
    const existing = this.store.getInvocation(invocationId);
    if (!existing) {
      return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Invocation not found: ${invocationId}` };
    }
    if (auth.role !== 'owner' && auth.role !== 'admin' && existing.actorId !== principal.actorId) {
      return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Not permitted to cancel this invocation.' };
    }
    const cleanReason = scrubSecretsFromText(reason || `Cancelled by ${principal.actorId}`).slice(0, 500);
    const res = this.store.requestCancelInvocation(invocationId, cleanReason);
    if (!res.ok) {
      this.safeAudit(principal, `cancel:${invocationId}`, 'deny', `${res.errorCode}: ${res.message}`);
      return res;
    }

    const controller = this.activeControllers.get(invocationId);
    if (controller && !controller.signal.aborted) {
      controller.abort(new Error(cleanReason));
    }

    if (res.immediate) {
      try {
        this.journal.markOutcome(invocationId, { status: 'failed', error: cleanReason, policyDecision: 'cancelled' });
      } catch {}
    }

    this.safeAudit(
      principal,
      `cancel:${res.record.actionSlug}`,
      'allow',
      `${res.immediate ? 'Cancelled' : 'Cancel requested'} (${invocationId}): ${cleanReason}`
    );
    return { ok: true, data: res.record };
  }

  public reconcileInvocation(
    principal: DeckPrincipal,
    invocationId: string,
    finalStatus: 'succeeded' | 'failed' | 'cancelled',
    note?: string
  ): DeckOperationResult<DeckInvocationRecord> {
    const admin = this.requireAdminPrincipal(principal);
    if (!admin.ok) return admin;
    const cleanNote = scrubSecretsFromText(
      note || `Reconciled as ${finalStatus} by ${principal.actorId}`
    ).slice(0, 500);
    const res = this.store.reconcileUncertainInvocation(invocationId, finalStatus, cleanNote);
    if (!res.ok) {
      this.safeAudit(principal, `reconcile:${invocationId}`, 'deny', `${res.errorCode}: ${res.message}`);
      return res;
    }
    try {
      this.journal.markOutcome(invocationId, {
        status: finalStatus === 'succeeded' ? 'succeeded' : 'failed',
        summary: cleanNote,
        policyDecision: `reconciled_${finalStatus}`,
      });
    } catch {}
    this.safeAudit(
      principal,
      `reconcile:${res.record.actionSlug}`,
      'allow',
      `Reconciled ${invocationId} -> ${finalStatus}: ${cleanNote}`
    );
    return { ok: true, data: res.record };
  }

  public recoverInterruptedInvocations(): number {
    return this.store.recoverInterruptedInvocations();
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
  public issueTicket(
    principal: DeckPrincipal,
    request: IssueDeckTicketRequest
  ): DeckOperationResult<IssuedDeckTicket> {
    const action = this.store.getActionByIdOrSlug(request.actionId);
    const auth = this.resolveEffectiveRole(principal, action?.id);
    if (!auth.ok) {
      this.safeAudit(principal, `ticket:issue:${request.actionId}`, 'deny', auth.message);
      return auth;
    }
    if (!action) {
      return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Action not found: ${request.actionId}` };
    }
    if (action.state !== 'enabled') {
      const errorCode: DeckErrorCode =
        action.state === 'revoked' ? 'ACTION_REVOKED' : action.state === 'disabled' ? 'ACTION_DISABLED' : 'ACTION_DRAFT';
      return { ok: false, errorCode, message: `Action '${action.slug}' is ${action.state} and cannot issue tickets.` };
    }
    if (request.actionRevision !== undefined && action.revision !== request.actionRevision) {
      return {
        ok: false,
        errorCode: 'REVISION_CONFLICT',
        message: `Action '${action.slug}' revision mismatch (expected ${request.actionRevision}, current ${action.revision}).`,
      };
    }
    const handler = this.handlers.get(action.handlerId);
    if (!handler) {
      return { ok: false, errorCode: 'HANDLER_NOT_FOUND', message: `Handler '${action.handlerId}' is not installed.` };
    }
    if (auth.role === 'viewer' && handler.descriptor.category !== 'builtin.read') {
      return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Viewers may only issue tickets for builtin.read actions.' };
    }

    const ttlMs = Math.max(10_000, Math.min(24 * 60 * 60 * 1000, Number(request.ttlMs ?? 15 * 60 * 1000)));
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    // 24 bytes base64url = 32 chars; with 'deck:' prefix = 37 bytes (< Telegram 64-byte callback_data limit)
    const rawToken = crypto.randomBytes(24).toString('base64url');
    this.store.createTicket({
      rawToken,
      bindingId: auth.bindingId || `local:${principal.actorId}`,
      actorId: principal.actorId,
      transport: principal.transport,
      channelId: principal.channelId || '',
      threadId: principal.threadId || '',
      actionId: action.id,
      actionRevision: action.revision,
      messageRef: request.messageRef || '',
      expiresAt,
    });

    return {
      ok: true,
      data: {
        token: rawToken,
        callbackData: `${DECK_CALLBACK_PREFIX}${rawToken}`,
        actionId: action.id,
        actionSlug: action.slug,
        actionRevision: action.revision,
        label: action.display.label || action.slug,
        expiresAt,
      },
    };
  }

  public bindTicketMessageRef(rawToken: string, messageRef: string): boolean {
    return this.store.updateTicketMessageRef(rawToken, messageRef);
  }

  public revokeTicket(rawToken: string): boolean {
    return this.store.revokeTicket(rawToken);
  }

  /**
   * Validates an opaque callback ticket against persisted SQLite state and the current
   * principal context (transport, actorId, channelId, threadId, messageRef), then invokes
   * the bound action deterministically with zero LLM calls.
   */
  public async invokeByTicket(
    principal: DeckPrincipal,
    request: DeckTicketInvokeRequest
  ): Promise<DeckOperationResult<DeckInvocationRecord>> {
    const rawToken = String(request.token || '').trim();
    if (!rawToken) {
      this.safeAudit(principal, 'ticket:invoke', 'deny', 'Empty callback ticket');
      return { ok: false, errorCode: 'TICKET_INVALID', message: 'Invalid or missing callback ticket.' };
    }

    const ticket = this.store.getTicketByToken(rawToken);
    if (!ticket) {
      this.safeAudit(principal, 'ticket:invoke', 'deny', 'Unknown/forged callback ticket');
      return { ok: false, errorCode: 'TICKET_INVALID', message: 'Unknown or invalid callback ticket. Run /deck to refresh.' };
    }

    if (ticket.revoked) {
      this.safeAudit(principal, `ticket:invoke:${ticket.actionId}`, 'deny', 'Ticket revoked');
      return { ok: false, errorCode: 'TICKET_REVOKED', message: 'This Action Deck button is no longer active. Run /deck to refresh.' };
    }

    const expiresMs = Date.parse(ticket.expiresAt);
    if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
      this.safeAudit(principal, `ticket:invoke:${ticket.actionId}`, 'deny', 'Ticket expired');
      return { ok: false, errorCode: 'TICKET_EXPIRED', message: 'This Action Deck button has expired. Run /deck to refresh.' };
    }

    const principalChannel = String(principal.channelId || '');
    const principalThread = String(principal.threadId || '');
    const messageRef = String(request.messageRef || '');
    const contextMismatch =
      ticket.transport !== principal.transport ||
      ticket.actorId !== principal.actorId ||
      ticket.channelId !== principalChannel ||
      ticket.threadId !== principalThread ||
      (ticket.messageRef !== '' && messageRef !== '' && ticket.messageRef !== messageRef);

    if (contextMismatch) {
      this.safeAudit(
        principal,
        `ticket:invoke:${ticket.actionId}`,
        'deny',
        `Ticket context mismatch (expected ${ticket.transport}/${ticket.actorId}/${ticket.channelId}/${ticket.threadId})`
      );
      return {
        ok: false,
        errorCode: 'TICKET_CONTEXT_MISMATCH',
        message: 'This Action Deck button belongs to a different user, chat, or topic.',
      };
    }

    return this.invoke(principal, {
      actionId: ticket.actionId,
      revision: ticket.actionRevision,
      eventKey: request.eventKey,
    });
  }
}

export const defaultActionDeck = new ActionDeckService();

export default defaultActionDeck;
