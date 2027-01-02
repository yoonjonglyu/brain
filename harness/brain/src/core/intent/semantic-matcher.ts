// src/core/intent/semantic-matcher.ts
// Semantic Key-Value Matcher Engine with Deterministic Fast-Path & Autonomous LLM Learning

import intentDictionary, { IntentDictionary } from './intent-dictionary.js';
import logger from '../../infra/log/index.js';
import config from '../../infra/config/index.js';
import { runWithAbortTimeout, extractJsonObject } from '../../infra/async-utils.js';
import type {
  DictionaryCategory,
  MatchResult,
  MultiMatchResult,
} from './types.js';

export class SemanticMatcher {
  private dictionary: IntentDictionary;

  constructor(dictionary: IntentDictionary = intentDictionary) {
    this.dictionary = dictionary;
  }

  /**
   * Single intent/domain matching:
   * 1. 0ms dictionary lookup -> return immediately on hit
   * 2. On miss, ask LLM to classify -> update if variant of existing key, or register if new
   * 3. On failure/timeout, execute fallbackFn()
   */
  async match(
    category: DictionaryCategory | string,
    text: string,
    fallbackFn?: () => string | null
  ): Promise<MatchResult> {
    if (!text || typeof text !== 'string') {
      const fb = fallbackFn ? fallbackFn() : null;
      return { matched: Boolean(fb), targetKey: fb, matchedKeyword: null, confidence: 1.0, source: 'fallback' };
    }

    // 1. Tier 1: 0ms deterministic dictionary lookup
    const dictResult = this.dictionary.lookup(category, text);
    if (dictResult.matched) {
      return dictResult;
    }

    // 2. Tier 2: LLM semantic classification & key-value self-learning
    const canUseLlm =
      process.env.NODE_ENV !== 'test' || process.env.BRAIN_FORCE_SEMANTIC_LLM === 'true';

    if (canUseLlm) {
      try {
        const llmResult = await this._classifyWithLlm(category, text);
        if (llmResult && llmResult.targetKey) {
          const keyword = llmResult.keyword || text.slice(0, 30).trim();
          const learnRes = this.dictionary.learnOrUpdate(
            category,
            llmResult.targetKey,
            keyword,
            llmResult.confidence || 0.9,
            'learned'
          );

          return {
            matched: true,
            targetKey: llmResult.targetKey,
            matchedKeyword: keyword,
            source: 'llm',
            confidence: llmResult.confidence || 0.9,
            isVariant: learnRes.isVariant,
            isNewKey: learnRes.isNewKey,
          };
        }
      } catch (err: any) {
        logger.debug(`[SemanticMatcher] LLM matching notice for [${category}]: ${err.message}`);
      }
    }

    // 3. Tier 3: Safe fallback
    const fallbackTarget = fallbackFn ? fallbackFn() : null;
    return {
      matched: Boolean(fallbackTarget),
      targetKey: fallbackTarget,
      matchedKeyword: null,
      source: 'fallback',
      confidence: 0.5,
    };
  }

  /**
   * Multi-skill/tool matching:
   * 1. 0ms dictionary multi-lookup
   * 2. On miss, query LLM for required skills and learn keywords
   */
  async matchMultiple(
    category: DictionaryCategory | string,
    text: string,
    candidateKeys: string[],
    fallbackFn?: () => string[]
  ): Promise<string[]> {
    if (!text || typeof text !== 'string') {
      return fallbackFn ? fallbackFn() : [];
    }

    // 1. Tier 1: 0ms dictionary multi-lookup
    const dictResult = this.dictionary.lookupMultiple(category, text);
    const matched = dictResult.targetKeys.filter((k) => candidateKeys.includes(k));

    if (matched.length > 0) {
      return matched;
    }

    // 2. Tier 2: Intent-based multi-skill matching via LLM
    const canUseLlm =
      process.env.NODE_ENV !== 'test' || process.env.BRAIN_FORCE_SEMANTIC_LLM === 'true';

    if (canUseLlm) {
      try {
        const llmRes = await this._classifySkillsWithLlm(text, candidateKeys);
        if (llmRes && Array.isArray(llmRes.selectedSkills) && llmRes.selectedSkills.length > 0) {
          for (const skill of llmRes.selectedSkills) {
            if (candidateKeys.includes(skill)) {
              const kw = llmRes.triggerKeywords?.[skill] || text.slice(0, 30).trim();
              this.dictionary.learnOrUpdate(category, skill, kw, 0.9, 'learned');
            }
          }
          return llmRes.selectedSkills.filter((s) => candidateKeys.includes(s));
        }
      } catch (err: any) {
        logger.debug(`[SemanticMatcher] LLM multi-skill match notice: ${err.message}`);
      }
    }

    // 3. Tier 3: Safe fallback
    return fallbackFn ? fallbackFn() : [];
  }

