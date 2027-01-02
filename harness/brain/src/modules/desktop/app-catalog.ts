// src/modules/desktop/app-catalog.ts
// Single Responsibility: App-Agnostic Dynamic OS Application Discovery & Fuzzy Resolution
// Scans standard OS application catalogs (Start Menu, Desktop shortcuts, Registry App Paths/Uninstall,
// macOS Applications, XDG .desktop entries, PATH) with zero hardcoded application names or paths.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';

export type AppCatalogSource =
  | 'start_menu'
  | 'desktop'
  | 'registry_app_paths'
  | 'registry_uninstall'
  | 'path'
  | 'applications_dir'
  | 'xdg_desktop'
  | 'custom';

export interface InstalledAppEntry {
  name: string;
  executablePath: string;
  source: AppCatalogSource;
  shortcutPath?: string;
  aliases?: string[];
}

export interface AppMatchResult {
  entry: InstalledAppEntry;
  score: number;
}

const DEFAULT_CACHE_TTL_MS = 60_000;
const UNINSTALLER_NAME_REGEX = /(?:^|[\s_-])(unins\d*|uninstall|setup|updater|update|crashpad|elevate)(?:$|[\s._-])/i;

const SOURCE_PRIORITY: Record<AppCatalogSource, number> = {
  desktop: 6,
  start_menu: 5,
  registry_app_paths: 4,
  applications_dir: 4,
  xdg_desktop: 4,
  registry_uninstall: 3,
  path: 2,
  custom: 7,
};

/**
 * Normalizes an application query/label into space-separated lowercase tokens, stripping common wrappers.
 */
export function normalizeAppQuery(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\.(exe|lnk|app|bat|cmd)$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Strips whitespace as well so compact identifiers (e.g. "AntigravityIDE") match spaced names ("Antigravity IDE").
 */
export function compactAppKey(raw: string): string {
  return normalizeAppQuery(raw).replace(/\s+/g, '');
}

function boundedEditDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 4) return 99;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = prev[j];
      if (a[i - 1] === b[j - 1]) {
        prev[j] = diag;
      } else {
        prev[j] = 1 + Math.min(prev[j], prev[j - 1], diag);
      }
      diag = temp;
    }
  }
  return prev[b.length];
}

/**
 * Deterministic relevance scoring between a user query and an installed application entry (0..100).
 */
export function scoreAppMatch(rawQuery: string, entry: InstalledAppEntry): number {
  const normQuery = normalizeAppQuery(rawQuery);
  const compactQuery = compactAppKey(rawQuery);
  if (!normQuery || !compactQuery) return 0;

  const queryTokens = normQuery.split(' ').filter(Boolean);
  const exeBase = path.basename(entry.executablePath || '', path.extname(entry.executablePath || ''));
  const candidateLabels = [entry.name, exeBase, ...(entry.aliases || [])].filter(Boolean);

  let bestScore = 0;
  for (const label of candidateLabels) {
    const normLabel = normalizeAppQuery(label);
    const compactLabel = compactAppKey(label);
    if (!normLabel || !compactLabel) continue;

    if (normQuery === normLabel) {
      bestScore = Math.max(bestScore, 100);
      continue;
    }
    if (compactQuery === compactLabel) {
      bestScore = Math.max(bestScore, 95);
      continue;
    }
    if (normLabel.startsWith(normQuery) || compactLabel.startsWith(compactQuery)) {
      bestScore = Math.max(bestScore, 86);
      continue;
    }

    const labelTokens = normLabel.split(' ').filter(Boolean);
    if (queryTokens.length > 0 && queryTokens.every((qt) => labelTokens.some((lt) => lt === qt || lt.startsWith(qt)))) {
      bestScore = Math.max(bestScore, 80);
      continue;
    }

    if (compactQuery.length >= 3 && (compactLabel.includes(compactQuery) || compactQuery.includes(compactLabel))) {
      bestScore = Math.max(bestScore, 72);
      continue;
    }

    if (compactQuery.length >= 4 && compactLabel.length >= 4) {
      const dist = boundedEditDistance(compactQuery, compactLabel);
      const maxLen = Math.max(compactQuery.length, compactLabel.length);
      if (dist <= Math.max(1, Math.floor(maxLen * 0.25))) {
        bestScore = Math.max(bestScore, Math.max(50, 68 - dist * 8));
      }
    }
  }

  return bestScore;
}

