// src/modules/action-deck/ticket-helpers.ts
// Input validation, canonical fingerprinting, and opaque callback ticket operations for ActionDeckService.

import crypto from 'node:crypto';
import { scrubSecretsFromText } from '../../infra/secret-scrubber.js';
import type { ToolExecutionJournal } from '../../infra/tool-execution-journal.js';
import { computeCanonicalSha256, type ActionDeckStore } from '../../infra/action-deck/store.js';
import {
  DECK_CALLBACK_PREFIX,
  type DeckActionDefinition,
  type DeckErrorCode,
  type DeckEventPayload,
  type DeckHandlerAdapter,
  type DeckInvocationRecord,
  type DeckInvokeRequest,
  type DeckPrincipal,
  type DeckRole,
  type DeckTicketInvokeRequest,
  type DeckTransport,
  type IssueDeckTicketRequest,
  type IssuedDeckTicket,
} from '../../kernel/contracts/action-deck.js';

export const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const MAX_INPUT_DEPTH = 8;
export const MAX_INPUT_JSON_BYTES = 16_384;
export const SLUG_REGEX = /^[a-z0-9][a-z0-9._-]{1,63}$/;

export type DeckOpResult<T> =
  | { ok: true; data: T }
  | { ok: false; errorCode: DeckErrorCode; message: string; existing?: DeckInvocationRecord };

