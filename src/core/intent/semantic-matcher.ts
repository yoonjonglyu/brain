// src/core/intent/semantic-matcher.ts
// Semantic Key-Value Matcher Engine with Deterministic Fast-Path & Autonomous LLM Learning

import intentDictionary, { IntentDictionary } from './intent-dictionary';
import logger from '../../infra/log';
import type {
  DictionaryCategory,
  MatchResult,
  MultiMatchResult,
} from './types';

/**
 * 텍스트 또는 마크다운 코드 블록에서 안전하게 JSON을 추출합니다.
 */
function extractJson<T = any>(rawText: string): T | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed);
  } catch (_) {}

  const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (match) {
    try {
      return JSON.parse(match[1]);
    } catch (_) {}
  }

  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1));
    } catch (_) {}
  }
  return null;
}

export class SemanticMatcher {
  private dictionary: IntentDictionary;

  constructor(dictionary: IntentDictionary = intentDictionary) {
    this.dictionary = dictionary;
  }

  /**
   * 단일 의도/도메인 매칭:
   * 1. 0ms 사전 검색 ➔ 적중 시 즉시 반환
   * 2. 미매칭 시 LLM에게 판단 요청 ➔ 기존 key의 변형이면 업데이트, 신규면 신규 등록
   * 3. 장애/타임아웃 시 fallbackFn() 실행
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

    // 1. Tier 1: 0ms 결정론적 사전 조회
    const dictResult = this.dictionary.lookup(category, text);
    if (dictResult.matched) {
      return dictResult;
    }

    // 2. Tier 2: LLM 시맨틱 분류 & 키-밸류 자가 학습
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

    // 3. Tier 3: 안전 폴백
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
   * 다중 스킬/도구 매칭:
   * 1. 0ms 사전 다중 검색
   * 2. 미매칭 시 LLM에게 필요한 스킬 목록 질의 및 학습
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

    // 1. Tier 1: 0ms 사전 다중 검색
    const dictResult = this.dictionary.lookupMultiple(category, text);
    const matched = dictResult.targetKeys.filter((k) => candidateKeys.includes(k));

    if (matched.length > 0) {
      return matched;
    }

    // 2. Tier 2: LLM에 의한 의도 기반 스킬 다중 매칭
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

    // 3. Tier 3: 안전 폴백
    return fallbackFn ? fallbackFn() : [];
  }

  /**
   * LLM 단일 키-밸류 분류 요청
   */
  private async _classifyWithLlm(
    category: string,
    text: string
  ): Promise<{ targetKey: string; keyword: string; confidence: number } | null> {
    let modelMgr: any = null;
    try {
      const mod = require('../../models');
      modelMgr = mod.default || mod;
    } catch {
      return null;
    }

    if (!modelMgr || typeof modelMgr.generate !== 'function') {
      return null;
    }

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

    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500));
    const genPromise = modelMgr.generate(prompt, {
      system: 'You are a strict, ultra-compact JSON classification engine.',
      config: { temperature: 0.0 },
    });

    const raw = await Promise.race([genPromise, timeoutPromise]);
    if (!raw || typeof raw !== 'string') return null;

    return extractJson(raw);
  }

  /**
   * LLM 다중 스킬 선정 및 키워드 추출 요청
   */
  private async _classifySkillsWithLlm(
    text: string,
    candidateSkills: string[]
  ): Promise<{ selectedSkills: string[]; triggerKeywords?: Record<string, string> } | null> {
    let modelMgr: any = null;
    try {
      const mod = require('../../models');
      modelMgr = mod.default || mod;
    } catch {
      return null;
    }

    if (!modelMgr || typeof modelMgr.generate !== 'function') {
      return null;
    }

    const prompt =
      `Select which tools/skills from the Candidate list are required to fulfill the User Query.\n` +
      `Candidates: [${candidateSkills.join(', ')}]\n` +
      `User Query: "${text.slice(0, 300)}"\n\n` +
      `Respond ONLY with JSON:\n` +
      `{"selectedSkills": ["skill1", "skill2"], "triggerKeywords": {"skill1": "trigger_word"}}`;

    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500));
    const genPromise = modelMgr.generate(prompt, {
      system: 'You are a precise JSON tool selection engine.',
      config: { temperature: 0.0 },
    });

    const raw = await Promise.race([genPromise, timeoutPromise]);
    if (!raw || typeof raw !== 'string') return null;

    return extractJson(raw);
  }

  // ── 편의 헬퍼 메소드들 ────────────────────────────────────────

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
}

export const semanticMatcher = new SemanticMatcher();
(semanticMatcher as any).default = semanticMatcher;
(semanticMatcher as any).SemanticMatcher = SemanticMatcher;

export default semanticMatcher;
module.exports = semanticMatcher;

