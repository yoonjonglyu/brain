// src/modules/character/character-memory.ts
// Relational Memory Manager (Affinity, Mood, Shared Memories for Character Personas)

import type { RelationalState } from './types';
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
   * Retrieves relational state for a character persona
   */
  public getRelationalState(profileId: string): RelationalState {
    const record = profileMemory.load(profileId);
    if (record.relational) {
      return record.relational;
    }
    const defaultState: RelationalState = {
      affinity: 0,
      mood: 'neutral',
      sharedMemories: [],
    };
    record.relational = defaultState;
    profileMemory.save(profileId, record);
    return defaultState;
  }

  /**
   * Updates affinity and mood with delta values
   */
  public updateRelationalState(
    profileId: string,
    update: { affinityDelta?: number; mood?: string; addMemory?: string }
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
    }
    if (update.mood) {
      relational.mood = update.mood;
    }
    if (update.addMemory) {
      if (!Array.isArray(relational.sharedMemories)) {
        relational.sharedMemories = [];
      }
      if (!relational.sharedMemories.includes(update.addMemory)) {
        relational.sharedMemories.push(update.addMemory);
        if (relational.sharedMemories.length > 20) {
          relational.sharedMemories.shift();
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
