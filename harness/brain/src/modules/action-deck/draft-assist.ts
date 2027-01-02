// src/modules/action-deck/draft-assist.ts
// Read-only Draft Assist proposal & field-diff generator for ActionDeckService.

import { scrubSecretsFromText } from '../../infra/secret-scrubber.js';
import type { ActionDeckStore } from '../../infra/action-deck/store.js';
import type {
  DeckActionDefinition,
  DeckActionDisplay,
  DeckApprovalMode,
  DeckDraftAssistProvider,
  DeckDraftAssistRequest,
  DeckDraftAssistResult,
  DeckDraftDiffEntry,
  DeckDraftProposal,
  DeckErrorCode,
  DeckExecutionKind,
  DeckHandlerAdapter,
  DeckHandlerDescriptor,
  DeckPrincipal,
} from '../../kernel/contracts/action-deck.js';
import { SLUG_REGEX, assertValidInputObject, type DeckOpResult } from './ticket-helpers.js';

export interface DraftAssistDeps {
  store: ActionDeckStore;
  handlers: Map<string, DeckHandlerAdapter>;
  listHandlers: () => DeckHandlerDescriptor[];
  draftAssistProvider: DeckDraftAssistProvider | null;
  requireAdminPrincipal: (
    principal: DeckPrincipal
  ) => { ok: true; ownerId: string } | { ok: false; errorCode: DeckErrorCode; message: string };
  safeAudit: (principal: DeckPrincipal, action: string, decision: 'allow' | 'deny', reason: string) => void;
}

export function slugifyPrompt(prompt: string, fallbackHandlerId: string): string {
  const cleaned = prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (cleaned.length >= 2 && SLUG_REGEX.test(cleaned)) {
    return cleaned;
  }
  const fallback = fallbackHandlerId.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
  return SLUG_REGEX.test(fallback) ? fallback : 'deck-action';
}

export function buildHeuristicDraft(
  prompt: string,
  availableHandlers: readonly DeckHandlerDescriptor[],
  existingAction?: DeckActionDefinition,
  preferredExecutionKind?: DeckExecutionKind
): {
  slug: string;
  display: Partial<DeckActionDisplay>;
  executionKind: DeckExecutionKind;
  handlerId: string;
  input: Record<string, unknown>;
  approvalMode: DeckApprovalMode;
  resourceKeys: readonly string[];
  timeoutMs: number;
  warnings: string[];
} {
  const lower = prompt.toLowerCase();
  const byId = new Map(availableHandlers.map((h) => [h.id, h]));

  let chosen: DeckHandlerDescriptor | undefined =
    existingAction ? byId.get(existingAction.handlerId) : undefined;
  let input: Record<string, unknown> = existingAction ? { ...existingAction.input } : {};

  if (!chosen) {
    if (preferredExecutionKind === 'agent' && byId.has('agent.task')) {
      chosen = byId.get('agent.task');
      input = { goal: prompt.slice(0, 2000), maxIterations: 4 };
    } else if (preferredExecutionKind === 'model' && byId.has('model.transform')) {
      chosen = byId.get('model.transform');
      input = { promptTemplate: prompt.slice(0, 4000), maxTokens: 512, allowFallback: false };
    } else if (
      (lower.includes('voice') || lower.includes('음성')) &&
      (lower.includes('disable') || lower.includes('enable') || lower.includes('끄') || lower.includes('켜')) &&
      byId.has('builtin.control.voice-channel-policy')
    ) {
      chosen = byId.get('builtin.control.voice-channel-policy');
      const platform = lower.includes('slack') ? 'slack' : lower.includes('discord') ? 'discord' : 'telegram';
      const enabled = lower.includes('enable') || lower.includes('켜');
      input = { platform, outboundVoiceReply: enabled };
    } else if ((lower.includes('voice') || lower.includes('음성')) && byId.has('builtin.read.voice-status')) {
      chosen = byId.get('builtin.read.voice-status');
    } else if ((lower.includes('task') || lower.includes('작업')) && byId.has('builtin.read.tasks-summary')) {
      chosen = byId.get('builtin.read.tasks-summary');
    } else if ((lower.includes('checkpoint') || lower.includes('sqlite') || lower.includes('wal')) && byId.has('builtin.control.sqlite-checkpoint')) {
      chosen = byId.get('builtin.control.sqlite-checkpoint');
    } else if ((lower.includes('kill') || lower.includes('중단') || lower.includes('stop')) && byId.has('builtin.control.session-kill-switch')) {
      chosen = byId.get('builtin.control.session-kill-switch');
      input = { reason: 'Triggered via Action Deck' };
    } else if (byId.has('builtin.read.system-status')) {
      chosen = byId.get('builtin.read.system-status');
    } else {
      chosen = availableHandlers[0];
    }
  }

  const descriptor = chosen!;
  return {
    slug: existingAction?.slug || slugifyPrompt(prompt, descriptor.id),
    display: {
      label: existingAction?.display.label || prompt.slice(0, 60),
      description: descriptor.description,
    },
    executionKind: descriptor.executionKind,
    handlerId: descriptor.id,
    input,
    approvalMode: descriptor.riskTier >= 4 ? 'always_confirm' : existingAction?.approvalMode || 'policy',
    resourceKeys: existingAction ? [...existingAction.resourceKeys] : [],
    timeoutMs: existingAction?.timeoutMs ?? descriptor.defaultTimeoutMs,
    warnings: ['Generated via deterministic local heuristic (no external LLM call). Review before registering.'],
  };
}

