// src/composition/bootstrap.ts
// Layer-5 Integration Bootstrap: wires all downward-inverted adapters, runtime hooks,
// prompt contributors, and cross-module event listeners in ONE explicit place.

import { registerCompositionBootstrapper } from '../kernel/bootstrap.js';
import config from '../infra/config/index.js';
import { isTestEnvironment } from '../infra/paths.js';
import { registerSelfConfigAdapters } from '../infra/config/self-registry.js';
import { registerUpdaterHooks } from '../infra/updater.js';
import {
  registerOutputToolLookup,
  registerSoftLandingProvider,
} from '../guards/output-interceptor.js';
import approvalGrantManager from '../guards/approval-grants.js';
import modelManager from '../models/index.js';
import orchestrator from '../core/skills/orchestrator.js';
import { costLedger } from '../core/budget/cost-ledger.js';
import budgetManager from '../core/context/budget.js';
import { intentDictionary } from '../core/intent/intent-dictionary.js';
import { semanticMatcher } from '../core/intent/semantic-matcher.js';
import {
  registerModelCostHooks,
  registerTokenEstimator,
  registerTaskClassifierHooks,
} from '../models/runtime-hooks.js';
import {
  defaultDecisionEngine,
  SmallLlmDecisionAdapter,
} from '../models/decision/index.js';
import { sandboxManager } from '../core/sandbox/index.js';
import { defaultSessionRuntime } from '../core/session/index.js';
import skills from '../agent-tools/index.js';
import {
  registerSessionAbortController,
  unregisterSessionAbortController,
  abortActiveSession,
  getVoiceStatusAsync,
  triggerKillSwitchAsync,
} from '../agent-tools/voice/index.js';
import { checkpointAllSqliteDatabasesDetailed } from '../infra/sqlite.js';
import { openAppAsync } from '../agent-tools/system/process-app-ops.js';
import { generateCharacterSoftLanding } from '../modules/character/soft-landing.js';
import { commandRegistry } from '../commands/index.js';
import pluginLoader, { mcpClientManager } from '../plugins/index.js';
import { desktopDriver } from '../modules/desktop/desktop-driver.js';
import computerUseGuard from '../modules/desktop/computer-use-guard.js';
import { isDesktopTool, runDesktopOperation } from '../modules/desktop/operation-context.js';
import { registerSelfIntrospectionHooks } from '../agent-tools/self/introspection-hooks.js';
import {
  registerEngineActivityEmitter,
  registerEngineDesktopHooks,
  registerEngineRsiHooks,
} from '../core/engine/runtime-hooks.js';
import { emitAgentActivityFromSignal } from '../modules/dolls/activity-emitter.js';
import { defaultBrainRuntime } from './brain-runtime.js';
import { registerCharacterListeners } from '../modules/character/index.js';
import { agentChronicle, registerChronicleListeners } from '../modules/chronicle/index.js';
import { dollManager, registerDollListeners } from '../modules/dolls/index.js';
import {
  registerSelfAwarenessProvider,
  registerDollMountedChecker,
} from '../prompts/contributors.js';
import { RsiProposalStore } from '../modules/rsi/proposal-store.js';
import { RsiUpdateReconciler } from '../modules/rsi/update-reconciler.js';
import { startRsiDiagnosisObserver } from '../modules/rsi/diagnosis-observer.js';
import {
  defaultActionDeck,
  registerBuiltinDeckHandlers,
  registerExplicitLlmDeckHandlers,
} from '../modules/action-deck/index.js';
import runner from '../core/engine/runner.js';
import assistant, { registerDeckTaskTriggerHook } from '../modules/tasks/index.js';

var _bootstrapped = false;

