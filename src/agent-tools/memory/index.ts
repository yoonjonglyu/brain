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
 * 에이전트 본체의 1인칭 내면 일기/자서전적 에피소드(생각, 감상, 형성된 철학/특성)를 기록합니다.
 * 프로파일(역할)과 물리적/논리적으로 분리된 에이전트의 단일 연속적 자아 연대기입니다.
 */
export async function recordChronicleAsync(
  outerEvent: string,
  innerVoice: string,
  options?: {
    roleUsed?: string;
    traitGainedOrStrengthened?: string;
    philosophicalStance?: string;
    relationalMeaning?: string;
    significance?: 'milestone' | 'reflective' | 'anecdote';
    tags?: string[];
  }
): Promise<any> {
  // 하위 호환성: 첫 번째 인자로 profileId가 전달된 경우 자동 보정
  let actualEvent = outerEvent;
  let actualVoice = innerVoice;
  let roleUsed = options?.roleUsed;

  if (typeof options === 'undefined' && typeof innerVoice === 'string' && typeof (arguments[2]) === 'string') {
    // legacy signature: (profileId, outerEvent, innerVoice, options)
    roleUsed = arguments[0];
    actualEvent = arguments[1];
    actualVoice = arguments[2];
  }

  if (!actualEvent || !actualVoice) {
    throw new Error('outerEvent and innerVoice are required to record an autobiographical chronicle.');
  }

  const record = agentChronicle.recordEntry({
    outerEvent: actualEvent,
    innerVoice: actualVoice,
    roleUsed,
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
    record,
    message: `Recorded autobiographical reflection into Agent Chronicle.`,
  };
}

/**
 * 에이전트 자서전 연대기에서 과거 내면 회고, 형성된 철학 및 사용자와의 서사적 마일스톤을 회상합니다.
 */
export async function recallChronicleAsync(
  queryOrProfile?: string,
  queryOrOptions?: string | { significance?: 'milestone' | 'reflective' | 'anecdote'; roleUsed?: string; limit?: number },
  significance?: 'milestone' | 'reflective' | 'anecdote',
  limit: number = 5
): Promise<any> {
  let query = '';
  let roleUsed: string | undefined;
  let sig = significance;
  let lim = limit;

  // 인자 다형성 지원 (신규: query, options / 레거시: profileId, query, significance, limit)
  if (typeof queryOrOptions === 'object' && queryOrOptions !== null) {
    query = queryOrProfile || '';
    roleUsed = queryOrOptions.roleUsed;
    sig = queryOrOptions.significance;
    lim = queryOrOptions.limit || 5;
  } else if (typeof queryOrOptions === 'string') {
    // legacy: (profileId, query, significance, limit)
    roleUsed = queryOrProfile;
    query = queryOrOptions;
  } else {
    query = queryOrProfile || '';
  }

  const episodes = agentChronicle.recallChronicle(query, {
    significance: sig,
    roleUsed,
    limit: lim,
  });
  const chronicle = agentChronicle.getChronicle();

  return {
    success: true,
    agentId: chronicle.agentId,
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