function deduplicateEntries(entries: InstalledAppEntry[]): InstalledAppEntry[] {
  const byExe = new Map<string, InstalledAppEntry>();
  for (const item of entries) {
    if (!item?.executablePath || !item?.name) continue;
    if (UNINSTALLER_NAME_REGEX.test(item.name) || UNINSTALLER_NAME_REGEX.test(path.basename(item.executablePath))) {
      continue;
    }
    const key = path.normalize(item.executablePath).toLowerCase();
    const existing = byExe.get(key);
    if (!existing) {
      byExe.set(key, { ...item, aliases: item.aliases ? [...item.aliases] : [] });
      continue;
    }

    const existingPrio = SOURCE_PRIORITY[existing.source] || 0;
    const candidatePrio = SOURCE_PRIORITY[item.source] || 0;
    if (candidatePrio > existingPrio) {
      const aliases = Array.from(new Set([existing.name, ...(existing.aliases || []), ...(item.aliases || [])])).filter(
        (a) => a && a !== item.name
      );
      byExe.set(key, { ...item, aliases });
    } else if (item.name !== existing.name) {
      existing.aliases = Array.from(new Set([...(existing.aliases || []), item.name]));
    }
  }
  return Array.from(byExe.values());
}

function scanWindowsApps(): Promise<{ entries: InstalledAppEntry[]; failed: boolean }> {
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$entries = New-Object 'System.Collections.Generic.List[object]'
$shell = New-Object -ComObject WScript.Shell

$shortcutRoots = @(
  @{ dir = [Environment]::GetFolderPath('Desktop'); src = 'desktop' },
  @{ dir = [Environment]::GetFolderPath('CommonDesktopDirectory'); src = 'desktop' },
  @{ dir = [Environment]::GetFolderPath('Programs'); src = 'start_menu' },
  @{ dir = [Environment]::GetFolderPath('CommonPrograms'); src = 'start_menu' }
)

foreach ($root in $shortcutRoots) {
  $d = $root.dir
  if ([string]::IsNullOrWhiteSpace($d) -or !(Test-Path -LiteralPath $d)) { continue }
  Get-ChildItem -LiteralPath $d -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      $sc = $shell.CreateShortcut($_.FullName)
      $tp = [string]$sc.TargetPath
      if ($tp -and $tp -match '\\.exe$' -and (Test-Path -LiteralPath $tp)) {
        $entries.Add(@{
          name = $_.BaseName
          executablePath = $tp
          source = $root.src
          shortcutPath = $_.FullName
        })
      }
    } catch {}
  }
}

$appPathRoots = @(
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*',
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*'
)
foreach ($apRoot in $appPathRoots) {
  Get-ItemProperty -Path $apRoot -ErrorAction SilentlyContinue | ForEach-Object {
    $rawExe = [string]$_.'(default)'
    if ([string]::IsNullOrWhiteSpace($rawExe)) { return }
    $cleanExe = $rawExe.Trim().Trim('"')
    if ($cleanExe -match '\\.exe$' -and (Test-Path -LiteralPath $cleanExe)) {
      $name = [System.IO.Path]::GetFileNameWithoutExtension($cleanExe)
      $entries.Add(@{
        name = $name
        executablePath = $cleanExe
        source = 'registry_app_paths'
      })
    }
  }
}

