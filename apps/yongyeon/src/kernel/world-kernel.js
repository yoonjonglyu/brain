// apps/yongyeon/src/kernel/world-kernel.js
// Orchestrates SqliteWorldStore, pure causal transitions, What-if rollout, and delta subscribers.

import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { sanitizePublicText, transition } from './rules.js';
import { createInitialWorldState, ZONE_MAP } from './seed.js';
import { SqliteWorldStore } from '../store/sqlite-store.js';
import { computePredictionError, simulateRollout } from '../world-model/rollout.js';

export class YongyeonKernel {
  constructor({ dbPath, seedOptions } = {}) {
    this.store = new SqliteWorldStore(dbPath, {
      createInitialState: createInitialWorldState,
      applyTransition: transition,
    });
    const loaded = this.store.loadOrInit(seedOptions);
    // Backward-compatible hydration for older yongyeon.db snapshots
    if (!Array.isArray(loaded.feedCards)) loaded.feedCards = [];
    if (!Array.isArray(loaded.pendingApprovals)) loaded.pendingApprovals = [];
    if (!Array.isArray(loaded.collabLog)) loaded.collabLog = [];
    if (!Array.isArray(loaded.quests)) loaded.quests = [];
    if (!Array.isArray(loaded.whiteboard)) loaded.whiteboard = [];
    if (!('miniGame' in loaded)) loaded.miniGame = null;
    if (!('dollProfile' in loaded)) loaded.dollProfile = null;
    if (Array.isArray(loaded.zones)) {
      for (const z of loaded.zones) {
        if (!z.pos3d && ZONE_MAP[z.id]?.pos3d) {
          z.pos3d = { ...ZONE_MAP[z.id].pos3d };
        }
      }
    }
    this.state = loaded;
    this._listeners = new Set();
  }

  onDelta(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _broadcast(payload) {
    for (const fn of this._listeners) {
      try {
        fn(payload);
      } catch {}
    }
  }

  getState() {
    return this.state;
  }

  act(action, ctx = {}) {
    const beforeState = this.state;
    const result = transition(this.state, action, ctx);
    if (!result.ok) {
      return result;
    }
    this.store.commitTransition(action, result);
    this.state = result.nextState;
    this._broadcast({
      type: 'delta',
      delta: result.delta,
      events: result.events,
      state: this.getViewModel(),
    });
    return { ...result, beforeState };
  }

  simulate(request = {}) {
    const sim = simulateRollout(this.state, request);
    if (request.saveTrace !== false) {
      // Every executable candidate gets its own immutable trace.
      for (const evaluation of sim.evaluations) {
        if (!evaluation.valid || !evaluation.actions.length) continue;
        const traceId = `ro_${crypto.randomUUID()}`;
        const sanitizedActions = Array.isArray(evaluation.actions)
          ? evaluation.actions.map((a) => {
              if (!a || typeof a !== 'object') return a;
              const copy = { ...a };
              for (const k of ['text', 'message', 'note', 'goal', 'title', 'summary', 'description', 'bio']) {
                if (typeof copy[k] === 'string') copy[k] = sanitizePublicText(copy[k], 240);
              }
              return copy;
            })
          : [];
        this.store.saveRolloutTrace({
          id: traceId,
          baseSeq: sim.baseSeq,
          goal: sanitizePublicText(sim.goal || '', 240),
          actions: sanitizedActions,
          predictedScore: evaluation.driveUtilityScore,
        });
        evaluation.traceId = traceId;
      }
      return { ...sim, traceId: sim.evaluations[0]?.traceId };
    }
    return sim;
  }

  commitRolloutPlan(traceId, evaluation, actions = evaluation?.actions) {
    const before = this.state;
    const fail = (error) => ({ ok: false, error, results: [], errorCheck: null });
    if (typeof traceId !== 'string') return fail('A saved rollout trace is required');
    const trace = this.store.getRolloutTrace(traceId);
    if (!trace || trace.actualOutcome !== null) return fail('Unknown or already committed rollout trace');
    if (trace.baseSeq !== before.clock.tickSeq) return fail('World changed; simulate again');
    if (actions !== undefined && !isDeepStrictEqual(actions, trace.actions)) return fail('Rollout actions do not match saved trace');
    if (!Array.isArray(trace.actions) || !trace.actions.length || trace.actions.length > 12) return fail('Invalid trace actions');

    // Validate all steps against an isolated state; never call act() part way through.
    let next = before;
    const transitions = [];
    for (const action of trace.actions) {
      const result = transition(next, action);
      if (!result.ok) return fail(result.violations.join('; '));
      transitions.push({ action, result });
      next = result.nextState;
    }
    const actorId = trace.actions[0]?.actorId || 'aria';
    const prediction = simulateRollout(before, { actorId, candidatePlans: [trace.actions], maxSteps: trace.actions.length }).evaluations[0];
    const errInfo = computePredictionError(prediction, before, next, actorId);
    try {
      this.store.commitTransitions(transitions, {
        expectedSeq: trace.baseSeq,
        trace: { ...trace, actualOutcome: 'ok', predictionError: errInfo.predictionError },
      });
    } catch (err) {
      return fail(err.message);
    }
    this.state = next;
    const last = transitions.at(-1).result;
    this._broadcast({
      type: 'delta', delta: last.delta,
      events: transitions.flatMap(({ result }) => result.events),
      state: this.getViewModel(),
    });
    return { ok: true, results: transitions.map(({ result }) => result), errorCheck: errInfo };
  }

  listEvents(limit = 40) {
    return this.store.listEvents(limit);
  }

  listRolloutTraces(limit = 20) {
    return this.store.listRolloutTraces(limit);
  }

  replay(upToSeq = null) {
    return this.store.replayFromSnapshot(upToSeq);
  }

  getViewModel() {
    return {
      schemaVersion: this.state.schemaVersion,
      worldId: this.state.worldId,
      clock: this.state.clock,
      atmosphere: this.state.atmosphere,
      zones: this.state.zones,
      entities: this.state.entities,
      objects: this.state.objects,
      recentMessages: this.state.recentMessages || [],
      feedCards: this.state.feedCards || [],
      pendingApprovals: this.state.pendingApprovals || [],
      collabLog: this.state.collabLog || [],
      quests: this.state.quests || [],
      whiteboard: this.state.whiteboard || [],
      miniGame: this.state.miniGame || null,
      dollProfile: this.state.dollProfile || null,
      recentEvents: this.listEvents(25),
      rolloutTraces: this.listRolloutTraces(10),
    };
  }

  close() {
    this.store.close();
  }
}
