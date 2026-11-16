// src/guards/shell-guard.ts
// Guardrail: Inspection & Authorization for Read-Only vs. Mutating Shell Commands

import { ShellSecurityPolicy, defaultShellSecurityPolicy } from './policies/shell-policy.js';

export * from './policies/shell-policy.js';

/**
 * 무인 크론 및 읽기 전용 쉘 명령어 판별 (Tier 2 다운그레이드로 자동 수행)
 * git log, git status, git diff, ls, dir, cat, grep 등
 */
export function isReadOnlyShellCommand(
  command: string,
  policy: ShellSecurityPolicy = defaultShellSecurityPolicy
): boolean {
  if (!command || typeof command !== 'string') return false;
  const trimmed = command.trim();
  if (!trimmed) return false;

  // 구문 규칙 검사 (파일 리다이렉션 쓰기, 서브쉘 임의 실행 방지)
  for (const syntaxRegex of policy.disallowedSyntax) {
    if (syntaxRegex.test(trimmed)) {
      return false;
    }
  }

  // 파이프라인 분할
  const stages = trimmed.split('|').map((s) => s.trim()).filter(Boolean);

  for (const stage of stages) {
    const isStageReadOnly = policy.readOnlyPrefixes.some((regex) => regex.test(stage));
    if (!isStageReadOnly) return false;
    if (stage.startsWith('git') && policy.disallowedGitArgs.test(stage)) {
      return false;
    }
  }

  return true;
}

export default isReadOnlyShellCommand;
