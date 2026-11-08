// src/guards/shell-guard.ts
// Guardrail: Inspection & Authorization for Read-Only vs. Mutating Shell Commands

/**
 * 무인 크론 및 읽기 전용 쉘 명령어 판별 (Tier 2 다운그레이드로 자동 수행)
 * git log, git status, git diff, ls, dir, cat, grep 등
 */
export function isReadOnlyShellCommand(command: string): boolean {
  if (!command || typeof command !== 'string') return false;
  const trimmed = command.trim();
  if (!trimmed) return false;

  // 파일 리다이렉션 쓰기 차단 (>, >>)
  if (/[>|&]{3,}|>|>>/.test(trimmed)) return false;

  // 서브쉘 임의 실행 방지
  if (/`|\$\(/.test(trimmed)) return false;

  // 파이프라인 분할
  const stages = trimmed.split('|').map((s) => s.trim()).filter(Boolean);

  const readOnlyPrefixes = [
    // git 읽기 전용 서브커맨드
    /^git\s+(log|status|diff|show|branch(\s+--list|\s+-a|\s+-r)?|tag(\s+-l|\s+--list)?|rev-parse|describe)/i,
    // 안전한 디렉터리/파일 조회 및 텍스트 필터 도구
    /^(ls|dir|cat|type|head|tail|wc|grep|findstr|find\s+-name|pwd|whoami)\b/i,
  ];

  // 변경을 가하는 위험 git 플래그/명령어 차단
  const disallowedGitArgs = /\b(-d|-D|-m|-M|--delete|checkout|reset|clean|push|pull|fetch|commit|merge|rebase|stash|rm|mv|apply)\b/i;

  for (const stage of stages) {
    const isStageReadOnly = readOnlyPrefixes.some((regex) => regex.test(stage));
    if (!isStageReadOnly) return false;
    if (stage.startsWith('git') && disallowedGitArgs.test(stage)) {
      return false;
    }
  }

  return true;
}

export default isReadOnlyShellCommand;

