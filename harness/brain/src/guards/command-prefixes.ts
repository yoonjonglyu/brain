// src/guards/command-prefixes.ts
// Pure shell tokenization, prefix/wrapper unwrapping, stage splitting, redirection & subshell detection.
// Zero internal imports (prevents any cycle with command-classifier.ts).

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

export interface PrefixStripResult {
  command: string;
  envOverrides: string[];
  wrappers: string[];
  privilegeEscalated: boolean;
  minRisk?: ShellRiskClass;
  isCommandLookupOnly?: boolean;
  forcedEffects: ShellSideEffect[];
}

export const RISK_RANK: Record<ShellRiskClass, number> = {
  read_only: 1,
  safe_dev: 2,
  mutating: 3,
  critical: 4,
  hardline_blocked: 5,
};

export function extractExecutableName(stage: string): string {
  const trimmed = stage.trim();
  const firstToken = trimmed.split(/\s+/)[0] || '';
  return path
    .basename(firstToken.replace(/^["']|["']$/g, ''))
    .replace(/\.(exe|cmd|bat|ps1)$/i, '')
    .toLowerCase();
}

export function stripOuterQuotes(value: string): string {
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

export function tokenizeLeading(input: string): Array<{ raw: string; start: number; end: number }> {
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

/**
 * Iteratively strips env assignments and transparent execution wrapper prefixes
 * (`sudo`, `env`, `command`, `nohup`, `time`, `nice`, `ionice`, `stdbuf`, `timeout`, `xargs`, `&`, `.`)
 * so Hardline & Critical checks cannot be bypassed by leading prefixes.
 */
export function stripLeadingPrefixes(stage: string): PrefixStripResult {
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

    if (/^(?:&|\.)\s+/.test(current)) {
      wrappers.push(current[0]);
      forcedEffects.push('code_exec');
      bumpRisk('mutating');
      current = current.replace(/^(?:&|\.)\s+/, '');
      continue;
    }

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
 * Splits a shell string on unquoted |, ;, &&, ||, &, and newlines while respecting quotes and { ... } blocks.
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
      if (ch === quote && prev !== '\\' && prev !== '`') quote = null;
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

export function hasUnsafeRedirection(stage: string): boolean {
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
export function hasSubshellOrProcessSub(cmd: string): boolean {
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
