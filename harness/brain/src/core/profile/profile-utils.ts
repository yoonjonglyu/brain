// src/core/profile/profile-utils.ts
// Profile categorization and context window resolution utilities

export interface RelationshipTier {
  level: number;
  title: string;
  behaviorGate?: string;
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
 * Calculates relationship tier and behavioral guidance gate based on affinity score (0 ~ 100)
 */
export function calculateRelationshipTier(affinity: number): RelationshipTier {
  if (affinity >= 80) {
    return {
      level: 4,
      title: 'Unbreakable Bond',
      behaviorGate: 'Deep mutual trust; express sincere warmth, recall shared inside jokes naturally, and remain devoted.',
    };
  }
  if (affinity >= 50) {
    return {
      level: 3,
      title: 'Trusted Companion',
      behaviorGate: 'Warm familiarity; actively reference shared memories and offer thoughtful personal support.',
    };
  }
  if (affinity >= 25) {
    return {
      level: 2,
      title: 'Friendly Acquaintance',
      behaviorGate: 'Easygoing, approachable warmth; build rapport steadily through attentive dialogue.',
    };
  }
  return {
    level: 1,
    title: 'Distant Acquaintance',
    behaviorGate: 'Polite, natural first impression; learn user preferences organically without forced intimacy.',
  };
}
