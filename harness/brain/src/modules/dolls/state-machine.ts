// src/modules/dolls/state-machine.ts
// Inner State Machine: manages Doll activity, circadian energy recovery, mood, and engagement counters

import { getLocalDateKey } from './doll-store.js';
import type { DollActivity, DollInnerState, DriveId } from './types.js';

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
}

export const dollStateMachine = new DollStateMachine();
export default dollStateMachine;
