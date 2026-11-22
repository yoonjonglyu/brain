// src/modules/character/character-memory.ts
// Relational Memory Manager (Affinity, Mood, Shared Memories for Character Personas)

import type { RelationalState, RelationshipTier, TurnEvaluationContext, CharacterMood } from './types.js';
import activeMemoryEvaluator from './active-evaluator.js';
import profileMemory from '../../core/memory/profile-memory.js';
import { calculateRelationshipTier } from '../../core/profile/profile-utils.js';
import { runCognitiveExtractionAsync, type CognitiveExtractorOptions } from './cognitive-extractor.js';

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
    return calculateRelationshipTier(affinity);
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
  public processTurn(ctx: TurnEvaluationContext, writeScope?: string): RelationalState {
    const record = profileMemory.load(ctx.profileId);
    const targetScope = (writeScope || ctx.profileId).trim();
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

    // 4. Persist extracted durable user facts (name, birthday, likes, dislikes)
    if (evalResult.factsToAdd && Object.keys(evalResult.factsToAdd).length > 0) {
      if (!record.userFacts) record.userFacts = {};
      for (const [k, v] of Object.entries(evalResult.factsToAdd)) {
        if (v && v.trim()) {
          record.userFacts[k] = v.trim();
        }
      }
    }

    record.relational = relational;
    profileMemory.save(ctx.profileId, record);

    // 5. Persist structured MemoryAtoms (commitments, emotions, slot-versioned facts/preferences)
    if (Array.isArray(evalResult.atomsToAdd) && evalResult.atomsToAdd.length > 0) {
      for (const atm of evalResult.atomsToAdd) {
        try {
          profileMemory.upsertAtom({
            scopeId: targetScope,
            kind: atm.kind,
            slotKey: atm.slotKey,
            content: atm.content,
            importance: atm.importance,
            emotionTag: atm.emotionTag,
            dueAt: atm.dueAt,
          });
        } catch (_) {}
      }
    }

    return relational;
  }

  /**
   * Optional async generative memory consolidation for substantive non-test turns (Phase A Extractor v2).
   * Resolves natural-language deadlines to ISO dates, auto-resolves completed commitments, and indexes vectors.
   */
  public async consolidateTurnAsync(
    ctx: TurnEvaluationContext,
    opts: CognitiveExtractorOptions = {}
  ): Promise<number> {
    const res = await runCognitiveExtractionAsync(ctx, opts);
    return res.atomsUpserted + res.commitmentsResolved.length;
  }

  /**
   * Resets consecutive unanswered proactive ping backoff counter when the user sends a message.
   */
  public resetUnansweredProactiveCount(profileId: string): void {
    const record = profileMemory.load(profileId);
    if (record.relational && Number(record.relational.unansweredProactiveCount || 0) > 0) {
      record.relational.unansweredProactiveCount = 0;
      profileMemory.save(profileId, record);
    }
  }

  /**
   * Updates affinity and mood with explicit delta values (delegates to profileMemory.updateRelational)
   */
  public updateRelationalState(
    profileId: string,
    update: { affinityDelta?: number; mood?: CharacterMood; addMemory?: string; memory?: string }
  ): RelationalState {
    profileMemory.updateRelational(profileId, {
      affinityDelta: update.affinityDelta,
      mood: update.mood,
      memory: update.addMemory || update.memory,
    });
    return this.getRelationalState(profileId);
  }
}

export const characterMemoryService = CharacterMemoryService.getInstance();
export default characterMemoryService;
