// src/core/engine/runner.ts
// Brain Harness — Application Initialization + run() Entry Point
// Slash command handler has been modularized into slash-commands.ts.

import fs from 'fs';
import path from 'path';
import { AsyncLocalStorage } from 'async_hooks';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import config from '../../infra/config/index.js';
import logger from '../../infra/log/index.js';
import modelManager from '../../models/index.js';
import stateManager from '../../infra/state/index.js';
import contextManager from '../context/context.js';
import budgetManager from '../context/budget.js';
import engine from './engine.js';
import orchestrator from '../skills/orchestrator.js';
import outputInterceptor from '../../guards/output-interceptor.js';
import FlagParser from '../utils/flag-parser.js';
import { executeSlashCommand } from './slash-commands.js';
import { resolveHistoryLimit, isPersonaProfile } from '../profile/profile-utils.js';
import { globalEventBus } from '../../kernel/event-bus.js';
import type { TurnCompletedPayload } from '../../kernel/events.js';
import skillbookManager from '../../agent-tools/index.js';
import domainLibrary from '../memory/domain-library.js';
import profileMemory from '../memory/profile-memory.js';
import preturnMemoryRouter from '../memory/preturn-router.js';
import pathGuard from '../../guards/path-guard.js';
import longTermMemory from '../memory/long-term-memory.js';
import { stripXmlAndCdata } from '../../protocol/parser.js';
import { registerChronicleListeners } from '../../modules/chronicle/index.js';
import { registerCharacterListeners } from '../../modules/character/index.js';
import { registerDollListeners } from '../../modules/dolls/index.js';
import { startRsiDiagnosisObserver } from '../../modules/rsi/diagnosis-observer.js';
import { emitAgentActivityFromSignal } from '../../gateway/doll-companion-hook.js';
import { registerSessionAbortController, unregisterSessionAbortController, abortActiveSession } from '../../agent-tools/voice/index.js';
import type { Session, EngineResult, ConversationHistoryItem } from 'types';
import type { ProgressCallback } from './engine.js';

// Ensure turn:completed listeners are registered regardless of CLI vs Gateway entry point
registerChronicleListeners();
registerCharacterListeners();
registerDollListeners();

export class BrainRunner {
  private static instance: BrainRunner | null = null;
  private _sessionQueues = new Map<string, Promise<unknown>>();
  private _heldSessionLocks = new AsyncLocalStorage<Set<string>>();

  public static getInstance(): BrainRunner {
    if (!BrainRunner.instance) {
      BrainRunner.instance = new BrainRunner();
    }
    return BrainRunner.instance;
  }

  /**
   * Abort an active session turn immediately (used by voice Barge-in and emergency kill-switch).
   */
  public abortSession(sessionId?: string, reason: string = 'barge-in'): string[] {
    return abortActiveSession(sessionId, reason);
  }