  private async _callLlmJson<T>(systemPrompt: string, userPrompt: string): Promise<T | null> {
    let modelMgr: any = null;
    try {
      const mod = await import('../../models/index.js');
      modelMgr = mod.default || mod;
    } catch {
      return null;
    }

    if (!modelMgr || typeof modelMgr.generate !== 'function') {
      return null;
    }

    const fastModel = modelMgr.getSpecializedModel ? modelMgr.getSpecializedModel('fast') : undefined;
    const isLocalFast = Boolean(
      fastModel && (modelMgr.modelSettings?.[fastModel]?.isLocal || modelMgr.modelSettings?.[fastModel]?.endpoint === 'ollama')
    );
    const timeoutMs = config.get('intent.llmTimeoutMs', isLocalFast ? 4000 : 2500);
    let raw: any = null;
    try {
      raw = await runWithAbortTimeout(
        (signal) => modelMgr.generate(userPrompt, {
          system: systemPrompt,
          modelOverride: fastModel,
          roleHint: 'fast',
          config: { temperature: 0.0 },
          sessionId: 'semantic-matcher',
          signal,
        }),
        timeoutMs,
        'Intent LLM timeout'
      );
    } catch {
      return null;
    }
    const rawText = typeof raw === 'string' ? raw : (typeof raw?.text === 'string' ? raw.text : '');
    if (!rawText) return null;

    return extractJsonObject<T>(rawText);
  }

  /**
   * Request single key-value classification from LLM
   */
  private async _classifyWithLlm(
    category: string,
    text: string
  ): Promise<{ targetKey: string; keyword: string; confidence: number } | null> {
    const knownKeys = this.dictionary.listKeys(category);
    const prompt =
      `You are the Brain Harness Semantic Intent & Key-Value Matcher.\n` +
      `Category: "${category}"\n` +
      `Known Targets: [${knownKeys.join(', ')}]\n` +
      `User Query: "${text.slice(0, 300)}"\n\n` +
      `Task Instructions:\n` +
      `1. Determine the best target key for this query.\n` +
      `2. If the user query is a synonym, phrasing variant, or task related to one of the Known Targets, you MUST select that existing target.\n` +
      `3. Only if it represents a genuinely new technical domain or capability not covered by known targets, propose a new lowercase hyphenated target slug (e.g. bioinformatics, smart-contract).\n` +
      `4. Extract the single core keyword or 1-3 word phrase from the user query that triggered this match.\n\n` +
      `Respond ONLY with a JSON object:\n` +
      `{"targetKey": "target_name", "keyword": "trigger_word_or_phrase", "confidence": 0.95}`;

    return this._callLlmJson('You are a strict, ultra-compact JSON classification engine.', prompt);
  }

  /**
   * Request multi-skill selection and keyword extraction from LLM
   */
  private async _classifySkillsWithLlm(
    text: string,
    candidateSkills: string[]
  ): Promise<{ selectedSkills: string[]; triggerKeywords?: Record<string, string> } | null> {
    const prompt =
      `Select which tools/skills from the Candidate list are required to fulfill the User Query.\n` +
      `Candidates: [${candidateSkills.join(', ')}]\n` +
      `User Query: "${text.slice(0, 300)}"\n\n` +
      `Respond ONLY with JSON:\n` +
      `{"selectedSkills": ["skill1", "skill2"], "triggerKeywords": {"skill1": "trigger_word"}}`;

    return this._callLlmJson('You are a precise JSON tool selection engine.', prompt);
  }

  // ── Convenience helper methods ────────────────────────────────────────

  async matchDomainAsync(text: string, fallbackFn?: () => string): Promise<string> {
    const res = await this.match('domain', text, fallbackFn);
    return res.targetKey || (fallbackFn ? fallbackFn() : 'general');
  }

  async matchSpecializedModelAsync(text: string, fallbackFn?: () => string | null): Promise<string | null> {
    const res = await this.match('specialized_model', text, fallbackFn);
    return res.targetKey;
  }

  async isConversationalAsync(text: string, fallbackFn?: () => boolean): Promise<boolean> {
    const res = await this.match('conversational', text, () => (fallbackFn && fallbackFn() ? 'conversational' : null));
    return Boolean(res.matched);
  }

  async matchMethodologyArchetypeAsync(text: string, fallbackFn?: () => string): Promise<string> {
    const res = await this.match('methodology_archetype', text, fallbackFn);
    return res.targetKey || (fallbackFn ? fallbackFn() : 'investigate');
  }
}

import { registerTaskClassifierHooks } from '../../models/runtime-hooks.js';

export const semanticMatcher = new SemanticMatcher();
registerTaskClassifierHooks({
  matchSemanticAsync: (userInput) => semanticMatcher.matchSpecializedModelAsync(userInput),
});

export default semanticMatcher;
