// src/agent-tools/deck/index.ts
// Read-only zero-LLM Action Deck introspection tool.
// Never exposes draft LLM assist, registration, execution, binding, approval, or cancellation to the LLM.
// Accesses defaultActionDeck exclusively via Layer-0 introspection hooks (zero cycle).

import { getSelfIntrospectionHooks } from '../../kernel/introspection-hooks.js';
import type { DeckPrincipal } from '../../kernel/contracts/action-deck.js';

const READ_ONLY_PRINCIPAL: DeckPrincipal = {
  actorId: 'agent-observer',
  role: 'viewer',
  transport: 'cli',
};

function getDeckOrNull(): any | null {
  const deck = getSelfIntrospectionHooks().getActionDeck?.();
  if (!deck || typeof deck.listHandlers !== 'function' || typeof deck.listActions !== 'function') {
    return null;
  }
  return deck;
}

function unavailableResult() {
  return {
    ok: false,
    available: false,
    errorCode: 'DECK_UNAVAILABLE',
    message: 'Action Deck service is not initialized in this runtime.',
  };
}

export async function listHandlersAsync() {
  const deck = getDeckOrNull();
  if (!deck) return unavailableResult();
  const handlers = deck.listHandlers();
  return {
    ok: true,
    total: handlers.length,
    handlers: handlers.map((h: any) => ({
      id: h.id,
      version: h.version,
      category: h.category,
      executionKind: h.executionKind,
      riskTier: h.riskTier,
      description: h.description,
      ...(h.descriptionKo ? { descriptionKo: h.descriptionKo } : {}),
      ...(h.starter ? { starter: h.starter } : {}),
    })),
  };
}

export async function listActionsAsync(includeRevoked: boolean = false) {
  const deck = getDeckOrNull();
  if (!deck) return unavailableResult();
  const res = deck.listActions(READ_ONLY_PRINCIPAL, { includeRevoked: Boolean(includeRevoked) });
  if (!res?.ok) return res;
  return {
    ok: true,
    total: res.data.length,
    actions: res.data.map((a: any) => ({
      id: a.id,
      slug: a.slug,
      revision: a.revision,
      state: a.state,
      executionKind: a.executionKind,
      handlerId: a.handlerId,
      handlerVersion: a.handlerVersion,
      approvalMode: a.approvalMode,
      label: a.display?.label || a.slug,
    })),
  };
}

export async function getActionAsync(idOrSlug: string) {
  const deck = getDeckOrNull();
  if (!deck) return unavailableResult();
  const target = String(idOrSlug || '').trim();
  if (!target) {
    return { ok: false, errorCode: 'INVALID_INPUT', message: 'idOrSlug is required.' };
  }
  const res = deck.getAction(READ_ONLY_PRINCIPAL, target);
  if (!res?.ok) return res;
  const a = res.data;
  return {
    ok: true,
    action: {
      id: a.id,
      slug: a.slug,
      revision: a.revision,
      presentationRevision: a.presentationRevision,
      state: a.state,
      executionKind: a.executionKind,
      handlerId: a.handlerId,
      handlerVersion: a.handlerVersion,
      accessPolicyId: a.accessPolicyId,
      approvalMode: a.approvalMode,
      timeoutMs: a.timeoutMs,
      display: a.display,
      input: a.input,
    },
  };
}

export async function listInvocationsAsync(limit: number = 15, actionId?: string) {
  const deck = getDeckOrNull();
  if (!deck) return unavailableResult();
  const clampedLimit = Math.max(1, Math.min(50, Number(limit) || 15));
  const res = deck.listInvocations(READ_ONLY_PRINCIPAL, {
    limit: clampedLimit,
    ...(actionId && String(actionId).trim() ? { actionId: String(actionId).trim() } : {}),
  });
  if (!res?.ok) return res;
  return {
    ok: true,
    total: res.data.length,
    invocations: res.data.map((inv: any) => ({
      invocationId: inv.invocationId,
      actionId: inv.actionId,
      actionSlug: inv.actionSlug,
      actionRevision: inv.actionRevision,
      status: inv.status,
      transport: inv.transport,
      durationMs: inv.durationMs ?? null,
      errorCode: inv.errorCode ?? null,
      summary: inv.summary ?? '',
      createdAt: inv.createdAt,
    })),
  };
}

export async function getInvocationAsync(invocationId: string) {
  const deck = getDeckOrNull();
  if (!deck) return unavailableResult();
  const id = String(invocationId || '').trim();
  if (!id) {
    return { ok: false, errorCode: 'INVALID_INPUT', message: 'invocationId is required.' };
  }
  const res = deck.getInvocation(READ_ONLY_PRINCIPAL, id);
  if (!res?.ok) return res;
  const inv = res.data;
  return {
    ok: true,
    invocation: {
      invocationId: inv.invocationId,
      actionId: inv.actionId,
      actionSlug: inv.actionSlug,
      actionRevision: inv.actionRevision,
      status: inv.status,
      transport: inv.transport,
      durationMs: inv.durationMs ?? null,
      errorCode: inv.errorCode ?? null,
      summary: inv.summary ?? '',
      createdAt: inv.createdAt,
    },
  };
}

export async function getDeckSummaryAsync() {
  const deck = getDeckOrNull();
  if (!deck) return unavailableResult();
  const handlers = deck.listHandlers();
  const actionsRes = deck.listActions(READ_ONLY_PRINCIPAL, { includeRevoked: true });
  const actions: any[] = actionsRes?.ok && Array.isArray(actionsRes.data) ? actionsRes.data : [];
  const invRes = deck.listInvocations(READ_ONLY_PRINCIPAL, { limit: 50 });
  const invocations: any[] = invRes?.ok && Array.isArray(invRes.data) ? invRes.data : [];

  const actionCounts = { enabled: 0, draft: 0, disabled: 0, revoked: 0 };
  for (const a of actions) {
    if (a.state in actionCounts) {
      actionCounts[a.state as keyof typeof actionCounts] += 1;
    }
  }
  const invocationCounts: Record<string, number> = {};
  for (const inv of invocations) {
    const key = String(inv.status || 'unknown');
    invocationCounts[key] = (invocationCounts[key] || 0) + 1;
  }

  let activeBindingCount = 0;
  try {
    const store = deck.getStore?.();
    if (store && typeof store.listBindings === 'function') {
      const bindings = store.listBindings({ includeDisabled: false });
      activeBindingCount = Array.isArray(bindings) ? bindings.length : 0;
    }
  } catch {}

  return {
    ok: true,
    available: true,
    agentAccess: 'read_only',
    handlerCount: handlers.length,
    actionCounts,
    recentInvocationCounts: invocationCounts,
    activeBindingCount,
    setupHint: 'Local owner manages Action Deck via `brain deck setup`, `brain deck assist`, `brain deck register`, or Cockpit UI.',
  };
}

const deckSkill = {
  listHandlersAsync,
  listActionsAsync,
  getActionAsync,
  listInvocationsAsync,
  getInvocationAsync,
  getDeckSummaryAsync,
};

export default deckSkill;
