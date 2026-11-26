// src/guards/shell-guard.ts
// Guardrail: Inspection & Authorization for Read-Only vs. Mutating Shell Commands

import { ShellSecurityPolicy, defaultShellSecurityPolicy } from './policies/shell-policy.js';

export * from './policies/shell-policy.js';

/**
 * Identify unattended cron and read-only shell commands (auto-approved via Tier 2 downgrade)
 * e.g., git log, git status, git diff, ls, dir, cat, grep, etc.
 */
export function isReadOnlyShellCommand(
  command: string,
  policy: ShellSecurityPolicy = defaultShellSecurityPolicy
): boolean {
  if (!command || typeof command !== 'string') return false;
  const trimmed = command.trim();
  if (!trimmed) return false;

  // Syntax rule check (prevent file redirection writes and arbitrary subshell execution)
  for (const syntaxRegex of policy.disallowedSyntax) {
    if (syntaxRegex.test(trimmed)) {
      return false;
    }
  }

  // Split pipeline stages
  const stages = trimmed.split('|').map((s) => s.trim()).filter(Boolean);

  for (const stage of stages) {
    const isStageReadOnly = policy.readOnlyPrefixes.some((regex) => regex.test(stage));
    if (!isStageReadOnly) return false;
    if (/^git\b/i.test(stage) && policy.disallowedGitArgs.test(stage)) {
      return false;
    }
    if (/^find\b/i.test(stage) && /(?:^|\s)-(?:delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)\b/i.test(stage)) {
      return false;
    }
  }

  return true;
}

export default isReadOnlyShellCommand;
