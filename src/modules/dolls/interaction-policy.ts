// src/modules/dolls/interaction-policy.ts
// Single Responsibility: Configurable Density, Cooldown & Anti-Spam Gatekeeper for Doll Sticker Interactions

import type { DollExpressionResolution, DollExpressionState, DollInteractionDensity } from './types.js';

export interface DensityPolicySpec {
  dispatchStickers: boolean;
  minIntervalMs: number;
  maxStickersPerTurn: number;
  allowStartSticker: boolean;
  allowTransitionStickers: boolean;
  allowSuccessSticker: boolean;
  minIterationsForSuccessSticker: number;
}

export const INTERACTION_DENSITY_PROFILES: Record<DollInteractionDensity, DensityPolicySpec> = {
  quiet: {
    dispatchStickers: false,
    minIntervalMs: Number.POSITIVE_INFINITY,
    maxStickersPerTurn: 0,
    allowStartSticker: false,
    allowTransitionStickers: false,
    allowSuccessSticker: false,
    minIterationsForSuccessSticker: Number.POSITIVE_INFINITY,
  },
  milestone: {
    dispatchStickers: true,
    minIntervalMs: 30_000,
    maxStickersPerTurn: 2,
    allowStartSticker: false,
    allowTransitionStickers: false,
    allowSuccessSticker: true,
    minIterationsForSuccessSticker: 3,
  },
  expressive: {
    dispatchStickers: true,
    minIntervalMs: 8_000,
    maxStickersPerTurn: 4,
    allowStartSticker: true,
    allowTransitionStickers: true,
    allowSuccessSticker: true,
    minIterationsForSuccessSticker: 1,
  },
};

export interface TurnStickerContext {
  sessionId: string;
  density: DollInteractionDensity;
  cooldownOverrideMs?: number;
  sendStickers?: boolean;
  iterationCount?: number;
  isBackground?: boolean;
}

export interface TurnStickerTracker {
  lastDispatchedState: DollExpressionState | null;
  lastDispatchedAt: number;
  dispatchedInTurn: number;
}

export function createTurnStickerTracker(): TurnStickerTracker {
  return {
    lastDispatchedState: null,
    lastDispatchedAt: 0,
    dispatchedInTurn: 0,
  };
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

  // Critical interrupts (HITL awaiting / Human Takeover halt) bypass per-turn cap & normal cooldown unless duplicate
  if (resolution.isCritical) {
    if (tracker.lastDispatchedState === resolution.state && nowMs - tracker.lastDispatchedAt < 3000) {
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

  if (resolution.state === 'success') {
    if (!policy.allowSuccessSticker) {
      return { dispatch: false, reason: 'success_disabled' };
    }
    const iters = Math.max(1, Number(ctx.iterationCount || 1));
    if (!ctx.isBackground && iters < policy.minIterationsForSuccessSticker) {
      return { dispatch: false, reason: 'below_min_iterations' };
    }
    // High-density expressive turns still get celebratory completion feedback after cooldown (or at end of multi-step)
    if (iters === 1 && tracker.dispatchedInTurn > 0 && nowMs - tracker.lastDispatchedAt < policy.minIntervalMs) {
      return { dispatch: false, reason: 'single_turn_cooldown' };
    }
    return { dispatch: true, reason: 'completion_milestone' };
  }

  // First sticker in turn (`working` or `observing`)
  if (tracker.dispatchedInTurn === 0) {
    if (!policy.allowStartSticker && !resolution.isMilestone) {
      return { dispatch: false, reason: 'start_sticker_disabled' };
    }
    return { dispatch: true, reason: 'turn_start' };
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
}
