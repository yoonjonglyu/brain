// src/modules/character/index.ts
// Unified export facade for the Character & Persona subsystem

export * from './types';
export * from './soft-landing';
export * from './character-memory';
export * from './active-evaluator';

/**
 * Checks whether the given profile or profileId corresponds to a character persona.
 */
export function isPersonaProfile(profile?: any, profileId?: string): boolean {
  if (!profile && !profileId) return false;
  const id = profile?.profileId || profile?.id || profileId;
  const role = profile?.role;
  return Boolean(
    id === 'character' ||
    role === 'character' ||
    (typeof id === 'string' && id.startsWith('character-')) ||
    profile?.character
  );
}

/**
 * Resolves context history window limit for a session/profile (character default: 8, standard: 4).
 */
export function resolveHistoryLimit(profile?: any, fallbackLimit: number = 4): number {
  if (typeof profile?.historyLimit === 'number') {
    return profile.historyLimit;
  }
  return isPersonaProfile(profile) ? 8 : fallbackLimit;
}

