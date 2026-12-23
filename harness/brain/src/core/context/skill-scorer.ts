// src/core/context/skill-scorer.ts
// Specificity-weighted (IDF) + Entity-Continuity + Metadata-Driven Skill Selector
// Eliminates hardcoded per-skill routing rules in favor of declarative scoring.

import intentDict from '../intent/intent-dictionary.js';
import factLedger from './fact-ledger.js';
import type { Session, StandardSkill } from 'types';

export interface ScoreSkillsInput {
  text: string;
  candidateSkills: string[];
  skillSeeds: Record<string, string[]>;
  skillRegistryMap: Record<string, any>;
  session?: Partial<Session>;
  matchedSkill?: StandardSkill | null;
  maxActiveSkills?: number;
  relativeCutoff?: number;
}

export interface ScoredSkillResult {
  activeSkills: string[];
  scores: Array<{ skill: string; score: number }>;
}

/**
 * Checks whether a keyword appears as a standalone token or phrase boundary rather than noise inside an unrelated word.
 */
function hasWordBoundaryMatch(haystackLower: string, kwLower: string): boolean {
  if (!kwLower) return false;
  if (haystackLower === kwLower) return true;
  // ASCII words benefit from word boundaries; CJK/short stems fall back to substring presence
  if (/^[a-z0-9_.-]+$/i.test(kwLower)) {
    const escaped = kwLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9_])${escaped}(?:$|[^a-z0-9_])`, 'i').test(haystackLower);
  }
  return haystackLower.includes(kwLower);
}

/**
 * Compute Document Frequency (how many candidate skills share each keyword) for IDF weighting.
 */
function buildKeywordDocumentFrequency(
  candidateSkills: string[],
  skillSeeds: Record<string, string[]>,
  skillRegistryMap: Record<string, any>
): Map<string, number> {
  const df = new Map<string, number>();

  for (const skill of candidateSkills) {
    const seen = new Set<string>();
    const seeds = skillSeeds[skill] || [];
    for (const kw of seeds) {
      seen.add(kw.toLowerCase());
    }
    const manifest = skillRegistryMap[skill];
    if (manifest && Array.isArray(manifest.keywords)) {
      for (const kw of manifest.keywords) {
        if (typeof kw === 'string') seen.add(kw.toLowerCase());
      }
    }
    for (const term of seen) {
      df.set(term, (df.get(term) || 0) + 1);
    }
  }
  return df;
}

export class SkillScorer {
  scoreAndSelect(input: ScoreSkillsInput): ScoredSkillResult {
    const {
      text,
      candidateSkills,
      skillSeeds,
      skillRegistryMap,
      session,
      matchedSkill,
      maxActiveSkills = 3,
      relativeCutoff = 0.45,
    } = input;

    const cleanText = (text || '').trim();
    const workingMemory = session?.context?.layer?.working_memory;
    const rawMemItems: string[] = Array.isArray(workingMemory)
      ? workingMemory.map((m) => String(m || ''))
      : workingMemory?.item
        ? (Array.isArray(workingMemory.item) ? workingMemory.item : [workingMemory.item]).map((m) => String(m || ''))
        : [];
    // Filter out historical tool-call trace lines (`[Step N] ns.fn(...)`) so prior tool names do not hijack fresh turns
    const memStr = rawMemItems
      .filter((line) => !/^\[Step\s+\d+\]\s+[a-z0-9_-]+\.[a-z0-9_-]+/i.test(line.trim()))
      .join(' ');
    const searchTarget = `${cleanText} ${memStr}`.trim().toLowerCase();

    const df = buildKeywordDocumentFrequency(candidateSkills, skillSeeds, skillRegistryMap);
    const scoreMap = new Map<string, number>();
    const addScore = (skill: string, delta: number) => {
      if (!candidateSkills.includes(skill) || delta <= 0) return;
      scoreMap.set(skill, (scoreMap.get(skill) || 0) + delta);
    };

    // 1. Direct IntentDictionary lookup on current query + working memory
    if (searchTarget) {
      try {
        const dictMatch = intentDict.lookupMultiple('skill', searchTarget);
        for (const targetSkill of dictMatch.targetKeys) {
          addScore(targetSkill, 2.0);
        }
      } catch (_) {}
    }

    // 2. Per-skill lexical specificity (IDF), skill name match, and declarative manifest intentPatterns
    for (const skill of candidateSkills) {
      const lowerSkill = skill.toLowerCase();
      if (hasWordBoundaryMatch(searchTarget, lowerSkill)) {
        addScore(skill, 3.5);
      }

      const manifest = skillRegistryMap[skill];
      if (manifest && Array.isArray(manifest.intentPatterns)) {
        for (const rawPattern of manifest.intentPatterns) {
          try {
            if (new RegExp(rawPattern, 'i').test(searchTarget)) {
              addScore(skill, 2.5);
              break;
            }
          } catch (_) {}
        }
      }

      const terms = new Set<string>([
        ...(skillSeeds[skill] || []),
        ...((manifest && Array.isArray(manifest.keywords) ? manifest.keywords : []) as string[]),
      ]);

      for (const rawKw of terms) {
        const kw = String(rawKw || '').trim().toLowerCase();
        if (!kw) continue;
        if (hasWordBoundaryMatch(searchTarget, kw)) {
          const docFreq = df.get(kw) || 1;
          const lengthFactor = kw.length <= 1 ? 0.5 : 1.0;
          const weight = (2.0 / Math.sqrt(docFreq)) * lengthFactor;
          addScore(skill, weight);
        }
      }
    }

    // 3. Entity Continuity from Deterministic FactLedger (dampened when current query already strongly matches a tool)
    let directTopScore = 0;
    for (const s of scoreMap.values()) {
      if (s > directTopScore) directTopScore = s;
    }
    const continuityScale = directTopScore >= 2.0 ? 0.4 : 1.0;
    const activeNamespaces = factLedger.getActiveNamespaces(session, 6);
    for (const { namespace, weight } of activeNamespaces) {
      addScore(namespace, weight * continuityScale);
    }

    // 4. Required tools declared by matched SKILL.md
    if (matchedSkill?.tools && Array.isArray(matchedSkill.tools)) {
      for (const reqTool of matchedSkill.tools) {
        addScore(reqTool, 3.0);
      }
    }

    const ranked = Array.from(scoreMap.entries())
      .map(([skill, score]) => ({ skill, score }))
      .sort((a, b) => b.score - a.score);

    if (ranked.length === 0) {
      return { activeSkills: [], scores: [] };
    }

    const topScore = ranked[0].score;
    const minThreshold = Math.max(1.0, topScore * relativeCutoff);
    const chosen: string[] = [];

    for (const item of ranked) {
      if (chosen.length >= maxActiveSkills) break;
      if (chosen.length === 0 || item.score >= minThreshold) {
        chosen.push(item.skill);
      }
    }

    // 5. Declarative relatedSkills coupling from top skill manifest (only if room within budget)
    const primaryManifest = skillRegistryMap[chosen[0]];
    if (primaryManifest && Array.isArray(primaryManifest.relatedSkills)) {
      for (const rel of primaryManifest.relatedSkills) {
        if (chosen.length >= maxActiveSkills) break;
        if (candidateSkills.includes(rel) && !chosen.includes(rel)) {
          chosen.push(rel);
        }
      }
    }

    return { activeSkills: chosen, scores: ranked };
  }
}

export const skillScorer = new SkillScorer();
export default skillScorer;
