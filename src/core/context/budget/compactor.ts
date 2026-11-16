// src/core/context/budget/compactor.ts
// 4단계 점진적 컨텍스트 컴팩션 및 히스토리 롤링 요약 엔진

import crypto from 'crypto';
import logger from '../../../infra/log/index.js';
import configManager from '../../../infra/config/index.js';
import { withTimeoutOrReject } from '../../../infra/async-utils.js';
import modelManager from '../../../models/index.js';
import type { Session, ConversationHistoryItem } from 'types';
import type { BudgetConfig, EnforceBudgetOptions } from '../budget.js';

export interface CompactSessionResult {
  compacted: boolean;
  compressedTurns: number;
  remainingTurns: number;
  beforeTokens: number;
  afterTokens: number;
  savedTokens: number;
  summary: string;
}

const EMERGENCY_NOTICE_MARKER = '컨텍스트 윈도우 초과로 이전 상세 턴이 긴급 정리되었습니다';
const EMERGENCY_NOTICE =
  '[주의: 컨텍스트 윈도우 초과로 이전 상세 턴이 긴급 정리되었습니다. 핵심 목표를 계속 진행합니다.]';

function extractToolObservationSummary(attrs: string, body: string): string {
  const trimmedBody = (body || '').trim();
  const attrSummaryMatch = String(attrs || '').match(/summary=['"]([^'"]+)['"]/i);
  const bodySummaryMatch = String(body || '').match(/summary=['"]?([^'">\n]+)['"]?/i);
  const rawSummary = attrSummaryMatch
    ? attrSummaryMatch[1]
    : bodySummaryMatch
      ? bodySummaryMatch[1]
      : trimmedBody.substring(0, 100);
  return rawSummary.replace(/[\r\n<>]+/g, ' ').trim();
}

export class BudgetCompactor {
  constructor(
    private readonly getConfig: () => BudgetConfig,
    private readonly estimateTokens: (text: string | any) => number
  ) {}

  /**
   * L1: 히스토리 내의 대용량 툴 출력(raw observation)을 요약 및 참조 해시로 오프로드
   */
  applyLevel1Offloading(history: ConversationHistoryItem[] = []): void {
    if (!Array.isArray(history)) return;
    const minLen = this.getConfig().limits.l1MinObservationLength;

    for (const h of history) {
      if (typeof h.output === 'string' && h.output.length > minLen && h.output.includes('<tool_observation')) {
        const hash = crypto.createHash('sha1').update(h.output).digest('hex').substring(0, 8);
        h.output = h.output.replace(
          /<tool_observation\b([^>]*)>([\s\S]*?)<\/tool_observation>/gi,
          (match, attrs, body) => {
            const trimmedBody = (body || '').trim();
            if (
              trimmedBody.startsWith('[Delta Offloaded:') ||
              trimmedBody.startsWith('[Decayed Observation:') ||
              String(attrs).includes('artifact_ref=')
            ) {
              return match;
            }
            const cleanSummary = extractToolObservationSummary(attrs, body);
            return `<tool_observation ${attrs} artifact_ref="hash-${hash}">[Delta Offloaded: ${cleanSummary}...]</tool_observation>`;
          }
        );
      }
    }
  }