export function computeDraftDiff(
  existing: DeckActionDefinition | undefined,
  draft: DeckDraftProposal
): DeckDraftDiffEntry[] {
  if (!existing) {
    return [
      { field: 'slug', before: null, after: draft.slug },
      { field: 'display.label', before: null, after: draft.display.label },
      { field: 'executionKind', before: null, after: draft.executionKind },
      { field: 'handlerId', before: null, after: draft.handlerId },
      { field: 'approvalMode', before: null, after: draft.approvalMode },
      { field: 'input', before: null, after: draft.input },
      { field: 'timeoutMs', before: null, after: draft.timeoutMs },
    ];
  }

  const diff: DeckDraftDiffEntry[] = [];
  const pairs: Array<[string, unknown, unknown]> = [
    ['slug', existing.slug, draft.slug],
    ['display.label', existing.display.label, draft.display.label],
    ['executionKind', existing.executionKind, draft.executionKind],
    ['handlerId', existing.handlerId, draft.handlerId],
    ['approvalMode', existing.approvalMode, draft.approvalMode],
    ['input', existing.input, draft.input],
    ['resourceKeys', existing.resourceKeys, draft.resourceKeys],
    ['timeoutMs', existing.timeoutMs, draft.timeoutMs],
  ];
  for (const [field, before, after] of pairs) {
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      diff.push({ field, before, after });
    }
  }
  return diff;
}

