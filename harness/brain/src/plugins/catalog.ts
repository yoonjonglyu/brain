// src/plugins/catalog.ts
// Official bundled workspace plugin catalog and zero-friction local installer

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PATHS from '../infra/paths.js';
import { ensureDir } from '../infra/fs-utils.js';

export interface OfficialPluginEntry {
  name: string;
  packageName: string;
  toolName: string;
  category: 'coding' | 'knowledge' | 'data' | 'diagnostics' | 'utility';
  description: string;
}

export const OFFICIAL_PLUGIN_CATALOG: OfficialPluginEntry[] = [
  {
    name: 'code-graph',
    packageName: '@ryuislabs/brain-plugin-code-graph',
    toolName: 'code_graph',
    category: 'coding',
    description: 'Static CodeGraph analyzer (symbols, dependencies, blast-radius impact, call graphs, DOT export)',
  },
  {
    name: 'markdown-vault',
    packageName: '@ryuislabs/brain-plugin-markdown-vault',
    toolName: 'markdown_vault',
    category: 'knowledge',
    description: 'Obsidian/Markdown vault analyzer (wikilinks, backlinks, frontmatter tags, orphans, broken links)',
  },
  {
    name: 'rss-briefing',
    packageName: '@ryuislabs/brain-plugin-rss-briefing',
    toolName: 'rss_briefing',
    category: 'knowledge',
    description: 'Zero-dependency RSS 2.0 / Atom parser and multi-feed briefing aggregator',
  },
  {
    name: 'env-doctor',
    packageName: '@ryuislabs/brain-plugin-env-doctor',
    toolName: 'env_doctor',
    category: 'diagnostics',
    description: 'Secret-safe .env audit, local TCP port probing, and runtime/lockfile health checks',
  },
  {
    name: 'sqlite-explorer',
    packageName: '@ryuislabs/brain-plugin-sqlite-explorer',
    toolName: 'sqlite_explorer',
    category: 'data',
    description: 'Read-only SQLite schema inspector, WAL ratio diagnostics, and safe SELECT query runner',
  },
  {
    name: 'git-insights',
    packageName: '@ryuislabs/brain-plugin-git-insights',
    toolName: 'git_insights',
    category: 'coding',
    description: 'Git commit churn hotspots, co-change coupling analysis, and conventional release note drafts',
  },
  {
    name: 'api-inspector',
    packageName: '@ryuislabs/brain-plugin-api-inspector',
    toolName: 'api_inspector',
    category: 'coding',
    description: 'Zero-dependency REST/JSON endpoint smoke tester, latency profiler, and schema inferencer',
  },
  {
    name: 'clipboard-tools',
    packageName: '@ryuislabs/brain-plugin-clipboard-tools',
    toolName: 'clipboard_tools',
    category: 'utility',
    description: 'OS-native clipboard read/write utilities with automatic API key and Bearer token masking',
  },
  {
    name: 'data-table',
    packageName: '@ryuislabs/brain-plugin-data-table',
    toolName: 'data_table',
    category: 'data',
    description: 'Zero-dependency CSV/TSV/JSONL table parser, summary preview, and group-by aggregator',
  },
  {
    name: 'yongyeon-bridge',
    packageName: '@ryuislabs/brain-plugin-yongyeon-bridge',
    toolName: 'yongyeon_world',
    category: 'utility',
    description: 'Optional bridge toolset connecting Brain agents/DOLL to the Yongyeon (龍淵) 3D sanctuary & world model',
  },
];

/**
 * Locate the monorepo's bundled `plugins/` directory from either src/ or dist/src/.
 */
export function resolveBundledPluginsRoot(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../bundled-plugins'),
    path.resolve(here, '../../../../plugins'),
    path.resolve(here, '../../../../../plugins'),
    path.resolve(PATHS.root, '../../plugins'),
    path.resolve(process.cwd(), 'plugins'),
    path.resolve(process.cwd(), '../../plugins'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.existsSync(path.join(dir, 'sdk'))) {
      return dir;
    }
  }
  return null;
}

