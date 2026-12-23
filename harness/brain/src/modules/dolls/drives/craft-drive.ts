// src/modules/dolls/drives/craft-drive.ts
// Craft Drive: writes autonomous reflections, sketches, and small creative notes in Doll workspace

import { buildDriveTaskPrompt } from './drive-registry.js';
import type { DriveCandidate, DriveContext, DrivePlugin } from '../types.js';

export const craftDrive: DrivePlugin = {
  id: 'craft',
  label: 'Craft & Journal',
  allowedTools: [
    'file.writeFileAsync',
    'file.readFileAsync',
    'file.listDirectoryAsync',
    'file.inspectDirectoryOverview',
    'memory.recallAsync',
  ],

  evaluate(ctx: DriveContext): DriveCandidate | null {
    if (ctx.state.energy < 0.35) return null;
    const recentCrafts = ctx.recentJournal.filter((j) => j.kind === 'craft').length;
    const urgency = recentCrafts === 0 ? 0.68 : 0.42;

    return {
      driveId: 'craft',
      urgency,
      focus: 'Personal synthesis, creative note, or reflective sketch in Doll workspace',
      reason: recentCrafts === 0 ? 'No recent craft journal entry yet' : 'Periodic creative reflection cycle',
      journalKind: 'craft',
    };
  },

  buildPrompt(candidate: DriveCandidate, ctx: DriveContext): string {
    return buildDriveTaskPrompt(
      this.label,
      candidate,
      ctx,
      'Compose a thoughtful short note, idea sketch, or reflection in your isolated Doll workspace (notes/). Keep shareWithUser=false unless it directly invites collaboration.'
    );
  },
};
