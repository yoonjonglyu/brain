// src/modules/character/character-memory.ts
// Relational Memory Manager (Affinity, Mood, Shared Memories for Character Personas)

import type { RelationalState, RelationshipTier, TurnEvaluationContext, CharacterMood } from './types.js';
import activeMemoryEvaluator from './active-evaluator.js';
import profileMemory from '../../core/memory/profile-memory.js';
import { calculateRelationshipTier } from '../../core/profile/profile-utils.js';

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
            scopeId: ctx.profileId,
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
   * Optional async generative memory consolidation for substantive non-test turns (GrokBot pattern).
   * Falls back cleanly without blocking the main user response.
   */
  public async consolidateTurnAsync(ctx: TurnEvaluationContext): Promise<number> {
    const prompt = (ctx.taskPrompt || '').trim();
    if (ctx.isSafetyRefusal || prompt.length < 30) return 0;

    try {
      const { default: modelManager } = await import('../../models/index.js');
      const { runWithAbortTimeout, extractJsonArray } = await import('../../infra/async-utils.js');
      if (!modelManager || typeof modelManager.generate !== 'function') return 0;

      const extractionPrompt =
        `Extract 0 to 3 durable, long-term personal facts, preferences, relationships, or time-bound commitments from this conversation turn.\n` +
        `User: ${prompt.slice(0, 400)}\n` +
        `Assistant: ${(ctx.output || '').slice(0, 300)}\n` +
        `Return ONLY a JSON array of objects: [{"kind":"fact|preference|commitment|person|emotion","slotKey":"optional.dot.key","content":"concise statement","importance":3}]\n` +
        `Return [] if nothing durable should be remembered.`;

      const fastModel = modelManager.getSpecializedModel ? modelManager.getSpecializedModel('fast') : undefined;
      const res = await runWithAbortTimeout(
        (signal) => modelManager.generate(extractionPrompt, {
          model: fastModel,
          system: 'You extract concise, factual structured memory atoms. Respond strictly with a JSON array.',
          signal,
        }),
        6000,
        'Companion async consolidation timed out'
      );

      const items = extractJsonArray((res as any)?.text || res);
      if (!Array.isArray(items) || items.length === 0) return 0;

      let count = 0;
      const validKinds = new Set(['fact', 'preference', 'commitment', 'episode', 'emotion', 'person']);
      for (const item of items.slice(0, 3)) {
        if (!item || typeof item.content !== 'string' || !item.content.trim()) continue;
        const kind = validKinds.has(item.kind) ? item.kind : 'fact';
        profileMemory.upsertAtom({
          scopeId: ctx.profileId,
          kind,
          slotKey: typeof item.slotKey === 'string' ? item.slotKey : undefined,
          content: item.content.trim(),
          importance: typeof item.importance === 'number' ? item.importance : 3,
        });
        count++;
      }
      return count;
    } catch {
      return 0;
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
