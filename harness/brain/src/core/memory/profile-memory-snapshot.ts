// src/core/memory/profile-memory-snapshot.ts
// Zone B (Atomic Functional): Pure micro-header snapshot assembly,
// on-demand record relevance search, and lexical/RRF atom ranking.

import type { CrossChannelEventDto, ProfileContextSnapshot } from '../../protocol/renderers.js';
import { calculateRelationshipTier } from '../profile/profile-utils.js';
import { tokenizeMemoryQuery, scoreMemoryText } from './profile-memory-scoring.js';
import { computeRrfScore } from './vector-index.js';
import type { MemoryAtom, ProfileMemoryRecord } from './profile-memory-types.js';

export interface MicroHeaderSnapshotOptions {
  readScopes?: string[];
  enablePresence?: boolean;
  preloadedAtoms?: MemoryAtom[];
  crossChannelEvents?: CrossChannelEventDto[];
  crossChannelLines?: string[];
  touchRecall?: boolean;
  includeLocalTime?: boolean;
}

export function scoreLexicalAtomCandidate(
  atom: MemoryAtom,
  q: string,
  tokens: string[],
  ftsNorm: number,
  nowMs: number
): number | null {
  const tokenScore = q ? scoreMemoryText(`${atom.slotKey || ''} ${atom.content}`, q, tokens) : 0;
  const lexNorm = q ? Math.max(ftsNorm, Math.min(1, tokenScore / 7)) : 0;

  if (q && ftsNorm === 0 && tokenScore === 0) {
    return null;
  }

  const impNorm = atom.importance / 5;
  const updatedMs = Date.parse(atom.updatedAt) || nowMs;
  const ageDays = Math.max(0, (nowMs - updatedMs) / 86400000);
  const recencyNorm = Math.exp(-0.08 * ageDays);

  let dueBoost = 0;
  if (atom.kind === 'commitment' && atom.status === 'active' && atom.dueAt) {
    const dueMs = Date.parse(atom.dueAt);
    if (Number.isFinite(dueMs)) {
      const hoursUntil = (dueMs - nowMs) / 3600000;
      if (hoursUntil >= -24 && hoursUntil <= 48) {
        dueBoost = 0.35;
      }
    }
  }

  return q
    ? 0.55 * lexNorm + 0.25 * impNorm + 0.15 * recencyNorm + dueBoost
    : 0.45 * impNorm + 0.45 * recencyNorm + dueBoost;
}

export function fuseSemanticAndLexicalAtoms(
  lexicalHits: MemoryAtom[],
  vectorScored: Array<{ atom: MemoryAtom; sim: number }>,
  candidateMap: Map<string, MemoryAtom>,
  limit: number,
  nowMs: number = Date.now()
): MemoryAtom[] {
  const lexRankMap = new Map<string, number>();
  lexicalHits.forEach((a, idx) => lexRankMap.set(a.id, idx + 1));

  const vecRankMap = new Map<string, number>();
  vectorScored.forEach((v, idx) => vecRankMap.set(v.atom.id, idx + 1));

  const unionIds = new Set<string>([...lexRankMap.keys(), ...vecRankMap.keys()]);
  const fused: Array<{ atom: MemoryAtom; score: number }> = [];

  for (const id of unionIds) {
    const atom = candidateMap.get(id) || lexicalHits.find((h) => h.id === id);
    if (!atom) continue;
    const rrf = computeRrfScore([lexRankMap.get(id) || 0, vecRankMap.get(id) || 0], 60);
    const impBoost = (atom.importance / 5) * 0.008;
    const ageDays = Math.max(0, (nowMs - (Date.parse(atom.updatedAt) || nowMs)) / 86400000);
    const recencyBoost = Math.exp(-0.08 * ageDays) * 0.005;
    fused.push({ atom, score: rrf + impBoost + recencyBoost });
  }

  fused.sort((a, b) => (b.score - a.score) || b.atom.updatedAt.localeCompare(a.atom.updatedAt));
  return fused.slice(0, limit).map((f) => f.atom);
}

