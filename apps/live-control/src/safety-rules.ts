// apps/live-control/src/safety-rules.ts
// Self-contained desktop safety rules (sensitive windows & risky hotkey gating)

export interface GuardDecision {
  allowed: boolean;
  code?: string;
  reason?: string;
}

export const DEFAULT_BLOCKED_APPS = [
  '1password',
  'keepass',
  'keepassxc',
  'bitwarden',
  'lastpass',
  'dashlane',
  'taskmgr',
  'regedit',
  'mmc',
  'consent',
  'credentialuibroker',
];

export const DEFAULT_BLOCKED_TITLE_PATTERNS = [
  'password',
  'passcode',
  'credit card',
  'checkout',
  'payment',
  '결제',
  '비밀번호',
  '보안 경고',
  'user account control',
  '사용자 계정 컨트롤',
  'authenticator',
  'seed phrase',
  'recovery key',
  'private key',
];

const RISKY_HOTKEY_TOKENS = new Set([
  'ctrl+alt+del',
  'ctrl+alt+delete',
  'ctrl+shift+esc',
  'win+l',
  'win+r',
  'win+x',
  'win+e',
  'win+space',
  'win+q',
  'alt+win+esc',
  'alt+f4',
]);

export function normalizeHotkeyCombo(keys: string): string {
  const aliasMap: Record<string, string> = {
    control: 'ctrl',
    ctl: 'ctrl',
    menu: 'alt',
    meta: 'win',
    super: 'win',
    cmd: 'win',
    command: 'win',
    windows: 'win',
    return: 'enter',
    escape: 'esc',
    del: 'delete',
  };

  const rawParts = String(keys || '')
    .toLowerCase()
    .split(/[+\s]+/)
    .map((p) => aliasMap[p.trim()] || p.trim())
    .filter(Boolean);

  const modOrder = ['ctrl', 'alt', 'shift', 'win'];
  const mods = modOrder.filter((m) => rawParts.includes(m));
  const rest = rawParts.filter((p) => !modOrder.includes(p));
  return [...mods, ...rest].join('+');
}

export function checkWindowAllowed(win?: { processName?: string; title?: string } | null): GuardDecision {
  if (!win) return { allowed: true };
  const proc = String(win.processName || '').toLowerCase().replace(/\.exe$/i, '').trim();
  const title = String(win.title || '').toLowerCase();

  if (proc && DEFAULT_BLOCKED_APPS.some((b) => proc === b || proc.includes(b))) {
    return {
      allowed: false,
      code: 'SENSITIVE_APP_BLOCKED',
      reason: `Blocked sensitive application: ${win.processName}`,
    };
  }
  if (title && DEFAULT_BLOCKED_TITLE_PATTERNS.some((p) => title.includes(p))) {
    return {
      allowed: false,
      code: 'SENSITIVE_WINDOW_TITLE_BLOCKED',
      reason: `Blocked sensitive window title matching safety rule.`,
    };
  }
  return { allowed: true };
}

export function checkHotkeyAllowed(keys: string, allowRisky: boolean = false): GuardDecision {
  if (allowRisky) return { allowed: true };
  const norm = normalizeHotkeyCombo(keys);
  if (RISKY_HOTKEY_TOKENS.has(norm)) {
    return {
      allowed: false,
      code: 'RISKY_HOTKEY_BLOCKED',
      reason: `Risky hotkey combination [${norm}] is blocked in live mode.`,
    };
  }
  return { allowed: true };
}
