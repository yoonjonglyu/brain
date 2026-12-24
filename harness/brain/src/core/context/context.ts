// core/context.ts
// Single Source of Truth for session context
// All reads/writes to session context go through this module exclusively.
// Removed duplicate paths: consolidated into context.layer + context.cache

import { buildContextLayerXml } from '../../protocol/builder.js';
import config from '../../infra/config/index.js';
import modelManager from '../../models/index.js';
import orchestrator from '../skills/orchestrator.js';
import factLedger from './fact-ledger.js';
import { HYDRATED_TOOL_TTL_TURNS } from '../seeds/index.js';
import type { Session, SessionContext, ContextLayer } from 'types';

export interface ContextCache {
  taskGoal: string;
  discoveredAssets: string[];
  processedAssets: string[];
  findings: Record<string, any>;
  [key: string]: any;
}

export class ContextManager {
  /**
   * Normalizes the session context structure.
   * Migrates legacy paths (context_layer, activePlan, etc.) into context.layer.
   */
  normalize(session: Session): SessionContext {
    if (!session.context) session.context = {};
    const ctx = session.context as any;

    // Ensure new structure: context.layer
    if (!ctx.layer) {
      ctx.layer = {
        chat_summary: null,
        working_memory: null,
        active_plan: null,
      };
    }

    // Ensure new structure: context.cache
    if (!ctx.cache) {
      ctx.cache = {
        taskGoal: '',
        discoveredAssets: [],
        processedAssets: [],
        findings: {},
      };
    }

    // Legacy path migration (backward compatibility for older session files)
    if (ctx.context_layer && !this._layerIsEmpty(ctx.context_layer)) {
      this._mergeLayer(ctx.layer, ctx.context_layer);
    }
    if (ctx.chatSummary && !ctx.layer.chat_summary) {
      ctx.layer.chat_summary = ctx.chatSummary;
    }
    if (ctx.workingMemory && !ctx.layer.working_memory) {
      ctx.layer.working_memory = ctx.workingMemory;
    }
    if (ctx.activePlan && !ctx.layer.active_plan) {
      ctx.layer.active_plan = ctx.activePlan;
    }
    if (ctx.taskContext) {
      this._mergeCacheFromLegacy(ctx.cache, ctx.taskContext);
    }

    // Normalize role/profile/model field names (role <- currentRole, model <- activeModel)
    if (!ctx.role) ctx.role = ctx.currentRole || 'developer';
    factLedger.ensureLedger(session);
    const defaultModel = modelManager.defaultModelId || config.get('default.model', '');
    if (!ctx.model) ctx.model = ctx.activeModel || defaultModel;
    if (ctx.model && typeof modelManager.normalizeModelId === 'function') {
      ctx.model = modelManager.normalizeModelId(ctx.model);
    }
    if (ctx.activeModel && typeof modelManager.normalizeModelId === 'function') {
      ctx.activeModel = modelManager.normalizeModelId(ctx.activeModel);
    }

    if (ctx.template === undefined) ctx.template = ctx.currentTemplate !== undefined ? ctx.currentTemplate : 'code-edit';
    if (ctx.activeTask === undefined) ctx.activeTask = false;

    // Sync latest profile definitions and runtime constraints (prevent stale tools/skills/standardSkills from old session files)
    if (session.profile?.profileId) {
      try {
        orchestrator.syncSessionProfile(session);
      } catch (_) {}
    }

    return ctx;
  }

  /**
   * Returns the current context.layer.
   */
  getLayer(session: Session): ContextLayer {
    this.normalize(session);
    return session.context.layer!;
  }

  /**
   * Returns the current context.cache.
   */
  getCache(session: Session): ContextCache {
    this.normalize(session);
    return (session.context as any).cache;
  }

