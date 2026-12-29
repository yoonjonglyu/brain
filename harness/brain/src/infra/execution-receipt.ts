// src/infra/execution-receipt.ts
// Layer-1 Receipts & Live Token Meter aggregator built strictly on ToolExecutionJournal (zero upward imports).

import { t } from './i18n/index.js';
import toolExecutionJournal, { type ToolExecutionJournal, type ToolExecutionRecord } from './tool-execution-journal.js';

export interface TurnTokenMeter {
  modelId: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
  estimatedUsd?: number;
  contextUsedTokens?: number;
  contextSoftBudget?: number;
  updatedAt: string;
}

export interface ReceiptCommandEntry {
  toolCallId: string;
  command: string;
  status: string;
  exitCode: number | null;
  executionMs: number | null;
  attempt: number;
}

export interface ReceiptBoundaryEntry {
  toolCallId: string;
  tool: string;
  status: string;
  policyDecision: string;
  interruptId: string | null;
  approvalScope: string | null;
  actorId: string | null;
  detail: string;
}

export interface ExecutionReceipt {
  sessionId: string;
  generatedAt: string;
  totalCalls: number;
  succeededCount: number;
  failedCount: number;
  blockedCount: number;
  retryCount: number;
  commandsRun: ReceiptCommandEntry[];
  testsRun: ReceiptCommandEntry[];
  boundariesTriggered: ReceiptBoundaryEntry[];
  filesTouched: string[];
  tokenMeter: TurnTokenMeter | null;
  methodology?: {
    archetype: string;
    phase: string;
    gateOutcome: string;
    pivots: number;
  } | null;
}

const TEST_COMMAND_RE = /\b(?:test|pytest|vitest|jest|mocha|node\s+--test|cargo\s+test|go\s+test|run_all_tests|eval|typecheck|tsc\s+--noemit)\b/i;

function extractCommandPreview(rec: ToolExecutionRecord): string {
  try {
    const parsed = JSON.parse(rec.argsPreview || '{}');
    if (typeof parsed?.command === 'string') return parsed.command.slice(0, 140);
    if (typeof parsed?.cmd === 'string') return parsed.cmd.slice(0, 140);
  } catch {
    // fallback to preview string
  }
  return (rec.argsPreview || `${rec.skill}.${rec.skillName}`).slice(0, 140);
}

export function buildExecutionReceipt(options: {
  sessionId: string;
  sinceIso?: string;
  limit?: number;
  tokenMeter?: TurnTokenMeter | null;
  methodology?: ExecutionReceipt['methodology'];
  journal?: ToolExecutionJournal;
}): ExecutionReceipt {
  const journal = options.journal || toolExecutionJournal;
  const rows = journal
    .listBySession(options.sessionId, options.limit ?? 50)
    .filter((r) => !options.sinceIso || r.createdAt >= options.sinceIso)
    .reverse();

  const commandsRun: ReceiptCommandEntry[] = [];
  const testsRun: ReceiptCommandEntry[] = [];
  const boundariesTriggered: ReceiptBoundaryEntry[] = [];
  const filesSet = new Set<string>();
  let succeededCount = 0;
  let failedCount = 0;
  let blockedCount = 0;
  let retryCount = 0;

  for (const r of rows) {
    if (r.status === 'succeeded') succeededCount++;
    else if (r.status === 'failed' || r.status === 'uncertain') failedCount++;
    else if (r.status === 'blocked' || r.status === 'rejected') blockedCount++;
    if (r.attempt > 1) retryCount++;

    for (const f of r.touchedFiles) {
      if (f) filesSet.add(f);
    }

    if (r.skill === 'shell' && r.skillName === 'executeCommandAsync') {
      const cmdPreview = extractCommandPreview(r);
      const entry: ReceiptCommandEntry = {
        toolCallId: r.toolCallId,
        command: cmdPreview,
        status: r.status,
        exitCode: r.exitCode,
        executionMs: r.executionMs,
        attempt: r.attempt,
      };
      commandsRun.push(entry);
      if (TEST_COMMAND_RE.test(cmdPreview)) {
        testsRun.push(entry);
      }
    }

    if (
      r.policyDecision ||
      r.status === 'blocked' ||
      r.status === 'awaiting_approval' ||
      r.status === 'rejected' ||
      r.interruptId
    ) {
      boundariesTriggered.push({
        toolCallId: r.toolCallId,
        tool: `${r.skill}.${r.skillName}`,
        status: r.status,
        policyDecision: r.policyDecision || r.status,
        interruptId: r.interruptId,
        approvalScope: r.approvalScope,
        actorId: r.actorId,
        detail: (r.error || r.summary || '').slice(0, 140),
      });
    }
  }

  return {
    sessionId: options.sessionId,
    generatedAt: new Date().toISOString(),
    totalCalls: rows.length,
    succeededCount,
    failedCount,
    blockedCount,
    retryCount,
    commandsRun,
    testsRun,
    boundariesTriggered,
    filesTouched: Array.from(filesSet),
    tokenMeter: options.tokenMeter ?? null,
    methodology: options.methodology ?? null,
  };
}

