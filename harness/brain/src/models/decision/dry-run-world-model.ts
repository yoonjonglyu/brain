// src/models/decision/dry-run-world-model.ts
// Zero-side-effect general-domain WorldModelPort simulator for Brain actions.
// Reuses guards/shell-guard.ts directly — never weakens hardline security boundaries.

import { classifyShellCommand } from '../../guards/shell-guard.js';
import type { WorldModelPort, WorldSimulationResult } from './types.js';

export interface DryRunState {
  workspaceRoot?: string;
  filesTouched?: string[];
  estimatedTokens?: number;
}

export type DryRunAction =
  | { kind: 'shell'; command: string }
  | { kind: 'file_write'; path: string; bytes?: number }
  | { kind: 'file_delete'; path: string }
  | { kind: 'git_op'; op: string; args?: string }
  | { kind: 'http_call'; method: string; url: string };

const SENSITIVE_PATH_RE = /(?:^|[\\/])(?:\.env(?:\.[^\\/]+)?|\.git(?:[\\/]|$)|server\.token|id_rsa|credentials\.json)$/i;

export class DryRunWorldModel implements WorldModelPort<DryRunState, DryRunAction> {
  public readonly kind = 'dry-run-harness' as const;

  public async simulate(
    baseState: DryRunState,
    actions: DryRunAction[],
    maxSteps = 12
  ): Promise<WorldSimulationResult> {
    const violations: string[] = [];
    const riskHints: string[] = [];
    const stepTrace: WorldSimulationResult['stepTrace'] = [];
    const touched = new Set<string>(baseState?.filesTouched || []);
    let filesDeleted = 0;
    let mutatingSteps = 0;
    let criticalSteps = 0;
    let estimatedTokens = Number(baseState?.estimatedTokens || 0);

    const bounded = Array.isArray(actions) ? actions.slice(0, Math.max(1, maxSteps)) : [];

    for (let i = 0; i < bounded.length; i++) {
      const act = bounded[i];
      const effects: string[] = [];
      let ok = true;

      if (act.kind === 'shell') {
        const cls = classifyShellCommand(act.command);
        estimatedTokens += 120;
        if (cls.risk === 'hardline_blocked') {
          ok = false;
          criticalSteps++;
          violations.push('hardline_blocked');
          riskHints.push(`hardline_blocked:${act.command.slice(0, 60)}`);
          effects.push('blocked_by_hardline');
        } else if (cls.risk === 'critical') {
          mutatingSteps++;
          criticalSteps++;
          riskHints.push('critical_shell_requires_hitl');
          effects.push('requires_hitl');
        } else if (cls.risk === 'read_only') {
          effects.push('read_only_safe');
        } else {
          mutatingSteps++;
          effects.push('mutating_shell');
        }
      } else if (act.kind === 'file_write') {
        estimatedTokens += 160;
        mutatingSteps++;
        touched.add(act.path);
        if (SENSITIVE_PATH_RE.test(act.path)) {
          criticalSteps++;
          riskHints.push(`sensitive_path_write:${act.path}`);
          effects.push('sensitive_path_requires_hitl');
        } else {
          effects.push(`write:${act.path}`);
        }
      } else if (act.kind === 'file_delete') {
        estimatedTokens += 100;
        mutatingSteps++;
        criticalSteps++;
        filesDeleted++;
        touched.add(act.path);
        riskHints.push(
          SENSITIVE_PATH_RE.test(act.path)
            ? `sensitive_path_delete:${act.path}`
            : 'file_delete_requires_hitl'
        );
        effects.push(`delete:${act.path}`);
      } else if (act.kind === 'git_op') {
        estimatedTokens += 90;
        const op = String(act.op || '').toLowerCase();
        if (['push', 'reset', 'clean', 'rebase', 'force-push'].includes(op)) {
          mutatingSteps++;
          criticalSteps++;
          riskHints.push(`git_high_risk:${op}`);
          effects.push(`git_risky:${op}`);
        } else if (['status', 'diff', 'log', 'show'].includes(op)) {
          effects.push(`git_read:${op}`);
        } else {
          mutatingSteps++;
          effects.push(`git_mutate:${op}`);
        }
      } else if (act.kind === 'http_call') {
        estimatedTokens += 110;
        const method = String(act.method || 'GET').toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') {
          mutatingSteps++;
          riskHints.push(`http_mutating:${method}`);
        }
        effects.push(`http:${method}`);
      }

      stepTrace.push({
        step: i + 1,
        action: act.kind,
        ok,
        effects,
      });
    }

    return {
      valid: violations.length === 0,
      violations,
      predictedDeltas: {
        filesTouched: touched.size - (baseState?.filesTouched?.length || 0),
        filesDeleted,
        mutatingSteps,
        criticalSteps,
        estimatedTokens,
      },
      riskHints: Array.from(new Set(riskHints)),
      stepTrace,
    };
  }

  public computeError(
    predicted: WorldSimulationResult,
    before: DryRunState,
    after: DryRunState
  ): number {
    const predFiles = Math.max(0, Number(predicted?.predictedDeltas?.filesTouched || 0));
    const actualFiles = Math.max(
      0,
      (after?.filesTouched?.length || 0) - (before?.filesTouched?.length || 0)
    );
    const predTokens = Math.max(0, Number(predicted?.predictedDeltas?.estimatedTokens || 0));
    const actualTokens = Math.max(0, Number(after?.estimatedTokens || 0));
    const fileErr = Math.min(1, Math.abs(predFiles - actualFiles) / Math.max(1, predFiles, actualFiles));
    const tokenErr =
      predTokens === 0 && actualTokens === 0
        ? 0
        : Math.min(1, Math.abs(predTokens - actualTokens) / Math.max(1, predTokens, actualTokens));
    return Number(((fileErr + tokenErr) / 2).toFixed(4));
  }
}
