// src/guards/command-classifier.ts
// Single Responsibility: Context-Aware, Quote-Aware Shell Command Risk & Side-Effect Classifier
// Shared by approval-grants.ts and shell-guard.ts (Fail-Closed composition across wrappers, prefixes & pipelines).

import path from 'path';

export type ShellRiskClass =
  | 'read_only'
  | 'safe_dev'
  | 'mutating'
  | 'critical'
  | 'hardline_blocked';

export type ShellSideEffect =
  | 'fs_read'
  | 'fs_write'
  | 'fs_delete'
  | 'network'
  | 'process_control'
  | 'code_exec'
  | 'privilege_escalation'
  | 'state_change'
  | 'unknown';

export interface ShellExecutionContext {
  cwdChanged: boolean;
  targetCwd?: string;
  envOverrides: string[];
  privilegeEscalated: boolean;
  hasSubshell: boolean;
  hasRedirection: boolean;
  wrappers: string[];
}

export interface ShellClassification {
  risk: ShellRiskClass;
  primaryExecutable: string;
  unwrappedCommand: string;
  stages: string[];
  sideEffects: ShellSideEffect[];
  context: ShellExecutionContext;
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
const DELETE_EXECUTABLES = new Set([
  'rm',
  'del',
  'erase',
  'rd',
  'rmdir',
  'remove-item',
  'ri',
  'clear-content',
]);

const NETWORK_EXECUTABLES = new Set([
  'curl',
  'wget',
  'invoke-webrequest',
  'iwr',
  'invoke-restmethod',
  'irm',
  'start-bitstransfer',
  'bitsadmin',
  'scp',
  'sftp',
  'ftp',
  'nc',
  'ncat',
  'netcat',
]);

const CRITICAL_EXEC_EXECUTABLES = new Set([
  'certutil',
  'invoke-expression',
  'iex',
  'start-process',
]);

const CRITICAL_EXECUTABLES = new Set([
  ...DELETE_EXECUTABLES,
  ...NETWORK_EXECUTABLES,
  ...CRITICAL_EXEC_EXECUTABLES,
]);

const PROCESS_CONTROL_EXECUTABLES = new Set([
  'kill',
  'pkill',
  'killall',
  'taskkill',
  'stop-process',
  'restart-service',
  'stop-service',
]);

const CWD_CHANGE_EXECUTABLES = new Set(['cd', 'pushd', 'popd', 'set-location', 'sl']);
const STATE_CHANGE_EXECUTABLES = new Set(['export', 'set', 'setx', 'unset', 'alias']);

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

const INTERPRETER_EXECUTABLES = new Set(['node', 'python', 'python3', 'npx', 'tsx']);
const SAFE_INTERPRETER_ARGS_RE = /^(?:--?v(?:ersion)?|--?h(?:elp)?|--check)$/i;

const MUTATING_CMDLET_HINT_RE =
  /\b(?:set-content|add-content|out-file|new-item|copy-item|move-item|rename-item|set-itemproperty|remove-item|stop-process|start-process|restart-service|stop-service|invoke-expression|invoke-command|invoke-webrequest|invoke-restmethod|downloadfile|downloadstring|delete\s*\()/i;

const DANGEROUS_PS_BLOCK_RE =
  /(?:::|\[(?:system|net|io|diagnostics|reflection|management|runtime)\.|new-object\b|&\s|\biex\b|\binvoke-|[;]|(?<![!<>=])=(?!=)|\+=|-=|\+\+|--)/i;

const DANGEROUS_GIT_GLOBAL_OPTS_RE =
  /(?:^|\s)(?:-c\b|--config-env(?:=|\s)|\s*--exec-path(?:=|\s)|--git-dir(?:=|\s)|--work-tree(?:=|\s)|--upload-pack(?:=|\s)|--receive-pack(?:=|\s)|--ext-cmd(?:=|\s))/i;

const MUTATING_GIT_ARGS_RE =
  /(?:^|\s)(?:-(?:d|D|m|M)|--delete|--output(?:=\S*|\s+\S+)?|\b(?:checkout|reset|clean|push|pull|fetch|commit|merge|rebase|stash|rm|mv|apply|clone|submodule|archive|bundle|filter-branch|gc|repack|worktree|bisect|credential)\b)(?=\s|$)/i;

const STRICT_READONLY_GIT_SUBCOMMANDS = new Set([
  '--version',
  '-v',
  'status',
  'log',
  'diff',
  'show',
  'rev-parse',
  'rev-list',
  'describe',
  'ls-files',
  'ls-tree',
  'shortlog',
  'blame',
]);

function addEffect(effects: Set<ShellSideEffect>, effect: ShellSideEffect): void {
  effects.add(effect);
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

function tokenizeLeading(input: string): Array<{ raw: string; start: number; end: number }> {
  const tokens: Array<{ raw: string; start: number; end: number }> = [];
  let i = 0;
  const len = input.length;
  while (i < len) {
    while (i < len && /\s/.test(input[i])) i++;
    if (i >= len) break;
    const start = i;
    let quote: '"' | "'" | null = null;
    while (i < len) {
      const ch = input[i];
      const prev = i > start ? input[i - 1] : '';
      if (quote) {
        if (ch === quote && prev !== '\\' && prev !== '`') quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
        continue;
      }
      if (/\s/.test(ch)) break;
      i++;
    }
    tokens.push({ raw: input.slice(start, i), start, end: i });
  }
  return tokens;
}

interface PrefixStripResult {
  command: string;
  envOverrides: string[];
  wrappers: string[];
  privilegeEscalated: boolean;
  minRisk?: ShellRiskClass;
  isCommandLookupOnly?: boolean;
  forcedEffects: ShellSideEffect[];
}

/**
 * Iteratively strips env assignments and transparent execution wrapper prefixes
 * (`sudo`, `env`, `command`, `nohup`, `time`, `nice`, `ionice`, `stdbuf`, `timeout`, `xargs`, `&`, `.`)
 * so Hardline & Critical checks cannot be bypassed by leading prefixes.
 */
function stripLeadingPrefixes(stage: string): PrefixStripResult {
  let current = stage.trim();
  const envOverrides: string[] = [];
  const wrappers: string[] = [];
  const forcedEffects: ShellSideEffect[] = [];
  let privilegeEscalated = false;
  let minRisk: ShellRiskClass | undefined;
  let isCommandLookupOnly = false;

  const bumpRisk = (r: ShellRiskClass) => {
    if (!minRisk || RISK_RANK[r] > RISK_RANK[minRisk]) minRisk = r;
  };

  for (let depth = 0; depth < 8; depth++) {
    current = current.trim();
    if (!current) break;

    // PowerShell call operator `& cmd` or dot-sourcing `. script`
    if (/^(?:&|\.)\s+/.test(current)) {
      const op = current[0];
      wrappers.push(op);
      forcedEffects.push('code_exec');
      bumpRisk('mutating');
      current = current.replace(/^(?:&|\.)\s+/, '');
      continue;
    }

    // Leading VAR=value assignments
    const envAssignMatch = current.match(/^([A-Za-z_][A-Za-z0-9_]*)=(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s]*)\s+([\s\S]+)$/);
    if (envAssignMatch) {
      envOverrides.push(envAssignMatch[1]);
      forcedEffects.push('state_change');
      current = envAssignMatch[2];
      continue;
    }

    const tokens = tokenizeLeading(current);
    if (tokens.length === 0) break;
    const head = path
      .basename(tokens[0].raw.replace(/^["']|["']$/g, ''))
      .replace(/\.(exe|cmd|bat|ps1)$/i, '')
      .toLowerCase();

    if (head === 'sudo') {
      wrappers.push('sudo');
      privilegeEscalated = true;
      forcedEffects.push('privilege_escalation');
      bumpRisk('critical');
      let idx = 1;
      while (idx < tokens.length) {
        const t = tokens[idx].raw;
        if (t === '--') { idx++; break; }
        if (/^-[ugChpRT]$/.test(t)) { idx += 2; continue; }
        if (/^-[a-zA-Z]+$/.test(t)) { idx++; continue; }
        break;
      }
      current = idx < tokens.length ? current.slice(tokens[idx].start) : '';
      continue;
    }

    if (head === 'env') {
      wrappers.push('env');
      let idx = 1;
      while (idx < tokens.length) {
        const t = tokens[idx].raw;
        if (t === '--') { idx++; break; }
        if (t === '-u' || t === '-C' || t === '-S') { idx += 2; continue; }
        if (/^-[a-zA-Z0-9]+$/.test(t)) { idx++; continue; }
        const kv = t.match(/^([A-Za-z_][A-Za-z0-9_]*)=/);
        if (kv) {
          envOverrides.push(kv[1]);
          forcedEffects.push('state_change');
          idx++;
          continue;
        }
        break;
      }
      current = idx < tokens.length ? current.slice(tokens[idx].start) : '';
      continue;
    }

    if (head === 'command') {
      wrappers.push('command');
      let idx = 1;
      let lookupOnly = false;
      while (idx < tokens.length) {
        const t = tokens[idx].raw;
        if (t === '--') { idx++; break; }
        if (t === '-v' || t === '-V') { lookupOnly = true; idx++; continue; }
        if (t === '-p') { idx++; continue; }
        break;
      }
      if (lookupOnly) {
        isCommandLookupOnly = true;
        break;
      }
      current = idx < tokens.length ? current.slice(tokens[idx].start) : '';
      continue;
    }

    if (head === 'nohup' || head === 'time') {
      wrappers.push(head);
      let idx = 1;
      while (idx < tokens.length && /^-[a-zA-Z]+$/.test(tokens[idx].raw)) idx++;
      if (tokens[idx]?.raw === '--') idx++;
      current = idx < tokens.length ? current.slice(tokens[idx].start) : '';
      continue;
    }

    if (head === 'nice' || head === 'ionice') {
      wrappers.push(head);
      let idx = 1;
      while (idx < tokens.length) {
        const t = tokens[idx].raw;
        if (t === '--') { idx++; break; }
        if (/^-[ncp]$/.test(t)) { idx += 2; continue; }
        if (/^-[a-zA-Z0-9]+$/.test(t)) { idx++; continue; }
        break;
      }
      current = idx < tokens.length ? current.slice(tokens[idx].start) : '';
      continue;
    }

    if (head === 'stdbuf') {
      wrappers.push('stdbuf');
      let idx = 1;
      while (idx < tokens.length) {
        const t = tokens[idx].raw;
        if (t === '--') { idx++; break; }
        if (/^-[ioe]\S+$/.test(t)) { idx++; continue; }
        if (/^-[ioe]$/.test(t)) { idx += 2; continue; }
        break;
      }
      current = idx < tokens.length ? current.slice(tokens[idx].start) : '';
      continue;
    }

    if (head === 'timeout') {
      wrappers.push('timeout');
      let idx = 1;
      while (idx < tokens.length) {
        const t = tokens[idx].raw;
        if (t === '--') { idx++; break; }
        if (t === '-k' || t === '-s' || t === '--kill-after' || t === '--signal') { idx += 2; continue; }
        if (t.startsWith('-')) { idx++; continue; }
        break;
      }
      // Consume duration token (e.g., 10, 10s, 5m)
      if (idx < tokens.length && /^\d+(?:\.\d+)?[smhd]?$/i.test(tokens[idx].raw)) {
        idx++;
      }
      current = idx < tokens.length ? current.slice(tokens[idx].start) : '';
      continue;
    }

    if (head === 'xargs') {
      wrappers.push('xargs');
      bumpRisk('mutating');
      forcedEffects.push('code_exec');
      let idx = 1;
      while (idx < tokens.length) {
        const t = tokens[idx].raw;
        if (t === '--') { idx++; break; }
        if (/^-[nPLIEdLs]$/.test(t)) { idx += 2; continue; }
        if (/^-[a-zA-Z0-9]+$/.test(t) || t.startsWith('--')) { idx++; continue; }
        break;
      }
      current = idx < tokens.length ? current.slice(tokens[idx].start) : '';
      continue;
    }

    break;
  }

  return {
    command: current.trim(),
    envOverrides,
    wrappers,
    privilegeEscalated,
    minRisk,
    isCommandLookupOnly,
    forcedEffects,
  };
}

/**
 * Unwraps common shell wrapper invocations like:
 * - powershell -Command "Get-ChildItem ..."
 * - pwsh -NoProfile -c "..."
 * - cmd /c "dir ..."
 * Returns { command, forcedCriticalReason, wrappers } so callers remain Fail-Closed on EncodedCommand.
 */
export function unwrapShellWrapper(rawCmd: string): {
  command: string;
  forcedCriticalReason?: string;
  wrappers?: string[];
} {
  let current = String(rawCmd || '').trim();
  const wrappers: string[] = [];
  for (let depth = 0; depth < 2; depth++) {
    const psMatch = current.match(
      /^(?:powershell|pwsh)(?:\.exe)?\s+(?:-[a-z]+\s+(?:bypass|hidden|noninteractive|nologo|noprofile|\S+)\s+)*-(?:e|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)\b/i
    );
    if (psMatch) {
      wrappers.push('powershell-encoded');
      return { command: current, forcedCriticalReason: 'Encoded PowerShell command requires explicit approval', wrappers };
    }
    const psCmd = current.match(
      /^(?:powershell|pwsh)(?:\.exe)?\s+(?:-(?:noprofile|nologo|noninteractive|sta|mta)\s+|-(?:executionpolicy|ep|windowstyle)\s+\S+\s+)*-(?:c|command)\s+([\s\S]+)$/i
    );
    if (psCmd && psCmd[1]) {
      wrappers.push('powershell');
      current = stripOuterQuotes(psCmd[1]);
      continue;
    }
    const psUnwrappedCheck = current.match(/^(?:powershell|pwsh)(?:\.exe)?\s+([\s\S]+)$/i);
    if (psUnwrappedCheck && !/^-(?:v|version|h|help|\?)$/i.test(psUnwrappedCheck[1].trim())) {
      wrappers.push('powershell');
      return { command: current, forcedCriticalReason: 'Unrecognized PowerShell wrapper invocation requires explicit approval', wrappers };
    }
    const cmdWrap = current.match(/^cmd(?:\.exe)?\s+\/[ck]\s+([\s\S]+)$/i);
    if (cmdWrap && cmdWrap[1]) {
      wrappers.push('cmd');
      current = stripOuterQuotes(cmdWrap[1]);
      continue;
    }
    const shWrap = current.match(/^(?:sh|bash|zsh)(?:\.exe)?\s+(?:-[a-z]*c)\s+([\s\S]+)$/i);
    if (shWrap && shWrap[1]) {
      wrappers.push('sh');
      current = stripOuterQuotes(shWrap[1]);
      continue;
    }
    const otherWrap = current.match(/^(?:cmd|sh|bash|zsh)(?:\.exe)?\s+([\s\S]+)$/i);
    if (otherWrap && !/^--?(?:v|version|h|help)$/i.test(otherWrap[1].trim())) {
      wrappers.push('shell-wrapper');
      return { command: current, forcedCriticalReason: 'Unrecognized shell wrapper invocation requires explicit approval', wrappers };
    }
    break;
  }
  return { command: current, wrappers };
}

/**
 * Splits a shell string on unquoted |, ;, &&, ||, &, and newlines while respecting single/double quotes and { ... } blocks.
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

/**
 * Detects backticks, `$(...)`, `<(...)`, and `>(...)` outside single-quoted literals.
 * Double-quoted `"$(...)"` IS evaluated by bash/zsh/PowerShell and therefore flagged.
 */
function hasSubshellOrProcessSub(cmd: string): boolean {
  let visible = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    const prev = i > 0 ? cmd[i - 1] : '';
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === '"' && prev !== '\\' && prev !== '`') {
        quote = null;
        continue;
      }
      visible += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    visible += ch;
  }
  return /`|\$\(|<\(|>\(/.test(visible);
}

function classifyGitStage(stage: string): { risk: ShellRiskClass; effects: ShellSideEffect[]; reason?: string } {
  if (DANGEROUS_GIT_GLOBAL_OPTS_RE.test(stage)) {
    return {
      risk: 'mutating',
      effects: ['code_exec'],
      reason: 'Git global config/exec override flag requires approval',
    };
  }
  if (MUTATING_GIT_ARGS_RE.test(stage)) {
    const effects: ShellSideEffect[] = [];
    if (/\b(?:push|pull|fetch|clone|remote)\b/i.test(stage)) effects.push('network');
    if (/\b(?:clean|rm)\b|(?:^|\s)(?:-D|--delete)(?=\s|$)/i.test(stage)) effects.push('fs_delete');
    if (effects.length === 0) effects.push('fs_write');
    return { risk: 'mutating', effects };
  }

  const tokens = tokenizeLeading(stage).map((t) => stripOuterQuotes(t.raw));
  const sub = (tokens[1] || '').toLowerCase();
  const rest = tokens.slice(2);

  if (STRICT_READONLY_GIT_SUBCOMMANDS.has(sub)) {
    return { risk: 'read_only', effects: ['fs_read'] };
  }
  if (sub === 'branch') {
    const isRead = rest.length === 0 || rest.every((a) => /^(?:--list|-a|-r|--all|--remotes|--show-current|-v|-vv|--verbose)$/i.test(a));
    return isRead ? { risk: 'read_only', effects: ['fs_read'] } : { risk: 'mutating', effects: ['fs_write'] };
  }
  if (sub === 'tag') {
    const isRead = rest.length === 0 || rest.every((a) => /^(?:-l|--list|--sort=\S+|-n\d*)$/i.test(a));
    return isRead ? { risk: 'read_only', effects: ['fs_read'] } : { risk: 'mutating', effects: ['fs_write'] };
  }
  if (sub === 'remote') {
    const subArg = (rest[0] || '').toLowerCase();
    if (!subArg || subArg === '-v' || subArg === '--verbose' || subArg === 'show') {
      return { risk: 'read_only', effects: ['fs_read'] };
    }
    return { risk: 'mutating', effects: ['network', 'state_change'] };
  }
  if (sub === 'config') {
    const isRead =
      rest.some((a) => /^--(?:list|get|show-origin)$/i.test(a)) &&
      !rest.some((a) => /^--(?:global|system|add|unset|unset-all|replace-all|remove-section|rename-section|edit)$/i.test(a));
    return isRead ? { risk: 'read_only', effects: ['fs_read'] } : { risk: 'mutating', effects: ['state_change'] };
  }

  return { risk: 'mutating', effects: ['unknown'] };
}

function checkHardline(text: string): { matched: boolean; reason?: string } {
  for (const rule of HARDLINE_SHELL_BLOCKLIST) {
    if (rule.pattern.test(text)) {
      return { matched: true, reason: rule.reason };
    }
  }
  return { matched: false };
}

function classifySingleStage(
  rawStage: string,
  context: ShellExecutionContext,
  allEffects: Set<ShellSideEffect>
): { risk: ShellRiskClass; exe: string; reason?: string } {
  const stripped = stripLeadingPrefixes(rawStage);
  for (const envVar of stripped.envOverrides) {
    if (!context.envOverrides.includes(envVar)) context.envOverrides.push(envVar);
  }
  for (const w of stripped.wrappers) {
    if (!context.wrappers.includes(w)) context.wrappers.push(w);
  }
  for (const ef of stripped.forcedEffects) {
    addEffect(allEffects, ef);
  }
  if (stripped.privilegeEscalated) {
    context.privilegeEscalated = true;
  }

  const stage = stripped.command;
  if (stage) {
    const hardCheck = checkHardline(stage);
    if (hardCheck.matched) {
      return { risk: 'hardline_blocked', exe: extractExecutableName(stage), reason: hardCheck.reason };
    }
  }

  if (stripped.isCommandLookupOnly) {
    addEffect(allEffects, 'fs_read');
    return { risk: 'read_only', exe: 'command' };
  }

  const exe = extractExecutableName(stage);
  if (!exe) {
    addEffect(allEffects, 'unknown');
    return { risk: stripped.minRisk || 'mutating', exe: '' };
  }

  const finalize = (risk: ShellRiskClass, reason?: string) => {
    const finalRisk = stripped.minRisk && RISK_RANK[stripped.minRisk] > RISK_RANK[risk] ? stripped.minRisk : risk;
    return { risk: finalRisk, exe, ...(reason ? { reason } : {}) };
  };

  if (CWD_CHANGE_EXECUTABLES.has(exe)) {
    context.cwdChanged = true;
    const tokens = tokenizeLeading(stage).map((t) => stripOuterQuotes(t.raw));
    const target = tokens.slice(1).find((t) => t && !t.startsWith('-'));
    if (target) context.targetCwd = target;
    addEffect(allEffects, 'state_change');
    return finalize('mutating', 'Directory context change (cd/pushd/Set-Location) alters subsequent command scope');
  }

  if (STATE_CHANGE_EXECUTABLES.has(exe)) {
    addEffect(allEffects, 'state_change');
    return finalize('mutating', 'Environment or shell state mutation requires approval');
  }

  if (DELETE_EXECUTABLES.has(exe)) {
    addEffect(allEffects, 'fs_delete');
    return finalize('critical', `Destructive delete command '${exe}' requires confirmation`);
  }
  if (NETWORK_EXECUTABLES.has(exe)) {
    addEffect(allEffects, 'network');
    return finalize('critical', `Network command '${exe}' requires confirmation`);
  }
  if (CRITICAL_EXEC_EXECUTABLES.has(exe)) {
    addEffect(allEffects, 'code_exec');
    return finalize('critical', `Dynamic execution command '${exe}' requires confirmation`);
  }
  if (CRITICAL_CONTENT_RE.test(stage)) {
    if (/\b(?:remove-item|clear-content|rm|del|erase|rd|rmdir)\b/i.test(stage)) addEffect(allEffects, 'fs_delete');
    else if (/\b(?:invoke-webrequest|invoke-restmethod|iwr|irm|curl|wget|start-bitstransfer|bitsadmin)\b/i.test(stage)) addEffect(allEffects, 'network');
    else addEffect(allEffects, 'code_exec');
    return finalize('critical', 'Embedded destructive/download/encoded expression requires confirmation');
  }
  if (PROCESS_CONTROL_EXECUTABLES.has(exe)) {
    addEffect(allEffects, 'process_control');
    return finalize('mutating', `Process/service control command '${exe}' requires approval`);
  }
  if (hasUnsafeRedirection(stage)) {
    context.hasRedirection = true;
    addEffect(allEffects, 'fs_write');
    return finalize('mutating', 'Output redirection writes to disk');
  }
  if (MUTATING_CMDLET_HINT_RE.test(stage)) {
    addEffect(allEffects, 'fs_write');
    return finalize('mutating', 'Mutating cmdlet or method detected');
  }

  // Handle PowerShell Where-Object / ForEach-Object with strict script-block inspection
  if (exe === 'where-object' || exe === 'foreach-object' || exe === '?' || exe === '%') {
    if (exe === 'where-object' || exe === '?') {
      const braceStart = stage.indexOf('{');
      const braceEnd = stage.lastIndexOf('}');
      const block = braceStart >= 0 && braceEnd > braceStart ? stage.slice(braceStart + 1, braceEnd) : '';
      if (block && DANGEROUS_PS_BLOCK_RE.test(block)) {
        addEffect(allEffects, 'code_exec');
        return finalize('mutating', 'PowerShell Where-Object block contains potentially mutating or dynamic expression');
      }
      addEffect(allEffects, 'fs_read');
      return finalize('read_only');
    }
    addEffect(allEffects, 'code_exec');
    return finalize('mutating');
  }

  if (READ_ONLY_EXECUTABLES.has(exe)) {
    addEffect(allEffects, 'fs_read');
    return finalize('read_only');
  }

  if (SAFE_DEV_EXECUTABLES.has(exe)) {
    if (exe === 'git') {
      const g = classifyGitStage(stage);
      for (const ef of g.effects) addEffect(allEffects, ef);
      return finalize(g.risk, g.reason);
    }
    if (exe === 'find' && /\s-(?:exec|execdir|ok|okdir|delete|fprint0?|fprintf|fls)\b/i.test(stage)) {
      addEffect(allEffects, /\s-delete\b/i.test(stage) ? 'fs_delete' : 'code_exec');
      return finalize('mutating', 'find command with exec/delete action requires approval');
    }
    if (exe === 'find' || exe === 'rg' || exe === 'sort' || exe === 'uniq' || exe === 'more') {
      addEffect(allEffects, 'fs_read');
      return finalize('safe_dev');
    }
    if (exe === 'npm' && /\s(?:exec|run(?:-script)?|test|t|install|i|ci|uninstall|publish)\b/i.test(stage)) {
      addEffect(allEffects, 'code_exec');
      return finalize('mutating', 'npm script/package execution requires approval');
    }
    if (exe === 'pnpm' && /\s(?:dlx|exec|run|test|install|add|remove|publish)\b/i.test(stage)) {
      addEffect(allEffects, 'code_exec');
      return finalize('mutating', 'pnpm script/package execution requires approval');
    }
    if (exe === 'cargo' && /\s(?:run|test|install|build)\b/i.test(stage)) {
      addEffect(allEffects, 'code_exec');
      return finalize('mutating', 'cargo run/test/build executes arbitrary code');
    }
    if (exe === 'go' && /\s(?:run|test|generate|install)\b/i.test(stage)) {
      addEffect(allEffects, 'code_exec');
      return finalize('mutating', 'go run/test/generate executes arbitrary code');
    }
    if (INTERPRETER_EXECUTABLES.has(exe)) {
      const args = stage.trim().split(/\s+/).slice(1);
      const isVersionOrHelp = args.length > 0 && args.every((t) => SAFE_INTERPRETER_ARGS_RE.test(t));
      if (isVersionOrHelp) {
        addEffect(allEffects, 'fs_read');
        return finalize('safe_dev');
      }
      addEffect(allEffects, 'code_exec');
      return finalize('mutating');
    }
    addEffect(allEffects, 'code_exec');
    return finalize('safe_dev');
  }

  addEffect(allEffects, 'unknown');
  return finalize('mutating');
}

export function classifyShellCommand(rawCmd: string): ShellClassification {
  const original = String(rawCmd || '').trim();
  const context: ShellExecutionContext = {
    cwdChanged: false,
    envOverrides: [],
    privilegeEscalated: false,
    hasSubshell: false,
    hasRedirection: false,
    wrappers: [],
  };
  const allEffects = new Set<ShellSideEffect>();

  if (!original) {
    return {
      risk: 'read_only',
      primaryExecutable: '',
      unwrappedCommand: '',
      stages: [],
      sideEffects: [],
      context,
    };
  }

  const origHard = checkHardline(original);
  if (origHard.matched) {
    return {
      risk: 'hardline_blocked',
      primaryExecutable: extractExecutableName(original),
      unwrappedCommand: original,
      stages: [original],
      sideEffects: ['fs_delete', 'code_exec'],
      context,
      reason: origHard.reason,
    };
  }

  const unwrapped = unwrapShellWrapper(original);
  if (unwrapped.wrappers) {
    for (const w of unwrapped.wrappers) {
      if (!context.wrappers.includes(w)) context.wrappers.push(w);
    }
  }
  if (unwrapped.forcedCriticalReason) {
    return {
      risk: 'critical',
      primaryExecutable: extractExecutableName(original),
      unwrappedCommand: original,
      stages: [original],
      sideEffects: ['code_exec'],
      context,
      reason: unwrapped.forcedCriticalReason,
    };
  }

  const cmd = unwrapped.command;
  const cmdHard = checkHardline(cmd);
  if (cmdHard.matched) {
    return {
      risk: 'hardline_blocked',
      primaryExecutable: extractExecutableName(cmd),
      unwrappedCommand: cmd,
      stages: [cmd],
      sideEffects: ['fs_delete', 'code_exec'],
      context,
      reason: cmdHard.reason,
    };
  }

  const stages = splitShellStages(cmd);
  if (stages.length === 0) {
    return {
      risk: 'mutating',
      primaryExecutable: extractExecutableName(cmd),
      unwrappedCommand: cmd,
      stages: [],
      sideEffects: ['unknown'],
      context,
    };
  }

  let overall: ShellRiskClass = 'read_only';
  let reason: string | undefined;
  const firstStripped = stripLeadingPrefixes(stages[0]);
  const primaryExecutable = extractExecutableName(firstStripped.command || stages[0]);

  for (const st of stages) {
    const res = classifySingleStage(st, context, allEffects);
    if (res.risk === 'hardline_blocked') {
      return {
        risk: 'hardline_blocked',
        primaryExecutable: res.exe || primaryExecutable,
        unwrappedCommand: cmd,
        stages,
        sideEffects: Array.from(allEffects),
        context,
        reason: res.reason,
      };
    }
    if (RISK_RANK[res.risk] > RISK_RANK[overall]) {
      overall = res.risk;
      reason = res.reason;
    }
  }

  // Block arbitrary backtick / $() subshells and <() / >() process substitutions across read_only & safe_dev
  if (hasSubshellOrProcessSub(cmd)) {
    context.hasSubshell = true;
    addEffect(allEffects, 'code_exec');
    if (overall === 'read_only' || overall === 'safe_dev') {
      overall = 'mutating';
      reason = 'Subshell or process substitution detected';
    }
  }

  return {
    risk: overall,
    primaryExecutable,
    unwrappedCommand: cmd,
    stages,
    sideEffects: Array.from(allEffects),
    context,
    ...(reason ? { reason } : {}),
  };
}