export function listOfficialPluginCatalog(
  installedRoot: string = path.join(PATHS.userHome, 'plugins'),
  bundledRoot?: string | null
): Array<OfficialPluginEntry & { available: boolean; installed: boolean; sourceDir: string | null }> {
  const srcRoot = bundledRoot !== undefined ? bundledRoot : resolveBundledPluginsRoot();
  return OFFICIAL_PLUGIN_CATALOG.map((entry) => {
    const sourceDir = srcRoot ? path.join(srcRoot, entry.name) : null;
    const available = Boolean(sourceDir && fs.existsSync(path.join(sourceDir, 'index.js')));
    const installed = fs.existsSync(path.join(installedRoot, entry.name, 'index.js'));
    return { ...entry, available, installed, sourceDir: available ? sourceDir : null };
  });
}

function copyDirFiltered(srcDir: string, destDir: string): void {
  ensureDir(destDir);
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'test.mjs' || entry.name.startsWith('.')) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirFiltered(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export interface InstallPluginResult {
  success: boolean;
  pluginName: string;
  installDir?: string;
  alreadyInstalled?: boolean;
  error?: string;
}

/**
 * Install an official bundled plugin into `~/.brain/plugins/<name>/` along with a self-contained
 * copy of `@ryuislabs/brain-plugin-sdk` so ESM import works cleanly without running npm/pnpm install.
 */
export function installBundledPlugin(
  pluginName: string,
  options: { targetRoot?: string; bundledRoot?: string; force?: boolean } = {}
): InstallPluginResult {
  const cleanName = String(pluginName || '').trim().toLowerCase();
  const entry = OFFICIAL_PLUGIN_CATALOG.find((p) => p.name === cleanName || p.packageName === cleanName);
  if (!entry) {
    return {
      success: false,
      pluginName: cleanName,
      error: `Unknown official plugin '${pluginName}'. Run '/plugin catalog' to see available plugins.`,
    };
  }

  const srcRoot = options.bundledRoot || resolveBundledPluginsRoot();
  if (!srcRoot) {
    return {
      success: false,
      pluginName: entry.name,
      error: 'Bundled workspace plugins/ directory could not be located.',
    };
  }

  const srcDir = path.join(srcRoot, entry.name);
  if (!fs.existsSync(path.join(srcDir, 'index.js'))) {
    return {
      success: false,
      pluginName: entry.name,
      error: `Bundled plugin source not found at ${srcDir}`,
    };
  }

  const targetRoot = path.resolve(options.targetRoot || path.join(PATHS.userHome, 'plugins'));
  const destDir = path.join(targetRoot, entry.name);
  const alreadyInstalled = fs.existsSync(path.join(destDir, 'index.js'));
  if (alreadyInstalled && !options.force) {
    return {
      success: true,
      pluginName: entry.name,
      installDir: destDir,
      alreadyInstalled: true,
    };
  }

  if (fs.existsSync(destDir)) {
    fs.rmSync(destDir, { recursive: true, force: true });
  }
  copyDirFiltered(srcDir, destDir);

  // Vendor the tiny zero-dependency SDK so standalone ESM loading from ~/.brain/plugins works immediately
  const sdkSrc = path.join(srcRoot, 'sdk');
  if (fs.existsSync(sdkSrc)) {
    const sdkDest = path.join(destDir, 'node_modules', '@ryuislabs', 'brain-plugin-sdk');
    copyDirFiltered(sdkSrc, sdkDest);
  }

  return {
    success: true,
    pluginName: entry.name,
    installDir: destDir,
    alreadyInstalled: false,
  };
}

export function uninstallBundledPlugin(
  pluginName: string,
  targetRoot: string = path.join(PATHS.userHome, 'plugins')
): { removed: boolean; dir: string } {
  const cleanName = String(pluginName || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const base = path.resolve(targetRoot);
  const targetDir = path.resolve(base, cleanName);
  const rel = path.relative(base, targetDir);
  if (!cleanName || !rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return { removed: false, dir: targetDir };
  }
  if (!fs.existsSync(targetDir)) {
    return { removed: false, dir: targetDir };
  }
  fs.rmSync(targetDir, { recursive: true, force: true });
  return { removed: true, dir: targetDir };
}