export async function assistActionDraftOp(
  deps: DraftAssistDeps,
  principal: DeckPrincipal,
  request: DeckDraftAssistRequest
): Promise<DeckOpResult<DeckDraftAssistResult>> {
  const admin = deps.requireAdminPrincipal(principal);
  if (!admin.ok) {
    deps.safeAudit(principal, 'draft:assist', 'deny', admin.message);
    return admin;
  }

  const prompt = String(request?.prompt || '').trim();
  if (!prompt || prompt.length > 2000) {
    return {
      ok: false,
      errorCode: 'INVALID_INPUT',
      message: 'Draft assist prompt is required and must be <= 2000 characters.',
    };
  }

  const availableHandlers = deps.listHandlers();
  if (availableHandlers.length === 0) {
    return {
      ok: false,
      errorCode: 'HANDLER_NOT_FOUND',
      message: 'No Action Deck handlers are currently installed.',
    };
  }

  let existingAction: DeckActionDefinition | undefined;
  if (request.targetActionId) {
    existingAction = deps.store.getActionByIdOrSlug(request.targetActionId) ?? undefined;
    if (!existingAction) {
      return {
        ok: false,
        errorCode: 'ACTION_NOT_FOUND',
        message: `Target action not found for diff preview: ${request.targetActionId}`,
      };
    }
  }

  const warnings: string[] = [];
  let source: 'model' | 'heuristic' = 'heuristic';
  let rawProposal: {
    slug?: string;
    display?: Partial<DeckActionDisplay>;
    executionKind?: DeckExecutionKind;
    handlerId: string;
    input?: Record<string, unknown>;
    approvalMode?: DeckApprovalMode;
    resourceKeys?: readonly string[];
    timeoutMs?: number;
    warnings?: readonly string[];
  };

  if (deps.draftAssistProvider) {
    source = 'model';
    try {
      rawProposal = await deps.draftAssistProvider.proposeDraft({
        prompt,
        availableHandlers,
        existingAction,
        preferredExecutionKind: request.preferredExecutionKind,
      });
    } catch (err: any) {
      return {
        ok: false,
        errorCode: 'EXECUTION_FAILED',
        message: scrubSecretsFromText(err?.message || 'Draft assist provider failed.').slice(0, 400),
      };
    }
  } else {
    rawProposal = buildHeuristicDraft(prompt, availableHandlers, existingAction, request.preferredExecutionKind);
  }

  if (Array.isArray(rawProposal.warnings)) {
    for (const w of rawProposal.warnings) {
      if (typeof w === 'string' && w.trim()) warnings.push(w.trim());
    }
  }

  const handlerId = String(rawProposal.handlerId || '').trim();
  const handler = deps.handlers.get(handlerId);
  if (!handler) {
    deps.safeAudit(principal, 'draft:assist', 'deny', `Proposed unknown handler '${handlerId}'`);
    return {
      ok: false,
      errorCode: 'HANDLER_NOT_FOUND',
      message: `Draft proposal referenced an uninstalled handler '${handlerId}'.`,
    };
  }

  const executionKind = rawProposal.executionKind || handler.descriptor.executionKind;
  if (executionKind !== handler.descriptor.executionKind) {
    deps.safeAudit(
      principal,
      'draft:assist',
      'deny',
      `Execution kind mismatch: proposed '${executionKind}' for handler '${handler.descriptor.id}' (${handler.descriptor.executionKind})`
    );
    return {
      ok: false,
      errorCode: 'HANDLER_UNSUPPORTED',
      message: `Handler '${handler.descriptor.id}' requires executionKind '${handler.descriptor.executionKind}', not '${executionKind}'.`,
    };
  }

  const rawSlug = String(rawProposal.slug || existingAction?.slug || slugifyPrompt(prompt, handler.descriptor.id))
    .trim()
    .toLowerCase();
  const slug = SLUG_REGEX.test(rawSlug) ? rawSlug : slugifyPrompt(prompt, handler.descriptor.id);

  const safeInput = assertValidInputObject(rawProposal.input ?? existingAction?.input ?? {});
  if (!safeInput.ok) {
    deps.safeAudit(principal, 'draft:assist', 'deny', `Unsafe proposed input: ${safeInput.error}`);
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

  let approvalMode: DeckApprovalMode =
    rawProposal.approvalMode === 'always_confirm'
      ? 'always_confirm'
      : handler.descriptor.riskTier >= 4
        ? 'always_confirm'
        : 'policy';
  if (handler.descriptor.riskTier >= 4 && rawProposal.approvalMode === 'policy') {
    warnings.push('Risk Tier 4 handlers always require explicit approval; upgraded approvalMode to always_confirm.');
    approvalMode = 'always_confirm';
  }

  const resourceKeys = Array.isArray(rawProposal.resourceKeys)
    ? rawProposal.resourceKeys.map((k) => String(k).trim()).filter(Boolean)
    : existingAction
      ? [...existingAction.resourceKeys]
      : [];
  const timeoutMs = Math.max(
    500,
    Math.min(120_000, Number(rawProposal.timeoutMs ?? existingAction?.timeoutMs ?? handler.descriptor.defaultTimeoutMs))
  );

  const draft: DeckDraftProposal = {
    slug,
    display: {
      label: String(rawProposal.display?.label || existingAction?.display.label || slug).trim().slice(0, 80),
      ...(rawProposal.display?.iconKey
        ? { iconKey: String(rawProposal.display.iconKey).slice(0, 32) }
        : existingAction?.display.iconKey
          ? { iconKey: existingAction.display.iconKey }
          : {}),
      ...(rawProposal.display?.description
        ? { description: String(rawProposal.display.description).slice(0, 240) }
        : existingAction?.display.description
          ? { description: existingAction.display.description }
          : { description: handler.descriptor.description.slice(0, 240) }),
    },
    executionKind,
    handlerId: handler.descriptor.id,
    input: validatedInput,
    approvalMode,
    resourceKeys,
    timeoutMs,
  };

  const diff = computeDraftDiff(existingAction, draft);
  deps.safeAudit(
    principal,
    'draft:assist',
    'allow',
    `Read-only draft proposal (${source}) -> ${draft.slug} [${draft.handlerId}/${draft.executionKind}]`
  );

  return {
    ok: true,
    data: {
      draft,
      diff,
      warnings,
      source,
      readOnly: true,
    },
  };
}
