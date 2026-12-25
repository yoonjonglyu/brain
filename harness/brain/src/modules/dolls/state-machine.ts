// src/modules/dolls/state-machine.ts
// Inner State Machine: manages Doll activity, circadian energy recovery, mood, and engagement counters

import { getLocalDateKey } from './doll-store.js';
import type { DollActivity, DollInnerState, DollSanctuaryEvent, DriveId } from './types.js';

export const SANCTUARY_DAILY_CAPS = {
  energyAbs: 0.12,
  attachmentAbs: 8,
  curiosityAbs: 0.1,
} as const;

export const VALID_SANCTUARY_EVENTS: ReadonlySet<DollSanctuaryEvent> = new Set([
  'sanctuary_chat',
  'emote',
  'rest',
  'tend_pond',
  'craft_relic',
  'rollout_feedback',
]);

function clampDeltaByRemainingBudget(delta: number, usedAbs: number, capAbs: number): number {
  const remaining = Math.max(0, capAbs - Math.max(0, usedAbs));
  if (remaining <= 1e-9 || delta === 0) return 0;
  const mag = Math.min(Math.abs(delta), remaining);
  return delta < 0 ? -mag : mag;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(val) ? val : min));
}

export class DollStateMachine {
  public applyCircadianDecay(
    state: DollInnerState,
    now: Date = new Date(),
    timeZone?: string | null
  ): DollInnerState {
    const todayKey = getLocalDateKey(now, timeZone);
    const rolledOver = state.usageDateKey !== todayKey;
    let nextEnergy = state.energy;
    let nextActivity: DollActivity = state.activity;

    const lastUpdate = state.lastStateUpdateAt || state.lastHeartbeatAt;
    if (lastUpdate) {
      const elapsedHours = Math.max(0, (now.getTime() - new Date(lastUpdate).getTime()) / (1000 * 60 * 60));
      if (elapsedHours > 0) {
        nextEnergy = clamp(nextEnergy + Math.min(0.4, elapsedHours * 0.08), 0.1, 0.95);
      }
    }

    if (state.lastInteractionAt) {
      const idleMin = (now.getTime() - new Date(state.lastInteractionAt).getTime()) / (1000 * 60);
      if (idleMin > 30 && nextActivity === 'conversing') {
        nextActivity = nextEnergy < 0.3 ? 'resting' : 'observing';
      }
    }

    return {
      ...state,
      activity: nextActivity,
      energy: Number(nextEnergy.toFixed(3)),
      dailyRunsUsed: rolledOver ? 0 : state.dailyRunsUsed,
      dailyTokensUsed: rolledOver ? 0 : state.dailyTokensUsed,
      usageDateKey: todayKey,
      lastStateUpdateAt: lastUpdate && Number.isFinite(Date.parse(lastUpdate)) && Date.parse(lastUpdate) > now.getTime() ? lastUpdate : now.toISOString(),
    };
  }

  public applyUserInteraction(
    state: DollInnerState,
    isSuccess: boolean = true,
    now: Date = new Date(),
    timeZone?: string | null
  ): DollInnerState {
    const base = this.applyCircadianDecay(state, now, timeZone);
    return {
      ...base,
      activity: 'conversing',
      mood: isSuccess ? (base.mood === 'tired' ? 'warm' : base.mood) : 'thoughtful',
      attachment: Math.min(100, base.attachment + (isSuccess ? 1 : 0)),
      curiosityLevel: clamp(base.curiosityLevel + 0.03, 0.1, 1),
      unansweredPingCount: 0,
      lastInteractionAt: now.toISOString(),
    };
  }

