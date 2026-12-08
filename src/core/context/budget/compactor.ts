// src/core/context/budget/compactor.ts
// 4-Stage Progressive Context Compaction & History Rolling Summary Engine

import crypto from 'crypto';
import logger from '../../../infra/log/index.js';
import configManager from '../../../infra/config/index.js';
import { runWithAbortTimeout } from '../../../infra/async-utils.js';
import { escapeXml } from '../../../protocol/parser.js';
import modelManager from '../../../models/index.js';
import { EMERGENCY_NOTICE_MARKER, EMERGENCY_NOTICE } from '../../seeds/index.js';
import type { Session, ConversationHistoryItem } from 'types';
import type { BudgetConfig, EnforceBudgetOptions } from '../budget.js';
import type { ModelCapabilities } from '../../../models/capabilities.js';

export interface ModelCompactionPolicy {
  l1MinObservationLength: number;
  l2PreserveTurns: number;
  l2SummaryInputChars: number;
  l3LtmCapChars: number;
  l4PreserveUserTurns: number;
  l4MaxOutputChars: number;
}

export function resolveModelCompactionPolicy(
  config: BudgetConfig,
  capabilities?: Partial<ModelCapabilities> | null,
  targetBudget?: number
): ModelCompactionPolicy {
  const cls = capabilities?.capacityClass;
  const isFlagship = cls === 'flagship';
  const isStandard = cls === 'standard';
  const budget = typeof targetBudget === 'number' && targetBudget > 0 ? targetBudget : 4000;

  return {
    l1MinObservationLength: isFlagship
      ? Math.max(config.limits.l1MinObservationLength, 1400)
      : isStandard
        ? Math.max(config.limits.l1MinObservationLength, 700)
        : config.limits.l1MinObservationLength,
    l2PreserveTurns: isFlagship
      ? Math.max(config.limits.l2PreserveTurns, 6)
      : isStandard
        ? Math.max(config.limits.l2PreserveTurns, 4)
        : config.limits.l2PreserveTurns,
    l2SummaryInputChars: isFlagship ? 8000 : isStandard ? 5000 : 3000,
    l3LtmCapChars: Math.max(800, Math.min(4000, Math.floor(budget * 0.15))),
    l4PreserveUserTurns: isFlagship || isStandard ? 2 : 1,
    l4MaxOutputChars: isFlagship ? 900 : isStandard ? 600 : 360,
  };
}

