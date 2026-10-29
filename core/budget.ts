// core/budget.ts
// Brain Harness — 컨텍스트 버짓 매니저 및 4단계 점진적 컴팩션 (Context Budget Manager)
// HARNESS.md v2.0 Section 3 규격 준수:
// 1. 토큰 슬롯 계산 (Slot A: 25%, Slot B: 10%, Slot C: 15%, Slot D: 20%, Slot E: 30%)
// 2. 4단계 점진적 컴팩션 (L1: Tool Result Delta, L2: Micro-Summarization, L3: Knowledge Cache Eviction, L4: Emergency Compaction)

import crypto from 'crypto';
import logger from '../log';
import modelManager from '../models';
import type { Session, ConversationHistoryItem } from '../types';

export interface BudgetSlotsResult {
  slotA_static: number;
  slotB_anchor: number;
  slotC_memory: number;
  slotD_knowledge: number;
  slotE_history: number;
  totalTokens: number;
}

export interface EnforceBudgetOptions {
  history?: ConversationHistoryItem[];
  contextLayer?: any;
  cacheXml?: string;
  iteration?: number;
  softBudget?: number;
  [key: string]: any;
}

export interface BudgetEnforceResult {
  compacted: boolean;
  level: number;
  prompt: {
    system: string;
    user: string;
  };
  totalTokens: number;
  targetBudget: number;
}

