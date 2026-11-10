// src/modules/character/index.ts
// Unified export facade for the Character & Persona subsystem

export * from './types';
export * from './soft-landing';
export * from './character-memory';
export * from './active-evaluator';
export {
  isPersonaProfile,
  resolveHistoryLimit,
  calculateRelationshipTier,
  RelationshipTier,
} from '../../core/profile/profile-utils';

import { globalEventBus, TurnCompletedPayload } from '../../kernel';
import { characterMemoryService } from './character-memory';
import logger from '../../infra/log';

let isSubscribed = false;

export function registerCharacterListeners(): void {
  if (isSubscribed) return;
  isSubscribed = true;

  globalEventBus.on<TurnCompletedPayload>('turn:completed', (payload) => {
    if (!payload || payload.interrupted) return;
    const { profileId, taskPrompt, output, isSafetyRefusal, isSuccess, isConversational } = payload;
    if (!profileId || !isConversational) return;

    try {
      characterMemoryService.processTurn({
        profileId,
        taskPrompt,
        output: output || '',
        isSafetyRefusal: Boolean(isSafetyRefusal),
        isSuccess,
      });
    } catch (err: any) {
      logger.debug(`[CharacterModule] Relational turn processing error: ${err.message}`);
    }
  });
}

// Auto-register on load
registerCharacterListeners();