  /**
   * Serializes concurrent run()/resume() calls on the same session so overlapping
   * agent loops cannot race on session.interrupted or session.history.
   * Re-entrant within the same async call chain (e.g. /approve inside run() -> resume()).
   */
  private async _withSessionLock<T>(session: Session, fn: () => Promise<T>): Promise<T> {
    const key = session?.sessionId || (session as any)?.id || 'default';
    const held = this._heldSessionLocks.getStore();
    if (held && held.has(key)) {
      return fn();
    }

    const prev = this._sessionQueues.get(key) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    this._sessionQueues.set(key, tail);

    await prev;
    const nextHeld = new Set<string>(held || []);
    nextHeld.add(key);
    const parentSessionIds = Array.from(held || []);
    const abortController = new AbortController();
    registerSessionAbortController(key, abortController, parentSessionIds);
    if (session?.context) {
      (session.context as any)._activeAbortSignal = abortController.signal;
    }
    try {
      return await this._heldSessionLocks.run(nextHeld, fn);
    } finally {
      unregisterSessionAbortController(key, abortController);
      if (session?.context && (session.context as any)._activeAbortSignal === abortController.signal) {
        delete (session.context as any)._activeAbortSignal;
      }
      release();
      if (this._sessionQueues.get(key) === tail) {
        this._sessionQueues.delete(key);
      }
    }
  }
  /**
   * Initializes the lifecycle of all modular systems comprising the harness.
   * @returns {Promise<Object>} Initialized session object
   */
  async initialize(): Promise<Session> {
    try {
      // 1. Initialize logger
      const logDir = config.get('paths.logs');
      logger.init(logDir);

      // 2. Load session + normalize context (legacy migration and profile binding)
      stateManager.setStateDir(PATHS.sessions);
      const session = stateManager.loadSession(config.get('default.session'));
      contextManager.normalize(session);

      if (!session.profile || !session.profile.profileId || !session.context?.runtime) {
        orchestrator.bindProfile(session, session.profile?.profileId || config.get('default.profile', 'developer'));
      }
      stateManager.saveSession(session);

      // 3. Initialize model manager
      await modelManager.init();
      const activeModel = session.context.model || config.get('default.model');
      modelManager.setActiveModel(activeModel);
      logger.info('[Runner] Model manager initialized.', { activeModel } as any);

      // 4. Auto-load configured MCP servers and user plugins (outside test sandbox)
      if (!isTestEnvironment()) {
        startRsiDiagnosisObserver();
        await this._loadExternalExtensions();
      }

      // 5. Inspect skillbook
      const skills = typeof skillbookManager.listSkills === 'function'
        ? skillbookManager.listSkills().map((s: any) => s.name)
        : Object.keys(skillbookManager).filter((k) => !['run', 'register', 'unregister', 'getFunctionMetadata', 'listSkills'].includes(k));
      logger.info(`[Runner] Loaded skills: [${skills.join(', ')}]`);

      logger.info('[Runner] Brain Harness ready.');
      return session;
    } catch (error: any) {
      console.error('[Runner] Initialization failed:', error.message);
      throw error;
    }
  }

