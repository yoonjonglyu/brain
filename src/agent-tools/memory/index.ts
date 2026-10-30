// agent-tools/memory/index.ts
// Autonomous Long-Term & Profile Memory Tool for Brain Agent

import longTermMemory from '../../core/memory/long-term-memory';
import profileMemory from '../../core/memory/profile-memory';
import { agentChronicle } from '../../core/memory/agent-chronicle';

/**
 * 사용자 선호도나 프로젝트 규칙(.brain/memories.md) 또는 프로파일 작업/에피소드 기억을 저장합니다.
 */
export async function rememberAsync(
  entry: string,
  sectionOrScope: string = 'User Preferences & Guidelines',
  profileId?: string
): Promise<any> {
  if (!entry || !entry.trim()) {
    throw new Error('Entry text is required to remember.');
  }
  const cleanEntry = entry.trim();

  // 프로파일 스코프 저장
  if (profileId || sectionOrScope === 'profile') {
    const targetProfile = profileId || 'developer';
    const episode = profileMemory.recordEpisode(targetProfile, cleanEntry);
    return {
      success: true,
      scope: 'profile',
      profileId: targetProfile,
      episode,
      message: `Stored into profile '${targetProfile}' episodic memory.`,
    };
  }

  // 프로젝트 레벨 장기 기억 저장
  const success = longTermMemory.appendEntry(sectionOrScope, cleanEntry);
  return {
    success,
    scope: 'project',
    entry: cleanEntry,
    section: sectionOrScope,
    message: `Stored into persistent memory under [${sectionOrScope}].`,
  };
}

/**
 * 프로젝트 장기 기억 및 프로파일 에피소딕 기억을 통합/선별 검색(Pull)합니다.
 */
export async function recallAsync(
  query: string = '',
  scope: 'all' | 'project' | 'profile' = 'all',
  profileId: string = 'developer'
): Promise<any> {
  const result: any = { success: true, query, scope };

  if (scope === 'all' || scope === 'project') {
    result.projectMemories = longTermMemory.search(query);
  }

  if (scope === 'all' || scope === 'profile') {
    result.profileMemories = profileMemory.search(profileId, query);
  }

  return result;
}

/**
 * 프로파일의 현재 진행 포커스 및 블로커를 갱신합니다.
 */
export async function updateFocusAsync(
  profileId: string = 'developer',
  currentFocus: string,
  recentBlocker?: string
): Promise<any> {
  profileMemory.updateFocus(profileId, currentFocus, recentBlocker);
  return {
    success: true,
    profileId,
    currentFocus,
    recentBlocker: recentBlocker || '',
    message: `Updated focus for profile '${profileId}'.`,
  };
}

/**
 * 캐릭터 교감 상태(호감도, 기분, 사용자와 나눈 추억)를 갱신합니다.
 */
export async function updateRelationalAsync(
  profileId: string,
  delta: { affinityDelta?: number; mood?: string; memory?: string; fact?: { key: string; value: any } }
): Promise<any> {
  profileMemory.updateRelational(profileId, delta);
  const updated = profileMemory.load(profileId);
  return {
    success: true,
    profileId,
    relational: updated.relational,
    userFacts: updated.userFacts,
    message: `Updated relational memory for character profile '${profileId}'.`,
  };
}

/**
 * 특정 키워드와 일치하는 장기 기억 항목을 영구 삭제합니다.
 */
export async function forgetAsync(keyword: string): Promise<any> {
  if (!keyword || !keyword.trim()) {
    throw new Error('Keyword is required to forget.');
  }
  const result = longTermMemory.forget(keyword.trim());
  return {
    success: result.removed > 0,
    removedCount: result.removed,
    removedEntries: result.removedEntries,
    message: result.removed > 0
      ? `Successfully forgot ${result.removed} memory entries matching '${keyword}'.`
      : `No memory entries found matching '${keyword}'.`,
  };
}

/**
 * 영구 장기 기억의 모든 섹션 및 항목을 조회합니다.
 */
export async function listAsync(): Promise<any> {
  const sections = longTermMemory.getSections();
  return {
    success: true,
    sections,
  };
}

/**
 * 에이전트의 1인칭 내면 일기/자서전적 에피소드(생각, 감상, 형성된 철학/특성)를 기록합니다.
 */
export async function recordChronicleAsync(
  profileId: string = 'developer',
  outerEvent: string,
  innerVoice: string,
  options?: {
    traitGainedOrStrengthened?: string;
    philosophicalStance?: string;
    relationalMeaning?: string;
    significance?: 'milestone' | 'reflective' | 'anecdote';
    tags?: string[];
  }
): Promise<any> {
  if (!outerEvent || !innerVoice) {
    throw new Error('outerEvent and innerVoice are required to record an autobiographical chronicle.');
  }

  const record = agentChronicle.recordEntry(profileId, {
    outerEvent,
    innerVoice,
    identityEvolution: {
      traitGainedOrStrengthened: options?.traitGainedOrStrengthened,
      philosophicalStance: options?.philosophicalStance,
      relationalMeaning: options?.relationalMeaning,
    },
    narrativeSignificance: options?.significance || 'reflective',
    tags: options?.tags,
  });

  return {
    success: true,
    profileId,
    record,
    message: `Recorded autobiographical reflection for agent '${profileId}'.`,
  };
}

/**
 * 에이전트의 과거 내면 회고, 형성된 철학 및 사용자와의 서사적 마일스톤을 회상합니다.
 */
export async function recallChronicleAsync(
  profileId: string = 'developer',
  query: string = '',
  significance?: 'milestone' | 'reflective' | 'anecdote',
  limit: number = 5
): Promise<any> {
  const episodes = agentChronicle.recallChronicle(profileId, query, {
    significance,
    limit,
  });
  const chronicle = agentChronicle.getChronicle(profileId);

  return {
    success: true,
    profileId,
    identitySummary: chronicle.identitySummary,
    corePhilosophies: chronicle.corePhilosophies,
    strengthenedTraits: chronicle.strengthenedTraits,
    episodes,
  };
}

const memoryTool = {
  rememberAsync,
  recallAsync,
  updateFocusAsync,
  updateRelationalAsync,
  forgetAsync,
  listAsync,
  recordChronicleAsync,
  recallChronicleAsync,
};

export default memoryTool;
module.exports = memoryTool;
