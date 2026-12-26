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
