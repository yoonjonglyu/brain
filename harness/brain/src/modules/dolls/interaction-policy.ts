// src/modules/dolls/interaction-policy.ts
// Single Responsibility: Configurable Density, Cooldown & Anti-Spam Gatekeeper for Doll Sticker Interactions

import type { DollExpressionResolution, DollExpressionState, DollInteractionDensity } from './types.js';

export interface DensityPolicySpec {
  dispatchStickers: boolean;
  minIntervalMs: number;
  crossTurnCooldownMs: number;
  maxStickersPerTurn: number;
  allowStartSticker: boolean;
  allowTransitionStickers: boolean;
  allowSuccessSticker: boolean;
  minIterationsForSuccessSticker: number;
  requireToolsForRoutineSticker: boolean;
}

export const INTERACTION_DENSITY_PROFILES: Record<DollInteractionDensity, DensityPolicySpec> = {
  quiet: {
    dispatchStickers: false,
    minIntervalMs: Number.POSITIVE_INFINITY,
    crossTurnCooldownMs: Number.POSITIVE_INFINITY,
    maxStickersPerTurn: 0,
    allowStartSticker: false,
    allowTransitionStickers: false,
    allowSuccessSticker: false,
    minIterationsForSuccessSticker: Number.POSITIVE_INFINITY,
    requireToolsForRoutineSticker: true,
  },
  milestone: {
    dispatchStickers: true,
    minIntervalMs: 45_000,
    crossTurnCooldownMs: 120_000,
    maxStickersPerTurn: 1,
    allowStartSticker: false,
    allowTransitionStickers: false,
    allowSuccessSticker: true,
    minIterationsForSuccessSticker: 3,
    requireToolsForRoutineSticker: true,
  },
  expressive: {
    dispatchStickers: true,
    minIntervalMs: 25_000,
    crossTurnCooldownMs: 90_000,
    maxStickersPerTurn: 2,
    allowStartSticker: false,
    allowTransitionStickers: true,
    allowSuccessSticker: true,
    minIterationsForSuccessSticker: 1,
    requireToolsForRoutineSticker: true,
  },
};

export interface TurnStickerContext {
  sessionId: string;
  density: DollInteractionDensity;
  cooldownOverrideMs?: number;
  sendStickers?: boolean;
  iterationCount?: number;
  toolsUsedInTurn?: number;
  signalType?: string;
  isBackground?: boolean;
}

export interface TurnStickerTracker {
  lastDispatchedState: DollExpressionState | null;
  lastDispatchedAt: number;
  dispatchedInTurn: number;
  lastSessionState?: DollExpressionState | null;
  lastSessionAt?: number;
}

export function createTurnStickerTracker(): TurnStickerTracker {
  return {
    lastDispatchedState: null,
    lastDispatchedAt: 0,
    dispatchedInTurn: 0,
    lastSessionState: null,
    lastSessionAt: 0,
  };
}

export function beginTurnOnTracker(tracker: TurnStickerTracker): void {
  tracker.dispatchedInTurn = 0;
  tracker.lastDispatchedState = null;
}

export function resolveDensityPolicy(
  density: DollInteractionDensity = 'expressive',
  cooldownOverrideMs?: number
): DensityPolicySpec {
  const base = INTERACTION_DENSITY_PROFILES[density] || INTERACTION_DENSITY_PROFILES.expressive;
  if (typeof cooldownOverrideMs === 'number' && Number.isFinite(cooldownOverrideMs) && cooldownOverrideMs >= 0) {
    return { ...base, minIntervalMs: cooldownOverrideMs };
  }
  return base;
}

