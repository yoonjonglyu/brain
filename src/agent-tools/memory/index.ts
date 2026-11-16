// agent-tools/memory/index.ts
// Autonomous Long-Term & Profile Memory Tool for Brain Agent

import longTermMemory from '../../core/memory/long-term-memory.js';
import profileMemory from '../../core/memory/profile-memory.js';
import { agentChronicle } from '../../modules/chronicle/index.js';
import stateManager from '../../infra/state/index.js';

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
 * 프로젝트 장기 기억, 프로파일 에피소딕 기억, 및 도메인 실증 교훈을 통합/선별 검색(Pull)합니다.
 */
export async function recallAsync(
  query: string = '',
  scope: 'all' | 'project' | 'profile' | 'domain' = 'all',
  profileId: string = 'developer'
): Promise<any> {
  const result: any = { success: true, query, scope };

  if (scope === 'all' || scope === 'project') {
    result.projectMemories = longTermMemory.search(query);
  }

  if (scope === 'all' || scope === 'profile') {
    result.profileMemories = profileMemory.search(profileId, query);
  }

  if ((scope === 'all' || scope === 'domain') && query && query.trim()) {
    try {
      const { default: domainLib } = await import('../../core/memory/domain-library.js');
      const cleanQ = query.trim();
      let detected = (domainLib.cache && domainLib.cache.has(cleanQ)) ? cleanQ : domainLib.detectDomain(cleanQ);
      if (detected === 'general' && cleanQ !== 'general') {
        detected = cleanQ;
      }
      if (detected && (scope === 'domain' || detected !== 'general')) {
        const guidance = domainLib.getDomainGuidance(detected, 5);
        if (guidance.length > 0) {
          result.domainGuidance = {
            domain: detected,
            lessons: guidance,
          };
        }
      }
    } catch (_) {}
  }

  if (scope === 'all' && query && query.trim()) {
    result.sessionHistoryMatches = stateManager.searchSessions(query, 5);
  }

  return result;
}

/**
 * 도메인 실증 교훈 및 도구 가이드라인을 온디맨드로 조회(Pull)합니다.
 */
export async function recallDomainGuidanceAsync(
  query: string,
  limit: number = 5
): Promise<any> {
  if (!query || !query.trim()) {
    return { success: false, error: 'Query or domain name is required.' };
  }
  const cleanQuery = query.trim();
  const { default: domainLib } = await import('../../core/memory/domain-library.js');
  let detected = (domainLib.cache && domainLib.cache.has(cleanQuery)) ? cleanQuery : domainLib.detectDomain(cleanQuery);
  if (detected === 'general' && cleanQuery && cleanQuery !== 'general') {
    detected = cleanQuery;
  }
  const guidance = domainLib.getDomainGuidance(detected, limit);
  return {
    success: true,
    domain: detected,
    query: cleanQuery,
    guidance,
    total: guidance.length,
    message: guidance.length > 0
      ? `Retrieved ${guidance.length} lessons for domain [${detected}].`
      : `No accumulated lessons yet for domain [${detected}].`,
  };
}

/**
 * 과거 모든 대화 세션(CLI, 텔레그램, 백그라운드 태스크)의 히스토리에서 키워드로 대화 맥락을 검색합니다 (Hermes session_search).
 */
export async function searchHistoryAsync(
  query: string,
  limit: number = 10
): Promise<any> {
  if (!query || !query.trim()) {
    return { success: false, error: 'Search query is required.' };
  }
  const matches = stateManager.searchSessions(query.trim(), limit);
  return {
    success: true,
    query: query.trim(),
    total: matches.length,
    matches,
  };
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
 * 에이전트 자서전 연대기에 사건과 결과를 사실적으로 기록합니다.
 * 프로파일(역할)과 물리적/논리적으로 분리된 에이전트 본체의 단일 연속적 여정 기록입니다.
 */
export async function recordChronicleAsync(
  eventOrOuter: string,
  outcomeOrInner?: string,
  options?: {
    roleUsed?: string;
    significance?: 'milestone' | 'general';
    tags?: string[];
  }
): Promise<any> {
  // 하위 호환성: (profileId, outerEvent, innerVoice) 형태로 전달된 경우 보정
  let actualEvent = eventOrOuter;
  let actualOutcome = outcomeOrInner;
  let roleUsed = options?.roleUsed;

  if (typeof options === 'undefined' && typeof outcomeOrInner === 'string' && typeof (arguments[2]) === 'string') {
    roleUsed = arguments[0];
    actualEvent = arguments[1];
    actualOutcome = arguments[2];
  }

  if (!actualEvent) {
    throw new Error('event is required to record into Agent Chronicle.');
  }

  const record = agentChronicle.recordEntry({
    event: actualEvent,
    outcome: actualOutcome,
    roleUsed,
    significance: options?.significance || 'general',
    tags: options?.tags,
  });

  return {
    success: true,
    record,
    message: `Recorded milestone into Agent Chronicle.`,
  };
}

const CHRONICLE_SIGNIFICANCE_VALUES = new Set(['milestone', 'general', 'reflective', 'anecdote']);

/**
 * 에이전트 자서전 연대기에서 과거 사건 및 결과 기록을 회상합니다.
 * 표준 스키마 순서 (query?, significance?, limit?) 및 레거시 (profileId, query, significance, limit) 모두 지원합니다.
 */
export async function recallChronicleAsync(
  queryOrProfile?: string,
  significanceOrOptions?:
    | string
    | { significance?: 'milestone' | 'general'; roleUsed?: string; limit?: number },
  limitOrSignificance: number | string = 5,
  legacyLimit?: number
): Promise<any> {
  let query = '';
  let roleUsed: string | undefined;
  let sig: 'milestone' | 'general' | undefined;
  let lim = typeof limitOrSignificance === 'number' ? limitOrSignificance : 5;

  if (typeof significanceOrOptions === 'object' && significanceOrOptions !== null) {
    query = queryOrProfile || '';
    roleUsed = significanceOrOptions.roleUsed;
    sig = significanceOrOptions.significance;
    lim = typeof significanceOrOptions.limit === 'number' ? significanceOrOptions.limit : 5;
  } else if (typeof significanceOrOptions === 'string' && !CHRONICLE_SIGNIFICANCE_VALUES.has(significanceOrOptions)) {
    // 레거시 4인자 호출: (profileId, query, significance?, limit?)
    roleUsed = queryOrProfile;
    query = significanceOrOptions;
    if (typeof limitOrSignificance === 'string') {
      sig = limitOrSignificance as any;
    }
    if (typeof legacyLimit === 'number') {
      lim = legacyLimit;
    }
  } else {
    // 표준 스키마 순서: (query?, significance?, limit?)
    query = queryOrProfile || '';
    if (typeof significanceOrOptions === 'string') {
      sig = significanceOrOptions as any;
    }
    if (typeof limitOrSignificance === 'number') {
      lim = limitOrSignificance;
    }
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
    episodes,
  };
}

const memoryTool = {
  rememberAsync,
  recallAsync,
  recallDomainGuidanceAsync,
  searchHistoryAsync,
  updateFocusAsync,
  updateRelationalAsync,
  forgetAsync,
  listAsync,
  recordChronicleAsync,
  recallChronicleAsync,
};

(memoryTool as any).memoryTool = memoryTool;

export default memoryTool;
