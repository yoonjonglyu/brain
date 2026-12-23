// src/modules/character/types.ts
// Domain contracts and types for modular Character & Persona subsystem

import type { MemoryAtomKind } from '../../core/memory/profile-memory.js';

export type CharacterMood =
  | 'neutral'
  | 'pleasant'
  | 'shy'
  | 'concerned'
  | 'comforting'
  | 'playful'
  | 'thoughtful'
  | 'touched'
  | 'romantic'
  | string;

export interface RelationshipTier {
  level: number;        // 1(Strangers) -> 2(Friendly) -> 3(Trusted Partner) -> 4(Special Bond)
  title: string;        // e.g., "Distant Acquaintance", "Friendly Regular", "Trusted Companion", "Irreplaceable Bond"
  behaviorGate?: string;
}

export interface RelationalState {
  affinity?: number;    // 0 ~ 100
  mood?: CharacterMood;
  tier?: RelationshipTier;
  sharedMemories?: string[];
  lastInteraction?: string;
  [key: string]: any;
}

export interface CharacterDefinition {
  greeting?: string;
  scenario?: string;
  examples?: string[];
  softLanding?: string;
  relationalDefaults?: Partial<RelationalState>;
}

export interface CharacterPersonaProfile {
  profileId: string;
  name: string;
  category: 'persona';
  isConversational: boolean;
  historyLimit?: number;
  instruction: string;
  context?: string;
  character: CharacterDefinition;
}

export interface TurnEvaluationContext {
  profileId: string;
  taskPrompt: string;
  output: string;
  isSafetyRefusal?: boolean;
  isSuccess?: boolean;
}

export interface AtomCandidate {
  kind: MemoryAtomKind;
  slotKey?: string;
  content: string;
  importance?: number;
  emotionTag?: string;
  dueAt?: string;
}

export interface TurnEvaluationResult {
  affinityDelta: number;
  mood: CharacterMood;
  memoryToAdd?: string;
  factsToAdd?: Record<string, string>;
  atomsToAdd?: AtomCandidate[];
  reason?: string;
}
