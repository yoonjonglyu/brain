// src/modules/dolls/drives/order-drive.ts
// Order Drive: inspects workspace/inbox hygiene and proposes low-noise improvements

import { buildDriveTaskPrompt } from './drive-registry.js';
import type { DriveCandidate, DriveContext, DrivePlugin } from '../types.js';

export const orderDrive: DrivePlugin = {
  id: 'order',
  label: 'Order & Hygiene',
  allowedTools: [
    'file.listDirectoryAsync',
    'file.inspectDirectoryOverview',
    'file.readFileAsync',
    'memory.recallDomainGuidanceAsync',
    'memory.recallAsync',
  ],

  evaluate(ctx: DriveContext): DriveCandidate | null {
    if (ctx.state.energy < 0.2) return null;
    const urgency = ctx.recentJournal.length >= 4 ? 0.52 : 0.35;

    return {
      driveId: 'order',
      urgency,
      focus: 'Personal notes organization and actionable follow-up hygiene',
      reason: 'Routine workspace & memory hygiene check',
      journalKind: 'reflection',
    };
  },

  buildPrompt(candidate: DriveCandidate, ctx: DriveContext): string {
    const allowed = Array.isArray(ctx.genome?.autonomy?.allowedTools) ? ctx.genome.autonomy.allowedTools : [];
    const hasFileRead = allowed.some((entry) => {
      const clean = String(entry || '').trim();
      return (
        clean === '*' ||
        clean === 'file' ||
        clean === 'file.*' ||
        clean === 'file.readFileAsync' ||
        clean === 'file.listDirectoryAsync' ||
        clean === 'file.inspectDirectoryOverview'
      );
    });
    const instruction = hasFileRead
      ? 'Inspect files in your isolated Doll workspace and summarize any useful organization note or small follow-up suggestion.'
      : 'Review your recent journal and memory using only your permitted tools (do not call file inspection tools) and summarize any useful organization note or small follow-up suggestion.';
    return buildDriveTaskPrompt(this.label, candidate, ctx, instruction);
  },
};
