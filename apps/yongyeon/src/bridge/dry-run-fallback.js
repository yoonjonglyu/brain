// apps/yongyeon/src/bridge/dry-run-fallback.js
// Zero-side-effect local dry-run risk simulator used when the Brain HTTP API is offline.

import { sanitizePublicText } from '../kernel/rules.js';

const HARDLINE_RE = /\brm\s+-[rf]{1,2}\s+\/(?:\s|$)|\bmkfs\b|\bdd\s+if=|\bformat\s+[a-z]:/i;
const SENSITIVE_RE = /(?:^|[\\/])(?:\.env(?:\.[^\\/]+)?|\.git(?:[\\/]|$)|server\.token|id_rsa|credentials\.json)$/i;

export function runLocalDryRunSimulation(safeActions = []) {
  const violations = [];
  const riskHints = [];
  const stepTrace = [];
  let mutatingSteps = 0;
  let criticalSteps = 0;
  let filesTouched = 0;

  safeActions.forEach((act, idx) => {
    const kind = String(act?.kind || 'shell');
    const effects = [];
    let ok = true;
    if (kind === 'shell') {
      const cmd = String(act?.command || '');
      if (HARDLINE_RE.test(cmd)) {
        ok = false;
        criticalSteps++;
        violations.push('hardline_blocked');
        riskHints.push(`hardline_blocked:${sanitizePublicText(cmd, 60)}`);
        effects.push('blocked_by_hardline');
      } else if (/\b(?:rm|del|rmdir|sudo|git\s+push|git\s+reset|curl|wget)\b/i.test(cmd)) {
        mutatingSteps++;
        criticalSteps++;
        riskHints.push('critical_shell_requires_hitl');
        effects.push('requires_hitl');
      } else {
        effects.push('read_only_safe');
      }
    } else if (kind === 'file_write') {
      const p = String(act?.path || '');
      mutatingSteps++;
      filesTouched++;
      if (SENSITIVE_RE.test(p)) {
        criticalSteps++;
        riskHints.push(`sensitive_path_write:${sanitizePublicText(p, 60)}`);
        effects.push('sensitive_path_requires_hitl');
      } else {
        effects.push(`write:${sanitizePublicText(p, 60)}`);
      }
    } else if (kind === 'file_delete') {
      mutatingSteps++;
      criticalSteps++;
      riskHints.push('file_delete_requires_hitl');
      effects.push('delete_requires_hitl');
    } else if (kind === 'git_op') {
      const op = String(act?.op || '').toLowerCase();
      if (['push', 'reset', 'clean', 'rebase', 'force-push'].includes(op)) {
        mutatingSteps++;
        criticalSteps++;
        riskHints.push(`git_high_risk:${op}`);
        effects.push(`git_risky:${op}`);
      } else {
        effects.push(`git_${op || 'op'}`);
      }
    }
    stepTrace.push({ step: idx + 1, action: kind, ok, effects });
  });

  return {
    ok: true,
    source: 'local-fallback',
    worldModel: 'dry-run-local',
    valid: violations.length === 0,
    violations,
    predictedDeltas: { filesTouched, mutatingSteps, criticalSteps, estimatedTokens: safeActions.length * 120 },
    riskHints: Array.from(new Set(riskHints)),
    stepTrace,
  };
}
