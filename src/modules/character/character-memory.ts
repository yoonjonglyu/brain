// src/modules/character/character-memory.ts
// Relational Memory Manager (Affinity, Mood, Shared Memories for Character Personas)

import type { RelationalState, RelationshipTier, TurnEvaluationContext, CharacterMood } from './types';
import activeMemoryEvaluator from './active-evaluator';
import profileMemory from '../../core/memory/profile-memory';

export class CharacterMemoryService {
  private static instance: CharacterMemoryService | null = null;

  public static getInstance(): CharacterMemoryService {
    if (!CharacterMemoryService.instance) {
      CharacterMemoryService.instance = new CharacterMemoryService();
    }
    return CharacterMemoryService.instance;
  }

  /**
   * Calculates relationship tier based on affinity score (0 ~ 100)
   */
  public calculateTier(affinity: number): RelationshipTier {
    if (affinity >= 80) {
      return { level: 4, title: '둘도 없는 유대' };
    }
    if (affinity >= 50) {
      return { level: 3, title: '신뢰하는 동반자' };
    }
    if (affinity >= 25) {
      return { level: 2, title: '친근한 사이' };
    }
    return { level: 1, title: '서먹한 사이' };
  }

  /**
   * Retrieves relational state for a character persona
   */
  public getRelationalState(profileId: string): RelationalState {
    const record = profileMemory.load(profileId);
    if (record.relational) {
      const affinity = typeof record.relational.affinity === 'number' ? record.relational.affinity : 0;
      if (!record.relational.tier) {
        record.relational.tier = this.calculateTier(affinity);
      }
      return record.relational;
    }

    const defaultState: RelationalState = {
      affinity: 0,
      mood: 'neutral',
      tier: this.calculateTier(0),
      sharedMemories: [],
    };
    record.relational = defaultState;
    profileMemory.save(profileId, record);
    return defaultState;
  }

  /**
   * Processes a completed conversation turn through the Active Memory pipeline
   * Distills fleeting noise, infers emotional state, and updates relational memory.
   */
  public processTurn(ctx: TurnEvaluationContext): RelationalState {
    const record = profileMemory.load(ctx.profileId);
    const relational: RelationalState = record.relational || {
      affinity: 0,
      mood: 'neutral',
      sharedMemories: [],
    };

    const evalResult = activeMemoryEvaluator.evaluateTurn(ctx);

    // 1. Update Affinity
    const currentAffinity = typeof relational.affinity === 'number' ? relational.affinity : 0;
    relational.affinity = Math.max(0, Math.min(100, currentAffinity + evalResult.affinityDelta));
    relational.tier = this.calculateTier(relational.affinity);

    // 2. Update Mood
    relational.mood = evalResult.mood;
    relational.lastInteraction = new Date().toISOString();

    // 3. Add Distilled Memory if meaningful
    if (evalResult.memoryToAdd) {
      if (!Array.isArray(relational.sharedMemories)) {
        relational.sharedMemories = [];
      }
      if (!relational.sharedMemories.includes(evalResult.memoryToAdd)) {
        relational.sharedMemories.unshift(evalResult.memoryToAdd);
        if (relational.sharedMemories.length > 20) {
          relational.sharedMemories.pop();
        }
      }
    }

    record.relational = relational;
    profileMemory.save(ctx.profileId, record);
    return relational;
  }

  /**
   * Updates affinity and mood with explicit delta values (for API/tools backward compatibility)
   */
  public updateRelationalState(
    profileId: string,
    update: { affinityDelta?: number; mood?: CharacterMood; addMemory?: string; memory?: string }
  ): RelationalState {
    const record = profileMemory.load(profileId);
    const relational: RelationalState = record.relational || {
      affinity: 0,
      mood: 'neutral',
      sharedMemories: [],
    };

    if (typeof update.affinityDelta === 'number') {
      const currentAffinity = typeof relational.affinity === 'number' ? relational.affinity : 0;
      relational.affinity = Math.max(0, Math.min(100, currentAffinity + update.affinityDelta));
      relational.tier = this.calculateTier(relational.affinity);
    }
    if (update.mood) {
      relational.mood = update.mood;
    }
    const memToAdd = update.addMemory || update.memory;
    if (memToAdd) {
      if (!Array.isArray(relational.sharedMemories)) {
        relational.sharedMemories = [];
      }
      if (!relational.sharedMemories.includes(memToAdd)) {
        relational.sharedMemories.unshift(memToAdd);
        if (relational.sharedMemories.length > 20) {
          relational.sharedMemories.pop();
        }
      }
    }

    record.relational = relational;
    profileMemory.save(profileId, record);
    return relational;
  }
}

export const characterMemoryService = CharacterMemoryService.getInstance();
export default characterMemoryService;
