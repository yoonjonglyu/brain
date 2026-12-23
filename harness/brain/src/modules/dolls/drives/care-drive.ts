// src/modules/dolls/drives/care-drive.ts
// Care Drive: checks user wellbeing, open commitments, and quiet-hours-safe thoughtful check-ins

import { buildDriveTaskPrompt } from './drive-registry.js';
import type { DriveCandidate, DriveContext, DrivePlugin } from '../types.js';

export const careDrive: DrivePlugin = {
  id: 'care',
  label: 'Care & Presence',
  allowedTools: ['memory.recallAsync', 'cron.listCronJobsAsync'],

  evaluate(ctx: DriveContext): DriveCandidate | null {
    // Respect absence window: trigger gentle care reflection after >= 4h idle (or initial check if never interacted >= 0)
    const hours = ctx.idleHours;
    if (hours < 4 && ctx.state.lastInteractionAt !== null) {
      return null;
    }

    const urgency = hours >= 12 ? 0.88 : hours >= 6 ? 0.72 : 0.55;
    return {
      driveId: 'care',
      urgency,
      focus: 'User wellbeing, upcoming schedule, or unclosed commitments',
      reason: ctx.state.lastInteractionAt
        ? `${Math.floor(hours)}h since last user interaction`
        : 'Initial presence calibration check',
      journalKind: 'care',
    };
  },

  buildPrompt(candidate: DriveCandidate, ctx: DriveContext): string {
    return buildDriveTaskPrompt(
      this.label,
      candidate,
      ctx,
      'Review recent commitments or schedule context read-only via memory/cron tools. Draft a gentle, non-intrusive check-in if helpful, or keep a quiet reflection note without pinging.'
    );
  },
};