export class ContextBudgetManager {
  /**
   * 텍스트의 토큰 수를 빠르고 정확하게 추정합니다.
   * (영문/코드 ~4자당 1토큰, CJK/한글 ~1.5자당 1토큰)
   */
  estimateTokens(text: string | any): number {
    if (!text) return 0;
    const str = typeof text === 'string' ? text : JSON.stringify(text);
    if (!str.length) return 0;

    let cjkCount = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (
        (code >= 0x2e80 && code <= 0x9fff) ||
        (code >= 0xac00 && code <= 0xd7af) ||
        (code >= 0x1100 && code <= 0x11ff)
      ) {
        cjkCount++;
      }
    }
    const nonCjkCount = str.length - cjkCount;
    return Math.ceil(cjkCount / 1.5 + nonCjkCount / 4);
  }

  /**
   * 현재 프롬프트 및 슬롯별 토큰 점유율을 분석합니다.
   */
  inspectSlots(session: Partial<Session>, promptParts: { system?: string; user?: string }, history: ConversationHistoryItem[] = []): BudgetSlotsResult {
    const slotA = this.estimateTokens(promptParts?.system || '');
    const slotB = this.estimateTokens((session.context as any)?.layer?.user_answer || '') + this.estimateTokens((session.context as any)?.cache?.taskGoal || '');
    const slotC = this.estimateTokens((session.context as any)?.layer?.chat_summary || '') +
      this.estimateTokens((session.context as any)?.layer?.working_memory || '') +
      this.estimateTokens((session.context as any)?.layer?.active_plan || '');
    const slotD = this.estimateTokens((session.context as any)?.cache?.findings || '') +
      this.estimateTokens((session.context as any)?.cache?.processedAssets || '');
    const slotE = history.reduce((acc, h) => acc + this.estimateTokens(h.input || '') + this.estimateTokens(h.output || ''), 0);

    const total = slotA + slotB + slotC + slotD + slotE;

    return {
      slotA_static: slotA,
      slotB_anchor: slotB,
      slotC_memory: slotC,
      slotD_knowledge: slotD,
      slotE_history: slotE,
      totalTokens: total,
    };
  }

  /**
   * 토큰 버짓을 검증하고 한도 초과 시 4단계 점진적 컴팩션을 적용합니다.
   * Elastic Context: Soft-Budget 거버넌스 및 과거 도구 관찰값 자동 감쇠(Auto-Decay) 적용
   */
  enforceBudget(
    session: any,
    promptBook: any,
    roleId: string,
    templateId: string,
    userInput: string,
    options: EnforceBudgetOptions = {},
    targetLimitOverride: number | null = null
  ): BudgetEnforceResult {
    // 0. 과거 도구 관찰값 자동 시간차 감쇠 (Observation Auto-Decay)
    this.autoDecayObservations(options.history);

    const activeSettings = (modelManager as any).getModelSettings ? (modelManager as any).getModelSettings() : { contextWindow: 32768 };
    const maxWindow = targetLimitOverride || activeSettings.contextWindow || 32768;

    // Soft Token Budget: 로컬/경량/무료 티어는 3,500 토큰, 고지능 플래그십은 8,000 토큰
    const isLocalOrGemma = (activeSettings.endpoint === 'ollama') ||
      (activeSettings.modelName && activeSettings.modelName.toLowerCase().includes('gemma'));
    const defaultSoftBudget = isLocalOrGemma ? 3500 : 8000;
    const targetSoftBudget = options.softBudget || defaultSoftBudget;

    // 하드웨어 한도(80%)와 Soft Budget 중 더 엄격한 기준을 타겟으로 채택
    const targetBudget = Math.min(Math.floor(maxWindow * 0.8), targetSoftBudget);

    let prompt = promptBook.compose(roleId, templateId, ['safety', 'agent'], userInput, options);
    let totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);

    if (totalTokens <= targetBudget) {
      return { compacted: false, level: 0, prompt, totalTokens, targetBudget };
    }

    const excessRatio = (totalTokens / targetBudget) * 100;
    logger.warn(`[ContextBudget] Budget exceeded! Current: ${totalTokens} tokens, Target: ${targetBudget} (Ratio: ${excessRatio.toFixed(1)}%)`);

    let compactedLevel = 0;

    // ── Level 1: Tool Result Delta Offloading (101% ~ 115%) ───────────────
    if (excessRatio > 100) {
      compactedLevel = 1;
      this._applyLevel1Offloading(options.history);
      prompt = promptBook.compose(roleId, templateId, ['safety', 'agent'], userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 2: Sliding Window Micro-Summarization (116% ~ 130%) ──────────
    if (totalTokens > targetBudget && excessRatio >= 115) {
      compactedLevel = 2;
      this._applyLevel2Summarization(options.history);
      prompt = promptBook.compose(roleId, templateId, ['safety', 'agent'], userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 3: Dynamic Knowledge Cache Eviction (131% ~ 150%) ───────────
    if (totalTokens > targetBudget && excessRatio >= 130) {
      compactedLevel = 3;
      this._applyLevel3CacheEviction(session);
      // 캐시 XML 재생성
      const cacheManager = require('../cache');
      options.cacheXml = cacheManager.buildXmlContext(session);
      prompt = promptBook.compose(roleId, templateId, ['safety', 'agent'], userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    // ── Level 4: Emergency Semantic Compaction (> 150%) ───────────────────
    if (totalTokens > targetBudget) {
      compactedLevel = 4;
      this._applyLevel4Emergency(session, options);
      prompt = promptBook.compose(roleId, templateId, ['safety', 'agent'], userInput, options);
      totalTokens = this.estimateTokens(prompt.system) + this.estimateTokens(prompt.user);
    }

    logger.info(`[ContextBudget] Compaction completed (Level ${compactedLevel}). Compacted Tokens: ${totalTokens} / ${targetBudget}`);

    return {
      compacted: true,
      level: compactedLevel,
      prompt,
      totalTokens,
      targetBudget,
    };
  }

  /**
   * L1: 히스토리 내의 대용량 툴 출력(raw observation)을 요약 및 참조 해시로 오프로드
   */
  _applyLevel1Offloading(history: ConversationHistoryItem[] = []): void {
    if (!Array.isArray(history)) return;
    for (const h of history) {
      if (typeof h.output === 'string' && h.output.length > 200) {
        if (h.output.includes('<tool_observation')) {
          const hash = crypto.createHash('sha1').update(h.output).digest('hex').substring(0, 8);
          h.output = h.output.replace(
            /<tool_observation\b([^>]*)>([\s\S]*?)<\/tool_observation>/gi,
            (_match, attrs, body) => {
              const summaryMatch = body.match(/summary=['"]?([^'">]+)['"]?/i);
              const summary = summaryMatch ? summaryMatch[1] : body.substring(0, 100);
              return `<tool_observation ${attrs} artifact_ref="hash-${hash}">[Delta Offloaded: ${summary}...]</tool_observation>`;
            }
          );
        }
      }
    }
  }

  /**
   * L2: 최근 3턴을 제외한 오래된 턴들을 마이크로 요약(1-2문장)으로 병합
   */
  _applyLevel2Summarization(history: ConversationHistoryItem[] = []): void {
    if (!Array.isArray(history) || history.length <= 3) return;

    const recentTurns = history.slice(-3);
    const olderTurns = history.slice(0, -3);

    const oldSummary = olderTurns
      .map((t) => {
        const inputSnippet = (t.input || '').substring(0, 50).replace(/\n/g, ' ');
        const outputSnippet = (t.output || '').substring(0, 80).replace(/\n/g, ' ');
        return `[Turn ${t.turn || 'past'}]: User asked '${inputSnippet}' -> Result: '${outputSnippet}'`;
      })
      .join('; ');

    history.length = 0;
    history.push({
      turn: 'summary-past' as any,
      input: '[이전 대화 마이크로 요약본]',
      output: `<turn_summary count="${olderTurns.length}">${oldSummary}</turn_summary>`,
    });
    history.push(...recentTurns);
  }

  /**
   * L3: Knowledge Cache 내 오래된 findings 항목 LRU 축출
   */
  _applyLevel3CacheEviction(session: any): void {
    if (!session.context?.cache) return;
    const cache = session.context.cache;

    // findings 항목이 많은 경우 절반 축출
    if (cache.findings && typeof cache.findings === 'object') {
      const keys = Object.keys(cache.findings);
      if (keys.length > 2) {
        const toEvict = keys.slice(0, Math.ceil(keys.length / 2));
        for (const k of toEvict) {
          delete cache.findings[k];
        }
      }
    }

    // processedAssets 목록 개수 상한선 (최대 10개로 제한)
    if (Array.isArray(cache.processedAssets) && cache.processedAssets.length > 10) {
      cache.processedAssets = cache.processedAssets.slice(-10);
    }
  }

  /**
   * L4: 비상 긴급 압축 — 히스토리 전체 제거, 핵심 목표 및 작업 메모리만 유지
   */
  _applyLevel4Emergency(session: any, options: EnforceBudgetOptions): void {
    if (Array.isArray(options.history)) {
      options.history.length = 0;
    }
    if (session.context?.cache) {
      session.context.cache.findings = {};
    }
    // 알림 피드백 주입
    if (!session.context.layer) session.context.layer = {};
    session.context.layer.chat_summary = (session.context.layer.chat_summary || '') +
      ' [주의: 컨텍스트 윈도우 초과로 이전 상세 턴이 긴급 정리되었습니다. 핵심 목표를 계속 진행합니다.]';
  }

  /**
   * 과거 도구 관찰값 자동 시간차 감쇠 (Observation Auto-Decay)
   * 직전 턴(최근 1턴)을 제외한 과거 도구 결과의 긴 본문을 1줄 요약으로 자동 치환
   */
  autoDecayObservations(history: ConversationHistoryItem[] = []): void {
    if (!Array.isArray(history) || history.length <= 1) return;
    const olderTurns = history.slice(0, -1);
    for (const h of olderTurns) {
      if (typeof h.output === 'string' && h.output.length > 250 && h.output.includes('<tool_observation')) {
        h.output = h.output.replace(
          /<tool_observation\b([^>]*)>([\s\S]*?)<\/tool_observation>/gi,
          (_match, attrs, body) => {
            const summaryMatch = (attrs + ' ' + body).match(/summary=['"]?([^'">]+)['"]?/i);
            const summary = summaryMatch ? summaryMatch[1] : body.substring(0, 100).replace(/\n/g, ' ');
            return `<tool_observation ${attrs}>[Decayed Observation: ${summary}...]</tool_observation>`;
          }
        );
      }
    }
  }
}

const budgetManager = new ContextBudgetManager();
export default budgetManager;
module.exports = budgetManager;

