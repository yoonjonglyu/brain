// src/modules/character/soft-landing.ts
// Character-preserving safety refusal handler (Emotional narrative fade-out / Soft-Landing)

import orchestrator from '../../core/skills/orchestrator.js';
import { DEFAULT_SOFT_LANDING_TEMPLATES } from '../../core/seeds/index.js';
import { registerSoftLandingProvider } from '../../guards/output-interceptor.js';

export { DEFAULT_SOFT_LANDING_TEMPLATES };

export interface SoftLandingProvider {
  getSoftLanding(profileId: string, profileName?: string): string;
}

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

registerSoftLandingProvider(generateCharacterSoftLanding);
