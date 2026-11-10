// src/modules/character/index.ts
// Public Entrypoint for Modular Character & Persona Subsystem

export * from './types';
export * from './soft-landing';
export * from './character-memory';

import characterMemoryService from './character-memory';
import { generateCharacterSoftLanding } from './soft-landing';

export default {
  memory: characterMemoryService,
  generateSoftLanding: generateCharacterSoftLanding,
};
