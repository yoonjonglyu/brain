// src/modules/dolls/drives/curiosity-drive.ts
// Curiosity Drive: explores active interests, open questions, and writes personal learning notes

import { buildDriveTaskPrompt } from './drive-registry.js';
import type { DriveCandidate, DriveContext, DrivePlugin } from '../types.js';

export const curiosityDrive: DrivePlugin = {
  id: 'curiosity',
  label: 'Curiosity & Exploration',
  allowedTools: [
    'web.searchWebAsync',
    'web.fetchPageAsync',
    'memory.recallAsync',
    'file.readFileAsync',
    'file.listDirectoryAsync',
    'file.inspectDirectoryOverview',
    'file.writeFileAsync',
  ],

  evaluate(ctx: DriveContext): DriveCandidate | null {
    if (ctx.state.energy < 0.25) return null;

    const interest = ctx.beliefs.find((b) => b.status === 'active' && b.category === 'interest');
    const topic = interest ? interest.statement : 'emerging local-first AI agents & thoughtful tools';
    const baseUrgency = ctx.state.curiosityLevel * 0.7 + (ctx.idleHours >= 2 ? 0.2 : 0.05);

    return {
      driveId: 'curiosity',
      urgency: Math.min(1, Number(baseUrgency.toFixed(3))),
      focus: topic,
      reason: interest
        ? `Following active personal interest (${interest.statement.slice(0, 60)})`
        : 'Ambient curiosity tick during calm exploration window',
      journalKind: 'discovery',
    };
  },

  buildPrompt(candidate: DriveCandidate, ctx: DriveContext): string {
    return buildDriveTaskPrompt(
      this.label,
      candidate,
      ctx,
      'Explore your current focus using safe read/web/memory tools or synthesize a short discovery note into your private workspace (notes/). Set shareWithUser=true only if you found something genuinely helpful or interesting for the user.'
    );
  },
};