export function validateSafeJsonInput(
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

export function assertValidInputObject(
  input: unknown
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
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

export function isLocalTrustedTransport(transport: DeckTransport): boolean {
  return transport === 'cli' || transport === 'local-api';
}

export function invocationFingerprint(
  action: DeckActionDefinition,
  revision: number,
  input: Record<string, unknown>
): string {
  return computeCanonicalSha256({
    actionId: action.id,
    revision,
    handlerId: action.handlerId,
    handlerVersion: action.handlerVersion,
    workspaceId: action.workspaceId || null,
    accessPolicyId: action.accessPolicyId,
    input,
  });
}

export interface TicketOpDeps {
  store: ActionDeckStore;
  handlers: Map<string, DeckHandlerAdapter>;
  resolveEffectiveRole: (
    principal: DeckPrincipal,
    actionId?: string
  ) =>
    | { ok: true; role: DeckRole; ownerId: string; bindingId?: string }
    | { ok: false; errorCode: DeckErrorCode; message: string };
  safeAudit: (principal: DeckPrincipal, action: string, decision: 'allow' | 'deny', reason: string) => void;
  invoke: (principal: DeckPrincipal, request: DeckInvokeRequest) => Promise<DeckOpResult<DeckInvocationRecord>>;
}

export function issueTicketOp(
  deps: TicketOpDeps,
  principal: DeckPrincipal,
  request: IssueDeckTicketRequest
): DeckOpResult<IssuedDeckTicket> {
  const action = deps.store.getActionByIdOrSlug(request.actionId);
  const auth = deps.resolveEffectiveRole(principal, action?.id);
  if (!auth.ok) {
    deps.safeAudit(principal, `ticket:issue:${request.actionId}`, 'deny', auth.message);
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
  const handler = deps.handlers.get(action.handlerId);
  if (!handler) {
    return { ok: false, errorCode: 'HANDLER_NOT_FOUND', message: `Handler '${action.handlerId}' is not installed.` };
  }
  if (handler.descriptor.version !== action.handlerVersion || handler.descriptor.executionKind !== action.executionKind) {
    return { ok: false, errorCode: 'REVISION_CONFLICT', message: 'Registered handler changed; update the action and re-enable it.' };
  }
  if (auth.role === 'viewer' && handler.descriptor.category !== 'builtin.read') {
    return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Viewers may only issue tickets for builtin.read actions.' };
  }

  const ttlMs = Math.max(10_000, Math.min(24 * 60 * 60 * 1000, Number(request.ttlMs ?? 15 * 60 * 1000)));
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const rawToken = crypto.randomBytes(24).toString('base64url');
  deps.store.createTicket({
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

export async function invokeByTicketOp(
  deps: TicketOpDeps,
  principal: DeckPrincipal,
  request: DeckTicketInvokeRequest
): Promise<DeckOpResult<DeckInvocationRecord>> {
  const rawToken = String(request.token || '').trim();
  if (!rawToken) {
    deps.safeAudit(principal, 'ticket:invoke', 'deny', 'Empty callback ticket');
    return { ok: false, errorCode: 'TICKET_INVALID', message: 'Invalid or missing callback ticket.' };
  }

  const ticket = deps.store.getTicketByToken(rawToken);
  if (!ticket) {
    deps.safeAudit(principal, 'ticket:invoke', 'deny', 'Unknown/forged callback ticket');
    return { ok: false, errorCode: 'TICKET_INVALID', message: 'Unknown or invalid callback ticket. Run /deck to refresh.' };
  }

  if (ticket.revoked) {
    deps.safeAudit(principal, `ticket:invoke:${ticket.actionId}`, 'deny', 'Ticket revoked');
    return { ok: false, errorCode: 'TICKET_REVOKED', message: 'This Action Deck button is no longer active. Run /deck to refresh.' };
  }

  const expiresMs = Date.parse(ticket.expiresAt);
  if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
    deps.safeAudit(principal, `ticket:invoke:${ticket.actionId}`, 'deny', 'Ticket expired');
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
    deps.safeAudit(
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

  return deps.invoke(principal, {
    actionId: ticket.actionId,
    revision: ticket.actionRevision,
    eventKey: request.eventKey,
  });
}

export interface InvocationControlDeps {
  store: ActionDeckStore;
  journal: ToolExecutionJournal;
  activeControllers: Map<string, AbortController>;
  resolveEffectiveRole: TicketOpDeps['resolveEffectiveRole'];
  requireAdminPrincipal: (
    principal: DeckPrincipal
  ) => { ok: true; ownerId: string } | { ok: false; errorCode: DeckErrorCode; message: string };
  safeAudit: TicketOpDeps['safeAudit'];
  emitEvent: (event: DeckEventPayload) => void;
}

export function rejectInvocationOp(
  deps: InvocationControlDeps,
  principal: DeckPrincipal,
  invocationId: string,
  reason?: string
): DeckOpResult<DeckInvocationRecord> {
  const auth = deps.resolveEffectiveRole(principal);
  if (!auth.ok) return auth;
  if (auth.role !== 'owner' && auth.role !== 'admin') {
    deps.safeAudit(principal, `reject:${invocationId}`, 'deny', `Role '${auth.role}' cannot reject invocations`);
    return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Only owner or admin can reject pending invocations.' };
  }
  const cleanReason = scrubSecretsFromText(reason || `Rejected by ${principal.actorId}`).slice(0, 500);
  const res = deps.store.rejectAwaitingApproval(invocationId, cleanReason);
  if (!res.ok) {
    deps.safeAudit(principal, `reject:${invocationId}`, 'deny', `${res.errorCode}: ${res.message}`);
    return res;
  }
  try {
    deps.journal.markApprovalDecision(invocationId, false, 'once', cleanReason);
  } catch {}
  deps.safeAudit(principal, `reject:${res.record.actionSlug}`, 'allow', `Rejected ${invocationId}: ${cleanReason}`);
  deps.emitEvent({ type: 'invocation_updated', timestamp: new Date().toISOString(), invocation: res.record });
  return { ok: true, data: res.record };
}

export function cancelInvocationOp(
  deps: InvocationControlDeps,
  principal: DeckPrincipal,
  invocationId: string,
  reason?: string
): DeckOpResult<DeckInvocationRecord> {
  const auth = deps.resolveEffectiveRole(principal);
  if (!auth.ok) return auth;
  const existing = deps.store.getInvocation(invocationId);
  if (!existing) {
    return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Invocation not found: ${invocationId}` };
  }
  if (auth.role !== 'owner' && auth.role !== 'admin' && existing.actorId !== principal.actorId) {
    return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Not permitted to cancel this invocation.' };
  }
  const cleanReason = scrubSecretsFromText(reason || `Cancelled by ${principal.actorId}`).slice(0, 500);
  const res = deps.store.requestCancelInvocation(invocationId, cleanReason);
  if (!res.ok) {
    deps.safeAudit(principal, `cancel:${invocationId}`, 'deny', `${res.errorCode}: ${res.message}`);
    return res;
  }

  const controller = deps.activeControllers.get(invocationId);
  if (controller && !controller.signal.aborted) {
    controller.abort(new Error(cleanReason));
  }

  if (res.immediate) {
    try {
      deps.journal.markOutcome(invocationId, { status: 'failed', error: cleanReason, policyDecision: 'cancelled' });
    } catch {}
  }

  deps.safeAudit(
    principal,
    `cancel:${res.record.actionSlug}`,
    'allow',
    `${res.immediate ? 'Cancelled' : 'Cancel requested'} (${invocationId}): ${cleanReason}`
  );
  deps.emitEvent({ type: 'invocation_updated', timestamp: new Date().toISOString(), invocation: res.record });
  return { ok: true, data: res.record };
}

export function reconcileInvocationOp(
  deps: InvocationControlDeps,
  principal: DeckPrincipal,
  invocationId: string,
  finalStatus: 'succeeded' | 'failed' | 'cancelled',
  note?: string
): DeckOpResult<DeckInvocationRecord> {
  const admin = deps.requireAdminPrincipal(principal);
  if (!admin.ok) return admin;
  const cleanNote = scrubSecretsFromText(
    note || `Reconciled as ${finalStatus} by ${principal.actorId}`
  ).slice(0, 500);
  const res = deps.store.reconcileUncertainInvocation(invocationId, finalStatus, cleanNote);
  if (!res.ok) {
    deps.safeAudit(principal, `reconcile:${invocationId}`, 'deny', `${res.errorCode}: ${res.message}`);
    return res;
  }
  try {
    deps.journal.markOutcome(invocationId, {
      status: finalStatus === 'succeeded' ? 'succeeded' : 'failed',
      summary: cleanNote,
      policyDecision: `reconciled_${finalStatus}`,
    });
  } catch {}
  deps.safeAudit(
    principal,
    `reconcile:${res.record.actionSlug}`,
    'allow',
    `Reconciled ${invocationId} -> ${finalStatus}: ${cleanNote}`
  );
  deps.emitEvent({ type: 'invocation_updated', timestamp: new Date().toISOString(), invocation: res.record });
  return { ok: true, data: res.record };
}
