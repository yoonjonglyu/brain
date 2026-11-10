// src/modules/character/types.ts
// Domain contracts and types for modular Character & Persona subsystem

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
  level: number;        // 1(낯선 사이) -> 2(친근한 사이) -> 3(신뢰하는 파트너) -> 4(특별한 유대)
  title: string;        // e.g., "서먹한 사이", "친근한 단골", "신뢰하는 동반자", "둘도 없는 유대"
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

export interface TurnEvaluationResult {
  affinityDelta: number;
  mood: CharacterMood;
  memoryToAdd?: string;
  reason?: string;
}
