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

const DYNAMIC_WRAPPER_TOKENS = new Set([
  'mcp', 'tool', 'tools', 'plugin', 'plugins', 'bridge', 'world', 'server',
  'service', 'helper', 'helpers', 'util', 'utils', 'client', 'manager',
  'module', 'agent', 'skill', 'skills', 'async', 'v1', 'v2',
]);

const DYNAMIC_STOPWORDS = new Set([
  'get', 'set', 'list', 'read', 'write', 'run', 'exec', 'check', 'status',
  'start', 'stop', 'create', 'delete', 'update', 'fetch', 'query', 'search',
  'find', 'show', 'open', 'close', 'send', 'load', 'save', 'add', 'remove',
  'call', 'async', 'with', 'from', 'that', 'this', 'into', 'onto', 'over',
  'under', 'about', 'using', 'used', 'user', 'users', 'return', 'returns',
  'result', 'results', 'current', 'default', 'optional', 'required', 'value',
  'values', 'string', 'number', 'boolean', 'object', 'array', 'json', 'text',
  'name', 'names', 'path', 'paths', 'file', 'files', 'line', 'lines', 'item',
  'items', 'info', 'data', 'mode', 'type', 'tool', 'tools', 'server',
  'connected', 'prompt', 'prompts', 'resource', 'resources', 'local',
  'remote', 'active', 'available', 'given', 'specified', 'target', 'output',
  'input', 'format', 'content', 'message', 'hello', 'please', 'help',
  'what', 'when', 'where', 'which', 'have', 'will', 'should', 'could',
  'would', 'also', 'only', 'more', 'most', 'some', 'each', 'both', 'very',
  'just', 'than', 'then', 'them', 'they', 'their', 'there', 'here', 'your',
  'make', 'take', 'give', 'work', 'time', 'like', 'need', 'want', 'know',
  'good', 'well', 'best',
]);

function isDynamicSkillManifest(skillName: string, manifest: any, skillSeeds?: Record<string, string[]>): boolean {
  if (
    manifest?.source === 'plugin' ||
    manifest?.source === 'mcp' ||
    manifest?.category === 'plugin' ||
    manifest?.category === 'mcp' ||
    manifest?.isDynamic === true
  ) {
    return true;
  }
  return Boolean(skillSeeds && !Object.prototype.hasOwnProperty.call(skillSeeds, skillName));
}

function splitIdentifierTokens(raw: string): string[] {
  return String(raw || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-\s/.,:;()\[\]{}"'`]+/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Extract lightweight routing tokens for dynamic plugin/MCP tool modules that do not declare explicit keywords.
 */
export function extractDynamicToolTokens(
  skillName: string,
  manifest: any
): { primaryTokens: string[]; secondaryTokens: string[] } {
  const primarySet = new Set<string>();
  for (const tok of splitIdentifierTokens(skillName)) {
    if (DYNAMIC_WRAPPER_TOKENS.has(tok)) continue;
    if (/^[a-z0-9]+$/.test(tok) ? tok.length >= 2 : tok.length >= 2) {
      primarySet.add(tok);
    }
  }

  const secondarySet = new Set<string>();
  const textParts: string[] = [];
  if (manifest?.description) textParts.push(String(manifest.description));
  if (Array.isArray(manifest?.functions)) {
    for (const fn of manifest.functions) {
      if (fn?.name) textParts.push(String(fn.name));
      if (fn?.description) textParts.push(String(fn.description));
    }
  }

  for (const part of textParts) {
    for (const tok of splitIdentifierTokens(part)) {
      if (primarySet.has(tok) || DYNAMIC_WRAPPER_TOKENS.has(tok) || DYNAMIC_STOPWORDS.has(tok)) continue;
      const isAscii = /^[a-z0-9]+$/.test(tok);
      if (isAscii ? tok.length >= 4 : tok.length >= 2) {
        secondarySet.add(tok);
      }
    }
  }

  return {
    primaryTokens: Array.from(primarySet),
    secondaryTokens: Array.from(secondarySet),
  };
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
    if (isDynamicSkillManifest(skill, manifest, skillSeeds)) {
      const { primaryTokens } = extractDynamicToolTokens(skill, manifest);
      for (const tok of primaryTokens) {
        seen.add(tok);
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

      if (isDynamicSkillManifest(skill, manifest, skillSeeds)) {
        const { primaryTokens, secondaryTokens } = extractDynamicToolTokens(skill, manifest);
        for (const tok of primaryTokens) {
          if (hasWordBoundaryMatch(searchTarget, tok)) {
            const docFreq = df.get(tok) || 1;
            addScore(skill, 2.2 / Math.sqrt(docFreq));
          }
        }
        let secondaryScore = 0;
        for (const tok of secondaryTokens) {
          if (hasWordBoundaryMatch(searchTarget, tok)) {
            const docFreq = df.get(tok) || 1;
            secondaryScore += 0.75 / Math.sqrt(docFreq);
            if (secondaryScore >= 1.8) {
              secondaryScore = 1.8;
              break;
            }
          }
        }
        if (secondaryScore > 0) {
          addScore(skill, secondaryScore);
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
