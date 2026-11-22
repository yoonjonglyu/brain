// src/modules/character/index.ts
// Unified export facade for the Character & Persona subsystem

export * from './types.js';
export * from './soft-landing.js';
export * from './character-memory.js';
export * from './active-evaluator.js';
export * from './cognitive-extractor.js';
export * from './character-forge.js';
export {
  isPersonaProfile,
  resolveHistoryLimit,
  calculateRelationshipTier,
} from '../../core/profile/profile-utils.js';
export type { RelationshipTier } from '../../core/profile/profile-utils.js';

import { globalEventBus } from '../../kernel/event-bus.js';
import type { TurnCompletedPayload } from '../../kernel/events.js';
import { characterMemoryService } from './character-memory.js';
import unifiedTimeline, { inferSessionChannel } from '../../core/memory/unified-timeline.js';
import { isTestEnvironment } from '../../infra/paths.js';
import logger from '../../infra/log/index.js';

let isSubscribed = false;

export function registerCharacterListeners(): void {
  if (isSubscribed) return;
  isSubscribed = true;

  globalEventBus.on<TurnCompletedPayload>('turn:completed', (payload) => {
    if (!payload || payload.interrupted) return;
    const { profileId, taskPrompt, output, isSafetyRefusal, isSuccess, isConversational, session } = payload;
    const policy = session?.profile?.memoryPolicy;
    const consolidationOptIn = policy?.enableConsolidation;
    const writeScope = (policy?.writeScope || profileId || '').trim();
    const shouldTrackContinuity =
      policy?.enableCrossChannelContinuity !== false &&
      (isConversational ||
        policy?.enablePresence === true ||
        policy?.enableCrossChannelContinuity === true);

    if (profileId) {
      try {
        characterMemoryService.resetUnansweredProactiveCount(profileId);
      } catch (_) {}
    }

    if (shouldTrackContinuity && writeScope && !isSafetyRefusal && (taskPrompt || '').trim().length >= 4) {
      try {
        const channel = inferSessionChannel(session);
        const sessionId = session?.sessionId || session?.id || 'default';
        unifiedTimeline.recordEvent({
          scopeId: writeScope,
          channel,
          sessionId,
          role: 'user',
          content: taskPrompt,
        });
        if (output && output.trim()) {
          unifiedTimeline.recordEvent({
            scopeId: writeScope,
            channel,
            sessionId,
            role: 'assistant',
            content: output,
          });
        }
      } catch (_) {}
    }

    if (!profileId || (!isConversational && consolidationOptIn !== true)) return;

    try {
      const evalCtx = {
        profileId,
        taskPrompt,
        output: output || '',
        isSafetyRefusal: Boolean(isSafetyRefusal),
        isSuccess,
      };
      if (isConversational) {
        characterMemoryService.processTurn(evalCtx, writeScope);
      }
      if (!isTestEnvironment() && consolidationOptIn !== false) {
        void characterMemoryService.consolidateTurnAsync(evalCtx, { scopeId: writeScope }).catch(() => {});
      }
    } catch (err: any) {
      logger.debug(`[CharacterModule] Relational turn processing error: ${err.message}`);
    }
  });
}

// Auto-register on load
registerCharacterListeners();
