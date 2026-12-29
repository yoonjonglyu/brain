// src/core/methodology/classifier.ts
// Zone B (Atomic Functional): Dynamic Key-Value Task Archetype Classifier.
// Zero hardcoded keyword/regex tables — all signal matching flows through IntentDictionary KV data
// (seeded from core/seeds/intent-seeds.ts and extensible at runtime via learn/user entries).

import intentDictionary, { type IntentDictionary } from '../intent/intent-dictionary.js';
import semanticMatcher, { type SemanticMatcher } from '../intent/semantic-matcher.js';
import { hasOwn } from '../../kernel/safe-identifiers.js';
import { loadMethodologyRules } from './rules-loader.js';
import type { MethodologyRules, TaskArchetype } from './types.js';

export const METHODOLOGY_ARCHETYPE_CATEGORY = 'methodology_archetype';
export const METHODOLOGY_VERIFICATION_CATEGORY = 'methodology_verification';

export interface ClassifyArchetypeInput {
  text: string;
  tier?: number;
  isPersona?: boolean;
  isConversational?: boolean;
  templateId?: string;
}

export interface ClassifyArchetypeOptions {
  dictionary?: IntentDictionary;
  matcher?: SemanticMatcher;
  rules?: MethodologyRules;
}

function isValidArchetype(value: unknown, rules: MethodologyRules): value is TaskArchetype {
  return typeof value === 'string' && hasOwn(rules.archetypes, value);
}

/**
 * 0ms deterministic Key-Value task archetype classifier backed by IntentDictionary.
 */
export function classifyTaskArchetype(
  input: ClassifyArchetypeInput,
  options: ClassifyArchetypeOptions = {}
): TaskArchetype {
  const rules = options.rules || loadMethodologyRules();
  const tier = typeof input.tier === 'number' ? input.tier : 1;

  if (input.isPersona || input.isConversational || tier === 0) {
    return 'direct';
  }

  const tpl = typeof input.templateId === 'string' ? input.templateId.trim() : '';
  if (tpl && hasOwn(rules.templateArchetypeMap, tpl)) {
    return rules.templateArchetypeMap[tpl];
  }

  const text = String(input.text || '').trim();
  if (!text) {
    return tier > 0 ? 'investigate' : 'direct';
  }

  const dictionary = options.dictionary || intentDictionary;
  const multi = dictionary.lookupMultiple(METHODOLOGY_ARCHETYPE_CATEGORY, text);

  if (multi.matched && multi.matches.length > 0) {
    const ranked = multi.matches
      .filter((m) => isValidArchetype(m.targetKey, rules))
      .sort((a, b) => {
        const priA = rules.archetypes[a.targetKey as TaskArchetype].priority;
        const priB = rules.archetypes[b.targetKey as TaskArchetype].priority;
        if (priB !== priA) return priB - priA;
        if (b.confidence !== a.confidence) return b.confidence - a.confidence;
        return b.keyword.length - a.keyword.length;
      });
    if (ranked.length > 0) {
      return ranked[0].targetKey as TaskArchetype;
    }
  }

  // L0 zero-tool fast path via dynamic KV conversational lookup when no skill/tool intent is present
  if (
    dictionary.lookup('conversational', text).matched &&
    !dictionary.lookupMultiple('skill', text).matched
  ) {
    return 'direct';
  }

  return tier > 0 ? 'investigate' : 'direct';
}

/**
 * Async variant: uses 0ms KV dictionary fast-path first, and on miss optionally learns a new
 * (methodology_archetype, targetKey, keyword) KV pair via SemanticMatcher.
 */
export async function classifyTaskArchetypeAsync(
  input: ClassifyArchetypeInput,
  options: ClassifyArchetypeOptions = {}
): Promise<TaskArchetype> {
  const rules = options.rules || loadMethodologyRules();
  const tier = typeof input.tier === 'number' ? input.tier : 1;

  if (input.isPersona || input.isConversational || tier === 0) {
    return 'direct';
  }

  const tpl = typeof input.templateId === 'string' ? input.templateId.trim() : '';
  if (tpl && hasOwn(rules.templateArchetypeMap, tpl)) {
    return rules.templateArchetypeMap[tpl];
  }

  const text = String(input.text || '').trim();
  if (!text) {
    return 'investigate';
  }

  const dictionary = options.dictionary || intentDictionary;
  const syncMulti = dictionary.lookupMultiple(METHODOLOGY_ARCHETYPE_CATEGORY, text);
  if (syncMulti.matched) {
    return classifyTaskArchetype(input, { ...options, dictionary, rules });
  }

  const matcher = options.matcher || semanticMatcher;
  if (matcher && typeof matcher.match === 'function') {
    const learned = await matcher.match(METHODOLOGY_ARCHETYPE_CATEGORY, text, () => 'investigate');
    if (learned.targetKey && isValidArchetype(learned.targetKey, rules)) {
      return learned.targetKey;
    }
  }

  return 'investigate';
}

/**
 * Dynamically register or extend a Key-Value methodology signal in IntentDictionary.
 */
export function learnMethodologySignal(
  category: typeof METHODOLOGY_ARCHETYPE_CATEGORY | typeof METHODOLOGY_VERIFICATION_CATEGORY | string,
  targetKey: string,
  keyword: string,
  source: 'user' | 'learned' = 'user',
  dictionary: IntentDictionary = intentDictionary,
  confidence: number = source === 'user' ? 1.0 : 0.9
) {
  return dictionary.learnOrUpdate(category, targetKey, keyword, confidence, source);
}
