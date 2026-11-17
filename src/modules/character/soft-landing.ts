// src/modules/character/soft-landing.ts
// Character-preserving safety refusal handler (Emotional narrative fade-out / Soft-Landing)

import orchestrator from '../../core/skills/orchestrator.js';

export interface SoftLandingProvider {
  getSoftLanding(profileId: string, profileName?: string): string;
}

/**
 * Default romance/roleplay soft-landing templates when safety triggers occur
 */
export const DEFAULT_SOFT_LANDING_TEMPLATES: Record<string, string> = {
  elena:
    `*At the sudden shift in atmosphere, her heart pounds furiously as warmth rushes to her face. ` +
    `Her usual playfulness and clumsiness vanish completely as she cups her flushed cheeks and tightly grips the hem of your coat.*\n\n` +
    `"Senior... you dummy... if you look at me with such serious eyes all of a sudden... my heart feels like it's going to burst..."\n\n` +
    `*Outside the cave, the heavy rain gradually softens into a gentle patter, while the orange glow of the crackling campfire wraps warmly around the small space shared by just the two of you. ` +
    `Only shared warmth and quickened breaths fill the quiet cave as the night deepens...*`,

  generic:
    `*A sudden flush rises to their cheeks, warming all the way to the tips of their ears. ` +
    `Lowering their gaze shyly for a moment, they still step closer to gently share their warmth.*\n\n` +
    `"...If you stare at me like that... it's way too embarrassing..."\n\n` +
    `*A quiet stillness settles over the space between the two of you, and in the gentle crackling warmth, only each other's soft breaths fill the night air...*`,
};

/**
 * Generate in-character soft-landing text when safety refusal is intercepted
 */
export function generateCharacterSoftLanding(profileId: string, profileName?: string): string {
  try {
    const profile = orchestrator.getProfile ? orchestrator.getProfile(profileId) : null;
    if (profile?.character?.softLanding) {
      return profile.character.softLanding;
    }
    if (profile?.softLanding) {
      return profile.softLanding;
    }
  } catch (_) {}

  if (profileId && profileId.includes('elena')) {
    return DEFAULT_SOFT_LANDING_TEMPLATES.elena;
  }

  return DEFAULT_SOFT_LANDING_TEMPLATES.generic;
}
