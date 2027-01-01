// tests/core/action-deck-llm.test.ts
// Phase 5 tests: Zero-LLM direct invariant, read-only Draft Assist, explicit model.transform & agent.task handlers.

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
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
    assert.equal(reg.ok, true);

    // 1. Direct success
    const okRun = await service.invoke(LOCAL_OWNER, { actionId: 'sys-status' });
    assert.equal(okRun.ok, true);
    if (okRun.ok) assert.equal(okRun.data.status, 'succeeded');

    // 2. Unknown action error
    const errRun = await service.invoke(LOCAL_OWNER, { actionId: 'does-not-exist' });
    assert.equal(errRun.ok, false);

    // 3. Invalid callback ticket
    const badTicket = await service.invokeByTicket(LOCAL_OWNER, { token: 'forged-token' });
    assert.equal(badTicket.ok, false);

    // Zero LLM / Agent / DraftAssist calls must occur on any direct path
    assert.equal(modelTransformCalls, 0);
    assert.equal(agentTaskCalls, 0);
    assert.equal(draftAssistCalls, 0);
  });

  it('produces read-only draft assist proposals with diff preview and zero DB mutations', async () => {
    const existing = service.registerAction(LOCAL_OWNER, {
      slug: 'voice-check',
      handlerId: 'builtin.read.voice-status',
      display: { label: 'Old Voice Label' },
      enableImmediately: true,
    });
    assert.equal(existing.ok, true);

    const beforeActions = store.listActions({ includeRevoked: true });
    const beforeInvocations = store.listInvocations({ limit: 50 });

    const assist = await service.assistActionDraft(LOCAL_OWNER, {
      prompt: 'Check voice status for telegram',
      targetActionId: 'voice-check',
    });
    assert.equal(assist.ok, true);
    if (assist.ok) {
      assert.equal(assist.data.readOnly, true);
      assert.equal(assist.data.source, 'heuristic');
      assert.equal(assist.data.draft.handlerId, 'builtin.read.voice-status');
      assert.equal(Array.isArray(assist.data.diff), true);
    }

    // Verify 0 DB mutations, 0 executions, 0 LLM calls
    assert.equal(store.listActions({ includeRevoked: true }).length, beforeActions.length);
    assert.equal(store.listInvocations({ limit: 50 }).length, beforeInvocations.length);
    assert.equal(modelTransformCalls, 0);
    assert.equal(agentTaskCalls, 0);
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
    assert.equal(unknownRes.ok, false);
    if (!unknownRes.ok) assert.equal(unknownRes.errorCode, 'HANDLER_NOT_FOUND');

    // 2. ExecutionKind mismatch (trying to smuggle model execution on a direct handler)
    service.setDraftAssistProvider({
      proposeDraft: async () => ({
        slug: 'bad-kind',
        handlerId: 'builtin.read.system-status',
        executionKind: 'model',
      }),
    });
    const mismatchRes = await service.assistActionDraft(LOCAL_OWNER, { prompt: 'mismatch' });
    assert.equal(mismatchRes.ok, false);
    if (!mismatchRes.ok) assert.equal(mismatchRes.errorCode, 'HANDLER_UNSUPPORTED');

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
    assert.equal(pollutedRes.ok, false);
    if (!pollutedRes.ok) assert.equal(pollutedRes.errorCode, 'INVALID_INPUT');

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
    assert.equal(tier4Res.ok, true);
    if (tier4Res.ok) {
      assert.equal(tier4Res.data.draft.approvalMode, 'always_confirm');
      assert.equal(tier4Res.data.warnings.some((w) => w.includes('always_confirm')), true);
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
    assert.equal(badReg.ok, false);
    if (!badReg.ok) assert.equal(badReg.errorCode, 'HANDLER_UNSUPPORTED');

    // Reject unbounded maxTokens > 4096
    const badTokens = service.registerAction(LOCAL_OWNER, {
      slug: 'too-many-tokens',
      executionKind: 'model',
      handlerId: 'model.transform',
      input: { promptTemplate: 'Summarize', maxTokens: 99999 },
    });
    assert.equal(badTokens.ok, false);
    if (!badTokens.ok) assert.equal(badTokens.errorCode, 'INVALID_INPUT');

    const reg = service.registerAction(LOCAL_OWNER, {
      slug: 'quick-summarize',
      executionKind: 'model',
      handlerId: 'model.transform',
      input: { promptTemplate: 'Summarize concisely:', maxTokens: 256 },
      enableImmediately: true,
    });
    assert.equal(reg.ok, true);
    if (reg.ok) {
      assert.equal(reg.data.executionKind, 'model');
      assert.equal(reg.data.input.allowFallback, false);
    }

    const inv = await service.invoke(LOCAL_OWNER, {
      actionId: 'quick-summarize',
      input: { inputText: 'Hello Brain Action Deck' },
    });
    assert.equal(inv.ok, true);
    if (inv.ok) {
      assert.equal(inv.data.status, 'succeeded');
      assert.ok(inv.data.summary?.includes('TRANSFORMED(strict)'));
      assert.equal(modelTransformCalls, 1);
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
    assert.equal(reg.ok, true);

    // Invoke must pause at awaiting_approval with 0 agent calls
    const pending = await service.invoke(LOCAL_OWNER, { actionId: 'nightly-audit-agent' });
    assert.equal(pending.ok, true);
    if (!pending.ok) return;
    assert.equal(pending.data.status, 'awaiting_approval');
    assert.equal(agentTaskCalls, 0);

    // Approve explicitly -> executes agent hook and settles succeeded
    const approved = await service.approveInvocation(LOCAL_OWNER, pending.data.invocationId);
    assert.equal(approved.ok, true);
    if (approved.ok) {
      assert.equal(approved.data.status, 'succeeded');
      assert.ok(approved.data.summary?.includes('AGENT_DONE(3)'));
      assert.equal(agentTaskCalls, 1);

      const journalRow = journal.getByCallId(approved.data.invocationId);
      assert.ok(journalRow);
      assert.equal(journalRow?.status, 'succeeded');
    }
  });
});