export function bootstrapBrainComposition(): void {
  if (_bootstrapped) return;
  _bootstrapped = true;

  // 1. Guards adapters (Layer 2)
  registerOutputToolLookup({
    hasSkill: (skillName: string) => Boolean((skills as any)[skillName]),
    isKnownToolFunction: (toolFn: string) =>
      Object.values(skills || {}).some(
        (mod: any) =>
          mod &&
          typeof mod === 'object' &&
          (typeof mod.execute?.[toolFn] === 'function' ||
            typeof mod[toolFn] === 'function' ||
            (Array.isArray(mod.functions) && mod.functions.some((f: any) => f?.name === toolFn)))
      ),
  });
  registerSoftLandingProvider(generateCharacterSoftLanding);

  // 2. Infra self-config runtime adapters (Layer 1)
  registerSelfConfigAdapters({
    models: {
      getDefaultModelId: () => modelManager.defaultModelId,
      setDefaultModel: (modelId) => modelManager.setDefaultModel(modelId),
      getActiveModelId: () => modelManager.getActiveModelId(),
      setActiveModel: (modelId) => modelManager.setActiveModel(modelId),
      getRoutingSummary: () => modelManager.getRoutingSummary(),
      setAutoSpecialized: (enabled) => modelManager.setAutoSpecialized(enabled),
      applyRoutingStrategy: (strategy) => modelManager.applyRoutingStrategy(strategy),
    },
    costLedger: {
      getLimits: () => costLedger.getLimits(),
      setLimit: (period, usd) => costLedger.setLimit(period, usd),
      setAction: (action) => costLedger.setAction(action as any),
    },
    sandbox: {
      getActiveDriverName: () => sandboxManager.getActiveDriverName(),
      setActiveDriver: (driver) => sandboxManager.setActiveDriver(driver as any),
    },
    dolls: {
      getStatusSnapshot: () => dollManager.getStatusSnapshot(),
      setInteractionDensity: (density, opts) => dollManager.setInteractionDensity(density as any, opts),
      updateDriveConfig: (dollId, driveId, patch) => dollManager.updateDriveConfig(dollId, driveId as any, patch),
    },
    approvals: {
      getMode: () => approvalGrantManager.getMode(),
      setMode: (mode, session, persist) => approvalGrantManager.setMode(mode as any, session, persist),
    },
  });

  // 3. Infra updater hooks (Layer 1)
  registerUpdaterHooks({
    reloadRuntime: async () => {
      orchestrator.reloadProfiles();
      await modelManager.init();
    },
    reconcileRsiAfterPull: async ({ pkgRoot, repoRoot, branch, runGit }) => {
      const rsiStore = new RsiProposalStore();
      try {
        const promotedRsi = rsiStore.listPromotedForRepo(pkgRoot);
        if (promotedRsi.length === 0) {
          return { attempted: false, success: false };
        }
        const fetchRes = await runGit(['fetch', 'origin', branch], {
          cwd: repoRoot,
          timeoutMs: 60_000,
        });
        if (fetchRes.exitCode !== 0) {
          return { attempted: false, success: false };
        }
        const reconciler = new RsiUpdateReconciler(rsiStore);
        const recRes = await reconciler.reconcileWithUpstream({
          repoRoot: pkgRoot,
          upstreamRef: `origin/${branch}`,
          dryRun: false,
        });
        return { attempted: true, success: recRes.success, detail: recRes.message };
      } finally {
        rsiStore.close();
      }
    },
  });

  // 4. Session runtime abort hooks (Layer 3)
  defaultSessionRuntime.setAbortHooks({
    register: registerSessionAbortController,
    unregister: unregisterSessionAbortController,
    abort: abortActiveSession,
  });

  // 5. Prompt contributor providers & event listeners (Layer 3)
  registerSelfAwarenessProvider(() => agentChronicle.getSnapshot());
  registerDollMountedChecker(() => Boolean(dollManager.getMountedDoll()));
  registerChronicleListeners();
  registerCharacterListeners();
  registerDollListeners();

  // 6. Models layer downward-inverted runtime hooks (Layer 3)
  registerModelCostHooks({
    checkBudgetGuard: (requestedId, candidateIds) => costLedger.checkBudgetGuard(requestedId, candidateIds),
    recordUsage: (input) => costLedger.recordUsage(input),
  });
  registerTokenEstimator((text) => budgetManager.estimateTokens(text));
  registerTaskClassifierHooks({
    lookupIntent: (category, text) => intentDictionary.lookup(category, text),
    matchSemanticAsync: (userInput) => semanticMatcher.matchSpecializedModelAsync(userInput),
  });

  // 6b. Wire System 1 Decision Engine to configured features.decision (fallback: specialized.fast)
  if (!isTestEnvironment()) {
    defaultDecisionEngine.setSmallLlmAdapter(
      new SmallLlmDecisionAdapter({
        timeoutMs: Number(config.get('decision.timeoutMs', 4000)) || 4000,
        completeJson: async (prompt, signal) => {
          const candidate = modelManager.resolveFeatureModel?.('decision') || null;
          const fastFallback = modelManager.getSpecializedModel?.('fast') || null;
          const isUsableChat = (id: string | null): id is string =>
            Boolean(
              id &&
                modelManager.models?.has(id) &&
                !modelManager.isCircuitOpen?.(id) &&
                (!modelManager.modelSettings?.[id]?.kind || modelManager.modelSettings[id].kind === 'chat')
            );
          const decisionModel = isUsableChat(candidate)
            ? candidate
            : isUsableChat(fastFallback)
              ? fastFallback
              : null;
          if (!decisionModel) {
            throw new Error('No healthy chat-compatible decision model available');
          }
          const res: any = await modelManager.generate(prompt, {
            modelOverride: decisionModel,
            roleHint: 'fast',
            system: 'Return ONLY compact valid JSON matching the requested schema. No markdown or prose.',
            config: { temperature: 0, maxTokens: 160, reasoningEffort: 'minimal' },
            sessionId: 'system1-decision',
            signal,
            disableRetries: true,
          });
          return typeof res === 'string' ? res : String(res?.text || '');
        },
      })
    );
  }

  // 7. Read-only self-introspection & core engine downward-inverted hooks (Zero Core -> modules/* coupling)
  registerSelfIntrospectionHooks({
    getToolRegistry: () => skills,
    getCommandRegistry: () => commandRegistry,
    getPluginLoader: () => pluginLoader,
    getMcpClientManager: () => mcpClientManager,
    getDollManager: () => dollManager,
    getActionDeck: () => defaultActionDeck,
  });
  registerEngineDesktopHooks({
    isKillSwitchEngaged: () => computerUseGuard.isKillSwitchEngaged(),
    isDesktopTool,
    runDesktopOperation,
  });
  registerEngineRsiHooks({
    startDiagnosisObserver: () => startRsiDiagnosisObserver(),
  });
  registerEngineActivityEmitter((sessionId, signal) => {
    emitAgentActivityFromSignal(sessionId, signal);
  });

  // 8. Action Deck built-in read & control handlers (zero-LLM, composition-root wired)
  registerBuiltinDeckHandlers(defaultActionDeck, {
    getActiveModelId: () => modelManager.getActiveModelId(),
    getVoiceStatus: () => getVoiceStatusAsync(),
    getTasksSummary: async () => {
      const tasks = typeof (assistant as any).listTasks === 'function' ? (assistant as any).listTasks() : [];
      const arr = Array.isArray(tasks) ? tasks : [];
      return {
        total: arr.length,
        pending: arr.filter((t: any) => t.status === 'pending' || t.status === 'queued').length,
        running: arr.filter((t: any) => t.status === 'running' || t.status === 'in_progress').length,
        completed: arr.filter((t: any) => t.status === 'completed' || t.status === 'done').length,
        failed: arr.filter((t: any) => t.status === 'failed' || t.status === 'error').length,
      };
    },
    triggerKillSwitch: (sessionId, reason) => triggerKillSwitchAsync(sessionId, reason),
    checkpointDatabases: () => {
      const summary = checkpointAllSqliteDatabasesDetailed('PASSIVE');
      return { checkpointed: summary.completed, failed: Math.max(0, summary.attempted - summary.completed) };
    },
    launchApp: (target) => openAppAsync(target),
  });

  // 8b. Action Deck explicit opt-in LLM / Agent handlers (Phase 5, strictly isolated from direct actions)
  registerExplicitLlmDeckHandlers(defaultActionDeck, {
    runModelTransform: async ({ prompt, modelId, maxTokens, allowFallback, signal }) => {
      const targetModelId = modelId || modelManager.getActiveModelId();
      const raw: any = allowFallback
        ? await modelManager.generate(prompt, {
            modelOverride: modelId || null,
            config: { maxOutputTokens: maxTokens },
            signal,
          })
        : await modelManager._invokeModel(targetModelId, prompt, {
            config: { maxOutputTokens: maxTokens },
            signal,
          });
      const text = typeof raw === 'string' ? raw : String(raw?.text ?? raw?.content ?? '');
      return {
        text,
        modelId: targetModelId,
        tokensUsed: Number(modelManager.lastUsage?.totalTokens ?? 0) || undefined,
      };
    },
    runAgentTask: async ({ goal, profileId, maxIterations, allowedTools, signal }) => {
      const session: any = {
        sessionId: `deck-agent-${Date.now()}`,
        profile: orchestrator.getProfile(profileId || 'developer'),
        context: {
          maxIterations,
          ...(allowedTools ? { allowedTools: [...allowedTools] } : {}),
        },
      };
      const result: any = await runner.run(session, goal, [], null, signal);
      return {
        output: String(result?.output || ''),
        tokensUsed: Number(result?.stats?.tokens || 0) || undefined,
        iterations: Number(result?.stats?.apiCalls || 0) || undefined,
      };
    },
  });

  // 8c. Cron/Task -> Action Deck deterministic trigger bridge (zero LLM for direct actions, no second scheduler)
  registerDeckTaskTriggerHook(async (req) => {
    const schedulerPrincipal = {
      actorId: 'local-scheduler',
      ownerId: 'local-owner',
      role: 'owner' as const,
      transport: 'cli' as const,
      isLocal: true,
    };
    const idempotencyKey = `task:${req.taskId}:${req.generation}`;

    if (req.sequenceId) {
      const seqRes = await defaultActionDeck.runSequence(schedulerPrincipal, req.sequenceId, {
        expectedRevision: req.expectedRevision,
        clientIdempotencyKey: idempotencyKey,
      });
      if (!seqRes.ok) {
        return {
          ok: false,
          status: 'failed',
          output: `❌ Deck sequence '${req.sequenceId}' failed: ${seqRes.message}`,
          error: seqRes.message,
          llmCalls: 0,
          tokens: 0,
        };
      }
      const run = seqRes.data;
      const stepLines = run.steps.map(
        (s) => `#${s.stepIndex + 1} ${s.actionId}: ${s.status}${s.summary ? ` — ${s.summary}` : ''}`
      );
      return {
        ok: run.status === 'succeeded' || run.status === 'paused_for_approval',
        status: run.status,
        invocationId: run.steps[run.steps.length - 1]?.invocationId,
        output: `[Deck Sequence: ${run.sequenceId} (${run.status})]\n${stepLines.join('\n')}`,
        error: run.status === 'failed' || run.status === 'uncertain' ? `Sequence ended with status '${run.status}'` : undefined,
        llmCalls: 0,
        tokens: 0,
      };
    }

    if (req.actionId) {
      const invRes = await defaultActionDeck.invoke(schedulerPrincipal, {
        actionId: req.actionId,
        revision: req.expectedRevision,
        clientIdempotencyKey: idempotencyKey,
      });
      if (!invRes.ok) {
        return {
          ok: false,
          status: 'failed',
          output: `❌ Deck action '${req.actionId}' failed: ${invRes.message}`,
          error: invRes.message,
          llmCalls: 0,
          tokens: 0,
        };
      }
      const rec = invRes.data;
      const isOk = rec.status === 'succeeded' || rec.status === 'awaiting_approval';
      return {
        ok: isOk,
        status: rec.status,
        invocationId: rec.invocationId,
        output: rec.summary || `[Deck Action: ${rec.actionSlug}] status=${rec.status}`,
        error: isOk ? undefined : rec.summary || rec.errorCode || `Action ended with status '${rec.status}'`,
        llmCalls: 0,
        tokens: 0,
      };
    }

    return {
      ok: false,
      status: 'failed',
      output: '❌ Neither deckActionId nor deckSequenceId was specified.',
      error: 'INVALID_INPUT',
      llmCalls: 0,
      tokens: 0,
    };
  });

  // 9. Unified BrainRuntime disposal services (lazy dispose-only; no eager start side-effects)
  defaultBrainRuntime.registerService({
    name: 'mcp-client',
    dispose: () => mcpClientManager.closeAll(),
  });
  defaultBrainRuntime.registerService({
    name: 'plugin-loader',
    dispose: async () => { await pluginLoader.unloadAll(); },
  });
  defaultBrainRuntime.registerService({
    name: 'desktop-driver',
    dispose: () => desktopDriver.dispose(),
  });
  defaultBrainRuntime.registerService({
    name: 'action-deck',
    dispose: () => defaultActionDeck.close(),
  });
}

registerCompositionBootstrapper(bootstrapBrainComposition);