export function shouldDispatchSticker(
  resolution: DollExpressionResolution,
  tracker: TurnStickerTracker,
  ctx: TurnStickerContext,
  nowMs: number = Date.now()
): { dispatch: boolean; reason: string } {
  if (ctx.sendStickers === false) {
    return { dispatch: false, reason: 'stickers_disabled' };
  }
  const policy = resolveDensityPolicy(ctx.density, ctx.cooldownOverrideMs);
  if (!policy.dispatchStickers) {
    return { dispatch: false, reason: 'density_quiet' };
  }
  if (resolution.state === 'idle' || resolution.state === 'resting') {
    return { dispatch: false, reason: 'non_expressive_idle_state' };
  }

  // Critical interrupts (HITL awaiting / Human Takeover halt) bypass caps & cooldowns unless duplicate
  if (resolution.isCritical) {
    const lastCritAt = Math.max(tracker.lastDispatchedAt || 0, tracker.lastSessionAt || 0);
    const lastCritState = tracker.lastDispatchedState || tracker.lastSessionState;
    if (lastCritState === resolution.state && nowMs - lastCritAt < 5000) {
      return { dispatch: false, reason: 'duplicate_critical_debounce' };
    }
    return { dispatch: true, reason: 'critical_interrupt' };
  }

  if (tracker.dispatchedInTurn >= policy.maxStickersPerTurn) {
    return { dispatch: false, reason: 'turn_sticker_cap_reached' };
  }

  if (tracker.lastDispatchedState === resolution.state) {
    return { dispatch: false, reason: 'unchanged_state' };
  }

  // Suppress redundant cross-turn consecutive identical stickers (e.g., success -> success across back-to-back turns)
  if (
    tracker.dispatchedInTurn === 0 &&
    tracker.lastSessionState === resolution.state &&
    tracker.lastSessionAt &&
    nowMs - tracker.lastSessionAt < policy.crossTurnCooldownMs * 2
  ) {
    return { dispatch: false, reason: 'cross_turn_duplicate_state' };
  }

  const iters = Math.max(1, Number(ctx.iterationCount || 1));
  const toolsUsed = Number(ctx.toolsUsedInTurn ?? (ctx.signalType === 'tool_call' || ctx.signalType === 'tool_result' ? 1 : 0));

  // Suppress pure casual 1-turn chat turns (0 tools used, 1 iteration) from triggering mechanical stickers
  if (policy.requireToolsForRoutineSticker && !ctx.isBackground && toolsUsed === 0 && iters <= 1) {
    return { dispatch: false, reason: 'casual_no_tool_turn' };
  }

  // Cross-turn anti-spam spacing (prevents firing stickers every single back-to-back message)
  if (
    tracker.dispatchedInTurn === 0 &&
    tracker.lastSessionAt &&
    tracker.lastSessionAt > 0 &&
    nowMs - tracker.lastSessionAt < policy.crossTurnCooldownMs
  ) {
    return { dispatch: false, reason: 'cross_turn_cooldown' };
  }

  if (resolution.state === 'success') {
    if (!policy.allowSuccessSticker) {
      return { dispatch: false, reason: 'success_disabled' };
    }
    if (!ctx.isBackground && iters < policy.minIterationsForSuccessSticker) {
      return { dispatch: false, reason: 'below_min_iterations' };
    }
    if (tracker.dispatchedInTurn > 0 && nowMs - tracker.lastDispatchedAt < policy.minIntervalMs) {
      return { dispatch: false, reason: 'single_turn_cooldown' };
    }
    return { dispatch: true, reason: 'completion_milestone' };
  }

  // Suppress premature start sticker on bare `thinking` signal unless explicitly enabled
  if (ctx.signalType === 'thinking' && !policy.allowStartSticker) {
    return { dispatch: false, reason: 'thinking_sticker_suppressed' };
  }

  // First action sticker in turn (`working`, `observing`, or `sweating` recovery)
  if (tracker.dispatchedInTurn === 0) {
    if (!policy.allowTransitionStickers && !resolution.isMilestone && resolution.state !== 'sweating') {
      return { dispatch: false, reason: 'transitions_disabled' };
    }
    return { dispatch: true, reason: 'turn_action_start' };
  }

  // Mid-turn transition (`working` <-> `observing` <-> `sweating`)
  if (!policy.allowTransitionStickers && !resolution.isMilestone) {
    return { dispatch: false, reason: 'transitions_disabled' };
  }
  if (nowMs - tracker.lastDispatchedAt < policy.minIntervalMs) {
    return { dispatch: false, reason: 'cooldown_active' };
  }

  return { dispatch: true, reason: 'state_transition' };
}

export function recordStickerDispatched(
  tracker: TurnStickerTracker,
  state: DollExpressionState,
  nowMs: number = Date.now()
): void {
  tracker.lastDispatchedState = state;
  tracker.lastDispatchedAt = nowMs;
  tracker.dispatchedInTurn += 1;
  tracker.lastSessionState = state;
  tracker.lastSessionAt = nowMs;
}
