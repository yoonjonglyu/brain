// agent-tools/memory/index.ts
// Autonomous Long-Term & Profile Memory Tool for Brain Agent

import longTermMemory from '../../core/memory/long-term-memory.js';
import profileMemory from '../../core/memory/profile-memory.js';
import { agentChronicle } from '../../modules/chronicle/index.js';
import stateManager from '../../infra/state/index.js';

/**
 * Stores user preferences, project rules (.brain/memories.md), or profile work/episodic memories.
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
  const rawSection = (sectionOrScope || '').trim();
  const lowerSection = rawSection.toLowerCase();
  const isDefaultSection = !rawSection || rawSection === 'User Preferences & Guidelines';
  const isProjectAlias = lowerSection === 'project' || lowerSection === 'global' || lowerSection === 'ltm';

  // Save to profile scope only when explicitly targeting 'profile' OR when profileId is provided with no custom project section
  if (lowerSection === 'profile' || (Boolean(profileId) && isDefaultSection)) {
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

  // Save to project-level long-term memory
  const resolvedSection = (isDefaultSection || isProjectAlias)
    ? 'User Preferences & Guidelines'
    : rawSection;
  const success = longTermMemory.appendEntry(resolvedSection, cleanEntry);
  return {
    success,
    scope: 'project',
    entry: cleanEntry,
    section: resolvedSection,
    message: `Stored into persistent memory under [${resolvedSection}].`,
  };
}

/**
 * Searches and pulls across project long-term memory, profile episodic memory, and domain empirical lessons.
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
 * Retrieves domain empirical lessons and tool guidelines on demand.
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
 * Searches conversation context by keyword across all past conversation sessions (CLI, Telegram, background tasks) (Hermes session_search).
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
 * Updates the profile's current active focus and blocker.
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
 * Updates character relational state (affinity, mood, shared memories with the user).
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
 * Permanently deletes long-term memory entries matching a specific keyword.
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
 * Lists all sections and entries in persistent long-term memory.
 */
export async function listAsync(): Promise<any> {
  const sections = longTermMemory.getSections();
  return {
    success: true,
    sections,
  };
}

/**
 * Factually records events and outcomes in the agent's autobiographical chronicle.
 * A single continuous journey log of the agent entity, physically and logically separated from profiles (roles).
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
  // Backward compatibility: handle legacy (profileId, outerEvent, innerVoice) signature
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
 * Recalls past events and outcome records from the agent's autobiographical chronicle.
 * Supports both standard schema order (query?, significance?, limit?) and legacy (profileId, query, significance, limit).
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
    // Legacy 4-argument call: (profileId, query, significance?, limit?)
    roleUsed = queryOrProfile;
    query = significanceOrOptions;
    if (typeof limitOrSignificance === 'string') {
      sig = limitOrSignificance as any;
    }
    if (typeof legacyLimit === 'number') {
      lim = legacyLimit;
    }
  } else {
    // Standard schema order: (query?, significance?, limit?)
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
