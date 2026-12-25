// apps/yongyeon/src/kernel/world-kernel.js
// Orchestrates SqliteWorldStore, pure causal transitions, What-if rollout, and delta subscribers.

import crypto from 'node:crypto';
import { transition } from './rules.js';
import { ZONE_MAP } from './seed.js';
import { SqliteWorldStore } from '../store/sqlite-store.js';
import { computePredictionError, simulateRollout } from '../world-model/rollout.js';

export class YongyeonKernel {
  constructor({ dbPath, seedOptions } = {}) {
    this.store = new SqliteWorldStore(dbPath);
    const loaded = this.store.loadOrInit(seedOptions);
    // Backward-compatible hydration for older yongyeon.db snapshots
    if (!Array.isArray(loaded.feedCards)) loaded.feedCards = [];
    if (!Array.isArray(loaded.pendingApprovals)) loaded.pendingApprovals = [];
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
    const best = sim.evaluations[0];
    if (request.saveTrace !== false && best) {
      const traceId = `ro_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      this.store.saveRolloutTrace({
        id: traceId,
        baseSeq: sim.baseSeq,
        goal: sim.goal,
        actions: best.actions,
        predictedScore: best.driveUtilityScore,
      });
      return { ...sim, traceId };
    }
    return sim;
  }

  commitRolloutPlan(traceId, evaluation, actions = evaluation?.actions || []) {
    const before = this.state;
    const results = [];
    for (const act of actions) {
      const res = this.act(act);
      results.push(res);
      if (!res.ok) break;
    }
    const errInfo = evaluation ? computePredictionError(evaluation, before, this.state) : null;
    if (traceId && errInfo) {
      this.store.saveRolloutTrace({
        id: traceId,
        baseSeq: before.clock.tickSeq,
        goal: evaluation.label || 'committed plan',
        actions,
        predictedScore: evaluation.driveUtilityScore,
        actualOutcome: results.every((r) => r.ok) ? 'ok' : 'violation',
        predictionError: errInfo.predictionError,
      });
    }
    return { ok: results.every((r) => r.ok), results, errorCheck: errInfo };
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
      dollProfile: this.state.dollProfile || null,
      recentEvents: this.listEvents(25),
      rolloutTraces: this.listRolloutTraces(10),
    };
  }

  close() {
    this.store.close();
  }
}
