// src/core/session/session-runtime.ts
// Self-contained Session Execution Runtime (zero upward dependencies on agent-tools):
// - Per-session serialized execution locks (re-entrant via AsyncLocalStorage)
// - Pluggable AbortController lifecycle hooks (defaulting to in-memory tracking)
// - Turn numbering, history output capping, and session token/API accounting

import { AsyncLocalStorage } from 'async_hooks';
import type { Session, ConversationHistoryItem } from 'types';
import { getActiveAbortSignal, setActiveAbortSignal } from './turn-scope.js';

export interface SessionAbortHooks {
  register(sessionId: string, controller: AbortController, parentSessionIds?: string[]): void;
  unregister(sessionId: string, controller?: AbortController): void;
  abort(sessionId?: string, reason?: string): string[];
}

export class SessionRuntime {
  private static instance: SessionRuntime | null = null;
  private _sessionQueues = new Map<string, Promise<unknown>>();
  private _heldSessionLocks = new AsyncLocalStorage<Set<string>>();
  private _localControllers = new Map<string, AbortController>();
  private _abortHooks: SessionAbortHooks | null = null;

  public static getInstance(): SessionRuntime {
    if (!SessionRuntime.instance) {
      SessionRuntime.instance = new SessionRuntime();
    }
    return SessionRuntime.instance;
  }

  public setAbortHooks(hooks: SessionAbortHooks | null): void {
    this._abortHooks = hooks;
  }

  public abortSession(sessionId?: string, reason: string = 'barge-in'): string[] {
    if (this._abortHooks) {
      return this._abortHooks.abort(sessionId, reason);
    }
    const aborted: string[] = [];
    if (sessionId) {
      const ctrl = this._localControllers.get(sessionId);
      if (ctrl && !ctrl.signal.aborted) {
        ctrl.abort(new Error(`Session aborted: ${reason}`));
        aborted.push(sessionId);
      }
      return aborted;
    }
    for (const [id, ctrl] of this._localControllers.entries()) {
      if (!ctrl.signal.aborted) {
        ctrl.abort(new Error(`Session aborted: ${reason}`));
        aborted.push(id);
      }
    }
    return aborted;
  }

  /** Capture the controller of this turn only. A late callback cannot abort its successor. */
  public captureTurnAbort(session: Session): (reason: string) => void {
    const controller = this._localControllers.get(session.sessionId);
    const signal = getActiveAbortSignal(session);
    return reason => {
      if (controller && controller.signal === signal && !signal.aborted) controller.abort(new Error(reason));
    };
  }

  public async withSessionLock<T>(session: Session, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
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
    this._localControllers.set(key, abortController);
    this._abortHooks?.register(key, abortController, parentSessionIds);
    setActiveAbortSignal(session, abortController.signal);
    const abortTurn = () => abortController.abort(signal?.reason ?? new Error('Turn cancelled'));
    signal?.addEventListener('abort', abortTurn, { once: true });
    try {
      if (signal?.aborted) abortTurn();
      abortController.signal.throwIfAborted();
      return await this._heldSessionLocks.run(nextHeld, fn);
    } finally {
      signal?.removeEventListener('abort', abortTurn);
      this._abortHooks?.unregister(key, abortController);
      if (this._localControllers.get(key) === abortController) {
        this._localControllers.delete(key);
      }
      if (getActiveAbortSignal(session) === abortController.signal) {
        setActiveAbortSignal(session, undefined);
      }
      release();
      if (this._sessionQueues.get(key) === tail) {
        this._sessionQueues.delete(key);
      }
    }
  }

  public nextHistoryTurn(history: ConversationHistoryItem[]): number {
    let maxTurn = history.length;
    for (const h of history) {
      if (typeof h?.turn === 'number' && Number.isFinite(h.turn) && h.turn > maxTurn) {
        maxTurn = h.turn;
      }
    }
    return maxTurn + 1;
  }

  public capHistoryOutput(output: unknown, maxChars: number = 16000): string {
    const str = typeof output === 'string' ? output : String(output ?? '');
    if (str.length <= maxChars) return str;
    return `${str.slice(0, maxChars)}\n... [Truncated ${str.length - maxChars} chars for session history]`;
  }

  public accumulateSessionStats(
    session: Session,
    stats?: { apiCalls?: number; tokens?: number } | null
  ): void {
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
}

export const defaultSessionRuntime = SessionRuntime.getInstance();
export default defaultSessionRuntime;
