// src/modules/character/types.ts
// Domain contracts and types for modular Character & Persona subsystem

export interface RelationalState {
  affinity?: number; // 0 ~ 100
  mood?: string;     // e.g., 'pleasant', 'shy', 'excited', 'thoughtful', 'neutral'
  sharedMemories?: string[];
}

export interface CharacterDefinition {
  greeting?: string;
  scenario?: string;
  examples?: string[];
  softLanding?: string;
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
