// src/modules/character/index.ts
// Unified export facade for the Character & Persona subsystem

export * from './types.js';
export * from './soft-landing.js';
export * from './character-memory.js';
export * from './active-evaluator.js';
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
import { isTestEnvironment } from '../../infra/paths.js';
import logger from '../../infra/log/index.js';

let isSubscribed = false;

export function registerCharacterListeners(): void {
  if (isSubscribed) return;
  isSubscribed = true;

  globalEventBus.on<TurnCompletedPayload>('turn:completed', (payload) => {
    if (!payload || payload.interrupted) return;
    const { profileId, taskPrompt, output, isSafetyRefusal, isSuccess, isConversational, session } = payload;
    const consolidationOptIn = session?.profile?.memoryPolicy?.enableConsolidation;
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
        characterMemoryService.processTurn(evalCtx);
      }
      if (!isTestEnvironment() && consolidationOptIn !== false) {
        void characterMemoryService.consolidateTurnAsync(evalCtx).catch(() => {});
      }
    } catch (err: any) {
      logger.debug(`[CharacterModule] Relational turn processing error: ${err.message}`);
    }
  });
}

// Auto-register on load
registerCharacterListeners();