  /**
   * Applies the context_layer object from the model response to the session.
   * [Deterministic State Machine Protection]: Safely merges completed state (done: true) and pending steps
   * from the existing plan so the model cannot drop active_plan or delete steps due to hallucination.
   */
  update(session: Session, parsedContextLayer: any): void {
    if (!parsedContextLayer) return;
    this.normalize(session);
    const layer = session.context.layer as any;
    const incomingSummary = typeof parsedContextLayer.chat_summary === 'string'
      ? parsedContextLayer.chat_summary.trim()
      : '';
    if (incomingSummary) {
      const prevSummary = typeof layer.chat_summary === 'string' ? layer.chat_summary.trim() : '';
      if (!prevSummary) {
        layer.chat_summary = incomingSummary.slice(-1600);
      } else if (incomingSummary.length >= prevSummary.length * 0.8 || incomingSummary.includes(prevSummary.slice(-60))) {
        layer.chat_summary = incomingSummary.slice(-1600);
      } else if (!prevSummary.includes(incomingSummary)) {
        const lines = [...prevSummary.split('\n').map((l: string) => l.trim()).filter(Boolean), incomingSummary];
        layer.chat_summary = lines.slice(-12).join('\n').slice(-1600);
      }
    }
    if (parsedContextLayer.user_answer && !layer.user_answer) layer.user_answer = parsedContextLayer.user_answer;
    if (parsedContextLayer.working_memory) {
      const toItems = (wm: any): string[] => {
        if (!wm) return [];
        const raw = Array.isArray(wm.item) ? wm.item : Array.isArray(wm) ? wm : [wm];
        return raw.map((x: any) => String(x || '').trim()).filter(Boolean);
      };
      const prevItems = toItems(layer.working_memory);
      const nextItems = toItems(parsedContextLayer.working_memory);
      const keepCount = (config as any)?.get ? Number((config as any).get('harness.workingMemoryKeepCount', 12)) || 12 : 12;
      const merged = [...prevItems.filter((item) => item.startsWith('[Step ') || nextItems.length === 0)];
      for (const item of nextItems) {
        if (!merged.includes(item)) merged.push(item);
      }
      layer.working_memory = { item: merged.slice(-keepCount) };
    }

    // Plan merge: preserve existing completion state only when the model's new plan is valid
    if (parsedContextLayer.active_plan && parsedContextLayer.active_plan.step) {
      const incomingSteps = Array.isArray(parsedContextLayer.active_plan.step)
        ? parsedContextLayer.active_plan.step
        : [parsedContextLayer.active_plan.step];

      if (!layer.active_plan || !Array.isArray(layer.active_plan.step)) {
        layer.active_plan = { step: incomingSteps };
      } else {
        const existingSteps = layer.active_plan.step;
        const merged = incomingSteps.map((newStep: any) => {
          const match = existingSteps.find((e: any) => String(e.id) === String(newStep.id));
          if (match && match.done === true) {
            return { ...newStep, done: true }; // Deterministically completed steps cannot be reverted
          }
          return newStep;
        });
        layer.active_plan = { step: merged };
      }
    }
  }

  /**
   * Marks a plan step as done at the deterministic engine level (State Machine transition)
   */
  markStepDone(session: Session, stepId: string | number, _resultSummary?: string): boolean {
    this.normalize(session);
    const layer = session.context.layer as any;
    if (!layer.active_plan || !Array.isArray(layer.active_plan.step)) return false;

    const step = layer.active_plan.step.find((s: any) => String(s.id) === String(stepId));
    if (step) {
      step.done = true;
      return true;
    }
    return false;
  }

  /** Retire expired hydration state at the new user-turn boundary. */
  pruneExpiredHydratedTools(session: Session): void {
    const ctx = session.context as any;
    if (!ctx || !Array.isArray(ctx.hydratedTools)) return;
    const turn = Number(ctx._userTurnIndex || 0);
    const previous = ctx.hydratedToolMeta && typeof ctx.hydratedToolMeta === 'object' ? ctx.hydratedToolMeta : {};
    const freshMeta: Record<string, any> = {};
    const active = ctx.hydratedTools.filter((name: string) => {
      const meta = previous[name] || {};
      const lastUsedTurn = typeof meta.lastUsedTurn === 'number' ? meta.lastUsedTurn : turn;
      if (turn - lastUsedTurn >= HYDRATED_TOOL_TTL_TURNS) return false;
      freshMeta[name] = { useCount: 0, lastUsedAt: 0, hydratedAt: Date.now(), ...meta, lastUsedTurn };
      return true;
    });
    ctx.hydratedTools = active;
    ctx.hydratedToolMeta = freshMeta;
  }

