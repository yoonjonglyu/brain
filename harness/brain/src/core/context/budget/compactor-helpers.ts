// src/core/context/budget/compactor-helpers.ts
// Zone B (Atomic Functional): Pure model compaction policy resolution,
// file-path extraction, observation summary extraction, and deterministic turn summary helpers.

import type { ConversationHistoryItem } from 'types';
import type { BudgetConfig } from './types.js';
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
  const budgetScale = Math.max(0.6, Math.min(2.5, budget / 8000));

  const baseL1 = isFlagship ? 1400 : isStandard ? 700 : config.limits.l1MinObservationLength;
  const dynamicL1 = Math.round(baseL1 * Math.min(1.8, Math.max(0.85, budgetScale)));
  const baseL2Turns = isFlagship ? 6 : isStandard ? 4 : config.limits.l2PreserveTurns;
  const extraTurns = budget >= 24000 ? 2 : budget >= 14000 ? 1 : 0;
  const baseSummaryChars = isFlagship ? 8000 : isStandard ? 5000 : 3000;
  const dynamicSummaryChars = Math.min(12000, Math.max(baseSummaryChars, Math.floor(budget * 0.45)));
  const baseL4Chars = isFlagship ? 900 : isStandard ? 600 : 360;
  const dynamicL4Chars = Math.min(1600, Math.max(baseL4Chars, Math.floor(budget * 0.06)));

  return {
    l1MinObservationLength: Math.max(config.limits.l1MinObservationLength, dynamicL1),
    l2PreserveTurns: Math.max(config.limits.l2PreserveTurns, baseL2Turns + (isFlagship || isStandard ? extraTurns : 0)),
    l2SummaryInputChars: dynamicSummaryChars,
    l3LtmCapChars: Math.max(800, Math.min(4800, Math.floor(budget * 0.15))),
    l4PreserveUserTurns: budget >= 20000 && isFlagship ? 3 : isFlagship || isStandard ? 2 : 1,
    l4MaxOutputChars: dynamicL4Chars,
  };
}

export function extractToolObservationSummary(attrs: string, body: string): string {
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

export function extractFilePaths(text: string, maxPaths: number = 4): string[] {
  if (!text) return [];
  const matches =
    text.match(
      /(?:[A-Za-z]:[\\/][^\s'"<>|,;()]+|(?<=\s|^|['"`])(?:\.{1,2}[\\/])?(?:src|tests|config|scripts|skills|scratch|workspace|docs)[\\/][^\s'"<>|,;()]+|[\w.-]+\.(?:ts|tsx|js|mjs|cjs|py|json|md|ndjson|yml|yaml|ps1|sh))/g
    ) || [];
  const unique: string[] = [];
  for (const m of matches) {
    const clean = m.replace(/[.,:;]+$/, '').trim();
    if (clean.length < 3 || clean.length > 140) continue;
    if (!unique.includes(clean)) unique.push(clean);
    if (unique.length >= maxPaths) break;
  }
  return unique;
}

export function buildDeterministicTurnSummary(olderTurns: ConversationHistoryItem[]): string {
  return olderTurns
    .map((t) => {
      const rawIn = String(t.input || '').replace(/\s+/g, ' ').trim();
      const rawOut = String(t.output || '').replace(/\s+/g, ' ').trim();
      const inputSnippet = rawIn.substring(0, 140);
      const outputSnippet = rawOut.substring(0, 200);
      const paths = extractFilePaths(`${rawIn} ${rawOut}`, 3).filter(
        (p) => !inputSnippet.includes(p) && !outputSnippet.includes(p)
      );
      const pathTag = paths.length > 0 ? ` [Paths: ${paths.join(', ')}]` : '';
      return `[Turn ${t.turn || 'past'}]: User asked '${inputSnippet}' -> Result: '${outputSnippet}'${pathTag}`;
    })
    .join('; ');
}

export function elideSingleGiantTurnOutput(turn: ConversationHistoryItem): void {
  if (typeof turn.output === 'string' && turn.output.length > 600) {
    turn.output =
      turn.output.slice(0, 320) +
      '\n...[Middle detailed output compacted]...\n' +
      turn.output.slice(-200);
  }
}