export function assembleMicroHeaderSnapshot(params: {
  profileId: string;
  record: ProfileMemoryRecord;
  maxChars: number;
  query: string;
  options: MicroHeaderSnapshotOptions;
  openCommitments: MemoryAtom[];
  matchedAtoms: MemoryAtom[];
  now?: Date;
}): ProfileContextSnapshot {
  const { profileId, record, maxChars, query, options, openCommitments, matchedAtoms } = params;
  const qLower = (query || '').toLowerCase().trim();
  const qTokens = tokenizeMemoryQuery(qLower);
  const expandedBudget = maxChars > 350;
  const presenceEnabled = Boolean(options.enablePresence) || maxChars >= 500;
  const emittedSlots = new Set<string>();
  const emittedContents = new Set<string>();

  const snapshot: ProfileContextSnapshot = {
    profileId,
    sharedMemories: [],
    userFacts: [],
    openCommitments: [],
    memoryAtoms: [],
  };

  if (presenceEnabled) {
    const now = params.now || new Date();
    const hour = now.getHours();
    const period =
      hour >= 5 && hour < 12
        ? 'morning'
        : hour >= 12 && hour < 17
          ? 'afternoon'
          : hour >= 17 && hour < 22
            ? 'evening'
            : 'late_night';
    const localTime =
      options.includeLocalTime !== false
        ? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
        : undefined;
    let elapsedSinceLast: string | undefined;
    if (record.relational?.lastInteraction) {
      const diffMs = Math.max(0, now.getTime() - Date.parse(record.relational.lastInteraction));
      if (Number.isFinite(diffMs)) {
        const mins = Math.floor(diffMs / 60000);
        const hours = Math.floor(mins / 60);
        const days = Math.floor(hours / 24);
        elapsedSinceLast =
          days > 0 ? `${days}d ${hours % 24}h` : hours > 0 ? `${hours}h ${mins % 60}m` : `${mins}m`;
      }
    }
    snapshot.temporal = {
      ...(localTime ? { localTime } : {}),
      period,
      ...(elapsedSinceLast ? { elapsedSinceLast } : {}),
    };
  }

  if (record.currentFocus) snapshot.currentFocus = record.currentFocus;
  if (record.recentBlocker) snapshot.recentBlocker = record.recentBlocker;
  if (record.lastCompletedTask && !record.currentFocus) snapshot.lastCompletedTask = record.lastCompletedTask;

  if (record.relational) {
    if (record.relational.affinity !== undefined) snapshot.affinity = record.relational.affinity;
    if (record.relational.mood) snapshot.mood = record.relational.mood;
    if (record.relational.tier && record.relational.tier.title) {
      const tierLevel = record.relational.tier.level || 1;
      const gateText =
        record.relational.tier.behaviorGate || calculateRelationshipTier(record.relational.affinity ?? 0).behaviorGate;
      snapshot.relationshipTier = {
        level: tierLevel,
        title: record.relational.tier.title,
        ...(presenceEnabled && gateText ? { behaviorGate: gateText } : {}),
      };
    }
    if (Array.isArray(record.relational.sharedMemories) && record.relational.sharedMemories.length > 0) {
      const memCap = expandedBudget ? 3 : 1;
      const rankedMemories = record.relational.sharedMemories
        .map((m, idx) => ({
          m,
          idx,
          score: qLower ? scoreMemoryText(m, qLower, qTokens) : 0,
        }))
        .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
        .slice(0, memCap);

      for (const item of rankedMemories) {
        snapshot.sharedMemories.push(item.m);
        emittedContents.add(item.m.toLowerCase());
      }
    }
  }

  const factEntries = Object.entries(record.userFacts || {});
  if (factEntries.length > 0) {
    const factCap = expandedBudget ? 3 : 1;
    const rankedFacts = factEntries
      .map(([k, v], idx) => {
        const text = `${k} ${String(v)}`;
        let score = qLower ? scoreMemoryText(text, qLower, qTokens) : 0;
        if (/^(?:user_?name|name|nickname)$/i.test(k)) score += 1.5;
        if (idx === factEntries.length - 1) score += 0.5;
        return { k, v, idx, score };
      })
      .sort((a, b) => (b.score - a.score) || (b.idx - a.idx))
      .slice(0, factCap);

    for (const f of rankedFacts) {
      snapshot.userFacts.push({ key: f.k, value: String(f.v) });
      emittedSlots.add(`user.${f.k}`);
      emittedContents.add(`${f.k}: ${String(f.v)}`.toLowerCase());
    }
  }

  const emittedAtomIds = new Set<string>();
  if (expandedBudget) {
    for (const cm of openCommitments.slice(0, 2)) {
      snapshot.openCommitments.push({ id: cm.id, ...(cm.dueAt ? { dueAt: cm.dueAt } : {}), content: cm.content });
      emittedAtomIds.add(cm.id);
      emittedContents.add(cm.content.toLowerCase());
    }

    if (Array.isArray(options.preloadedAtoms) && options.preloadedAtoms.length > 0) {
      let atomAdded = 0;
      const maxAtoms = 4;
      for (const atm of options.preloadedAtoms) {
        if (atomAdded >= maxAtoms) break;
        if (!atm || atm.status !== 'active') continue;
        if (emittedAtomIds.has(atm.id)) continue;
        if (atm.slotKey && emittedSlots.has(atm.slotKey)) continue;
        if (emittedContents.has(atm.content.toLowerCase())) continue;
        snapshot.memoryAtoms.push({ kind: atm.kind, ...(atm.slotKey ? { slotKey: atm.slotKey } : {}), content: atm.content });
        emittedAtomIds.add(atm.id);
        emittedContents.add(atm.content.toLowerCase());
        atomAdded++;
      }
    } else if (qLower && matchedAtoms.length > 0) {
      let atomAdded = 0;
      for (const atm of matchedAtoms) {
        if (atomAdded >= 3) break;
        if (emittedAtomIds.has(atm.id)) continue;
        if (atm.slotKey && emittedSlots.has(atm.slotKey)) continue;
        if (emittedContents.has(atm.content.toLowerCase())) continue;
        snapshot.memoryAtoms.push({ kind: atm.kind, ...(atm.slotKey ? { slotKey: atm.slotKey } : {}), content: atm.content });
        emittedContents.add(atm.content.toLowerCase());
        atomAdded++;
      }
    }
  } else if (Array.isArray(options.preloadedAtoms) && options.preloadedAtoms.length > 0) {
    let atomAdded = 0;
    for (const atm of options.preloadedAtoms) {
      if (atomAdded >= 2) break;
      if (!atm || atm.status !== 'active') continue;
      if (emittedContents.has(atm.content.toLowerCase())) continue;
      snapshot.memoryAtoms.push({ kind: atm.kind, ...(atm.slotKey ? { slotKey: atm.slotKey } : {}), content: atm.content });
      emittedContents.add(atm.content.toLowerCase());
      atomAdded++;
    }
  }

  if (expandedBudget && qLower) {
    const episodeCandidates = [
      ...record.episodes.map((e) => e.summary),
      ...(record.archivedRollups || []),
    ]
      .map((text, idx) => ({ text, idx, score: scoreMemoryText(text, qLower, qTokens) }))
      .filter((item) => item.score > 0 && !emittedContents.has(item.text.toLowerCase()))
      .sort((a, b) => (b.score - a.score) || (a.idx - b.idx));

    if (episodeCandidates.length > 0) {
      snapshot.recalledEpisode = episodeCandidates[0].text;
    }
  }

  if (Array.isArray(options.crossChannelEvents) && options.crossChannelEvents.length > 0) {
    snapshot.crossChannelEvents = options.crossChannelEvents;
  }
  if (Array.isArray(options.crossChannelLines) && options.crossChannelLines.length > 0) {
    snapshot.crossChannelLegacyLines = options.crossChannelLines;
  }
  return snapshot;
}