  public applyAutonomousRun(
    state: DollInnerState,
    driveId: DriveId,
    tokensUsed: number,
    pingedUser: boolean,
    focus: string | null = null,
    now: Date = new Date(),
    timeZone?: string | null
  ): DollInnerState {
    const base = this.applyCircadianDecay(state, now, timeZone);
    const activityByDrive: Record<DriveId, DollActivity> = {
      curiosity: 'exploring',
      craft: 'crafting',
      care: pingedUser ? 'waiting_user' : 'observing',
      order: 'observing',
    };
    const nextEnergy = clamp(base.energy - 0.12, 0.1, 1);

    return {
      ...base,
      activity: nextEnergy < 0.2 ? 'resting' : activityByDrive[driveId],
      mood: driveId === 'curiosity' ? 'curious' : driveId === 'care' ? 'caring' : 'focused',
      energy: Number(nextEnergy.toFixed(3)),
      currentFocus: focus || base.currentFocus,
      lastHeartbeatAt: now.toISOString(),
      dailyRunsUsed: base.dailyRunsUsed + 1,
      dailyTokensUsed: base.dailyTokensUsed + Math.max(0, Math.round(tokensUsed || 0)),
      unansweredPingCount: pingedUser ? base.unansweredPingCount + 1 : base.unansweredPingCount,
    };
  }

  public applySanctuaryInteraction(
    state: DollInnerState,
    event: DollSanctuaryEvent,
    dailyUsed: { energyAbs: number; attachmentAbs: number; curiosityAbs: number },
    now: Date = new Date(),
    timeZone?: string | null
  ): {
    nextState: DollInnerState;
    appliedDeltas: { energy: number; attachment: number; curiosity: number };
  } {
    const base = this.applyCircadianDecay(state, now, timeZone);
    const specs: Record<
      DollSanctuaryEvent,
      { energy: number; attachment: number; curiosity: number; activity: DollActivity; mood: string; touchInteraction: boolean }
    > = {
      sanctuary_chat: {
        energy: 0,
        attachment: 1,
        curiosity: 0.02,
        activity: 'conversing',
        mood: base.mood === 'tired' ? 'warm' : base.mood,
        touchInteraction: true,
      },
      emote: { energy: 0, attachment: 1, curiosity: 0, activity: base.activity, mood: 'warm', touchInteraction: true },
      rest: { energy: 0.06, attachment: 0, curiosity: 0, activity: 'resting', mood: 'calm', touchInteraction: true },
      tend_pond: { energy: -0.02, attachment: 1, curiosity: 0.02, activity: 'observing', mood: 'serene', touchInteraction: true },
      craft_relic: { energy: -0.03, attachment: 2, curiosity: 0.03, activity: 'crafting', mood: 'focused', touchInteraction: true },
      rollout_feedback: { energy: 0, attachment: 0, curiosity: 0.03, activity: base.activity, mood: 'thoughtful', touchInteraction: false },
    };

    const spec = specs[event];
    const dEnergy = clampDeltaByRemainingBudget(spec.energy, dailyUsed.energyAbs, SANCTUARY_DAILY_CAPS.energyAbs);
    const dAttachment = Math.round(
      clampDeltaByRemainingBudget(spec.attachment, dailyUsed.attachmentAbs, SANCTUARY_DAILY_CAPS.attachmentAbs)
    );
    const dCuriosity = clampDeltaByRemainingBudget(spec.curiosity, dailyUsed.curiosityAbs, SANCTUARY_DAILY_CAPS.curiosityAbs);

    const nextEnergy = Number(clamp(base.energy + dEnergy, 0.1, 1).toFixed(3));
    const nextAttachment = Math.round(clamp(base.attachment + dAttachment, 0, 100));
    const nextCuriosity = Number(clamp(base.curiosityLevel + dCuriosity, 0.1, 1).toFixed(3));

    const appliedDeltas = {
      energy: Number((nextEnergy - base.energy).toFixed(3)),
      attachment: nextAttachment - base.attachment,
      curiosity: Number((nextCuriosity - base.curiosityLevel).toFixed(3)),
    };

    const nextState: DollInnerState = {
      ...base,
      activity: spec.activity,
      mood: spec.mood,
      energy: nextEnergy,
      attachment: nextAttachment,
      curiosityLevel: nextCuriosity,
      ...(spec.touchInteraction ? { lastInteractionAt: now.toISOString(), unansweredPingCount: 0 } : {}),
    };

    return { nextState, appliedDeltas };
  }
}

export const dollStateMachine = new DollStateMachine();
export default dollStateMachine;
