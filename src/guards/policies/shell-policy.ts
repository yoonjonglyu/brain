// src/guards/policies/shell-policy.ts
// Enterprise Security Policy for Shell Execution Inspection

export interface ShellSecurityPolicy {
  /**
   * 금지된 셸 구문 (파일 리다이렉션 쓰기, 서브쉘 실행 등)
   */
  disallowedSyntax: RegExp[];

  /**
   * 읽기 전용으로 인가되는 명령어 접두사/정규식 목록
   */
  readOnlyPrefixes: RegExp[];

  /**
   * 변경을 가하는 위험 git 플래그 및 서브명령어 패턴
   */
  disallowedGitArgs: RegExp;
}

export const defaultShellSecurityPolicy: ShellSecurityPolicy = {
  disallowedSyntax: [
    /[>|&]{3,}|>|>>/, // 파일 리다이렉션 쓰기 차단 (>, >>)
    /`|\$\(/,        // 서브쉘 임의 실행 방지
  ],
  readOnlyPrefixes: [
    // git 읽기 전용 서브커맨드
    /^git\s+(log|status|diff|show|branch(\s+--list|\s+-a|\s+-r)?|tag(\s+-l|\s+--list)?|rev-parse|describe)/i,
    // 안전한 디렉터리/파일 조회 및 텍스트 필터 도구
    /^(ls|dir|cat|type|head|tail|wc|grep|findstr|find\s+-name|pwd|whoami)\b/i,
  ],
  disallowedGitArgs: /\b(-d|-D|-m|-M|--delete|checkout|reset|clean|push|pull|fetch|commit|merge|rebase|stash|rm|mv|apply)\b/i,
};

