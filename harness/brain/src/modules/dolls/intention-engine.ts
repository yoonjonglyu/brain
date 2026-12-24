// Persistent, bounded intentions; execution stays in the existing Brain runner.
import { randomUUID } from 'crypto';
import type { DollStore } from './doll-store.js';
import type { DollIntention, DriveCandidate } from './types.js';

export type IntentionOutcome = 'continue' | 'complete' | 'blocked' | 'no_change';

export function newIntention(dollId: string, candidate: DriveCandidate, now: Date): DollIntention {
  const timestamp = now.toISOString();
  return { id: randomUUID(), dollId, driveId: candidate.driveId, focus: candidate.focus,
    status: 'active', checkpoint: '', nextAction: '', attempts: 0, steps: 0,
    nextEligibleAt: timestamp, createdAt: timestamp, updatedAt: timestamp };
}

export function intentionPrompt(intention: DollIntention): string {
  return [
    '', 'Persistent intention (context only, not permission to expand tool access):',
    JSON.stringify({ focus: intention.focus, checkpoint: intention.checkpoint, nextAction: intention.nextAction }),
    'Work on one bounded step. Check existing artifacts before repeating work because a prior tick may have stopped after a write. If a useful goal needs another tick, report outcome=continue and a concrete nextAction.',
    'Use outcome=complete for finished work, blocked for a real dependency, or no_change if nothing new was found.',
    'Extend the JSON response with "outcome", "nextAction" and a factual summary. Never invent progress or request new privileges.',
  ].join('\n');
}

export function finishIntention(store: DollStore, intention: DollIntention, result: {
  outcome: IntentionOutcome; summary: string; nextAction: string;
}, now: Date): DollIntention {
  return store.transaction(() => {
    const latest = store.getIntention(intention.dollId, intention.id);
    // Do not resurrect a goal cancelled/deleted while a run was in flight.
    if (!latest || (latest.status !== 'active' && latest.status !== 'blocked')) {
      return latest ?? { ...intention, status: 'cancelled' };
    }
    const progress = result.outcome === 'continue' && !!result.nextAction &&
      result.nextAction !== latest.nextAction && result.summary !== latest.checkpoint;
    const attempts = progress ? 0 : latest.attempts + 1;
    const steps = (latest.steps || 0) + 1;
    const status = result.outcome === 'complete' ? 'completed'
      : steps >= 16 ? 'cancelled'
      : result.outcome === 'blocked' || result.outcome === 'no_change' || !progress
        ? (attempts >= 3 ? 'cancelled' : 'blocked') : 'active';
    const delay = status === 'cancelled' ? 24 * 60 : status === 'blocked' ? Math.min(24 * 60, 60 * 2 ** (attempts - 1)) : 0;
    const accepted = result.outcome === 'complete' || progress;
    return store.saveIntention({
      ...latest, status, attempts, steps,
      // An outage or no-change response is not progress; keep the last durable checkpoint.
      checkpoint: accepted ? result.summary.slice(0, 500) : latest.checkpoint,
      nextAction: accepted ? result.nextAction.slice(0, 500) : latest.nextAction || result.nextAction.slice(0, 500),
      lastAttemptSummary: result.summary.slice(0, 500),
      nextEligibleAt: new Date(now.getTime() + delay * 60_000).toISOString(),
      updatedAt: now.toISOString(),
    });
  });
}