  /**
   * Clears plan/memory after task completion (final_response).
   * Preserves chat_summary (retains conversation context).
   */
  clearTask(session: Session): void {
    this.normalize(session);
    const layer = session.context.layer as any;
    const ctx = session.context as any;
    layer.active_plan = null;
    layer.working_memory = null;
    delete ctx.taskContext;
    delete ctx.context_layer;
    delete ctx.activePlan;
    delete ctx.workingMemory;
    ctx.hydratedSkills = [];
    // Keep recently hydrated tool schemas warm across turns until HYDRATED_TOOL_TTL_TURNS expires
    this.pruneExpiredHydratedTools(session);
    // Also reset cache (prepare for new task)
    (session.context as any).cache = {
      taskGoal: '',
      discoveredAssets: [],
      processedAssets: [],
      findings: {},
    };
  }

  /**
   * Resets the entire context on /clear or /init.
   * Preserves role/model/template settings.
   */
  reset(session: Session): void {
    this.normalize(session);
    const ctx = session.context as any;
    ctx.layer = {
      chat_summary: null,
      working_memory: null,
      active_plan: null,
    };
    ctx.cache = {
      taskGoal: '',
      discoveredAssets: [],
      processedAssets: [],
      findings: {},
    };
    ctx.ledger = {
      entities: {},
      recentActions: [],
      pinnedFacts: [],
    };
    delete ctx.taskContext;
    delete ctx.context_layer;
    delete ctx.activePlan;
    delete ctx.workingMemory;
    delete ctx.chatSummary;
    ctx.hydratedSkills = [];
    ctx.hydratedTools = [];
    ctx.hydratedToolMeta = {};
    ctx.activeTask = false;
  }

  /**
   * Generates context_layer XML for prompt injection.
   */
  toPromptXml(session: Session, currentUserInput: string = ''): string {
    this.normalize(session);
    const layer = session.context.layer as any;
    const hasContent =
      layer.chat_summary || layer.working_memory || layer.active_plan;
    if (!hasContent && !currentUserInput) return '';
    return buildContextLayerXml(layer, currentUserInput);
  }

  // --- Internal Helpers ---

  _layerIsEmpty(layer: any): boolean {
    if (!layer) return true;
    return (
      !layer.chat_summary &&
      !layer.user_answer &&
      !layer.working_memory &&
      !layer.active_plan
    );
  }

  _mergeLayer(target: any, source: any): void {
    if (source.chat_summary && !target.chat_summary) target.chat_summary = source.chat_summary;
    if (source.user_answer && !target.user_answer) target.user_answer = source.user_answer;
    if (source.working_memory && !target.working_memory) target.working_memory = source.working_memory;
    if (source.active_plan && !target.active_plan) target.active_plan = source.active_plan;
  }

  _mergeCacheFromLegacy(cache: any, taskContext: any): void {
    if (!taskContext) return;
    if (taskContext.taskGoal) cache.taskGoal = taskContext.taskGoal;
    if (Array.isArray(taskContext.discoveredAssets)) {
      cache.discoveredAssets = [...new Set([...cache.discoveredAssets, ...taskContext.discoveredAssets])];
    }
    if (Array.isArray(taskContext.processedAssets)) {
      cache.processedAssets = [...new Set([...cache.processedAssets, ...taskContext.processedAssets])];
    }
    if (taskContext.findings && typeof taskContext.findings === 'object') {
      cache.findings = { ...taskContext.findings, ...cache.findings };
    }
  }
}

const contextManager = new ContextManager();
export default contextManager;