export function searchProfileRecordFields(record: ProfileMemoryRecord, query: string) {
  const q = (query || '').toLowerCase().trim();
  const tokens = tokenizeMemoryQuery(q);

  const matchedEpisodes = !q
    ? [...record.episodes]
    : record.episodes
        .map((e, idx) => ({ e, idx, score: scoreMemoryText(e.summary, q, tokens) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
        .map((item) => item.e);

  const rollups = record.archivedRollups || [];
  const matchedArchivedRollups = !q
    ? [...rollups]
    : rollups
        .map((r, idx) => ({ r, idx, score: scoreMemoryText(r, q, tokens) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
        .map((item) => item.r);

  const shared = record.relational?.sharedMemories || [];
  const matchedMemories = !q
    ? [...shared]
    : shared
        .map((m, idx) => ({ m, idx, score: scoreMemoryText(m, q, tokens) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
        .map((item) => item.m);

  const matchedFacts: Record<string, any> = {};
  for (const [k, v] of Object.entries(record.userFacts || {})) {
    if (!q || scoreMemoryText(`${k} ${String(v)}`, q, tokens) > 0) {
      matchedFacts[k] = v;
    }
  }

  return {
    matchedEpisodes,
    matchedArchivedRollups,
    matchedMemories,
    matchedFacts,
    archivedRollupsCount: rollups.length,
  };
}
