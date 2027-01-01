// src/infra/backup/scope-catalog.ts
// Single Source of Truth mapping Brain Backup/Reset scopes to filesystem paths.
// Secrets (.env, *.token, *.key, *.pem) and ephemeral WAL/SHM/PID files are strictly excluded.

import fs from 'fs';
import path from 'path';
import type { BackupScope, ScopeDefinition } from './types.js';

export const SECRET_OR_EPHEMERAL_BASENAME_RE =
  /^(?:\.env(?:\..+)?|.*\.token|.*\.pid|.*-wal|.*-shm|.*\.bak|.*\.tmp|Thumbs\.db|\.DS_Store)$/i;
export const SECRET_EXT_RE = /\.(?:pem|key|p12|pfx)$/i;

export const BACKUP_SCOPE_CATALOG: readonly ScopeDefinition[] = [
  {
    id: 'config',
    label: 'Configuration & Custom Profiles',
    description: 'models.json, harness-policy.json, settings.json, config-history.json, user profiles (excludes .env secrets, approval_grants.json, webhooks.db)',
    defaultBackup: true,
    targets: [
      { root: 'home', relPath: 'config', kind: 'dir' },
      { root: 'home', relPath: 'profiles', kind: 'dir' },
      { root: 'data', relPath: 'config-history.json', kind: 'file' },
    ],
  },
  {
    id: 'skills',
    label: 'Skills & Long-Term Rules',
    description: 'User-authored/overlay skills and memories.md',
    defaultBackup: true,
    targets: [
      { root: 'home', relPath: 'skills', kind: 'dir' },
      { root: 'home', relPath: 'memories.md', kind: 'file' },
    ],
  },
  {
    id: 'dolls',
    label: 'Dolls Identity (Aria)',
    description: 'dolls.db genome/state/journal and custom Doll workspace/stickers',
    defaultBackup: true,
    targets: [
      { root: 'data', relPath: 'dolls/dolls.db', kind: 'sqlite' },
      { root: 'home', relPath: 'dolls', kind: 'dir' },
    ],
  },
  {
    id: 'memory',
    label: 'Memory & Knowledge Stores',
    description: 'profiles.db, domain_library.db, chronicle, semantic_dictionary.db',
    defaultBackup: true,
    targets: [
      { root: 'data', relPath: 'profiles/profiles.db', kind: 'sqlite' },
      { root: 'data', relPath: 'domain_library/domain_library.db', kind: 'sqlite' },
      { root: 'data', relPath: 'agent/chronicle.db', kind: 'sqlite' },
      { root: 'data', relPath: 'agent/chronicle.json', kind: 'file' },
      { root: 'data', relPath: 'semantic_dictionary.db', kind: 'sqlite' },
    ],
  },
  {
    id: 'tasks',
    label: 'Tasks, Crons, Action Deck & Budget Ledger',
    description: 'tasks.db, action_deck.db, budget.db',
    defaultBackup: true,
    targets: [
      { root: 'data', relPath: 'tasks/tasks.db', kind: 'sqlite' },
      { root: 'data', relPath: 'action_deck.db', kind: 'sqlite' },
      { root: 'data', relPath: 'budget.db', kind: 'sqlite' },
    ],
  },
  {
    id: 'history',
    label: 'Sessions, Tool Journal, RSI & Audit History',
    description: 'sessions.db, tool_executions.db, rsi/proposals.db, audit.db',
    defaultBackup: true,
    targets: [
      { root: 'data', relPath: 'sessions/sessions.db', kind: 'sqlite' },
      { root: 'data', relPath: 'tool_executions.db', kind: 'sqlite' },
      { root: 'data', relPath: 'rsi/proposals.db', kind: 'sqlite' },
      { root: 'data', relPath: 'audit.db', kind: 'sqlite' },
    ],
  },
  {
    id: 'workspace',
    label: 'Global Workspace Files',
    description: 'User files under ~/.brain/workspace (opt-in due to size)',
    defaultBackup: false,
    targets: [{ root: 'home', relPath: 'workspace', kind: 'dir' }],
  },
];

export const ALL_BACKUP_SCOPES: readonly BackupScope[] = BACKUP_SCOPE_CATALOG.map((s) => s.id);
export const DEFAULT_BACKUP_SCOPES: readonly BackupScope[] = BACKUP_SCOPE_CATALOG.filter(
  (s) => s.defaultBackup
).map((s) => s.id);

export function isForbiddenBackupPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm || norm.includes('..') || path.isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath)) {
    return true;
  }
  const parts = norm.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return true;
    if (SECRET_OR_EPHEMERAL_BASENAME_RE.test(part)) return true;
  }
  const base = path.posix.basename(norm);
  if (SECRET_EXT_RE.test(base)) return true;
  return false;
}

export function normalizeSafeRelPath(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

export interface DiscoveredScopeFile {
  scope: BackupScope;
  root: 'home' | 'data';
  relPath: string;
  absPath: string;
  kind: 'sqlite' | 'file';
}

export function resolveScopeDefinition(scope: BackupScope): ScopeDefinition | undefined {
  return BACKUP_SCOPE_CATALOG.find((s) => s.id === scope);
}

export function collectScopeFiles(
  brainHome: string,
  dataDir: string,
  scopes: BackupScope[]
): DiscoveredScopeFile[] {
  const out: DiscoveredScopeFile[] = [];
  const seen = new Set<string>();

  const pushFile = (
    scope: BackupScope,
    root: 'home' | 'data',
    rootBase: string,
    absPath: string,
    explicitKind?: 'sqlite' | 'file'
  ) => {
    const rel = normalizeSafeRelPath(path.relative(rootBase, absPath));
    if (isForbiddenBackupPath(rel)) return;
    const key = `${root}:${rel}`;
    if (seen.has(key)) return;
    seen.add(key);
    const kind: 'sqlite' | 'file' = explicitKind || (/\.db$/i.test(rel) ? 'sqlite' : 'file');
    out.push({ scope, root, relPath: rel, absPath, kind });
  };

  const walkDir = (scope: BackupScope, root: 'home' | 'data', rootBase: string, dirPath: string) => {
    if (!fs.existsSync(dirPath)) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SECRET_OR_EPHEMERAL_BASENAME_RE.test(entry.name)) continue;
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'backups') continue;
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walkDir(scope, root, rootBase, full);
      } else if (entry.isFile()) {
        pushFile(scope, root, rootBase, full);
      }
    }
  };

  for (const scopeId of scopes) {
    const def = resolveScopeDefinition(scopeId);
    if (!def) continue;
    for (const target of def.targets) {
      const rootBase = target.root === 'data' ? dataDir : brainHome;
      const absTarget = path.resolve(rootBase, target.relPath);
      if (!fs.existsSync(absTarget)) continue;
      if (target.kind === 'dir') {
        walkDir(scopeId, target.root, rootBase, absTarget);
      } else {
        pushFile(scopeId, target.root, rootBase, absTarget, target.kind);
      }
    }
  }

  return out;
}
