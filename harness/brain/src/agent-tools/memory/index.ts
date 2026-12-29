// agent-tools/memory/index.ts
// Autonomous Long-Term & Profile Memory Tool for Brain Agent

import fs from 'fs';
import path from 'path';
import longTermMemory from '../../core/memory/long-term-memory.js';
import profileMemory, { type MemoryAtomKind } from '../../core/memory/profile-memory.js';
import orchestrator from '../../core/skills/orchestrator.js';
import { agentChronicle } from '../../modules/chronicle/index.js';
import stateManager from '../../infra/state/index.js';
import intentDictionary from '../../core/intent/intent-dictionary.js';
import { isForbiddenDynamicKey } from '../../kernel/safe-identifiers.js';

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
    const profileRes = profileMemory.search(profileId, query);
    if (query && query.trim()) {
      try {
        const semAtoms = await profileMemory.queryAtomsSemanticAsync(profileId, query, {
          limit: 8,
          touchRecall: false,
        });
        if (semAtoms.length > 0) {
          profileRes.matchedAtoms = semAtoms;
        }
      } catch (_) {}
    }
    result.profileMemories = profileRes;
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

const VALID_ATOM_KINDS = new Set<MemoryAtomKind>(['fact', 'preference', 'commitment', 'episode', 'emotion', 'person']);

/**
 * Upserts a structured MemoryAtom (fact, preference, commitment, etc.) with optional slotKey contradiction chaining.
 */
export async function upsertAtomAsync(
  content: string,
  kind: MemoryAtomKind = 'fact',
  slotKey?: string,
  dueAt?: string,
  importance: number = 3,
  profileId: string = 'developer'
): Promise<any> {
  if (!content || !content.trim()) {
    throw new Error('Content text is required for upsertAtomAsync.');
  }
  const cleanContent = content.trim();
  const resolvedKind: MemoryAtomKind = VALID_ATOM_KINDS.has(kind) ? kind : 'fact';
  const rawImportance = Number(importance);
  const clampedImportance = Number.isFinite(rawImportance)
    ? Math.max(1, Math.min(5, Math.round(rawImportance)))
    : 3;
  const atom = profileMemory.upsertAtom({
    scopeId: (profileId || 'developer').trim() || 'developer',
    kind: resolvedKind,
    slotKey: typeof slotKey === 'string' && slotKey.trim() ? slotKey.trim() : undefined,
    content: cleanContent,
    dueAt: typeof dueAt === 'string' && dueAt.trim() ? dueAt.trim() : undefined,
    importance: clampedImportance,
  });

  return {
    success: true,
    scopeId: atom.scopeId,
    atom,
    message: `Stored MemoryAtom [${atom.id}] (${atom.kind}) in scope '${atom.scopeId}'.`,
  };
}

/**
 * Resolves, supersedes, reactivates, or deletes a structured MemoryAtom by ID.
 */
export async function resolveAtomAsync(
  atomId: string,
  status: 'resolved' | 'superseded' | 'active' | 'delete' = 'resolved'
): Promise<any> {
  if (!atomId || !atomId.trim()) {
    throw new Error('atomId is required for resolveAtomAsync.');
  }
  const cleanId = atomId.trim();
  if (status === 'delete') {
    const deleted = profileMemory.deleteAtom(cleanId);
    return {
      success: deleted,
      atomId: cleanId,
      deleted,
      message: deleted ? `Deleted MemoryAtom [${cleanId}].` : `MemoryAtom [${cleanId}] not found.`,
    };
  }
  const resolvedStatus = status === 'superseded' || status === 'active' ? status : 'resolved';
  const atom = profileMemory.resolveAtom(cleanId, resolvedStatus);
  if (!atom) {
    return {
      success: false,
      atomId: cleanId,
      error: `MemoryAtom [${cleanId}] not found.`,
    };
  }
  return {
    success: true,
    atomId: cleanId,
    atom,
    message: `Updated MemoryAtom [${cleanId}] status to '${atom.status}'.`,
  };
}

/**
 * Updates runtime memoryPolicy (proactive check-ins, async consolidation, presence mode, readScopes) for a profile.
 */
export async function configurePolicyAsync(
  profileId: string = 'developer',
  options: Record<string, any> = {}
): Promise<any> {
  const targetId = (profileId || 'developer').trim() || 'developer';
  const opts = options && typeof options === 'object' ? options : {};
  const patch: Record<string, any> = {};

  if (typeof opts.enableProactive === 'boolean') patch.enableProactive = opts.enableProactive;
  if (typeof opts.enableConsolidation === 'boolean') patch.enableConsolidation = opts.enableConsolidation;
  if (typeof opts.enablePresence === 'boolean') patch.enablePresence = opts.enablePresence;
  if (typeof opts.writeScope === 'string' && opts.writeScope.trim()) patch.writeScope = opts.writeScope.trim();
  if (Array.isArray(opts.readScopes)) {
    patch.readScopes = opts.readScopes.map((s: any) => String(s || '').trim()).filter(Boolean);
  } else if (typeof opts.readScopes === 'string') {
    patch.readScopes = opts.readScopes.split(',').map((s: string) => s.trim()).filter(Boolean);
  }

  const proInput = opts.proactive && typeof opts.proactive === 'object' ? { ...opts.proactive } : {};
  if (opts.quietHours && typeof opts.quietHours === 'object') proInput.quietHours = opts.quietHours;
  if (typeof opts.minCooldownHours === 'number') proInput.minCooldownHours = opts.minCooldownHours;
  if (typeof opts.maxDailyPings === 'number') proInput.maxDailyPings = opts.maxDailyPings;
  if (typeof opts.deliverTarget === 'string' && opts.deliverTarget.trim()) proInput.deliverTarget = opts.deliverTarget.trim();
  if (Object.keys(proInput).length > 0) {
    patch.proactive = proInput;
  }

  const updated = orchestrator.updateMemoryPolicy(targetId, patch);
  return {
    success: true,
    profileId: updated.profileId,
    memoryPolicy: updated.memoryPolicy,
    message: `Updated memoryPolicy for profile '${updated.profileId}'.`,
  };
}