$uninstallRoots = @(
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
foreach ($uRoot in $uninstallRoots) {
  Get-ItemProperty -Path $uRoot -ErrorAction SilentlyContinue | ForEach-Object {
    $disp = [string]$_.DisplayName
    if ([string]::IsNullOrWhiteSpace($disp)) { return }
    $exe = $null
    $icon = [string]$_.DisplayIcon
    if ($icon) {
      $candidate = ($icon -split ',')[0].Trim().Trim('"')
      if ($candidate -match '\\.exe$' -and (Test-Path -LiteralPath $candidate)) {
        $exe = $candidate
      }
    }
    if (-not $exe -and $_.InstallLocation) {
      $loc = [string]$_.InstallLocation
      $loc = $loc.Trim().Trim('"')
      if ($loc -and (Test-Path -LiteralPath $loc -PathType Container)) {
        $foundExe = Get-ChildItem -LiteralPath $loc -Filter '*.exe' -File -ErrorAction SilentlyContinue |
          Where-Object { $_.BaseName -notmatch 'unins|uninstall|setup|update' } |
          Select-Object -First 1
        if ($foundExe) { $exe = $foundExe.FullName }
      }
    }
    if ($exe) {
      $entries.Add(@{
        name = $disp.Trim()
        executablePath = $exe
        source = 'registry_uninstall'
      })
    }
  }
}

$entries | ConvertTo-Json -Compress -Depth 4
`;
  const b64 = Buffer.from(psScript, 'utf16le').toString('base64');

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', b64],
      { timeout: 15_000, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ entries: [], failed: true });
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout).trim());
          const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
          resolve({ entries: deduplicateEntries(list), failed: false });
        } catch {
          resolve({ entries: [], failed: true });
        }
      }
    );
  });
}

function scanDarwinApps(): InstalledAppEntry[] {
  const dirs = ['/Applications', path.join(os.homedir(), 'Applications')];
  const entries: InstalledAppEntry[] = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        if (item.isDirectory() && item.name.endsWith('.app')) {
          entries.push({
            name: item.name.replace(/\.app$/i, ''),
            executablePath: path.join(dir, item.name),
            source: 'applications_dir',
          });
        }
      }
    } catch {}
  }
  return deduplicateEntries(entries);
}

function scanLinuxApps(): InstalledAppEntry[] {
  const dirs = ['/usr/share/applications', path.join(os.homedir(), '.local', 'share', 'applications')];
  const entries: InstalledAppEntry[] = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!item.isFile() || !item.name.endsWith('.desktop')) continue;
        try {
          const content = fs.readFileSync(path.join(dir, item.name), 'utf8');
          const nameMatch = content.match(/^Name=(.+)$/m);
          const execMatch = content.match(/^Exec=(.+)$/m);
          if (nameMatch && execMatch) {
            const rawExec = execMatch[1].trim().replace(/%[a-zA-Z]/g, '').trim();
            const firstToken = rawExec.startsWith('"')
              ? rawExec.slice(1, rawExec.indexOf('"', 1))
              : rawExec.split(/\s+/)[0];
            if (firstToken) {
              entries.push({
                name: nameMatch[1].trim(),
                executablePath: firstToken,
                source: 'xdg_desktop',
                shortcutPath: path.join(dir, item.name),
              });
            }
          }
        } catch {}
      }
    } catch {}
  }
  return deduplicateEntries(entries);
}

function resolveFromPath(query: string): Promise<InstalledAppEntry | null> {
  const clean = String(query || '').trim();
  if (!clean || !/^[a-zA-Z0-9_. -]+$/.test(clean)) return Promise.resolve(null);
  const locator = process.platform === 'win32' ? 'where.exe' : 'which';
  const exeQuery = process.platform === 'win32' && !/\.[a-z0-9]+$/i.test(clean) ? `${clean}.exe` : clean;

  return new Promise((resolve) => {
    execFile(locator, [exeQuery], { timeout: 2500, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      const firstLine = String(stdout).split(/\r?\n/).map((l) => l.trim()).find(Boolean);
      if (!firstLine) {
        resolve(null);
        return;
      }
      resolve({
        name: path.basename(firstLine, path.extname(firstLine)),
        executablePath: firstLine,
        source: 'path',
      });
    });
  });
}

export class AppCatalog {
  private static instance: AppCatalog | null = null;
  private cache: { entries: InstalledAppEntry[]; at: number } | null = null;
  private cacheTtlMs: number;
  private customProvider: (() => Promise<InstalledAppEntry[]>) | null = null;

  constructor(cacheTtlMs: number = DEFAULT_CACHE_TTL_MS) {
    this.cacheTtlMs = cacheTtlMs;
  }

  public static getInstance(): AppCatalog {
    if (!AppCatalog.instance) {
      AppCatalog.instance = new AppCatalog();
    }
    return AppCatalog.instance;
  }

  public setCustomProviderForTests(fn: (() => Promise<InstalledAppEntry[]>) | null): void {
    this.customProvider = fn;
    this.cache = null;
  }

  public clearCache(): void {
    this.cache = null;
  }

  public async list(refresh: boolean = false): Promise<InstalledAppEntry[]> {
    const now = Date.now();
    if (!refresh && this.cache && now - this.cache.at < this.cacheTtlMs) {
      return this.cache.entries;
    }

    let entries: InstalledAppEntry[];
    let failed = false;
    if (this.customProvider) {
      try {
        entries = deduplicateEntries(await this.customProvider());
      } catch {
        entries = [];
        failed = true;
      }
    } else if (process.platform === 'win32') {
      const scan = await scanWindowsApps();
      entries = scan.entries;
      failed = scan.failed;
    } else if (process.platform === 'darwin') {
      entries = scanDarwinApps();
    } else {
      entries = scanLinuxApps();
    }

    if (failed || (entries.length === 0 && (process.platform === 'win32' || Boolean(this.customProvider)))) {
      if (this.cache && this.cache.entries.length > 0) {
        return this.cache.entries;
      }
      this.cache = null;
      return [];
    }

    this.cache = { entries, at: now };
    return entries;
  }

  public async search(
    query: string,
    opts: { limit?: number; refresh?: boolean; minScore?: number } = {}
  ): Promise<AppMatchResult[]> {
    const limit = Math.max(1, Math.min(50, Number(opts.limit) || 15));
    const minScore = opts.minScore ?? 55;
    const entries = await this.list(Boolean(opts.refresh));
    const trimmed = String(query || '').trim();

    if (!trimmed) {
      return entries.slice(0, limit).map((entry) => ({ entry, score: 100 }));
    }

    return entries
      .map((entry) => ({ entry, score: scoreAppMatch(trimmed, entry) }))
      .filter((m) => m.score >= minScore)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return (SOURCE_PRIORITY[b.entry.source] || 0) - (SOURCE_PRIORITY[a.entry.source] || 0);
      })
      .slice(0, limit);
  }

  public async resolve(
    query: string,
    opts: { refresh?: boolean; minScore?: number } = {}
  ): Promise<{ best: AppMatchResult | null; candidates: AppMatchResult[] }> {
    const minScore = opts.minScore ?? 68;
    const matches = await this.search(query, { limit: 10, refresh: opts.refresh, minScore: 45 });
    const best = matches.find((m) => m.score >= minScore) || null;
    if (best) {
      return { best, candidates: matches.slice(0, 5) };
    }

    if (!this.customProvider) {
      const pathEntry = await resolveFromPath(query);
      if (pathEntry) {
        const pathMatch = { entry: pathEntry, score: 90 };
        return { best: pathMatch, candidates: [pathMatch, ...matches.slice(0, 4)] };
      }
    }

    return { best: null, candidates: matches.slice(0, 5) };
  }
}

export const appCatalog = AppCatalog.getInstance();
export default appCatalog;
