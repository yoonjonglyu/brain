// src/core/profile/profile-utils.ts
// Profile categorization and context window resolution utilities

export interface RelationshipTier {
  level: number;
  title: string;
}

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

/**
 * Calculates relationship tier based on affinity score (0 ~ 100)
 */
export function calculateRelationshipTier(affinity: number): RelationshipTier {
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