/**
 * Ingests a URL, file path, or raw text excerpt into structured MemoryAtoms and DomainLibrary lessons.
 */
export async function ingestKnowledgeAsync(
  source: string,
  profileId: string = 'developer',
  domain?: string
): Promise<any> {
  if (!source || !source.trim()) {
    throw new Error('source (URL, filePath, or text) is required for ingestKnowledgeAsync.');
  }
  const cleanSource = source.trim();
  const targetScope = (profileId || 'developer').trim() || 'developer';
  const { default: inboxIngestor } = await import('../../modules/knowledge/inbox-ingestor.js');

  let res;
  const isSingleLine = !cleanSource.includes('\n') && cleanSource.length < 260;
  const isUrl = /^https?:\/\//i.test(cleanSource);
  const existsAsFile = isSingleLine && fs.existsSync(path.resolve(cleanSource)) && fs.statSync(path.resolve(cleanSource)).isFile();
  const looksLikeFilePath =
    isSingleLine &&
    !isUrl &&
    (existsAsFile ||
      /^(?:[a-zA-Z]:[\\/]|\.\.?[\\/]|\/)/.test(cleanSource) ||
      (!/\s/.test(cleanSource) && /\.(?:md|txt|json|ts|js|py|log|csv|ya?ml)$/i.test(cleanSource)));

  if (isUrl) {
    res = await inboxIngestor.ingestUrlAsync(cleanSource, { scopeId: targetScope, domain });
  } else if (looksLikeFilePath) {
    res = await inboxIngestor.ingestFileAsync(cleanSource, { scopeId: targetScope, domain });
  } else {
    res = await inboxIngestor.ingestTextContent('agent-excerpt', cleanSource, { scopeId: targetScope, domain });
  }

  return {
    success: res.success,
    scopeId: res.scopeId,
    domain: res.domain,
    atomsAdded: res.atoms.length,
    atoms: res.atoms,
    lessonRecorded: res.lessonRecorded,
    ...(res.error ? { error: res.error } : {}),
  };
}

/**
 * Dynamically teaches or updates a Key-Value signal in IntentDictionary (semantic_dictionary.db).
 */
export async function learnSignalAsync(
  category: string,
  targetKey: string,
  keyword: string
): Promise<any> {
  const cleanCat = String(category || '').trim();
  const cleanTarget = String(targetKey || '').trim();
  const cleanKw = String(keyword || '').trim();
  if (!cleanCat || !cleanTarget || !cleanKw) {
    throw new Error('category, targetKey, and keyword are required for learnSignalAsync.');
  }
  if (isForbiddenDynamicKey(cleanCat) || isForbiddenDynamicKey(cleanTarget)) {
    throw new Error('Forbidden dynamic key in category or targetKey.');
  }
  const res = intentDictionary.learnOrUpdate(cleanCat, cleanTarget, cleanKw, 1.0, 'user');
  return {
    success: true,
    ...res,
    source: 'user',
    message: `Registered KV signal [${cleanCat}:${cleanTarget}] <- "${cleanKw}".`,
  };
}

/**
 * Inspects registered dynamic Key-Value categories or entries inside IntentDictionary (semantic_dictionary.db).
 */
export async function listSignalsAsync(category?: string): Promise<any> {
  const cleanCat = String(category || '').trim();
  if (cleanCat) {
    if (isForbiddenDynamicKey(cleanCat)) {
      throw new Error('Forbidden dynamic key in category.');
    }
    const stats = intentDictionary.getCategoryStats(cleanCat);
    return {
      success: true,
      ...stats,
    };
  }
  const categories = intentDictionary.listCategories().map((cat) => {
    const s = intentDictionary.getCategoryStats(cat);
    return {
      category: s.category,
      totalEntries: s.totalEntries,
      keys: s.keys,
      bySource: s.bySource,
    };
  });
  return {
    success: true,
    categoryCount: categories.length,
    categories,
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
  upsertAtomAsync,
  resolveAtomAsync,
  configurePolicyAsync,
  ingestKnowledgeAsync,
  learnSignalAsync,
  listSignalsAsync,
};

(memoryTool as any).memoryTool = memoryTool;

export default memoryTool;
