// tests/core/action-deck-llm.test.ts
// Phase 5 tests: Zero-LLM direct invariant, read-only Draft Assist, explicit model.transform & agent.task handlers.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ActionDeckStore } from '../../src/infra/action-deck/store.js';
import { ToolExecutionJournal } from '../../src/infra/tool-execution-journal.js';
import { ActionDeckService } from '../../src/modules/action-deck/service.js';
import { registerBuiltinDeckHandlers } from '../../src/modules/action-deck/builtin-handlers.js';
import { registerExplicitLlmDeckHandlers } from '../../src/modules/action-deck/llm-handlers.js';
import type { DeckPrincipal } from '../../src/kernel/contracts/action-deck.js';

const LOCAL_OWNER: DeckPrincipal = {
  actorId: 'local-owner',
  ownerId: 'local-owner',
  role: 'owner',
  transport: 'local-api',
};

describe('Action Deck Phase 5 — Zero-LLM Direct Invariant, Draft Assist & Explicit LLM/Agent Handlers', () => {
  let tmpDir: string;
  let store: ActionDeckStore;
  let journal: ToolExecutionJournal;
  let service: ActionDeckService;
  let modelTransformCalls: number;
  let agentTaskCalls: number;
  let draftAssistCalls: number;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-deck-p5-'));
    store = new ActionDeckStore(path.join(tmpDir, 'action_deck.db'));
    journal = new ToolExecutionJournal(path.join(tmpDir, 'tool_executions.db'));
    service = new ActionDeckService(store, journal);
    modelTransformCalls = 0;
    agentTaskCalls = 0;
    draftAssistCalls = 0;

    registerBuiltinDeckHandlers(service, {
      getActiveModelId: () => 'gemini-2.5-flash',
      getVoiceStatus: async () => ({ ok: true, ttsProvider: 'local' }),
      getTasksSummary: async () => ({ total: 2, pending: 1, running: 0, completed: 1, failed: 0 }),
    });

    registerExplicitLlmDeckHandlers(service, {
      runModelTransform: async (params) => {
        modelTransformCalls += 1;
        return {
          text: `TRANSFORMED(${params.allowFallback ? 'fallback' : 'strict'}): ${params.prompt.slice(0, 40)}`,
          modelId: params.modelId || 'gemini-2.5-flash',
          tokensUsed: 42,
        };
      },
      runAgentTask: async (params) => {
        agentTaskCalls += 1;
        return {
          output: `AGENT_DONE(${params.maxIterations}): ${params.goal}`,
          tokensUsed: 120,
          iterations: 2,
        };
      },
    });
  });

  afterEach(() => {
    service.close();
    journal.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces strict Zero-LLM invariant for direct actions across success, failure, and invalid tickets', async () => {
    service.setDraftAssistProvider({
      proposeDraft: async () => {
        draftAssistCalls += 1;
        return { handlerId: 'builtin.read.system-status' };
      },
    });

    const reg = service.registerAction(LOCAL_OWNER, {
      slug: 'sys-status',
      handlerId: 'builtin.read.system-status',
      enableImmediately: true,
    });
    expect(reg.ok).toBe(true);

    // 1. Direct success
    const okRun = await service.invoke(LOCAL_OWNER, { actionId: 'sys-status' });
    expect(okRun.ok).toBe(true);
    if (okRun.ok) expect(okRun.data.status).toBe('succeeded');

    // 2. Unknown action error
    const errRun = await service.invoke(LOCAL_OWNER, { actionId: 'does-not-exist' });
    expect(errRun.ok).toBe(false);

    // 3. Invalid callback ticket
    const badTicket = await service.invokeByTicket(LOCAL_OWNER, { token: 'forged-token' });
    expect(badTicket.ok).toBe(false);

    // Zero LLM / Agent / DraftAssist calls must occur on any direct path
    expect(modelTransformCalls).toBe(0);
    expect(agentTaskCalls).toBe(0);
    expect(draftAssistCalls).toBe(0);
  });

  it('produces read-only draft assist proposals with diff preview and zero DB mutations', async () => {
    const existing = service.registerAction(LOCAL_OWNER, {
      slug: 'voice-check',
      handlerId: 'builtin.read.voice-status',
      display: { label: 'Old Voice Label' },
      enableImmediately: true,
    });
    expect(existing.ok).toBe(true);

    const beforeActions = store.listActions({ includeRevoked: true });
    const beforeInvocations = store.listInvocations({ limit: 50 });

    const assist = await service.assistActionDraft(LOCAL_OWNER, {
      prompt: 'Check voice status for telegram',
      targetActionId: 'voice-check',
    });
    expect(assist.ok).toBe(true);
    if (assist.ok) {
      expect(assist.data.readOnly).toBe(true);
      expect(assist.data.source).toBe('heuristic');
      expect(assist.data.draft.handlerId).toBe('builtin.read.voice-status');
      expect(Array.isArray(assist.data.diff)).toBe(true);
    }

    // Verify 0 DB mutations, 0 executions, 0 LLM calls
    expect(store.listActions({ includeRevoked: true })).toHaveLength(beforeActions.length);
    expect(store.listInvocations({ limit: 50 })).toHaveLength(beforeInvocations.length);
    expect(modelTransformCalls).toBe(0);
    expect(agentTaskCalls).toBe(0);
  });

  it('rejects unknown handlers, executionKind mismatches, and prototype-pollution keys in draft assist', async () => {
    // 1. Unknown/hallucinated handler
    service.setDraftAssistProvider({
      proposeDraft: async () => ({
        slug: 'evil-shell',
        handlerId: 'shell.exec.arbitrary',
      }),
    });
    const unknownRes = await service.assistActionDraft(LOCAL_OWNER, { prompt: 'run shell' });
    expect(unknownRes.ok).toBe(false);
    if (!unknownRes.ok) expect(unknownRes.errorCode).toBe('HANDLER_NOT_FOUND');

    // 2. ExecutionKind mismatch (trying to smuggle model execution on a direct handler)
    service.setDraftAssistProvider({
      proposeDraft: async () => ({
        slug: 'bad-kind',
        handlerId: 'builtin.read.system-status',
        executionKind: 'model',
      }),
    });
    const mismatchRes = await service.assistActionDraft(LOCAL_OWNER, { prompt: 'mismatch' });
    expect(mismatchRes.ok).toBe(false);
    if (!mismatchRes.ok) expect(mismatchRes.errorCode).toBe('HANDLER_UNSUPPORTED');

    // 3. Prototype pollution key in proposed input
    const pollutedInput = JSON.parse('{"__proto__":{"polluted":true}}');
    service.setDraftAssistProvider({
      proposeDraft: async () => ({
        slug: 'polluted',
        handlerId: 'builtin.read.system-status',
        input: pollutedInput,
      }),
    });
    const pollutedRes = await service.assistActionDraft(LOCAL_OWNER, { prompt: 'pollute' });
    expect(pollutedRes.ok).toBe(false);
    if (!pollutedRes.ok) expect(pollutedRes.errorCode).toBe('INVALID_INPUT');

    // 4. Risk Tier 4 auto-upgrades approvalMode to always_confirm with warning
    service.setDraftAssistProvider({
      proposeDraft: async () => ({
        slug: 'auto-agent',
        handlerId: 'agent.task',
        executionKind: 'agent',
        input: { goal: 'Summarize daily logs', maxIterations: 3 },
        approvalMode: 'policy',
      }),
    });
    const tier4Res = await service.assistActionDraft(LOCAL_OWNER, { prompt: 'agent summary' });
    expect(tier4Res.ok).toBe(true);
    if (tier4Res.ok) {
      expect(tier4Res.data.draft.approvalMode).toBe('always_confirm');
      expect(tier4Res.data.warnings.some((w) => w.includes('always_confirm'))).toBe(true);
    }
  });

  it('executes explicit model.transform with bounded maxTokens and allowFallback=false default', async () => {
    // Reject mismatched executionKind on registration
    const badReg = service.registerAction(LOCAL_OWNER, {
      slug: 'bad-model-reg',
      executionKind: 'direct',
      handlerId: 'model.transform',
      input: { promptTemplate: 'Summarize' },
    });
    expect(badReg.ok).toBe(false);
    if (!badReg.ok) expect(badReg.errorCode).toBe('HANDLER_UNSUPPORTED');

    // Reject unbounded maxTokens > 4096
    const badTokens = service.registerAction(LOCAL_OWNER, {
      slug: 'too-many-tokens',
      executionKind: 'model',
      handlerId: 'model.transform',
      input: { promptTemplate: 'Summarize', maxTokens: 99999 },
    });
    expect(badTokens.ok).toBe(false);
    if (!badTokens.ok) expect(badTokens.errorCode).toBe('INVALID_INPUT');

    const reg = service.registerAction(LOCAL_OWNER, {
      slug: 'quick-summarize',
      executionKind: 'model',
      handlerId: 'model.transform',
      input: { promptTemplate: 'Summarize concisely:', maxTokens: 256 },
      enableImmediately: true,
    });
    expect(reg.ok).toBe(true);
    if (reg.ok) {
      expect(reg.data.executionKind).toBe('model');
      expect(reg.data.input.allowFallback).toBe(false);
    }

    const inv = await service.invoke(LOCAL_OWNER, {
      actionId: 'quick-summarize',
      input: { inputText: 'Hello Brain Action Deck' },
    });
    expect(inv.ok).toBe(true);
    if (inv.ok) {
      expect(inv.data.status).toBe('succeeded');
      expect(inv.data.summary).toContain('TRANSFORMED(strict)');
      expect(modelTransformCalls).toBe(1);
    }
  });

  it('gates explicit agent.task behind Risk Tier 4 approval and records ToolExecutionJournal linkage', async () => {
    const reg = service.registerAction(LOCAL_OWNER, {
      slug: 'nightly-audit-agent',
      executionKind: 'agent',
      handlerId: 'agent.task',
      input: { goal: 'Audit workspace health', maxIterations: 3 },
      enableImmediately: true,
    });
    expect(reg.ok).toBe(true);

    // Invoke must pause at awaiting_approval with 0 agent calls
    const pending = await service.invoke(LOCAL_OWNER, { actionId: 'nightly-audit-agent' });
    expect(pending.ok).toBe(true);
    if (!pending.ok) return;
    expect(pending.data.status).toBe('awaiting_approval');
    expect(agentTaskCalls).toBe(0);

    // Approve explicitly -> executes agent hook and settles succeeded
    const approved = await service.approveInvocation(LOCAL_OWNER, pending.data.invocationId);
    expect(approved.ok).toBe(true);
    if (approved.ok) {
      expect(approved.data.status).toBe('succeeded');
      expect(approved.data.summary).toContain('AGENT_DONE(3)');
      expect(agentTaskCalls).toBe(1);

      const journalRow = journal.getRecord(approved.data.invocationId);
      expect(journalRow).toBeTruthy();
      expect(journalRow?.status).toBe('succeeded');
    }
  });
});
