// src/modules/action-deck/llm-handlers.ts
// Explicit opt-in LLM (model.transform) and Agent (agent.task) handlers for Action Deck Phase 5.
// Strictly isolated from direct zero-LLM handlers; never used as a fallback for direct actions.

import type { DeckHandlerAdapter } from '../../kernel/contracts/action-deck.js';
import type { ActionDeckService } from './service.js';

export interface ExplicitLlmDeckHooks {
  runModelTransform?: (params: {
    prompt: string;
    modelId?: string;
    maxTokens: number;
    allowFallback: boolean;
    signal: AbortSignal;
  }) => Promise<{ text: string; modelId?: string; tokensUsed?: number }>;
  runAgentTask?: (params: {
    goal: string;
    profileId?: string;
    maxIterations: number;
    allowedTools?: readonly string[];
    signal: AbortSignal;
  }) => Promise<{ output: string; tokensUsed?: number; iterations?: number }>;
}

const MAX_TRANSFORM_TOKENS = 4096;
const MAX_AGENT_ITERATIONS = 10;

export function createExplicitLlmDeckHandlers(hooks: ExplicitLlmDeckHooks = {}): DeckHandlerAdapter[] {
  const modelTransformHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'model.transform',
      version: '1.0.0',
      category: 'model.transform',
      executionKind: 'model',
      description: 'Explicit single-shot LLM text transformation with bounded maxTokens and no silent provider fallback.',
      descriptionKo: 'maxTokens가 제한된 명시적 1회 LLM 텍스트 변환입니다. 제공자를 묵시적으로 변경하지 않습니다.',
      riskTier: 2,
      defaultTimeoutMs: 30000,
    },
    validateInput(input) {
      const promptTemplate = String(input.promptTemplate || '').trim();
      if (!promptTemplate || promptTemplate.length > 4000) {
        return { ok: false, error: 'promptTemplate is required and must be <= 4000 chars.' };
      }
      const inputText = input.inputText !== undefined ? String(input.inputText) : '';
      if (inputText.length > 8000) {
        return { ok: false, error: 'inputText must be <= 8000 chars.' };
      }
      const rawMaxTokens = input.maxTokens !== undefined ? Number(input.maxTokens) : 512;
      if (!Number.isFinite(rawMaxTokens) || rawMaxTokens < 16 || rawMaxTokens > MAX_TRANSFORM_TOKENS) {
        return { ok: false, error: `maxTokens must be between 16 and ${MAX_TRANSFORM_TOKENS}.` };
      }
      const modelId = typeof input.modelId === 'string' && input.modelId.trim() ? input.modelId.trim() : undefined;
      // Default allowFallback is strictly false (no silent provider switch on failure).
      const allowFallback = input.allowFallback === true;
      return {
        ok: true,
        value: {
          promptTemplate,
          ...(inputText ? { inputText } : {}),
          ...(modelId ? { modelId } : {}),
          maxTokens: Math.floor(rawMaxTokens),
          allowFallback,
        },
      };
    },
    async execute(ctx) {
      if (!hooks.runModelTransform) {
        throw new Error('Explicit model.transform runtime hook is not configured.');
      }
      const promptTemplate = String(ctx.input.promptTemplate || '');
      const inputText = String(ctx.input.inputText || '');
      const composedPrompt = inputText ? `${promptTemplate}\n\n---\n${inputText}` : promptTemplate;
      const result = await hooks.runModelTransform({
        prompt: composedPrompt,
        modelId: typeof ctx.input.modelId === 'string' ? ctx.input.modelId : undefined,
        maxTokens: Number(ctx.input.maxTokens ?? 512),
        allowFallback: ctx.input.allowFallback === true,
        signal: ctx.signal,
      });
      return {
        summary: String(result.text || '').slice(0, 1000) || '(empty model output)',
        data: {
          text: result.text,
          modelId: result.modelId || ctx.input.modelId || null,
          tokensUsed: result.tokensUsed ?? null,
          timestamp: new Date().toISOString(),
        },
      };
    },
  };

  const agentTaskHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'agent.task',
      version: '1.0.0',
      category: 'agent.task',
      executionKind: 'agent',
      description: 'Explicit bounded agent execution task (Risk Tier 4 — always requires explicit approval before running).',
      descriptionKo: '범위가 제한된 명시적 에이전트 실행 작업입니다(위험 등급 4, 실행 전 명시적 승인 필요).',
      riskTier: 4,
      exclusiveResourceLock: true,
      defaultTimeoutMs: 60000,
    },
    validateInput(input) {
      const goal = String(input.goal || '').trim();
      if (!goal || goal.length > 2000) {
        return { ok: false, error: 'goal is required and must be <= 2000 chars.' };
      }
      const rawMaxIter = input.maxIterations !== undefined ? Number(input.maxIterations) : 4;
      if (!Number.isFinite(rawMaxIter) || rawMaxIter < 1 || rawMaxIter > MAX_AGENT_ITERATIONS) {
        return { ok: false, error: `maxIterations must be between 1 and ${MAX_AGENT_ITERATIONS}.` };
      }
      const profileId = typeof input.profileId === 'string' && input.profileId.trim() ? input.profileId.trim() : undefined;
      let allowedTools: string[] | undefined;
      if (input.allowedTools !== undefined) {
        if (!Array.isArray(input.allowedTools) || input.allowedTools.some((t) => typeof t !== 'string' || !t.trim())) {
          return { ok: false, error: 'allowedTools must be an array of non-empty tool names.' };
        }
        allowedTools = input.allowedTools.map((t) => t.trim());
      }
      return {
        ok: true,
        value: {
          goal,
          ...(profileId ? { profileId } : {}),
          maxIterations: Math.floor(rawMaxIter),
          ...(allowedTools ? { allowedTools } : {}),
        },
      };
    },
    async execute(ctx) {
      if (!hooks.runAgentTask) {
        throw new Error('Explicit agent.task runtime hook is not configured.');
      }
      const result = await hooks.runAgentTask({
        goal: String(ctx.input.goal || ''),
        profileId: typeof ctx.input.profileId === 'string' ? ctx.input.profileId : undefined,
        maxIterations: Number(ctx.input.maxIterations ?? 4),
        allowedTools: Array.isArray(ctx.input.allowedTools) ? (ctx.input.allowedTools as string[]) : undefined,
        signal: ctx.signal,
      });
      return {
        summary: String(result.output || '').slice(0, 1000) || '(agent task completed)',
        data: {
          output: result.output,
          tokensUsed: result.tokensUsed ?? null,
          iterations: result.iterations ?? null,
          timestamp: new Date().toISOString(),
        },
      };
    },
  };

  return [modelTransformHandler, agentTaskHandler];
}

export function registerExplicitLlmDeckHandlers(
  deck: ActionDeckService,
  hooks: ExplicitLlmDeckHooks = {}
): void {
  for (const adapter of createExplicitLlmDeckHandlers(hooks)) {
    deck.registerHandler(adapter);
  }
}