export interface CompactSessionResult {
  compacted: boolean;
  compressedTurns: number;
  remainingTurns: number;
  beforeTokens: number;
  afterTokens: number;
  savedTokens: number;
  summary: string;
}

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
   * L1: Offload large raw tool observations in history to summaries and reference hashes
   */
  applyLevel1Offloading(history: ConversationHistoryItem[] = [], policy?: Partial<ModelCompactionPolicy>): void {
    if (!Array.isArray(history)) return;
    const minLen = policy?.l1MinObservationLength ?? this.getConfig().limits.l1MinObservationLength;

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
   * L2: Merge older turns (excluding recent N turns; dynamically scaled by model capacity) into micro-summaries
   */
  applyLevel2Summarization(
    history: ConversationHistoryItem[] = [],
    session?: Session,
    policy?: Partial<ModelCompactionPolicy>
  ): void {
    if (!Array.isArray(history) || history.length === 0) return;

    // If only a single giant turn exists when budget is exceeded, elide the middle of its output (never user input)
    if (history.length === 1) {
      const onlyTurn = history[0];
      if (typeof onlyTurn.output === 'string' && onlyTurn.output.length > 600) {
        onlyTurn.output =
          onlyTurn.output.slice(0, 320) +
          '\n...[Middle detailed output compacted]...\n' +
          onlyTurn.output.slice(-200);
      }
      return;
    }

    const defaultPreserve = policy?.l2PreserveTurns ?? this.getConfig().limits.l2PreserveTurns;
    const effectivePreserve =
      history.length > defaultPreserve ? defaultPreserve : Math.max(1, history.length - 1);

    const recentTurns = history.slice(-effectivePreserve);
    const olderTurns = history.slice(0, -effectivePreserve);

    const oldSummary = olderTurns
      .map((t) => {
        const inputSnippet = (t.input || '').substring(0, 80).replace(/\s+/g, ' ').trim();
        const outputSnippet = (t.output || '').substring(0, 100).replace(/\s+/g, ' ').trim();
        return `[Turn ${t.turn || 'past'}]: User asked '${inputSnippet}' -> Result: '${outputSnippet}'`;
      })
      .join('; ');

    history.length = 0;
    history.push({
      turn: 'summary-past' as any,
      input: '[Previous conversation micro-summary]',
      output: `<turn_summary count="${olderTurns.length}">${oldSummary}</turn_summary>`,
    });
    history.push(...recentTurns);

    if (session?.context) {
      if (!session.context.layer) session.context.layer = {};
      this.mergeIntoChatSummary(session, oldSummary);
    }
  }

  /**
   * L2 Async: Condense older turns (excluding recent N turns; dynamically scaled by model capacity) into dense semantic summaries via LLM
   */
  async applyLevel2SummarizationAsync(
    history: ConversationHistoryItem[] = [],
    modelId?: string,
    session?: Session,
    policy?: Partial<ModelCompactionPolicy>
  ): Promise<void> {
    if (!Array.isArray(history) || history.length === 0) return;

    if (history.length === 1) {
      this.applyLevel2Summarization(history, session, policy);
      return;
    }

    const defaultPreserve = policy?.l2PreserveTurns ?? this.getConfig().limits.l2PreserveTurns;
    const effectivePreserve =
      history.length > defaultPreserve ? defaultPreserve : Math.max(1, history.length - 1);

    const recentTurns = history.slice(-effectivePreserve);
    const olderTurns = history.slice(0, -effectivePreserve);

    const oldTurnTexts = olderTurns
      .map((t) => `Turn ${t.turn || 'past'}: User: ${t.input || ''}\nAssistant: ${t.output || ''}`)
      .join('\n---\n');

    const summaryInputCap = policy?.l2SummaryInputChars ?? 3000;

    try {
      if (modelManager && typeof (modelManager as any).generate === 'function') {
        const prompt = `Summarize the following past conversation turns into a dense, factual summary (1-2 paragraphs) preserving key technical decisions, user requests/preferences, and intermediate results:\n\n${oldTurnTexts.slice(0, summaryInputCap)}`;

        const timeoutMs = (configManager as any)?.get ? (configManager as any).get('budget.summaryTimeoutMs', 20000) : 20000;
        const res = await runWithAbortTimeout(
          (signal) => modelManager.generate(prompt, {
            system: 'You are an expert context summarizer. Be extremely factual and concise.',
            modelOverride: modelId,
            sessionId: (session as any)?.sessionId || 'budget-compactor',
            signal,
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
            input: '[Previous conversation semantic summary]',
            output: `<turn_summary count="${olderTurns.length}">${escapeXml(cleanSemantic)}</turn_summary>`,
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

    // Fallback: deterministic micro-summarization
    this.applyLevel2Summarization(history, session, policy);
  }

  /**
   * L3: LRU eviction of older findings entries in Knowledge Cache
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
   * L4: Emergency compaction — evict older turns and compress bloated outputs while ALWAYS preserving
   * recent user inputs intact so user intent is never lost mid-loop.
   */
  applyLevel4Emergency(
    session: any,
    options: EnforceBudgetOptions,
    policy?: Partial<ModelCompactionPolicy>
  ): void {
    if (!session.context) session.context = {};
    if (!session.context.layer) session.context.layer = {};

    const keepUserTurns = policy?.l4PreserveUserTurns ?? 1;
    const maxOutChars = policy?.l4MaxOutputChars ?? 360;

    if (Array.isArray(options.history) && options.history.length > 0) {
      const nonSummaryTurns = options.history.filter((t) => t && t.turn !== ('summary-past' as any));
      const isToolTurn = (t: any) => String(t?.input || '').trimStart().startsWith('<tool_call');
      const toolTurns = nonSummaryTurns.filter(isToolTurn);

      let evictedTurns: ConversationHistoryItem[];
      let keptSource: ConversationHistoryItem[];

      if (toolTurns.length === 0) {
        evictedTurns = nonSummaryTurns.slice(0, Math.max(0, nonSummaryTurns.length - keepUserTurns));
        keptSource = nonSummaryTurns.slice(-keepUserTurns);
      } else {
        const userTurns = nonSummaryTurns.filter((t) => !isToolTurn(t));
        const keptSet = new Set<ConversationHistoryItem>();
        for (const ut of userTurns.slice(-keepUserTurns)) keptSet.add(ut);
        for (const tt of toolTurns.slice(-2)) keptSet.add(tt);
        evictedTurns = [];
        keptSource = [];
        for (const t of nonSummaryTurns) {
          if (keptSet.has(t)) keptSource.push(t);
          else evictedTurns.push(t);
        }
      }

      const keptTurns = keptSource.map((t) => {
        const rawOut = String(t.output || '');
        const compactedOut =
          rawOut.length > maxOutChars
            ? `${rawOut.slice(0, Math.floor(maxOutChars * 0.65))}\n...[Compacted]...\n${rawOut.slice(-Math.floor(maxOutChars * 0.25))}`
            : rawOut;
        return {
          ...t,
          input: t.input, // Preserve user input verbatim
          output: compactedOut,
        };
      });

      if (evictedTurns.length > 0) {
        const evictedDigest = evictedTurns
          .map((t) => {
            const inSnip = String(t.input || '').replace(/\s+/g, ' ').trim().slice(0, 100);
            const outSnip = String(t.output || '').replace(/\s+/g, ' ').trim().slice(0, 100);
            return `[Turn ${t.turn || 'past'}] Q: ${inSnip} -> A: ${outSnip}`;
          })
          .join('; ');
        this.mergeIntoChatSummary(session, evictedDigest, 1600);
      } else if (keptTurns.length > 0) {
        const last = keptTurns[keptTurns.length - 1];
        const inSnip = String(last.input || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        const outSnip = String(last.output || '').replace(/\s+/g, ' ').trim().slice(0, 90);
        if (inSnip || outSnip) {
          this.mergeIntoChatSummary(session, `[Turn ${last.turn || 'last'}] Q: ${inSnip} -> A: ${outSnip}`, 1600);
        }
      }

      options.history.length = 0;
      options.history.push(...keptTurns);
    }

    if (session.context?.cache?.findings && typeof session.context.cache.findings === 'object') {
      const keys = Object.keys(session.context.cache.findings);
      if (keys.length > 2) {
        const keepKeys = new Set(keys.slice(-2));
        for (const k of keys) {
          if (!keepKeys.has(k)) delete session.context.cache.findings[k];
        }
      }
    }

    const currentSummary = String(session.context.layer.chat_summary || '').trim();
    if (!currentSummary.includes(EMERGENCY_NOTICE_MARKER)) {
      session.context.layer.chat_summary = currentSummary
        ? `${currentSummary.slice(-1400)} ${EMERGENCY_NOTICE}`
        : EMERGENCY_NOTICE;
    } else if (currentSummary.length > 1600) {
      session.context.layer.chat_summary = `${currentSummary.replace(EMERGENCY_NOTICE, '').trim().slice(-1350)} ${EMERGENCY_NOTICE}`;
    }
  }

  /**
   * Automatic time-based decay of past tool observations (Observation Auto-Decay)
   */
  autoDecayObservations(history: ConversationHistoryItem[] = [], keepRecent: number = 1): void {
    const keep = Math.max(1, Math.floor(Number(keepRecent) || 1));
    if (!Array.isArray(history) || history.length <= keep) return;
    const minLen = this.getConfig().limits.autoDecayMinLength;
    const olderTurns = history.slice(0, -keep);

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
   * chat_summary merge helper — deduplicate exact and turn-prefix-normalized lines and enforce max length cap
   */
  mergeIntoChatSummary(session: any, newSnippet: string, maxChars: number = 1600): void {
    if (!session?.context || !newSnippet) return;
    if (!session.context.layer) session.context.layer = {};
    const cleanNew = newSnippet.trim();
    if (!cleanNew) return;
    const normalizeTurnLine = (line: string) =>
      line.replace(/^\[Turn\s+[^\]]+\]\s*/i, '').replace(/\s+/g, ' ').trim();

    const existing = String(session.context.layer.chat_summary || '').trim();
    const lines = existing
      ? existing.split('\n').map((l) => l.trim()).filter(Boolean)
      : [];

    const newNorm = normalizeTurnLine(cleanNew);
    if (existing.includes(cleanNew) || (newNorm && lines.some((l) => normalizeTurnLine(l) === newNorm))) {
      return;
    }

    lines.push(cleanNew);

    const isPinned = (line: string) => line.startsWith('[Pinned Focus]');
    const pinnedLines = lines.filter(isPinned);
    const rollingLines = lines.filter((l) => !isPinned(l)).slice(-12);

    const cap = Math.max(300, maxChars || 1600);
    const pinnedBlock = pinnedLines.join('\n');
    const rollingBudget = Math.max(0, cap - (pinnedBlock ? pinnedBlock.length + 1 : 0));

    let rollingMerged = rollingLines.join('\n');
    if (rollingMerged.length > rollingBudget) {
      if (rollingBudget <= 0) {
        rollingMerged = '';
      } else {
        rollingMerged = rollingMerged.slice(rollingMerged.length - rollingBudget);
        const firstNewline = rollingMerged.indexOf('\n');
        if (firstNewline > 0 && firstNewline < 150) {
          rollingMerged = rollingMerged.slice(firstNewline + 1);
        }
      }
    }

    let merged = [pinnedBlock, rollingMerged].filter(Boolean).join('\n');
    if (merged.length > cap) {
      merged = merged.slice(0, cap);
    }
    session.context.layer.chat_summary = merged;
  }

  private _buildDeterministicCompactSummary(
    existingSummary: string,
    turnDigestLines: string[],
    focusInstruction?: string,
    maxChars: number = 1200
  ): string {
    const cleanExistingLines = existingSummary
      ? existingSummary
          .replace(/\[Notice: Context window exceeded;[^\]]+\]/g, '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
      : [];

    const uniqueLines: string[] = [];
    const seen = new Set<string>();
    for (const rawLine of [...cleanExistingLines, ...turnDigestLines]) {
      const line = rawLine.trim();
      if (!line || seen.has(line)) continue;
      seen.add(line);
      uniqueLines.push(line);
    }

    const focusClean = String(focusInstruction || '').trim();
    const rawFocusTokens = focusClean.match(/[a-z0-9_=-]{2,}|[\uAC00-\uD7A3]{2,}/gi) || [];
    const stopWords = new Set(['must', 'keep', 'always', 'never', 'with', 'from', 'that', 'this', '반드시', '요약', '보존', '보존해줘', '유지', '유지해줘', '해줘', '조건']);
    const focusTokens = Array.from(
      new Set(
        rawFocusTokens
          .map((t) => t.toLowerCase())
          .filter((t) => !stopWords.has(t))
      )
    );
    // Include numeric substrings embedded in compound tokens like API_PORT=4919 or 300초
    const numericTokens = focusClean.match(/\d{2,}/g) || [];
    for (const num of numericTokens) {
      if (!focusTokens.includes(num)) focusTokens.push(num);
    }

    const decisionPattern = /(?:=|\d{2,}|결정|합의|고정|정책|규칙|필수|타임아웃|포트|\b(?:must|always|never|rule|policy|port|timeout|decision|agreed)\b)/i;

    const scored = uniqueLines.map((line, idx) => {
      const lower = line.toLowerCase();
      const isPinned = line.startsWith('[Pinned Focus]');
      let focusHits = 0;
      for (const tok of focusTokens) {
        if (lower.includes(tok)) focusHits++;
      }
      const isDecisionOrAnchor = idx <= 1 || decisionPattern.test(line);
      const isRecent = idx >= Math.max(0, uniqueLines.length - 4);
      const priority =
        (isPinned ? 1000 : 0) +
        focusHits * 100 +
        (isDecisionOrAnchor ? 15 : 0) +
        (isRecent ? 10 : 0);
      return { idx, line, priority, focusHits };
    });

    const chosenIndices = new Set<number>();
    let usedChars = 0;

    // Select highest-priority lines first (focus/pinned -> decisions/anchors -> recent), keeping chronological order when emitting
    const ranked = [...scored].sort((a, b) => (b.priority - a.priority) || (b.idx - a.idx));
    for (const item of ranked) {
      if (usedChars > 0 && item.priority === 0 && chosenIndices.size >= 4) continue;
      const needed = item.line.length + (chosenIndices.size > 0 ? 1 : 0);
      if (usedChars + needed <= maxChars) {
        chosenIndices.add(item.idx);
        usedChars += needed;
      }
    }

    const assembledLines = scored
      .filter((s) => chosenIndices.has(s.idx))
      .map((s) => s.line);

    let assembled = assembledLines.join('\n');

    if (focusClean) {
      const assembledLower = assembled.toLowerCase();
      const matchedCount = focusTokens.filter((t) => assembledLower.includes(t)).length;
      const enoughCovered = focusTokens.length > 0 && matchedCount >= Math.ceil(focusTokens.length * 0.5);
      const hasPinnedAlready = assembledLines.some((l) => l.startsWith('[Pinned Focus]'));
      if (!enoughCovered && !hasPinnedAlready) {
        const pinnedLine = `[Pinned Focus] ${focusClean.slice(0, 200)}`;
        const candidate = assembled ? `${pinnedLine}\n${assembled}` : pinnedLine;
        assembled = candidate.slice(0, maxChars);
      }
    }

    if (!assembled && uniqueLines.length > 0) {
      assembled = uniqueLines.slice(-4).join('\n').slice(0, maxChars);
    }

    return assembled;
  }

  /**
   * Automatic sliding-window rolling compaction for session history (shared across CLI, Telegram, Web, Runner)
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
          .replace(/<tool_observation[^>]*>[\s\S]*?<\/tool_observation>/gi, '[ToolRun]')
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
   * Explicit session context compaction (for /compact command and autonomous agent compaction)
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
          .replace(/<tool_observation[^>]*>[\s\S]*?<\/tool_observation>/gi, '[ToolRun]')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 110);
        return `[Turn ${t.turn || 'past'}] Q: ${inSnip} -> A: ${outSnip}`;
      });

      const combinedRaw = [
        existingSummary ? `[Existing Summary]\n${existingSummary}` : '',
        turnDigestLines.length > 0 ? `[Turns to Compact (${olderTurns.length} turns)]\n${turnDigestLines.join('\n')}` : '',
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
            ? `\nSpecial preservation instruction (MUST preserve all named values, ports, timeouts, identifiers, and constraints verbatim): ${options.focusInstruction}`
            : '';
          const prompt = `Compress the following past conversation history and summary into a dense, concise summary of at most 6 lines focusing on key decisions, exact numbers/ports/identifiers, user preferences, and ongoing task state.${focusHint}\n\n${combinedRaw.slice(0, 6000)}`;
          const compactTimeoutMs = (configManager as any)?.get
            ? (configManager as any).get(
                'budget.compactTimeoutMs',
                (configManager as any).get('budget.summaryTimeoutMs', 25000)
              )
            : 25000;
          const res = await runWithAbortTimeout(
            (signal) => modelManager.generate(prompt, {
              system: 'You are a context compaction specialist. Remove unnecessary greetings and redundancy, and preserve all core facts, exact numbers, identifiers, and decisions verbatim.',
              modelOverride: options.modelId || session.context?.model,
              sessionId: (session as any)?.sessionId || 'budget-compactor',
              signal,
            }),
            compactTimeoutMs,
            'Compact timeout'
          );
          const text = (res as any)?.text || (typeof res === 'string' ? res : '');
          if (text && text.trim().length > 10) {
            newSummary = text.trim().slice(0, 1200);
            llmSucceeded = true;
          }
        }
      } catch (err: any) {
        logger.debug(`[ContextBudget] compactSessionAsync LLM fallback: ${err.message}`);
      }

      if (!llmSucceeded) {
        newSummary = this._buildDeterministicCompactSummary(
          existingSummary,
          turnDigestLines,
          options.focusInstruction,
          1200
        );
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
   * Safely shrinks <long_term_memory> XML line-by-line during Level 3 compaction so it does not split mid-tag or mid-entity.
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
      // Prevent splitting mid-XML entity (&amp;, etc.) or incomplete tag ('<')
      safeSlice = safeSlice.replace(/&[a-zA-Z0-9#]*$/, '').replace(/<[^>]*$/, '');
      keptLines.push(safeSlice);
    }

    return `<long_term_memory>\n${keptLines.join('\n')}\n... (truncated)\n</long_term_memory>`;
  }
}
