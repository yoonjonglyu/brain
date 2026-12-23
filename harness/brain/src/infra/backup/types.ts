// src/infra/backup/types.ts
// Contracts for Brain Backup, Restore, Migration, Reset & Uninstall

export type BackupScope =
  | 'config'
  | 'skills'
  | 'dolls'
  | 'memory'
  | 'tasks'
  | 'history'
  | 'workspace';

export type EphemeralScope = 'logs' | 'media' | 'sessions' | 'checkpoints' | 'cache';

export type ResetTargetScope = BackupScope | EphemeralScope | 'all-data';

export interface ScopeTarget {
  /** Path relative to brainHome (or dataDir when root === 'data') */
  relPath: string;
  root: 'home' | 'data';
  kind: 'file' | 'sqlite' | 'dir';
}

export interface ScopeDefinition {
  id: BackupScope;
  label: string;
  description: string;
  defaultBackup: boolean;
  targets: ScopeTarget[];
}

export interface BackupManifestFile {
  relPath: string;
  root: 'home' | 'data';
  scope: BackupScope;
  size: number;
  sha256: string;
  kind: 'sqlite' | 'file';
}

export interface BackupManifest {
  formatVersion: 1;
  brainVersion: string;
  createdAt: string;
  platform: string;
  sourceBrainHome: string;
  sourceDataDir: string;
  scopes: BackupScope[];
  includesSecrets: false;
  files: BackupManifestFile[];
}

export interface BackupCreateOptions {
  outPath?: string;
  scopes?: BackupScope[];
  includeWorkspace?: boolean;
  brainHome?: string;
  dataDir?: string;
  label?: string;
}

export interface BackupCreateResult {
  success: boolean;
  archivePath: string;
  bytes: number;
  manifest: BackupManifest;
}

export interface BackupListItem {
  archivePath: string;
  fileName: string;
  bytes: number;
  createdAt: string;
}

export interface BackupVerifyResult {
  valid: boolean;
  archivePath: string;
  manifest?: BackupManifest;
  checkedFiles: number;
  errors: string[];
}

export interface RestoreOptions {
  archivePath: string;
  scopes?: BackupScope[];
  dryRun?: boolean;
  preBackup?: boolean;
  remapPaths?: boolean;
  brainHome?: string;
  dataDir?: string;
}

export interface RestoreResult {
  success: boolean;
  dryRun: boolean;
  archivePath: string;
  restoredFiles: string[];
  skippedFiles: string[];
  preBackupPath?: string;
  remappedConfigFiles: string[];
  errors: string[];
}

export interface ResetScopeOptions {
  scope: ResetTargetScope;
  dryRun?: boolean;
  backup?: boolean;
  brainHome?: string;
  dataDir?: string;
}

export interface ResetScopeResult {
  success: boolean;
  dryRun: boolean;
  scope: ResetTargetScope;
  affectedPaths: string[];
  freedBytes: number;
  backupPath?: string;
  errors: string[];
}

export interface UninstallOptions {
  purgeData?: boolean;
  dryRun?: boolean;
  stopGateway?: boolean;
  brainHome?: string;
  dataDir?: string;
}

export interface UninstallStep {
  step: string;
  status: 'ok' | 'skipped' | 'failed';
  detail: string;
}

export interface UninstallResult {
  success: boolean;
  dryRun: boolean;
  purgedData: boolean;
  brainHome: string;
  steps: UninstallStep[];
}