  /**
   * L2: 최근 N턴(기본 3턴, 히스토리가 짧을 경우 동적 축소)을 제외한 오래된 턴들을 마이크로 요약으로 병합
   */
  applyLevel2Summarization(history: ConversationHistoryItem[] = [], session?: Session): void {
    if (!Array.isArray(history) || history.length === 0) return;

    // 단일 거대 턴만 존재하는데 예산 초과가 발생한 경우 본문 중간 생략 압축
    if (history.length === 1) {
      const onlyTurn = history[0];
      if (typeof onlyTurn.output === 'string' && onlyTurn.output.length > 600) {
        onlyTurn.output =
          onlyTurn.output.slice(0, 320) +
          '\n...[중간 상세 출력 압축됨]...\n' +
          onlyTurn.output.slice(-200);
      }
      return;
    }

    const defaultPreserve = this.getConfig().limits.l2PreserveTurns;
    const effectivePreserve =
      history.length > defaultPreserve ? defaultPreserve : Math.max(1, history.length - 1);

    const recentTurns = history.slice(-effectivePreserve);
    const olderTurns = history.slice(0, -effectivePreserve);

    const oldSummary = olderTurns
      .map((t) => {
        const inputSnippet = (t.input || '').substring(0, 50).replace(/\s+/g, ' ').trim();
        const outputSnippet = (t.output || '').substring(0, 80).replace(/\s+/g, ' ').trim();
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

    if (session?.context) {
      if (!session.context.layer) session.context.layer = {};
      this.mergeIntoChatSummary(session, oldSummary);
    }
  }

  /**
   * L2 비동기: 최근 N턴을 제외한 오래된 턴들을 LLM을 통해 밀도 높은 시맨틱 요약본으로 압축
   */
  async applyLevel2SummarizationAsync(
    history: ConversationHistoryItem[] = [],
    modelId?: string,
    session?: Session
  ): Promise<void> {
    if (!Array.isArray(history) || history.length === 0) return;

    if (history.length === 1) {
      this.applyLevel2Summarization(history, session);
      return;
    }

    const defaultPreserve = this.getConfig().limits.l2PreserveTurns;
    const effectivePreserve =
      history.length > defaultPreserve ? defaultPreserve : Math.max(1, history.length - 1);

    const recentTurns = history.slice(-effectivePreserve);
    const olderTurns = history.slice(0, -effectivePreserve);

    const oldTurnTexts = olderTurns
      .map((t) => `Turn ${t.turn || 'past'}: User: ${t.input || ''}\nAssistant: ${t.output || ''}`)
      .join('\n---\n');

    try {
      if (modelManager && typeof (modelManager as any).generate === 'function') {
        const prompt = `Summarize the following past conversation turns into a dense, factual summary (1-2 paragraphs) preserving key technical decisions, user preferences, and intermediate results:\n\n${oldTurnTexts.slice(0, 3000)}`;

        const timeoutMs = (configManager as any)?.get ? (configManager as any).get('budget.summaryTimeoutMs', 3000) : 3000;
        const res = await withTimeoutOrReject(
          modelManager.generate(prompt, {
            system: 'You are an expert context summarizer. Be extremely factual and concise.',
            modelOverride: modelId,
          }),
          timeoutMs,
          'Summarization timeout'
        );

        const semanticSummary = (res as any)?.text || (typeof res === 'string' ? res : '');
        if (semanticSummary && semanticSummary.trim().length > 10) {
          const cleanSemantic = semanticSummary.trim();
          history.length = 0;
          history.push({
            turn: 'summary-past' as any,
            input: '[이전 대화 시맨틱 요약본]',
            output: `<turn_summary count="${olderTurns.length}">${cleanSemantic}</turn_summary>`,
          });
          history.push(...recentTurns);
          if (session?.context) {
            if (!session.context.layer) session.context.layer = {};
            this.mergeIntoChatSummary(session, cleanSemantic);
          }
          logger.info(
            `[ContextBudget] Successfully condensed ${olderTurns.length} older turns into semantic micro-summary.`
          );
          return;
        }
      }
    } catch (err: any) {
      logger.debug(`[ContextBudget] Async LLM summarization notice: ${err.message}. Using deterministic fallback.`);
    }

    // 폴백: 결정론적 마이크로 요약
    this.applyLevel2Summarization(history, session);
  }

  /**
   * L3: Knowledge Cache 내 오래된 findings 항목 LRU 축출
   */
  applyLevel3CacheEviction(session: any): void {
    if (!session?.context?.cache) return;
    const cache = session.context.cache;
    const limits = this.getConfig().limits;

    if (cache.findings && typeof cache.findings === 'object') {
      const keys = Object.keys(cache.findings);
      if (keys.length > limits.l3FindingsMin) {
        const toEvict = keys.slice(0, Math.ceil(keys.length / 2));
        for (const k of toEvict) {
          delete cache.findings[k];
        }
      }
    }

    if (Array.isArray(cache.processedAssets) && cache.processedAssets.length > limits.l3ProcessedAssetsMax) {
      cache.processedAssets = cache.processedAssets.slice(-limits.l3ProcessedAssetsMax);
    }
  }

  /**
   * L4: 비상 긴급 압축 — 히스토리 전체 제거, 직전 핵심 맥락 요약 보존 및 중복 알림 방지
   */
  applyLevel4Emergency(session: any, options: EnforceBudgetOptions): void {
    if (!session.context) session.context = {};
    if (!session.context.layer) session.context.layer = {};

    if (Array.isArray(options.history) && options.history.length > 0) {
      const lastTurn = options.history[options.history.length - 1];
      if (lastTurn && lastTurn.turn !== ('summary-past' as any)) {
        const inSnip = String(lastTurn.input || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        const outSnip = String(lastTurn.output || '').replace(/\s+/g, ' ').trim().slice(0, 90);
        if (inSnip || outSnip) {
          this.mergeIntoChatSummary(session, `[Turn ${lastTurn.turn || 'last'}] Q: ${inSnip} -> A: ${outSnip}`);
        }
      }
      options.history.length = 0;
    }

    if (session.context?.cache) {
      session.context.cache.findings = {};
    }

    const currentSummary = String(session.context.layer.chat_summary || '').trim();
    if (!currentSummary.includes(EMERGENCY_NOTICE_MARKER)) {
      session.context.layer.chat_summary = currentSummary
        ? `${currentSummary.slice(-600)} ${EMERGENCY_NOTICE}`
        : EMERGENCY_NOTICE;
    } else if (currentSummary.length > 750) {
      session.context.layer.chat_summary = `${currentSummary.replace(EMERGENCY_NOTICE, '').trim().slice(-550)} ${EMERGENCY_NOTICE}`;
    }
  }

  /**
   * 과거 도구 관찰값 자동 시간차 감쇠 (Observation Auto-Decay)
   */
  autoDecayObservations(history: ConversationHistoryItem[] = []): void {
    if (!Array.isArray(history) || history.length <= 1) return;
    const minLen = this.getConfig().limits.autoDecayMinLength;
    const olderTurns = history.slice(0, -1);

    for (const h of olderTurns) {
      if (typeof h.output === 'string' && h.output.length > minLen && h.output.includes('<tool_observation')) {
        h.output = h.output.replace(
          /<tool_observation\b([^>]*)>([\s\S]*?)<\/tool_observation>/gi,
          (match, attrs, body) => {
            const trimmedBody = (body || '').trim();
            if (
              trimmedBody.startsWith('[Decayed Observation:') ||
              trimmedBody.startsWith('[Delta Offloaded:')
            ) {
              return match;
            }
            const cleanSummary = extractToolObservationSummary(attrs, body);
            return `<tool_observation ${attrs}>[Decayed Observation: ${cleanSummary}...]</tool_observation>`;
          }
        );
      }
    }
  }

  /**
   * chat_summary 병합 헬퍼 — 중복 라인 제거 및 최대 길이(750자) 상한 유지
   */
  mergeIntoChatSummary(session: any, newSnippet: string): void {
    if (!session?.context || !newSnippet) return;
    if (!session.context.layer) session.context.layer = {};
    const existing = String(session.context.layer.chat_summary || '').trim();
    if (existing.includes(newSnippet)) return;

    const lines = existing
      ? existing.split('\n').map((l) => l.trim()).filter(Boolean)
      : [];
    lines.push(newSnippet.trim());

    let merged = lines.slice(-8).join('\n');
    if (merged.length > 750) {
      merged = merged.slice(merged.length - 750);
      const firstNewline = merged.indexOf('\n');
      if (firstNewline > 0 && firstNewline < 150) {
        merged = merged.slice(firstNewline + 1);
      }
    }
    session.context.layer.chat_summary = merged;
  }

  /**
   * 세션 히스토리 슬라이딩 윈도우 자동 롤링 압축 (CLI, Telegram, Web, Runner 공통)
   */
  compactSessionHistory(session: any, windowSize: number = 4, maxStoredTurns: number = 24): void {
    if (!session || !Array.isArray(session.history)) return;
    if (!session.context) session.context = {};
    if (!session.context.layer) session.context.layer = {};

    this.autoDecayObservations(session.history);

    if (session.history.length > windowSize) {
      const evicted = session.history.slice(0, -windowSize);
      const recentEvicted = evicted.slice(-5);
      for (const h of recentEvicted) {
        if (!h || h.turn === ('summary-past' as any)) continue;
        const inSnip = String(h.input || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        const outSnip = String(h.output || '')
          .replace(/<tool_observation[^>]*>[\s\S]*?<\/tool_observation>/gi, '[도구실행]')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 100);
        const line = `[Turn ${h.turn || '?'}] Q: ${inSnip} -> A: ${outSnip}`;
        this.mergeIntoChatSummary(session, line);
      }
    }

    if (session.history.length > maxStoredTurns) {
      session.history = session.history.slice(-maxStoredTurns);
    }
  }

  /**
   * 명시적 세션 컨텍스트 압축 (/compact 명령어 및 에이전트 자율 압축용)
   */
  async compactSessionAsync(
    session: any,
    options: { keepTurns?: number; focusInstruction?: string; modelId?: string } = {}
  ): Promise<CompactSessionResult> {
    if (!session) {
      return {
        compacted: false,
        compressedTurns: 0,
        remainingTurns: 0,
        beforeTokens: 0,
        afterTokens: 0,
        savedTokens: 0,
        summary: '',
      };
    }
    if (!session.context) session.context = {};
    if (!session.context.layer) session.context.layer = {};
    if (!Array.isArray(session.history)) session.history = [];

    const calcSessionTokens = () => {
      const historyTokens = session.history.reduce(
        (acc: number, h: any) => acc + this.estimateTokens(h?.input || '') + this.estimateTokens(h?.output || ''),
        0
      );
      const summaryTokens = this.estimateTokens(session.context.layer?.chat_summary || '');
      const cacheTokens =
        this.estimateTokens(JSON.stringify(session.context.cache?.findings || {})) +
        this.estimateTokens(JSON.stringify(session.context.cache?.processedAssets || []));
      return historyTokens + summaryTokens + cacheTokens;
    };

    const beforeTokens = calcSessionTokens();
    const keepTurns = Math.max(0, options.keepTurns ?? 2);

    this.autoDecayObservations(session.history);
    this.applyLevel1Offloading(session.history);
    this.applyLevel3CacheEviction(session);

    const totalTurns = session.history.length;
    const effectiveKeep = totalTurns > keepTurns ? keepTurns : Math.max(0, totalTurns - 1);
    const olderTurns = totalTurns > 0 ? session.history.slice(0, totalTurns - effectiveKeep) : [];
    const recentTurns = effectiveKeep > 0 ? session.history.slice(-effectiveKeep) : [];

    this.applyLevel1Offloading(recentTurns);

    const existingSummary = String(session.context.layer.chat_summary || '').trim();
    let newSummary = existingSummary;

    if (olderTurns.length > 0 || existingSummary.length > 350) {
      const turnDigestLines = olderTurns.map((t: any) => {
        const inSnip = String(t.input || '').replace(/\s+/g, ' ').trim().slice(0, 70);
        const outSnip = String(t.output || '')
          .replace(/<tool_observation[^>]*>[\s\S]*?<\/tool_observation>/gi, '[도구실행]')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 110);
        return `[Turn ${t.turn || 'past'}] Q: ${inSnip} -> A: ${outSnip}`;
      });

      const combinedRaw = [
        existingSummary ? `[기존 요약]\n${existingSummary}` : '',
        turnDigestLines.length > 0 ? `[압축 대상 대화 (${olderTurns.length}턴)]\n${turnDigestLines.join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      let llmSucceeded = false;
      try {
        if (
          process.env.NODE_ENV !== 'test' &&
          modelManager &&
          typeof (modelManager as any).generate === 'function'
        ) {
          const focusHint = options.focusInstruction
            ? `\n특별 보존 지침: ${options.focusInstruction}`
            : '';
          const prompt = `다음 이전 대화 기록과 요약을 핵심 결정사항, 사용자 선호, 진행 중인 작업 상태를 중심으로 5줄 이내의 고밀도 한국어 요약본으로 압축하세요.${focusHint}\n\n${combinedRaw.slice(0, 3500)}`;
          const compactTimeoutMs = (configManager as any)?.get ? (configManager as any).get('budget.summaryTimeoutMs', 3000) : 3000;
          const res = await withTimeoutOrReject(
            modelManager.generate(prompt, {
              system: '당신은 컨텍스트 압축 전문가입니다. 불필요한 인사와 중복을 제거하고 핵심 사실만 간결하게 요약하세요.',
              modelOverride: options.modelId || session.context?.model,
            }),
            compactTimeoutMs,
            'Compact timeout'
          );
          const text = (res as any)?.text || (typeof res === 'string' ? res : '');
          if (text && text.trim().length > 10) {
            newSummary = text.trim().slice(0, 650);
            llmSucceeded = true;
          }
        }
      } catch (err: any) {
        logger.debug(`[ContextBudget] compactSessionAsync LLM fallback: ${err.message}`);
      }

      if (!llmSucceeded) {
        const mergedLines = [
          ...(existingSummary
            ? existingSummary
                .replace(/\[주의: 컨텍스트 윈도우 초과로[^\]]+\]/g, '')
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
            : []),
          ...turnDigestLines,
        ];
        const uniqueLines = Array.from(new Set(mergedLines)).slice(-6);
        newSummary = uniqueLines.join('\n').slice(-600);
      }
    }

    session.context.layer.chat_summary = newSummary;
    session.history = recentTurns;

    const afterTokens = calcSessionTokens();
    const savedTokens = Math.max(0, beforeTokens - afterTokens);

    logger.info(
      `[ContextBudget] Session compacted: compressed=${olderTurns.length} turns, remaining=${recentTurns.length} turns, tokens=${beforeTokens}->${afterTokens} (saved ${savedTokens})`
    );

    return {
      compacted: olderTurns.length > 0 || savedTokens > 0,
      compressedTurns: olderTurns.length,
      remainingTurns: recentTurns.length,
      beforeTokens,
      afterTokens,
      savedTokens,
      summary: newSummary,
    };
  }

  /**
   * Level 3 압축 시 <long_term_memory> XML이 태그나 엔티티 중간에서 절단되지 않도록 안전하게 줄 단위로 축소합니다.
   */
  truncateLongTermMemoryXml(xml: string, maxChars: number = 800): string {
    if (!xml || xml.length <= maxChars) return xml;
    const itemMatches = xml.match(/<memory_item[\s\S]*?<\/memory_item>/gi);
    if (itemMatches && itemMatches.length > 0) {
      const kept: string[] = [];
      let len = '<long_term_memory>\n'.length + '\n</long_term_memory>'.length;
      for (const item of itemMatches) {
        if (len + item.length + 1 > maxChars) break;
        kept.push(item);
        len += item.length + 1;
      }
      return `<long_term_memory>\n${kept.join('\n')}\n</long_term_memory>`;
    }

    const inner = xml
      .replace(/^<long_term_memory[^>]*>\s*/i, '')
      .replace(/\s*<\/long_term_memory>$/i, '');
    const lines = inner.split('\n');
    const keptLines: string[] = [];
    const overhead = '<long_term_memory>\n'.length + '\n... (truncated)\n</long_term_memory>'.length;
    const budget = Math.max(80, maxChars - overhead);
    let currentLen = 0;

    for (const line of lines) {
      if (currentLen + line.length + 1 > budget) break;
      keptLines.push(line);
      currentLen += line.length + 1;
    }

    if (keptLines.length === 0 && lines.length > 0) {
      let safeSlice = lines[0].slice(0, budget);
      // XML 엔티티(&amp; 등)나 미완성 태그('<') 중간 절단 방지
      safeSlice = safeSlice.replace(/&[a-zA-Z0-9#]*$/, '').replace(/<[^>]*$/, '');
      keptLines.push(safeSlice);
    }

    return `<long_term_memory>\n${keptLines.join('\n')}\n... (truncated)\n</long_term_memory>`;
  }
}
