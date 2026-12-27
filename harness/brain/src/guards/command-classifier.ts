// src/guards/command-classifier.ts
// Single Responsibility: Composable Quote-Aware Shell Command Risk Classifier
// Shared by approval-grants.ts and shell-guard.ts (Fail-Closed composition across wrappers & pipelines).

import path from 'path';

export type ShellRiskClass =
  | 'read_only'
  | 'safe_dev'
  | 'mutating'
  | 'critical'
  | 'hardline_blocked';

export interface ShellClassification {
  risk: ShellRiskClass;
  primaryExecutable: string;
  unwrappedCommand: string;
  stages: string[];
  reason?: string;
}

const RISK_RANK: Record<ShellRiskClass, number> = {
  read_only: 1,
  safe_dev: 2,
  mutating: 3,
  critical: 4,
  hardline_blocked: 5,
};

const HARDLINE_SHELL_BLOCKLIST: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /(?:^|[;&|]\s*)rm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/(?:\*|\s|$)|~\/?(?:\s|$)|\$HOME\/?(?:\s|$)|[a-z]:[\\/]{1,2}(?:\*|\s|$))/i,
    reason: 'Catastrophic recursive root/home deletion (rm -rf)',
  },
  {
    pattern: /(?:^|[;&|]\s*)(?:rd|rmdir)\s+\/s\s+\/q\s+[a-z]:[\\/]{1,2}(?:\s|$)/i,
    reason: 'Catastrophic recursive drive deletion (rd /s /q)',
  },
  {
    pattern: /(?:^|[;&|]\s*)remove-item\s+.*-recurse.*(?:[a-z]:[\\/]{1,2}(?:["'\s]|$)|\$env:userprofile)/i,
    reason: 'Catastrophic PowerShell recursive root/profile deletion',
  },
  {
    pattern: /(?:^|[;&|]\s*)(?:mkfs(?:\.[a-z0-9]+)?|format\s+[a-z]:|dd\s+if=.*\bof=\/dev\/(?:sd|nvme|hd|disk))/i,
    reason: 'Raw disk formatting or block device overwrite',
  },
  {
    pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
    reason: 'Shell fork bomb',
  },
  {
    pattern: /(?:^|[;&|]\s*)(?:shutdown|reboot|poweroff|halt)\b/i,
    reason: 'Host system shutdown or reboot',
  },
  {
    pattern: /(?:curl|wget)\s+[^|]+\|\s*(?:sudo\s+)?(?:sh|bash|zsh|pwsh|powershell)\b/i,
    reason: 'Unverified remote script pipe-to-shell execution',
  },
  {
    pattern: /\b(?:iex|invoke-expression)\s*\(\s*(?:irm|iwr|invoke-restmethod|invoke-webrequest)\b/i,
    reason: 'Unverified remote PowerShell script execution (iex/irm)',
  },
];

// Destructive deletions, downloads, remote fetch/exec — NEVER auto-approved even in turbo mode.
const CRITICAL_EXECUTABLES = new Set([
  'rm',
  'del',
  'erase',
  'rd',
  'rmdir',
  'remove-item',
  'ri',
  'clear-content',
  'curl',
  'wget',
  'invoke-webrequest',
  'iwr',
  'invoke-restmethod',
  'irm',
  'start-bitstransfer',
  'bitsadmin',
  'certutil',
  'invoke-expression',
  'iex',
  'start-process',
  'scp',
  'sftp',
  'ftp',
  'nc',
  'ncat',
  'netcat',
]);

const CRITICAL_CONTENT_RE =
  /(?:\b(?:remove-item|clear-content|invoke-webrequest|invoke-restmethod|invoke-expression|start-bitstransfer|bitsadmin|certutil\s+.*-urlcache)\b|\b(?:iwr|irm|iex)\s+|(?:^|[;&|]\s*)(?:rm|del|erase|rd|rmdir|curl|wget)\b|\s-(?:e|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)\b)/i;

const READ_ONLY_EXECUTABLES = new Set([
  'get-childitem',
  'gci',
  'get-item',
  'gi',
  'get-content',
  'gc',
  'get-psdrive',
  'get-location',
  'gl',
  'get-command',
  'get-date',
  'get-process',
  'get-service',
  'test-path',
  'resolve-path',
  'split-path',
  'join-path',
  'select-object',
  'select',
  'select-string',
  'measure-object',
  'sort-object',
  'group-object',
  'format-table',
  'format-list',
  'format-wide',
  'out-string',
  'write-output',
  'write-host',
  'ls',
  'dir',
  'cat',
  'type',
  'head',
  'tail',
  'wc',
  'grep',
  'findstr',
  'pwd',
  'whoami',
  'hostname',
  'where',
  'which',
  'tasklist',
  'ps',
  'uname',
  'ver',
  'echo',
]);

const SAFE_DEV_EXECUTABLES = new Set([
  'node',
  'npm',
  'pnpm',
  'npx',
  'tsx',
  'tsc',
  'python',
  'python3',
  'pytest',
  'pip',
  'uv',
  'cargo',
  'go',
  'git',
  'rg',
  'find',
  'sort',
  'uniq',
  'more',
]);

const MUTATING_GIT_ARGS_RE =
  /(?:^|\s)(?:-(?:d|D|m|M)|--delete|--output(?:=\S*|\s+\S+)?|\b(?:checkout|reset|clean|push|pull|fetch|commit|merge|rebase|stash|rm|mv|apply)\b)(?=\s|$)/i;

const INTERPRETER_EXECUTABLES = new Set(['node', 'python', 'python3', 'npx', 'tsx']);
const SAFE_INTERPRETER_ARGS_RE = /^(?:--?v(?:ersion)?|--?h(?:elp)?|--check)$/i;

const MUTATING_CMDLET_HINT_RE =
  /\b(?:set-content|add-content|out-file|new-item|copy-item|move-item|rename-item|set-itemproperty|remove-item|stop-process|start-process|restart-service|stop-service|invoke-expression|invoke-command|invoke-webrequest|invoke-restmethod|downloadfile|downloadstring|delete\s*\()/i;

function maxRisk(a: ShellRiskClass, b: ShellRiskClass): ShellRiskClass {
  return RISK_RANK[a] >= RISK_RANK[b] ? a : b;
}

export function extractExecutableName(stage: string): string {
  const trimmed = stage.trim();
  const firstToken = trimmed.split(/\s+/)[0] || '';
  return path
    .basename(firstToken.replace(/^["']|["']$/g, ''))
    .replace(/\.(exe|cmd|bat|ps1)$/i, '')
    .toLowerCase();
}

function stripOuterQuotes(value: string): string {
  const s = value.trim();
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      const inner = s.slice(1, -1);
      return first === '"' ? inner.replace(/\\"/g, '"') : inner;
    }
  }
  return s;
}

/**
 * Unwraps common shell wrapper invocations like:
 * - powershell -Command "Get-ChildItem ..."
 * - pwsh -NoProfile -c "..."
 * - cmd /c "dir ..."
 * Returns { command, forcedCriticalReason } so callers remain Fail-Closed on EncodedCommand.
 */
export function unwrapShellWrapper(rawCmd: string): {
  command: string;
  forcedCriticalReason?: string;
} {
  let current = String(rawCmd || '').trim();
  for (let depth = 0; depth < 2; depth++) {
    const psMatch = current.match(
      /^(?:powershell|pwsh)(?:\.exe)?\s+(?:-[a-z]+\s+(?:bypass|hidden|noninteractive|nologo|noprofile|\S+)\s+)*-(?:e|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)\b/i
    );
    if (psMatch) {
      return { command: current, forcedCriticalReason: 'Encoded PowerShell command requires explicit approval' };
    }
    const psCmd = current.match(
      /^(?:powershell|pwsh)(?:\.exe)?\s+(?:-(?:noprofile|nologo|noninteractive|sta|mta)\s+|-(?:executionpolicy|ep|windowstyle)\s+\S+\s+)*-(?:c|command)\s+([\s\S]+)$/i
    );
    if (psCmd && psCmd[1]) {
      current = stripOuterQuotes(psCmd[1]);
      continue;
    }
    const psUnwrappedCheck = current.match(/^(?:powershell|pwsh)(?:\.exe)?\s+([\s\S]+)$/i);
    if (psUnwrappedCheck && !/^-(?:v|version|h|help|\?)$/i.test(psUnwrappedCheck[1].trim())) {
      return { command: current, forcedCriticalReason: 'Unrecognized PowerShell wrapper invocation requires explicit approval' };
    }
    const cmdWrap = current.match(/^cmd(?:\.exe)?\s+\/[ck]\s+([\s\S]+)$/i);
    if (cmdWrap && cmdWrap[1]) {
      current = stripOuterQuotes(cmdWrap[1]);
      continue;
    }
    const shWrap = current.match(/^(?:sh|bash|zsh)(?:\.exe)?\s+(?:-[a-z]*c)\s+([\s\S]+)$/i);
    if (shWrap && shWrap[1]) {
      current = stripOuterQuotes(shWrap[1]);
      continue;
    }
    const otherWrap = current.match(/^(?:cmd|sh|bash|zsh)(?:\.exe)?\s+([\s\S]+)$/i);
    if (otherWrap && !/^--?(?:v|version|h|help)$/i.test(otherWrap[1].trim())) {
      return { command: current, forcedCriticalReason: 'Unrecognized shell wrapper invocation requires explicit approval' };
    }
    break;
  }
  return { command: current };
}

/**
 * Splits a shell string on unquoted |, ;, &&, || while respecting single/double quotes and { ... } blocks.
 */
export function splitShellStages(cmd: string): string[] {
  const stages: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;
  let braceDepth = 0;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    const prev = i > 0 ? cmd[i - 1] : '';

    if (quote) {
      buf += ch;
      if (ch === quote && prev !== '\\' && prev !== '`') {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }

    if (ch === '{') {
      braceDepth++;
      buf += ch;
      continue;
    }
    if (ch === '}' && braceDepth > 0) {
      braceDepth--;
      buf += ch;
      continue;
    }

    if (braceDepth === 0) {
      if (ch === ';' || ch === '\r' || ch === '\n') {
        if (buf.trim()) stages.push(buf.trim());
        buf = '';
        continue;
      }
      if (ch === '&' && cmd[i + 1] === '&') {
        if (buf.trim()) stages.push(buf.trim());
        buf = '';
        i++;
        continue;
      }
      if (ch === '&') {
        // Keep safe fd redirections (2>&1, 1>&2, >&2, &>), split background/chained '&'
        const prevCh = i > 0 ? cmd[i - 1] : '';
        const nextCh = cmd[i + 1] || '';
        const isFdRedirect = prevCh === '>' || nextCh === '>';
        if (!isFdRedirect) {
          if (buf.trim()) stages.push(buf.trim());
          buf = '';
          continue;
        }
      }
      if (ch === '|' && cmd[i + 1] === '|') {
        if (buf.trim()) stages.push(buf.trim());
        buf = '';
        i++;
        continue;
      }
      if (ch === '|') {
        if (buf.trim()) stages.push(buf.trim());
        buf = '';
        continue;
      }
    }

    buf += ch;
  }

  if (buf.trim()) stages.push(buf.trim());
  return stages;
}

function hasUnsafeRedirection(stage: string): boolean {
  // Strip quoted strings before checking for file redirection (> / >>), ignoring PowerShell $_ or ->
  let unquoted = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < stage.length; i++) {
    const ch = stage[i];
    const prev = i > 0 ? stage[i - 1] : '';
    if (quote) {
      if (ch === quote && prev !== '\\' && prev !== '`') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    unquoted += ch;
  }
  return /(?:^|[^-=])>>?(?!&)/.test(unquoted);
}

function classifySingleStage(stage: string): { risk: ShellRiskClass; exe: string; reason?: string } {
  const exe = extractExecutableName(stage);
  if (!exe) return { risk: 'mutating', exe: '' };

  if (CRITICAL_EXECUTABLES.has(exe)) {
    return { risk: 'critical', exe, reason: `Destructive/download/exec command '${exe}' requires confirmation` };
  }
  if (CRITICAL_CONTENT_RE.test(stage)) {
    return { risk: 'critical', exe, reason: 'Embedded destructive/download/encoded expression requires confirmation' };
  }
  if (hasUnsafeRedirection(stage)) {
    return { risk: 'mutating', exe, reason: 'Output redirection writes to disk' };
  }
  if (MUTATING_CMDLET_HINT_RE.test(stage)) {
    return { risk: 'mutating', exe, reason: 'Mutating cmdlet or method detected' };
  }

  // Handle PowerShell Where-Object / ForEach-Object only when block contains no mutating hints
  if (exe === 'where-object' || exe === 'foreach-object' || exe === '?' || exe === '%') {
    if (exe === 'where-object' || exe === '?') {
      return { risk: 'read_only', exe: 'where-object' };
    }
    return { risk: 'mutating', exe };
  }

  if (READ_ONLY_EXECUTABLES.has(exe)) {
    return { risk: 'read_only', exe };
  }

  if (SAFE_DEV_EXECUTABLES.has(exe)) {
    if (exe === 'git') {
      return MUTATING_GIT_ARGS_RE.test(stage)
        ? { risk: 'mutating', exe }
        : { risk: 'safe_dev', exe };
    }
    if (exe === 'find' && /\s-(?:exec|execdir|ok|okdir|delete)\b/i.test(stage)) {
      return { risk: 'mutating', exe, reason: 'find command with exec/delete action requires approval' };
    }
    if (exe === 'npm' && /\s(?:exec|run(?:-script)?|test|t|install|i|ci|uninstall|publish)\b/i.test(stage)) {
      return { risk: 'mutating', exe, reason: 'npm script/package execution requires approval' };
    }
    if (exe === 'pnpm' && /\s(?:dlx|exec|run|test|install|add|remove|publish)\b/i.test(stage)) {
      return { risk: 'mutating', exe, reason: 'pnpm script/package execution requires approval' };
    }
    if (exe === 'cargo' && /\s(?:run|test|install|build)\b/i.test(stage)) {
      return { risk: 'mutating', exe, reason: 'cargo run/test/build executes arbitrary code' };
    }
    if (exe === 'go' && /\s(?:run|test|generate|install)\b/i.test(stage)) {
      return { risk: 'mutating', exe, reason: 'go run/test/generate executes arbitrary code' };
    }
    if (INTERPRETER_EXECUTABLES.has(exe)) {
      const args = stage.trim().split(/\s+/).slice(1);
      const isVersionOrHelp = args.length > 0 && args.every((t) => SAFE_INTERPRETER_ARGS_RE.test(t));
      // Keep interpreter binaries as safe_dev (grant-reusable after first approval, never silently auto-bypassing Tier 4)
      return isVersionOrHelp ? { risk: 'safe_dev', exe } : { risk: 'mutating', exe };
    }
    return { risk: 'safe_dev', exe };
  }

  return { risk: 'mutating', exe };
}

export function classifyShellCommand(rawCmd: string): ShellClassification {
  const original = String(rawCmd || '').trim();
  if (!original) {
    return { risk: 'read_only', primaryExecutable: '', unwrappedCommand: '', stages: [] };
  }

  for (const rule of HARDLINE_SHELL_BLOCKLIST) {
    if (rule.pattern.test(original)) {
      return {
        risk: 'hardline_blocked',
        primaryExecutable: extractExecutableName(original),
        unwrappedCommand: original,
        stages: [original],
        reason: rule.reason,
      };
    }
  }

  const unwrapped = unwrapShellWrapper(original);
  if (unwrapped.forcedCriticalReason) {
    return {
      risk: 'critical',
      primaryExecutable: extractExecutableName(original),
      unwrappedCommand: original,
      stages: [original],
      reason: unwrapped.forcedCriticalReason,
    };
  }

  const cmd = unwrapped.command;
  for (const rule of HARDLINE_SHELL_BLOCKLIST) {
    if (rule.pattern.test(cmd)) {
      return {
        risk: 'hardline_blocked',
        primaryExecutable: extractExecutableName(cmd),
        unwrappedCommand: cmd,
        stages: [cmd],
        reason: rule.reason,
      };
    }
  }

  const stages = splitShellStages(cmd);
  if (stages.length === 0) {
    return { risk: 'mutating', primaryExecutable: extractExecutableName(cmd), unwrappedCommand: cmd, stages: [] };
  }

  let overall: ShellRiskClass = 'read_only';
  let reason: string | undefined;
  const primaryExecutable = extractExecutableName(stages[0]);

  for (const st of stages) {
    const res = classifySingleStage(st);
    if (RISK_RANK[res.risk] > RISK_RANK[overall]) {
      overall = res.risk;
      reason = res.reason;
    }
  }

  // Block arbitrary backtick / $() subshells from being treated as read_only
  if (overall === 'read_only' && /`|\$\(/.test(cmd)) {
    overall = 'mutating';
    reason = 'Subshell expansion detected';
  }

  return {
    risk: overall,
    primaryExecutable,
    unwrappedCommand: cmd,
    stages,
    ...(reason ? { reason } : {}),
  };
}