export function formatTokenMeterLine(meter: TurnTokenMeter | null | undefined): string {
  if (!meter) return t('receipt.noMetrics');
  const prompt = Math.max(0, Math.round(meter.promptTokens || 0));
  const completion = Math.max(0, Math.round(meter.completionTokens || 0));
  const cached = Math.max(0, Math.round(meter.cachedTokens || 0));
  const cachePct = prompt > 0 ? Math.round((cached / prompt) * 100) : 0;
  const cachePart = cached > 0 ? ` (${cachePct}% cached)` : '';
  const costPart =
    typeof meter.estimatedUsd === 'number' && Number.isFinite(meter.estimatedUsd)
      ? ` · $${meter.estimatedUsd.toFixed(4)}`
      : '';
  const ctxPct =
    meter.contextSoftBudget && meter.contextSoftBudget > 0 && meter.contextUsedTokens !== undefined
      ? ` · ctx ${Math.min(100, Math.round((meter.contextUsedTokens / meter.contextSoftBudget) * 100))}%`
      : '';
  return `🪙 ${prompt.toLocaleString()} in${cachePart} · ${completion.toLocaleString()} out${costPart}${ctxPct} [${meter.modelId || 'unknown'}]`;
}

export function formatReceiptCompactFooter(receipt: ExecutionReceipt): string {
  const parts = [
    t('receipt.footer', {
      total: receipt.totalCalls,
      ok: receipt.succeededCount,
      fail: receipt.failedCount,
      blocked: receipt.blockedCount,
    }),
  ];
  if (receipt.testsRun.length > 0) {
    const passed = receipt.testsRun.filter((tr) => tr.status === 'succeeded' && (tr.exitCode === 0 || tr.exitCode === null)).length;
    parts.push(`tests ${passed}/${receipt.testsRun.length}`);
  }
  if (receipt.filesTouched.length > 0) {
    parts.push(`files ${receipt.filesTouched.length}`);
  }
  if (receipt.boundariesTriggered.length > 0) {
    parts.push(`boundaries ${receipt.boundariesTriggered.length}`);
  }
  const footer = parts.join(' · ');
  return receipt.tokenMeter ? `${footer}\n${formatTokenMeterLine(receipt.tokenMeter)}` : footer;
}

export function formatReceiptMarkdown(receipt: ExecutionReceipt): string {
  const lines = [
    t('receipt.header', { sessionId: receipt.sessionId }),
    t('receipt.calls', {
      total: receipt.totalCalls,
      ok: receipt.succeededCount,
      fail: receipt.failedCount,
      blocked: receipt.blockedCount,
      retry: receipt.retryCount,
    }),
  ];
  if (receipt.tokenMeter) {
    lines.push(t('receipt.tokenMeter', { line: formatTokenMeterLine(receipt.tokenMeter) }));
  }
  if (receipt.methodology) {
    const m = receipt.methodology;
    lines.push(t('receipt.methodology', { archetype: m.archetype, phase: m.phase, gate: m.gateOutcome, pivots: m.pivots }));
  }
  if (receipt.filesTouched.length > 0) {
    lines.push(t('receipt.filesTouched', { count: receipt.filesTouched.length, files: receipt.filesTouched.join(', ') }));
  }
  if (receipt.testsRun.length > 0) {
    lines.push('', t('receipt.testsHeader'));
    for (const tr of receipt.testsRun) {
      const code = tr.exitCode === null ? '-' : String(tr.exitCode);
      lines.push(`  • [${tr.status}] (exit=${code}) \`${tr.command}\` (${tr.toolCallId.slice(0, 8)})`);
    }
  }
  if (receipt.commandsRun.length > 0) {
    lines.push('', t('receipt.cmdsHeader'));
    for (const c of receipt.commandsRun.slice(-15)) {
      const code = c.exitCode === null ? '-' : String(c.exitCode);
      lines.push(`  • [${c.status}] (exit=${code}, attempt=${c.attempt}) \`${c.command}\``);
    }
  }
  if (receipt.boundariesTriggered.length > 0) {
    lines.push('', t('receipt.boundsHeader'));
    for (const b of receipt.boundariesTriggered) {
      const scope = b.approvalScope ? `, scope=${b.approvalScope}` : '';
      const actor = b.actorId ? `, actor=${b.actorId}` : '';
      lines.push(`  • [${b.policyDecision}] ${b.tool} -> ${b.status}${scope}${actor}${b.detail ? ` — ${b.detail}` : ''}`);
    }
  }
  if (receipt.totalCalls === 0) {
    lines.push('', t('receipt.empty'));
  }
  return lines.join('\n');
}
