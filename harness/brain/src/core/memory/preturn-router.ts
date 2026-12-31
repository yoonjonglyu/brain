// src/core/memory/preturn-router.ts
// Pre-Turn Adaptive Memory Router (Phase A: Auto Semantic RRF Recall + Cross-Channel Continuity)
// Runs cleanly before engine.run() with strict latency cap; preserves Pull-First Invariant 3 for coding profiles.

import type { Session } from 'types';
import type { CrossChannelEventDto } from '../../protocol/renderers.js';
import profileMemory, { type MemoryAtom } from './profile-memory.js';
import unifiedTimeline from './unified-timeline.js';
import { isPersonaProfile } from '../profile/profile-utils.js';
import { runWithAbortTimeout } from '../../infra/async-utils.js';

export interface PreTurnRecallBundle {
  atoms: MemoryAtom[];
  crossChannelEvents: CrossChannelEventDto[];
  scopeIds: string[];
  latencyMs: number;
}

export interface PrepareTurnOptions {
  timeoutMs?: number;
  atomLimit?: number;
  continuityLimit?: number;
  maxContinuityHours?: number;
  nowMs?: number;
}

export class PreTurnMemoryRouter {
  private static instance: PreTurnMemoryRouter | null = null;

  public static getInstance(): PreTurnMemoryRouter {
    if (!PreTurnMemoryRouter.instance) {
      PreTurnMemoryRouter.instance = new PreTurnMemoryRouter();
    }
    return PreTurnMemoryRouter.instance;
  }

  public shouldAutoRecall(session?: Session): boolean {
    if (!session) return false;
    const profileId = session.profile?.profileId || session.context?.role || 'developer';
    const policy = session.profile?.memoryPolicy;
    if (policy?.enableAutoRecall === false) return false;
    if (policy?.enableAutoRecall === true || policy?.enablePresence === true) return true;
    return isPersonaProfile(session.profile, profileId);
  }

  public shouldProjectCrossChannel(session?: Session): boolean {
    if (!session) return false;
    const profileId = session.profile?.profileId || session.context?.role || 'developer';
    const policy = session.profile?.memoryPolicy;
    if (policy?.enableCrossChannelContinuity === false) return false;
    if (policy?.enableCrossChannelContinuity === true || policy?.enablePresence === true) return true;
    return isPersonaProfile(session.profile, profileId);
  }

  public async prepareAsync(
    session: Session,
    userInput: string,
    opts: PrepareTurnOptions = {}
  ): Promise<PreTurnRecallBundle | null> {
    if (String(session?.sessionId || '').startsWith('saas_')) return null;
    const cleanInput = (userInput || '').trim();
    if (!cleanInput || cleanInput.startsWith('/')) return null;

    const doRecall = this.shouldAutoRecall(session);
    const doContinuity = this.shouldProjectCrossChannel(session);
    if (!doRecall && !doContinuity) return null;

    const startedAt = Date.now();
    const profileId = session.profile?.profileId || session.context?.role || 'developer';
    const policy = session.profile?.memoryPolicy;
    const readScopes =
      Array.isArray(policy?.readScopes) && policy.readScopes.length > 0
        ? policy.readScopes
        : [profileId];

    let atoms: MemoryAtom[] = [];
    if (doRecall) {
      const limit = opts.atomLimit ?? 5;
      const timeoutMs = opts.timeoutMs ?? 1200;
      try {
        atoms = await runWithAbortTimeout(
          () =>
            profileMemory.queryAtomsSemanticAsync(readScopes, cleanInput, {
              status: 'active',
              limit,
              touchRecall: true,
            }),
          timeoutMs,
          'PreTurn semantic recall timed out'
        );
      } catch {
        try {
          atoms = profileMemory.queryAtoms(readScopes, cleanInput, {
            status: 'active',
            limit,
            touchRecall: true,
          });
        } catch {
          atoms = [];
        }
      }
    }

    let crossChannelEvents: CrossChannelEventDto[] = [];
    if (doContinuity) {
      try {
        const sid = session.sessionId || (session as any).id || 'default';
        const recentEvents = unifiedTimeline.listRecent(readScopes, {
          excludeSessionId: sid,
          limit: opts.continuityLimit ?? 4,
          maxAgeHours: opts.maxContinuityHours ?? 48,
          nowMs: opts.nowMs,
        });
        crossChannelEvents = unifiedTimeline.getContinuityEventDtos(recentEvents, {
          nowMs: opts.nowMs,
        });
      } catch {
        crossChannelEvents = [];
      }
    }

    return {
      atoms,
      crossChannelEvents,
      scopeIds: readScopes,
      latencyMs: Date.now() - startedAt,
    };
  }
}

export const preturnMemoryRouter = PreTurnMemoryRouter.getInstance();
export default preturnMemoryRouter;