  private async _loadExternalExtensions(): Promise<void> {
    try {
      const pluginsDir = path.join(PATHS.userHome, 'plugins');
      if (fs.existsSync(pluginsDir)) {
        const { default: pluginLoader } = await import('../../plugins/index.js');
        const entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            await pluginLoader.loadFromDirectory(path.join(pluginsDir, entry.name));
          }
        }
      }
    } catch (err: any) {
      logger.warn(`[Runner] Plugin autoload warning: ${err.message}`);
    }

    try {
      const { default: mcpClientManager } = await import('../../plugins/mcp/mcp-client.js');
      const cfg = mcpClientManager.loadConfig();
      if (cfg && Object.keys(cfg.mcpServers || {}).length > 0) {
        const res = await mcpClientManager.connectAllConfigured();
        const okCount = res.filter((r) => r.ok).length;
        if (okCount > 0) {
          logger.info(`[Runner] Connected ${okCount} MCP server(s) cleanly.`);
        }
      }
    } catch (err: any) {
      logger.warn(`[Runner] MCP autoload warning: ${err.message}`);
    }
  }

  private _nextHistoryTurn(history: ConversationHistoryItem[]): number {
    let maxTurn = history.length;
    for (const h of history) {
      if (typeof h?.turn === 'number' && Number.isFinite(h.turn) && h.turn > maxTurn) {
        maxTurn = h.turn;
      }
    }
    return maxTurn + 1;
  }

  private _capHistoryOutput(output: unknown, maxChars: number = 16000): string {
    const str = typeof output === 'string' ? output : String(output ?? '');
    if (str.length <= maxChars) return str;
    return `${str.slice(0, maxChars)}\n... [Truncated ${str.length - maxChars} chars for session history]`;
  }

  private _accumulateSessionStats(session: Session, stats?: { apiCalls?: number; tokens?: number } | null): void {
    if (!session || !stats) return;
    if (!session.metadata) {
      session.metadata = { createdAt: new Date().toISOString(), lastActiveAt: new Date().toISOString() };
    }
    const apiCalls = Number(stats.apiCalls || 0);
    const tokens = Number(stats.tokens || 0);
    if (apiCalls > 0) {
      session.metadata.totalApiCalls = (session.metadata.totalApiCalls || 0) + apiCalls;
    }
    if (tokens > 0) {
      session.metadata.totalTokensUsed = (session.metadata.totalTokensUsed || 0) + tokens;
    }
  }

  private _finalizeRunResult(
    session: Session,
    turnInput: string,
    result: EngineResult,
    activeWindow?: number
  ): EngineResult {
    if (!session.history) session.history = [];
    // Clear ephemeral per-turn context flags before saving session
    if (session.context) {
      delete session.context._turnMemoryRecall;
      delete session.context._turnCrossChannelLines;
      session.context._lastTurnFailed = Boolean(result?.error || result?.isLoopBreaker);
    }
    // Do not pollute conversation history with interim HITL pause prompts; the pending
    // turn is frozen in session.interrupted and will be recorded once resumed to completion.
    if (!result.interrupted) {
      session.history.push({
        turn: this._nextHistoryTurn(session.history),
        timestamp: new Date().toISOString(),
        input: turnInput,
        output: this._capHistoryOutput(result.output),
      });
      this._accumulateSessionStats(session, result.stats);
      this._autoReflectExperience(turnInput, result, session);
      (result as any)._reflectedByRunner = true;
      if (typeof activeWindow === 'number') {
        budgetManager.compactSessionHistory(session, activeWindow);
      }
      if (session.profile?.profileId && session.profileHistories) {
        delete session.profileHistories[session.profile.profileId];
      }
    }
    stateManager.saveSession(session);
    return result;
  }

  private _handleExecutionError(
    session: Session,
    error: any,
    fallbackStats: { apiCalls: number; tokens: number } = { apiCalls: 0, tokens: 0 }
  ): EngineResult {
    const partialStats = (error as any)?.partialStats || fallbackStats;
    const errMsg = error?.message || String(error || 'Unknown execution error');
    logger.error(`[Runner] Execution failed: ${errMsg}`, { error } as any);
    this._accumulateSessionStats(session, partialStats);
    try {
      stateManager.saveSession(session);
    } catch {}
    return {
      output: `❌ Execution Error: ${errMsg}`,
      error: error instanceof Error ? error : new Error(errMsg),
      stats: partialStats,
    };
  }

  private _withSessionWorkspace<T>(session: Session, fn: () => Promise<T>): Promise<T> {
    const sessRoot = session?.context?.workspaceRoot;
    if (sessRoot && typeof sessRoot === 'string' && fs.existsSync(sessRoot)) {
      return pathGuard.runWithWorkspaceRoot(sessRoot, fn);
    }
    return fn();
  }

  /**
   * Passes user input to the agent engine and returns the result.
   * Return shape: { output: string, stats: Object, interrupted?: boolean }
   */
  async run(
    session: Session,
    userInput: string,
    history: ConversationHistoryItem[] = [],
    onProgress: ProgressCallback | null = null
  ): Promise<EngineResult> {
    return this._withSessionLock(session, () => this._withSessionWorkspace(session, async () => {
      // 0. Pre-check user input guardrails
      const inputCheck: any = outputInterceptor.interceptInput(userInput);
      if (!inputCheck.isValid) {
        logger.warn(`[Runner] Input Guardrail breached: ${inputCheck.reason}`);
        return {
          output: `⚠️ Security Guardrail Violation: ${inputCheck.reason}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // 1. Global parsing of slash commands and inline flags (shared across CLI, Web, API)
      const parsedInput = FlagParser.parse(session.context?.unattendedDoll === true ? '' : userInput, { promptMode: session.context?.unattendedDoll === true || !userInput.trimStart().startsWith('/') });

      if (parsedInput.command) {
        // Direct /plan <task> execution goes straight to the plan pipeline
        if (parsedInput.command === '/plan' && parsedInput.args.length > 1) {
          const firstArg = parsedInput.args[1].toLowerCase();
          const isToggle = ['on', 'off', 'enable', 'disable', 'status'].includes(firstArg);
          if (!isToggle) {
            const taskPrompt = parsedInput.args.slice(1).join(' ').trim();
            if (!session.profile || !session.profile.profileId) {
              orchestrator.bindProfile(session, config.get('default.profile', 'developer'));
            }
            const planStats = { apiCalls: 0, tokens: 0 };
            const planActiveWindow = resolveHistoryLimit(session.profile);
            try {
              const planResult = await engine._runPlanMode(session, taskPrompt, history, planStats, onProgress);
              return this._finalizeRunResult(session, taskPrompt, planResult, planActiveWindow);
            } catch (error: any) {
              return this._handleExecutionError(session, error, planStats);
            }
          }
        }

        const slashResult = await this.handleSlashCommand(session, userInput);
        if (slashResult) {
          stateManager.saveSession(session);
          return slashResult;
        }
      }

      // 2. Ensure profile
      if (!session.profile || !session.profile.profileId) {
        orchestrator.bindProfile(session, config.get('default.profile', 'developer'));
      }

      // 3. Sliding-window history rolling summary & past tool observation decay (shared across CLI, Telegram, Web, Worker)
      const activeWindow = resolveHistoryLimit(session.profile);
      if (Array.isArray(history) && history.length > 1) {
        budgetManager.autoDecayObservations(history);
      }

      // 4. Phase A Pre-Turn Adaptive Memory Recall & Cross-Channel Continuity Projection
      const turnRecall = session.context?.unattendedDoll === true ? null : await preturnMemoryRouter.prepareAsync(session, userInput).catch(() => null);
      if (!session.context) session.context = {};
      if (turnRecall) {
        session.context._turnMemoryRecall = turnRecall.atoms;
        session.context._turnCrossChannelLines = turnRecall.crossChannelLines;
      }

      const runSessionId = session?.sessionId || (session as any)?.id || 'default';
      emitAgentActivityFromSignal(runSessionId, { type: 'thinking', iteration: 1 });
      const wrappedProgress: ProgressCallback = (evt: any) => {
        if (evt) {
          emitAgentActivityFromSignal(runSessionId, evt);
        }
        if (onProgress) {
          onProgress(evt);
        }
      };

      try {
        let result: EngineResult;
        if (this.shouldUseRecursiveHarness(session, userInput)) {
          const { default: harness2Loop } = await import('./harness2-loop.js');
          result = await harness2Loop.runWithRefinedHarness(
            session,
            userInput,
            async (sess: Session, refinedHarness: any, prompt: string) => {
              const prevGuidance = sess.context?.guidance;
              if (!sess.context) sess.context = {};
              sess.context.guidance = refinedHarness.toSystemPromptSection();
              try {
                return await engine.run(sess, prompt, history, wrappedProgress);
              } finally {
                sess.context.guidance = prevGuidance;
              }
            }
          );
        } else {
          result = await engine.run(session, userInput, history, wrappedProgress);
        }
        if (result?.interrupted) {
          emitAgentActivityFromSignal(runSessionId, { type: 'interrupt' });
        } else if (result?.error) {
          emitAgentActivityFromSignal(runSessionId, { type: 'error', isError: true });
        } else {
          emitAgentActivityFromSignal(runSessionId, { type: 'final_response' });
        }
        return this._finalizeRunResult(session, userInput, result, activeWindow);
      } catch (error: any) {
        emitAgentActivityFromSignal(runSessionId, { type: 'error', isError: true, message: error?.message });
        return this._handleExecutionError(session, error);
      } finally {
        if (session.context) {
          delete session.context._turnMemoryRecall;
          delete session.context._turnCrossChannelLines;
        }
      }
    }));
  }

  /**
   * Determines whether a turn should automatically engage Harness² PPC recursion
   * (e.g., explicit opt-in, failure recovery, or complex domain tasks with learned guidance).
   */
  public shouldUseRecursiveHarness(session: Session, userInput: string): boolean {
    if (!session || !userInput) return false;
    if (session.context?.forceHarness2 === true) return true;
    if (session.context?.unattendedDoll === true) return false;
    if (config.get('harness.autoRecursive', true) === false) return false;

    const isTestRun = process.env.NODE_ENV === 'test' || process.env.BRAIN_TEST_RUN === 'true';
    if (isTestRun) return false;

    const profileId = session.profile?.profileId || session.context?.role || 'developer';
    const isConversational =
      profileId === 'chat' ||
      Boolean(session.profile?.isConversational) ||
      session.profile?.category === 'persona' ||
      isPersonaProfile(session.profile, profileId);
    if (isConversational) return false;

    if (session.context?._lastTurnFailed === true) return true;

    const trimmed = String(userInput).trim();
    if (trimmed.length < 40) return false;
    const domain = domainLibrary.detectDomain(trimmed);
    if (!domain || domain === 'general') return false;
    return domainLibrary.getDomainGuidance(domain).length > 0;
  }

  /**
   * Executes via Google Research Harness² Two-Level Recursion (PPC + Experience Reflection) pipeline.
   */
  async runRecursive(session: Session, userInput: string, history: ConversationHistoryItem[] = []): Promise<EngineResult> {
    return this._withSessionLock(session, () => this._withSessionWorkspace(session, async () => {
      if (!session.profile || !session.profile.profileId) {
        orchestrator.bindProfile(session, config.get('default.profile', 'developer'));
      }
      const activeWindow = resolveHistoryLimit(session.profile);
      const { default: harness2Loop } = await import('./harness2-loop.js');
      return harness2Loop.runWithRefinedHarness(session, userInput, async (sess: Session, refinedHarness: any, prompt: string) => {
        const prevGuidance = sess.context?.guidance;
        sess.context.guidance = refinedHarness.toSystemPromptSection();
        try {
          const res = await engine.run(sess, prompt, history);
          return this._finalizeRunResult(sess, userInput, res, activeWindow);
        } finally {
          sess.context.guidance = prevGuidance;
        }
      });
    }));
  }

  /**
   * Resume session after HITL interrupt approval/rejection handling
   */
  async resume(
    session: Session,
    interruptId: string,
    approved: boolean,
    feedback: string = '',
    scope?: 'once' | 'session' | 'always'
  ): Promise<EngineResult> {
    return this._withSessionLock(session, () => this._withSessionWorkspace(session, async () => {
      try {
        const originalInput =
          session.interrupted?.state?.originalUserInput ||
          feedback ||
          (approved ? '[HITL Approved]' : '[HITL Rejected]');
        const result = await engine.resume(session, interruptId, approved, feedback, null, scope);
        if (!session.history) session.history = [];
        if (session.context) {
          delete session.context._turnMemoryRecall;
          delete session.context._turnCrossChannelLines;
          delete session.context._pendingVisionImages;
          delete session.context._turnOutboundAttachments;
          delete session.context._lastApprovedToolSig;
        }
        if (!result.interrupted) {
          session.history.push({
            turn: this._nextHistoryTurn(session.history),
            timestamp: new Date().toISOString(),
            input: originalInput,
            output: this._capHistoryOutput(result.output),
          });
          this._accumulateSessionStats(session, result.stats);
          if (approved) {
            this._autoReflectExperience(originalInput, result, session);
          }
          const activeWindow = resolveHistoryLimit(session.profile);
          budgetManager.compactSessionHistory(session, activeWindow);
          if (session.profile?.profileId && session.profileHistories) {
            delete session.profileHistories[session.profile.profileId];
          }
        }
        stateManager.saveSession(session);

        // Sync task queue and cron schedule if this is a background assistant task (assistant-task-*) session
        const sessId = session?.sessionId || (session as any)?.id || '';
        if (typeof sessId === 'string' && sessId.startsWith('assistant-')) {
          try {
            const { default: assistant } = await import('../../modules/tasks/assistant.js');
            const taskId = sessId.replace(/^assistant-/, '');
            if (typeof assistant.syncHitlDecision === 'function') {
              assistant.syncHitlDecision(taskId, approved, result, feedback);
            }
          } catch (syncErr: any) {
            logger.warn(`[Runner] Failed to sync HITL decision to Assistant: ${syncErr.message}`);
          }
        }

        return result;
      } catch (error: any) {
        logger.error(`[Runner] Resume failed: ${error.message}`, { error } as any);
        return {
          output: `❌ Resume Error: ${error.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } finally {
        if (session?.context) {
          delete session.context._turnMemoryRecall;
          delete session.context._turnCrossChannelLines;
          delete session.context._pendingVisionImages;
          delete session.context._turnOutboundAttachments;
          delete session.context._lastApprovedToolSig;
        }
      }
    }));
  }

  /**
   * Force switch profile
   */
  switchProfile(session: Session, profileId: string): Session {
    orchestrator.switchProfile(session, profileId);
    stateManager.saveSession(session);
    return session;
  }

  /**
   * Analyzes tool execution and success/failure trajectories after task completion and automatically records empirical lessons in DomainLibrary (Google Research Harness² autonomous learning)
   */
  _autoReflectExperience(taskPrompt: string, result: EngineResult | any, session?: Session): void {
    // The Doll journal owns autonomous reflections; do not learn user preferences or spend extra tokens from them.
    if (!taskPrompt || !result || session?.context?.unattendedDoll === true) return;
    try {
      const toolCalls = [];

      if (Array.isArray(result.history)) {
        for (const h of result.history) {
          if (typeof h === 'object' && typeof h.output === 'string') {
            if (h.output.includes('<tool_observation')) {
              const isError = h.output.includes('status="error"') ||
                              h.output.includes('success="false"') ||
                              h.output.includes('ErrorType:') ||
                              h.output.includes('ExceptionThrown');
              const toolMatch = h.output.match(/skill="([^"]+)"/);
              toolCalls.push({
                tool: toolMatch ? toolMatch[1] : 'tool_execution',
                output: h.output.slice(0, 300),
                error: isError ? h.output.slice(0, 300) : null,
              });
            }
          }
        }
      }

      const profileId = session?.profile?.profileId || session?.context?.role || 'developer';
      const isPersona = Boolean(
        session?.profile?.category === 'persona' ||
        isPersonaProfile(session?.profile, profileId)
      );
      const isConversational =
        profileId === 'chat' ||
        Boolean(session?.profile?.isConversational) ||
        isPersona;
      const isGreeting = /^(\uC548\uB155|\uBC18\uAC00\uC6CC|\uD558\uC774|hello|hi|hey|good\s*(morning|afternoon|evening))/i.test(taskPrompt.trim());
      const isTrivialChatter =
        isGreeting ||
        taskPrompt.trim().length < 5 ||
        /^(?:ok|okay|sure|yes|no|yep|nope|thanks|thx|\uC751|\uC5B4|\uB124|\uC608|\u3147\u3147|\u314B\u314B+|\u314E\u314E+|\uC54C\uACA0\uC5B4|\uACE0\uB9C8\uC6CC|\uC798\uC790)[!?.~\s]*$/i.test(taskPrompt.trim());
      const isSuccess = !result.error && !result.interrupted && !result.isAborted && !result.isLoopBreaker;
      const sessionIdVal = session?.sessionId || (session as any)?.id || '';
      const isTestSession =
        process.env.NODE_ENV === 'test' ||
        process.env.BRAIN_TEST_RUN === 'true' ||
        session?.metadata?.isTest === true ||
        (sessionIdVal && (sessionIdVal.startsWith('test-') || sessionIdVal.includes('test_')));

      // 1. Reflect into Google Research Harness² technical lesson library
      // Skip conversational profiles and pure text Q&A turns (zero tools & no error) to avoid generic [general] clutter
      if (!isConversational && !isGreeting && (toolCalls.length > 0 || !isSuccess)) {
        if (
          !isTestSession &&
          typeof domainLibrary.reflectGenerativeAsync === 'function' &&
          !result.isLoopBreaker &&
          !result.interrupted &&
          !result.isAborted
        ) {
          // Run generative reflection once; it falls back to deterministic reflect() internally on failure/timeout
          void domainLibrary.reflectGenerativeAsync({
            taskPrompt,
            resultOutput: result.output || '',
            toolCalls,
            success: isSuccess,
          }).catch((err: any) => {
            logger.debug(`[DomainLibrary] Async generative reflection skipped: ${err.message}`);
          });
        } else {
          domainLibrary.reflect({
            taskPrompt,
            resultOutput: result.output || '',
            toolCalls,
            success: isSuccess,
          });
        }
      }

      // 2. Publish turn:completed event via Kernel EventBus (decoupled modules subscribe to this)
      if (session && !isTestSession && !result.interrupted) {
        const isSafetyRefusalResult = Boolean((result as any).isSafetyRefusal);
        globalEventBus.emit<TurnCompletedPayload>('turn:completed', {
          session,
          sessionId: session?.sessionId || (session as any)?.id,
          profileId,
          taskPrompt,
          output: result.output || '',
          toolCalls,
          isSuccess,
          isConversational,
          isSafetyRefusal: isSafetyRefusalResult,
          interrupted: result.interrupted,
        });

        // Profile Episodic Memory (Core Memory System) — skip trivial chatter & defer compaction so LLM autoCompactAsync actually runs
        if (profileId && !isSafetyRefusalResult && (!isTrivialChatter || toolCalls.length > 0)) {
          const cleanPrompt = stripXmlAndCdata(taskPrompt).slice(0, 100);
          const cleanAnswer = stripXmlAndCdata(result.output || '').slice(0, 100);
          const episodeSummary = cleanAnswer ? `Q: ${cleanPrompt} ➔ A: ${cleanAnswer}` : cleanPrompt;

          profileMemory.recordEpisode(profileId, episodeSummary, {
            outcome: isSuccess ? 'success' : 'failure',
            details: { hasTools: toolCalls.length > 0 },
            deferCompaction: true,
          });

          const currentRec = profileMemory.load(profileId);
          if (currentRec.episodes.length > 20) {
            if (typeof profileMemory.autoCompactAsync === 'function') {
              profileMemory.autoCompactAsync(profileId, 15).catch((err: any) => {
                logger.debug(`[ProfileMemory] Generative autoCompact skipped: ${err.message}`);
              });
            } else {
              profileMemory.autoCompact(profileId, 15);
            }
          }
        }
      }

      // 4. Autonomous Preference & Rule Persistence Nudge (active for operational & chat advisor profiles, excluded for roleplay personas):
      // Automatically persists explicit user rules/preferences if the model responded without calling the memory tool
      if (session && !isTestSession && !isPersona && isSuccess) {
        const usedMemoryTool = toolCalls.some((tc: any) => tc.tool === 'memory');
        const prefRulePattern = /(?:\uAE30\uC5B5\uD574\s*(?:\uC918|\uB450|\uB77C)|\uAF2D\s*\uAE30\uC5B5\uD574|\uC78A\uC9C0\s*\uB9D0|\uBA54\uBAA8\uD574\s*\uB46C|\uC55E\uC73C\uB85C\uB294?\s+(?:\uD56D\uC0C1|\uC808\uB300)|\uD56D\uC0C1\s+.*(?:\uD574\s*\uC918|\uC9C0\uCF1C\s*\uC918|\uC0AC\uC6A9\uD574\s*\uC918)|\uC808\uB300\s+.*(?:\uD558\uC9C0\s*\uB9C8|\uC4F0\uC9C0\s*\uB9C8|\uC0AC\uC6A9\uD558\uC9C0\s*\uB9C8)|remember\s+(?:that|to)\b|always\s+(?:use|prefer|reply|respond)\b|never\s+(?:use|do)\b)/i;
        if (!usedMemoryTool && prefRulePattern.test(taskPrompt) && taskPrompt.length <= 300) {
          longTermMemory.appendEntry('User Preferences & Guidelines', taskPrompt.trim());
          logger.info(`[Runner] Hermes Auto-Memory Nudge persisted user rule: "${taskPrompt.trim().slice(0, 80)}"`);
        }
      }
    } catch (reflectErr: any) {
      logger.warn(`[Runner] Auto-reflection failed: ${reflectErr.message}`);
    }
  }

  /**
   * Returns list of registered profiles
   */
  listProfiles() {
    return orchestrator.listProfiles();
  }

  /**
   * Global slash command handler (delegated to slash-commands.ts module)
   */
  async handleSlashCommand(session: Session, input: string): Promise<EngineResult | null> {
    return executeSlashCommand(this, session, input);
  }

  /**
   * Returns full skillbook catalog
   */
  listSkills() {
    return skillbookManager.listSkills ? skillbookManager.listSkills() : [];
  }
}

const defaultRunner = BrainRunner.getInstance();
export default defaultRunner;
