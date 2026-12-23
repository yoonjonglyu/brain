// src/guards/policies/shell-policy.ts
// Enterprise Security Policy for Shell Execution Inspection

export interface ShellSecurityPolicy {
  /**
   * Disallowed shell syntax (file redirection writes, subshell execution, etc.)
   */
  disallowedSyntax: RegExp[];

  /**
   * Command prefixes/regexes authorized as read-only
   */
  readOnlyPrefixes: RegExp[];

  /**
   * Dangerous mutating git flags and subcommand patterns
   */
  disallowedGitArgs: RegExp;
}

export const defaultShellSecurityPolicy: ShellSecurityPolicy = {
  disallowedSyntax: [
    /[>|&]{3,}|>|>>/, // Block file redirection writes (>, >>)
    /&&|\|\||;|[\r\n]/, // Block command chaining & newline injection in read-only inspection
    /`|\$\(/,        // Prevent arbitrary subshell execution
  ],
  readOnlyPrefixes: [
    // Read-only git subcommands
    /^git\s+(--version|-v|log|status|diff|show|branch(\s+--list|\s+-a|\s+-r)?|tag(\s+-l|\s+--list)?|rev-parse|rev-list|describe|ls-files|ls-tree|shortlog|blame|remote(?:\s+(?:-v|show\b.*))?$|config\s+--(?:list|get|show-origin))/i,
    // Safe directory/file inspection and text filter utilities
    /^(ls|dir|cat|type|head|tail|wc|grep|findstr|find\s+-name|pwd|whoami|hostname|where|which|tasklist|ps|uname|ver)\b/i,
  ],
  disallowedGitArgs: /(?:^|\s)(?:-(?:d|D|m|M)|--delete|--output(?:=\S*|\s+\S+)?|\b(?:checkout|reset|clean|push|pull|fetch|commit|merge|rebase|stash|rm|mv|apply)\b)(?=\s|$)/i,
};
