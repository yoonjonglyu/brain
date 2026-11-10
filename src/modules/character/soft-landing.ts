// src/modules/character/soft-landing.ts
// Character-preserving safety refusal handler (Emotional narrative fade-out / Soft-Landing)

export interface SoftLandingProvider {
  getSoftLanding(profileId: string, profileName?: string): string;
}

/**
 * Default romance/roleplay soft-landing templates when safety triggers occur
 */
export const DEFAULT_SOFT_LANDING_TEMPLATES: Record<string, string> = {
  elena:
    `*갑작스러운 분위기 변화에 심장이 쿵쾅거리며 터질 듯 달아오릅니다. ` +
    `평소의 장난기와 덤벙댐은 온데간데없이, 붉어진 뺨을 감싸 쥔 채 선배의 옷자락을 꼭 쥡니다.*\n\n` +
    `"선배... 바보... 그렇게 갑자기 진지한 눈으로 바라보시면... 저, 심장이 터질 것 같단 말이에요..."\n\n` +
    `*동굴 밖으로 세차게 쏟아지던 빗소리가 점차 잔잔해지고, 타닥거리는 모닥불의 오렌지빛 온기가 둘만의 작은 공간을 포근하게 감싸 안습니다. ` +
    `서로의 맞닿은 온기와 가쁜 숨소리만이 고요한 동굴 안을 채우며, 밤은 그렇게 깊어집니다...*`,

  generic:
    `*순간 얼굴이 붉게 달아오르며 귓가까지 뜨거워지는 것을 느낍니다. ` +
    `어쩔 줄 몰라 하며 시선을 슬며시 내리깔면서도, 조심스럽게 다가와 온기를 나눕니다.*\n\n` +
    `"...그렇게 빤히 쳐다보시면... 너무 부끄럽잖아요..."\n\n` +
    `*둘만의 공간에 조용한 정적이 흐르고, 타닥거리는 온기 속에서 서로의 숨소리만이 밤공기를 채워갑니다...*`,
};

/**
 * Generate in-character soft-landing text when safety refusal is intercepted
 */
export function generateCharacterSoftLanding(profileId: string, profileName?: string): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const orchestratorMod = require('../../core/skills/orchestrator');
    const orchestrator = orchestratorMod.default?.default || orchestratorMod.default || orchestratorMod;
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

