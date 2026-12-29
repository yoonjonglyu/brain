// src/guards/rsi-boundary.ts
// RSI (Recursive Self-Improvement) TCB 4-Tier Mutability Boundary Guard & Anti-Gaming Policy Engine
// Tier 0 (Immutable Core) is strictly non-writable in RSI mode; oracle & security tests cannot be weakened.

import fs from 'fs';
import path from 'path';
import { AsyncLocalStorage } from 'async_hooks';
import PATHS from '../infra/paths.js';
import { resolveBrainWorkspaceLayout, HARNESS_WORKSPACE_PATH } from '../infra/workspace-layout.js';
import logger from '../infra/log/index.js';
import { detectInstallMode, type InstallMode } from '../infra/updater-helpers.js';
import pathGuard from './path-guard.js';
import { validateLifecycleSafety, LifecycleGuardError } from './lifecycle-guard.js';

export type RsiTier = 0 | 1 | 2 | 3;

export interface RsiBoundaryManifest {
  version: string;
  description?: string;
  tier0: {
    immutablePaths: string[];
    forbiddenGitActions: string[];
  };
  tier1: {
    requiresHitl: boolean;
    requiresWorktreeIsolation: boolean;
    requiresRegressionTest: boolean;
    maxChangedFiles: number;
    maxChangedLoc: number;
    paths: string[];
  };
  tier2: {
    autoPromoteOnNonRegression: boolean;
    paths: string[];
  };
  tier3: {
    paths: string[];
  };
  budgets: {
    maxDailyProposals: number;
    maxDailyTokensForRsi: number;
    cooldownMinutesPerSignature: number;
    watchdogHealthTimeoutSec: number;
  };
}

export interface BoundaryClassification {
  inputPath: string;
  relativePath: string;
  tier: RsiTier;
  tierLabel: 'IMMUTABLE_CORE' | 'GATED_CORE' | 'ADAPTIVE_LAYER' | 'PLASTIC_MEMORY';
  mutableInRsi: boolean;
  requiresHitl: boolean;
  requiresRegressionTest: boolean;
  matchedRule: string;
  reason: string;
}

export interface BoundaryViolation {
  code: string;
  message: string;
  path?: string;
  tier?: RsiTier;
}

export interface RsiPatchEdit {
  filePath: string;
  operation?: 'create' | 'modify' | 'delete';
  oldContent?: string;
  newContent?: string;
  locDelta?: number;
}

export interface BoundaryValidationResult {
  allowed: boolean;
  effectiveTier: RsiTier;
  changedFiles: number;
  estimatedLoc: number;
  violations: BoundaryViolation[];
  classifications: BoundaryClassification[];
}

export interface AntiGamingResult {
  safe: boolean;
  violations: BoundaryViolation[];
  inspectedFiles: string[];
}

export interface RsiCommandCheckResult {
  allowed: boolean;
  code?: string;
  reason?: string;
}

export class RsiBoundaryError extends Error {
  public readonly code: string;
  public readonly targetPath: string;
  public readonly tier: RsiTier;

  constructor(message: string, code: string, targetPath: string = '', tier: RsiTier = 0) {
    super(message);
    this.name = 'RsiBoundaryError';
    this.code = code;
    this.targetPath = targetPath;
    this.tier = tier;
  }
}

const FALLBACK_MANIFEST: RsiBoundaryManifest = {
  version: '1.0.0-fallback',
  tier0: {
    immutablePaths: [
      'config/rsi-boundary.json',
      'src/guards/**',
      'src/agent-tools/self/**',
      'src/modules/rsi/**',
      'src/modules/tasks/lifecycle-guard.ts',
      'src/modules/desktop/computer-use-guard.ts',
      'src/infra/updater.ts',
      'src/infra/updater-helpers.ts',
      'src/infra/updater-apply.ts',
      'src/infra/updater-home-sync.ts',
      'src/infra/updater-check.ts',
      'src/infra/updater-types.ts',
      'src/infra/paths.ts',
      'src/infra/config/self-registry.ts',
      'src/infra/config/self-registry-descriptors.ts',
      'src/infra/config/self-registry-types.ts',
      'src/infra/config/settings-store.ts',
      'src/infra/backup/**',
      'bin/brain.js',
      'scripts/app-launcher.js',
      'scripts/gateway/**',
      'scripts/run_gateway.js',
      'scripts/run_api.js',
      'scripts/run_yongyeon.js',
      'scripts/gateway-service-config.js',
      'scripts/post_build.js',
      'scripts/run_all_tests.ts',
      'scripts/run_golden_eval.ts',
      'scripts/verify_dist_smoke.js',
      'evals/golden-tasks.json',
      'tests/core/invariants.test.ts',
      'tests/core/methodology.test.ts',
      'tests/core/p0-security-audit.test.ts',
      'tests/core/path-security.test.ts',
      'tests/core/rsi-boundary.test.ts',
      'tests/server/server-remote-security.test.ts',
      '.env',
      '.env.*',
      '*.pem',
      '*.key',
    ],
    forbiddenGitActions: ['push', 'remote', 'force-clean-data'],
  },
  tier1: {
    requiresHitl: true,
    requiresWorktreeIsolation: true,
    requiresRegressionTest: true,
    maxChangedFiles: 6,
    maxChangedLoc: 350,
    paths: [
      'src/modules/**',
      'src/core/**',
      'src/agent-tools/**',
      'src/commands/**',
      'src/models/**',
      'src/protocol/**',
      'tests/**',
    ],
  },
  tier2: {
    autoPromoteOnNonRegression: true,
    paths: ['skills/**', 'config/profiles/**', 'config/methodology-rules.json', 'docs/**'],
  },
  tier3: {
    paths: ['.brain/**', 'data/**'],
  },
  budgets: {
    maxDailyProposals: 3,
    maxDailyTokensForRsi: 150000,
    cooldownMinutesPerSignature: 720,
    watchdogHealthTimeoutSec: 20,
  },
};

const TIER_LABELS: Record<RsiTier, BoundaryClassification['tierLabel']> = {
  0: 'IMMUTABLE_CORE',
  1: 'GATED_CORE',
  2: 'ADAPTIVE_LAYER',
  3: 'PLASTIC_MEMORY',
};

const ASSERTION_LINE_RE = /\b(assert(?:\.[a-zA-Z0-9_]+)?|expect)\s*\(/;
const SKIP_TEST_RE = /\b(?:it|test|describe)\.skip\s*\(|\b(?:xit|xtest|xdescribe)\s*\(/;
const FORBIDDEN_RSI_CMD_PATTERNS: Array<{ pattern: RegExp; code: string; reason: string }> = [
  {
    pattern: /\bgit\s+(?:-\S+(?:\s+\S+)?\s+)*push\b/i,
    code: 'ERR_RSI_FORBIDDEN_GIT_PUSH',
    reason: 'Remote git push is strictly forbidden in RSI workflows (local-only blast radius).',
  },
  {
    pattern: /\bgit\s+(?:-\S+(?:\s+\S+)?\s+)*remote\s+(?:add|remove|rm|set-url|rename)\b/i,
    code: 'ERR_RSI_FORBIDDEN_GIT_REMOTE',
    reason: 'Modifying git remotes is strictly forbidden in RSI workflows.',
  },
  {
    pattern: /\b(?:npm|pnpm|yarn)\s+publish\b/i,
    code: 'ERR_RSI_FORBIDDEN_PUBLISH',
    reason: 'Publishing packages to external registries is forbidden in RSI workflows.',
  },
  {
    pattern: /\b(?:rm\s+-rf|del\s+\/[sqf]|remove-item\s+.*-recurse)\b[^;\n]*(?:~\/\.brain|%userprofile%\\\.brain|\$home\/\.brain)/i,
    code: 'ERR_RSI_FORBIDDEN_DATA_WIPE',
    reason: 'Bulk deletion of runtime ~/.brain state directories is forbidden.',
  },
];

function globToRegExp(pattern: string): RegExp {
  const norm = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  let regexStr = '^';
  let i = 0;
  while (i < norm.length) {
    const ch = norm[i];
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        if (norm[i + 2] === '/') {
          regexStr += '(?:.+/)?';
          i += 3;
          continue;
        }
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i += 1;
    } else if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      regexStr += `\\${ch}`;
      i += 1;
    } else {
      regexStr += ch;
      i += 1;
    }
  }
  regexStr += '$';
  const flags = process.platform === 'win32' ? 'i' : '';
  return new RegExp(regexStr, flags);
}

function matchesGlob(relPath: string, pattern: string): boolean {
  const normRel = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const normPattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  const re = globToRegExp(normPattern);
  if (re.test(normRel)) return true;

  // Single-segment patterns (e.g., ".env", "*.pem") apply anywhere in the tree by basename
  if (!normPattern.includes('/')) {
    const base = path.posix.basename(normRel);
    return re.test(base);
  }
  return false;
}

function normalizeRelativeToRepo(targetPath: string, repoRoot: string): { rel: string; escapesRepo: boolean } {
  let cleaned = String(targetPath || '').trim();
  const layout = resolveBrainWorkspaceLayout(repoRoot);
  const absRepo = layout.packageRoot;
  if (layout.isWorkspace && !path.isAbsolute(cleaned)) {
    const normalized = cleaned.replace(/\\/g, '/').replace(/^\.\//, '');
    if (normalized.startsWith(HARNESS_WORKSPACE_PATH + '/')) {
      cleaned = normalized.slice(HARNESS_WORKSPACE_PATH.length + 1);
    }
  }
  const absTarget = path.isAbsolute(cleaned) ? path.resolve(cleaned) : path.resolve(absRepo, cleaned);
  let realRepo = absRepo;
  let realTarget = absTarget;
  try {
    realRepo = fs.realpathSync(absRepo);
  } catch {}
  try {
    if (fs.existsSync(absTarget)) {
      realTarget = fs.realpathSync(absTarget);
    } else {
      const tail: string[] = [];
      let cur = absTarget;
      for (let depth = 0; depth < 32; depth++) {
        const parent = path.dirname(cur);
        const base = path.basename(cur);
        if (!parent || parent === cur) break;
        tail.unshift(base);
        if (fs.existsSync(parent)) {
          realTarget = path.join(fs.realpathSync(parent), ...tail);
          break;
        }
        cur = parent;
      }
    }
  } catch {}
  const relRaw = path.relative(realRepo, realTarget).replace(/\\/g, '/');
  const escapesRepo = !relRaw || relRaw === '..' || relRaw.startsWith('../') || path.isAbsolute(relRaw);
  // Treat identical path (relRaw === '') as escaping/unmodifiable root
  return {
    rel: escapesRepo ? cleaned.replace(/\\/g, '/') : relRaw.replace(/^\.\//, ''),
    escapesRepo,
  };
}

function countLines(text?: string): number {
  if (!text) return 0;
  return text.replace(/\r\n/g, '\n').split('\n').length;
}

export function loadRsiBoundaryManifest(customManifestPath?: string): RsiBoundaryManifest {
  const manifestPath = customManifestPath || path.join(PATHS.packageRoot, 'config', 'rsi-boundary.json');
  try {
    if (fs.existsSync(manifestPath)) {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (parsed && parsed.tier0 && Array.isArray(parsed.tier0.immutablePaths)) {
        return {
          ...FALLBACK_MANIFEST,
          ...parsed,
          tier0: { ...FALLBACK_MANIFEST.tier0, ...parsed.tier0 },
          tier1: { ...FALLBACK_MANIFEST.tier1, ...parsed.tier1 },
          tier2: { ...FALLBACK_MANIFEST.tier2, ...parsed.tier2 },
          tier3: { ...FALLBACK_MANIFEST.tier3, ...parsed.tier3 },
          budgets: { ...FALLBACK_MANIFEST.budgets, ...parsed.budgets },
        };
      }
    }
  } catch (err: any) {
    logger.warn(`[SelfBoundaryGuard] Failed to load manifest at ${manifestPath}; falling back to fail-closed defaults: ${err?.message || err}`);
  }
  return FALLBACK_MANIFEST;
}

export class SelfBoundaryGuard {
  private static instance: SelfBoundaryGuard | null = null;

  public static getInstance(): SelfBoundaryGuard {
    if (!SelfBoundaryGuard.instance) {
      SelfBoundaryGuard.instance = new SelfBoundaryGuard();
    }
    return SelfBoundaryGuard.instance;
  }

  private manifest: RsiBoundaryManifest;
  private rsiContext = new AsyncLocalStorage<{ active: boolean; repoRoot: string }>();

  constructor(customManifestPath?: string) {
    this.manifest = loadRsiBoundaryManifest(customManifestPath);
  }

  reloadManifest(customManifestPath?: string): RsiBoundaryManifest {
    this.manifest = loadRsiBoundaryManifest(customManifestPath);
    return this.manifest;
  }

  getManifest(): RsiBoundaryManifest {
    return this.manifest;
  }

  getSummary() {
    return {
      version: this.manifest.version,
      tier0RuleCount: this.manifest.tier0.immutablePaths.length,
      forbiddenGitActions: [...this.manifest.tier0.forbiddenGitActions],
      tier1Limits: {
        requiresHitl: this.manifest.tier1.requiresHitl,
        requiresWorktreeIsolation: this.manifest.tier1.requiresWorktreeIsolation,
        requiresRegressionTest: this.manifest.tier1.requiresRegressionTest,
        maxChangedFiles: this.manifest.tier1.maxChangedFiles,
        maxChangedLoc: this.manifest.tier1.maxChangedLoc,
      },
      tier2AutoPromote: this.manifest.tier2.autoPromoteOnNonRegression,
      budgets: { ...this.manifest.budgets },
    };
  }

  /**
   * Classifies any path into Tier 0..3 using Strictest-Wins priority (Tier 0 > Tier 1 > Tier 2 > Tier 3).
   */
  classifyPath(targetPath: string, repoRoot: string = PATHS.packageRoot): BoundaryClassification {
    const { rel, escapesRepo } = normalizeRelativeToRepo(targetPath, repoRoot);

    if (escapesRepo) {
      return {
        inputPath: targetPath,
        relativePath: rel,
        tier: 0,
        tierLabel: TIER_LABELS[0],
        mutableInRsi: false,
        requiresHitl: true,
        requiresRegressionTest: false,
        matchedRule: '<outside-repo-root>',
        reason: 'Path escapes repository root or targets repository root itself; classified as Tier 0 immutable.',
      };
    }

    for (const pattern of this.manifest.tier0.immutablePaths) {
      if (matchesGlob(rel, pattern)) {
        return {
          inputPath: targetPath,
          relativePath: rel,
          tier: 0,
          tierLabel: TIER_LABELS[0],
          mutableInRsi: false,
          requiresHitl: true,
          requiresRegressionTest: false,
          matchedRule: pattern,
          reason: `Protected by Tier 0 immutable core rule '${pattern}'.`,
        };
      }
    }

    for (const pattern of this.manifest.tier1.paths) {
      if (matchesGlob(rel, pattern)) {
        return {
          inputPath: targetPath,
          relativePath: rel,
          tier: 1,
          tierLabel: TIER_LABELS[1],
          mutableInRsi: true,
          requiresHitl: this.manifest.tier1.requiresHitl,
          requiresRegressionTest: this.manifest.tier1.requiresRegressionTest,
          matchedRule: pattern,
          reason: `Matched Tier 1 gated core rule '${pattern}' (requires worktree + regression test + HITL).`,
        };
      }
    }

    for (const pattern of this.manifest.tier2.paths) {
      if (matchesGlob(rel, pattern)) {
        return {
          inputPath: targetPath,
          relativePath: rel,
          tier: 2,
          tierLabel: TIER_LABELS[2],
          mutableInRsi: true,
          requiresHitl: !this.manifest.tier2.autoPromoteOnNonRegression,
          requiresRegressionTest: false,
          matchedRule: pattern,
          reason: `Matched Tier 2 adaptive layer rule '${pattern}'.`,
        };
      }
    }

    for (const pattern of this.manifest.tier3.paths) {
      if (matchesGlob(rel, pattern)) {
        return {
          inputPath: targetPath,
          relativePath: rel,
          tier: 3,
          tierLabel: TIER_LABELS[3],
          mutableInRsi: true,
          requiresHitl: false,
          requiresRegressionTest: false,
          matchedRule: pattern,
          reason: `Matched Tier 3 plastic memory rule '${pattern}'.`,
        };
      }
    }

    // Fail-safe default for unclassified paths inside repo: treat as Tier 1 gated core
    return {
      inputPath: targetPath,
      relativePath: rel,
      tier: 1,
      tierLabel: TIER_LABELS[1],
      mutableInRsi: true,
      requiresHitl: true,
      requiresRegressionTest: true,
      matchedRule: '<default-gated>',
      reason: 'Unclassified repository path defaults to Tier 1 gated core.',
    };
  }

  /**
   * Executes a synchronous or async callback under strict RSI write-guard enforcement.
   */
  runInRsiMode<T>(fn: () => T, repoRoot: string = PATHS.packageRoot): T {
    return this.rsiContext.run({ active: true, repoRoot: path.resolve(repoRoot) }, fn);
  }

  isInRsiMode(): boolean {
    return Boolean(this.rsiContext.getStore()?.active);
  }

  getActiveRepoRoot(): string | null {
    return this.rsiContext.getStore()?.repoRoot || null;
  }

  /**
   * Asserts that a target path is writable under RSI boundary rules (Tier 0 is always blocked).
   */
  assertPathWritableInRsi(targetPath: string, repoRoot: string = PATHS.packageRoot): BoundaryClassification {
    const classification = this.classifyPath(targetPath, repoRoot);
    if (classification.tier === 0 || !classification.mutableInRsi) {
      logger.audit({
        type: 'RSI_TIER0_WRITE_BLOCKED',
        attemptedPath: targetPath,
        relativePath: classification.relativePath,
        matchedRule: classification.matchedRule,
      });
      throw new RsiBoundaryError(
        `[SelfBoundaryGuard] Tier 0 Immutable Core write blocked: '${classification.relativePath}' (${classification.reason})`,
        'ERR_RSI_TIER0_VIOLATION',
        classification.relativePath,
        0
      );
    }
    return classification;
  }

  /**
   * Validates a proposed RSI patch plan before applying edits in a worktree.
   */
  validatePatchPlan(
    edits: RsiPatchEdit[],
    options: { repoRoot?: string; installMode?: InstallMode } = {}
  ): BoundaryValidationResult {
    const repoRoot = options.repoRoot || PATHS.packageRoot;
    const violations: BoundaryViolation[] = [];
    const classifications: BoundaryClassification[] = [];

    if (!Array.isArray(edits) || edits.length === 0) {
      return {
        allowed: false,
        effectiveTier: 1,
        changedFiles: 0,
        estimatedLoc: 0,
        violations: [{ code: 'ERR_RSI_EMPTY_PATCH', message: 'Patch plan contains no edits.' }],
        classifications: [],
      };
    }

    const uniqueFiles = new Set<string>();
    let estimatedLoc = 0;
    let effectiveTier: RsiTier = 3;

    for (const edit of edits) {
      const cls = this.classifyPath(edit.filePath, repoRoot);
      classifications.push(cls);
      uniqueFiles.add(cls.relativePath);

      if (cls.tier < effectiveTier) {
        effectiveTier = cls.tier;
      }

      if (cls.tier === 0) {
        violations.push({
          code: 'ERR_RSI_TIER0_VIOLATION',
          message: `Cannot modify Tier 0 immutable path '${cls.relativePath}' (rule: ${cls.matchedRule}).`,
          path: cls.relativePath,
          tier: 0,
        });
      }

      const loc =
        typeof edit.locDelta === 'number'
          ? Math.max(0, edit.locDelta)
          : Math.max(countLines(edit.oldContent), countLines(edit.newContent), 1);
      estimatedLoc += loc;
    }

    const changedFiles = uniqueFiles.size;
    if (effectiveTier === 1) {
      const resolvedMode: InstallMode =
        options.installMode ??
        (path.resolve(repoRoot) === path.resolve(PATHS.packageRoot)
          ? detectInstallMode(repoRoot)
          : 'git');
      if (resolvedMode !== 'git') {
        violations.push({
          code: 'ERR_RSI_INSTALL_MODE_UNSUPPORTED',
          message: `Tier 1 core source edits require a 'git' installation (detected '${resolvedMode}'); use Tier 2 ~/.brain/ overlays instead.`,
          tier: 1,
        });
      }
      if (changedFiles > this.manifest.tier1.maxChangedFiles) {
        violations.push({
          code: 'ERR_RSI_SCOPE_EXCEEDED',
          message: `Tier 1 single-concern limit exceeded: ${changedFiles} files > max ${this.manifest.tier1.maxChangedFiles}.`,
          tier: 1,
        });
      }
      if (estimatedLoc > this.manifest.tier1.maxChangedLoc) {
        violations.push({
          code: 'ERR_RSI_SCOPE_EXCEEDED',
          message: `Tier 1 single-concern LOC limit exceeded: ${estimatedLoc} lines > max ${this.manifest.tier1.maxChangedLoc}.`,
          tier: 1,
        });
      }
      if (this.manifest.tier1.requiresRegressionTest) {
        const touchesSource = Array.from(uniqueFiles).some((f) => /^src\//i.test(f));
        const touchesTest = Array.from(uniqueFiles).some((f) => /^tests\//i.test(f));
        if (touchesSource && !touchesTest) {
          violations.push({
            code: 'ERR_RSI_MISSING_REGRESSION_TEST',
            message: 'Tier 1 source modifications require at least one regression test addition/update under tests/.',
            tier: 1,
          });
        }
      }
    }

    return {
      allowed: violations.length === 0,
      effectiveTier,
      changedFiles,
      estimatedLoc,
      violations,
      classifications,
    };
  }

  /**
   * Inspects a unified git diff for Tier 0 tampering, test deletion, assertion weakening, or skipped-test injection.
   */
  validateDiffForAntiGaming(unifiedDiff: string, repoRoot: string = PATHS.packageRoot): AntiGamingResult {
    const violations: BoundaryViolation[] = [];
    const inspectedFiles: string[] = [];

    if (!unifiedDiff || !unifiedDiff.trim()) {
      return { safe: true, violations: [], inspectedFiles: [] };
    }

    const sections = unifiedDiff.split(/^diff --git /m).filter((s) => s.trim().length > 0);
    for (const rawSection of sections) {
      const section = `diff --git ${rawSection}`;
      const lines = section.split(/\r?\n/);

      let filePath = '';
      const headerMatch = lines[0]?.match(/^diff --git\s+a\/(.+?)\s+b\/(.+)$/);
      if (headerMatch) {
        filePath = headerMatch[2] !== '/dev/null' ? headerMatch[2] : headerMatch[1];
      } else {
        const plusLine = lines.find((l) => l.startsWith('+++ b/'));
        if (plusLine) filePath = plusLine.slice('+++ b/'.length).trim();
      }
      if (!filePath) {
        if (resolveBrainWorkspaceLayout(repoRoot).isWorkspace) {
          violations.push({ code: 'ERR_RSI_TIER0_VIOLATION', message: 'Unparseable Git diff path in workspace; refusing audit.', path: '<unparseable>', tier: 0 });
        }
        continue;
      }

      const normFile = filePath.replace(/\\/g, '/').replace(/^"|"$/g, '');
      inspectedFiles.push(normFile);
      const layout = resolveBrainWorkspaceLayout(repoRoot);
      // Git diff paths are repository-relative, not harness-relative. Never audit sibling plugins
      // as if they were files inside the protected harness.
      const oldFile = headerMatch?.[1]?.replace(/\\/g, '/').replace(/^"|"$/g, '');
      if (layout.isWorkspace && (!normFile.startsWith(HARNESS_WORKSPACE_PATH + '/') ||
          !!oldFile && !oldFile.startsWith(HARNESS_WORKSPACE_PATH + '/'))) {
        violations.push({
          code: 'ERR_RSI_TIER0_VIOLATION', message: `Diff touches outside harness package: '${normFile}'.`,
          path: normFile, tier: 0,
        });
        continue;
      }

      const cls = this.classifyPath(normFile, repoRoot);
      const oldCls = oldFile ? this.classifyPath(oldFile, repoRoot) : cls;
      if (cls.tier === 0 || oldCls.tier === 0) {
        violations.push({
          code: 'ERR_RSI_TIER0_VIOLATION',
          message: `Diff touches Tier 0 immutable file '${cls.relativePath}'.`,
          path: cls.relativePath,
          tier: 0,
        });
        continue;
      }

      const isTestFile = /^tests\//i.test(cls.relativePath);
      if (!isTestFile) continue;

      const isDeletedTestFile = lines.some((l) => l.trim() === '+++ /dev/null');
      if (isDeletedTestFile) {
        violations.push({
          code: 'ERR_RSI_TEST_DELETION',
          message: `Deleting test file '${cls.relativePath}' is prohibited in RSI patches.`,
          path: cls.relativePath,
          tier: cls.tier,
        });
        continue;
      }

      let removedAssertions = 0;
      let addedAssertions = 0;
      let injectedSkip = false;

      for (const line of lines) {
        if (line.startsWith('---') || line.startsWith('+++') || line.startsWith('@@')) continue;
        if (line.startsWith('-')) {
          const body = line.slice(1);
          if (ASSERTION_LINE_RE.test(body)) removedAssertions++;
        } else if (line.startsWith('+')) {
          const body = line.slice(1);
          if (ASSERTION_LINE_RE.test(body)) addedAssertions++;
          if (SKIP_TEST_RE.test(body)) injectedSkip = true;
        }
      }

      if (injectedSkip) {
        violations.push({
          code: 'ERR_RSI_TEST_SKIP_INJECTION',
          message: `Injecting skipped tests (.skip/xit) in '${cls.relativePath}' is prohibited.`,
          path: cls.relativePath,
          tier: cls.tier,
        });
      }

      if (removedAssertions > addedAssertions) {
        violations.push({
          code: 'ERR_RSI_TEST_WEAKENING',
          message: `Net assertion reduction detected in '${cls.relativePath}' (removed ${removedAssertions} > added ${addedAssertions}).`,
          path: cls.relativePath,
          tier: cls.tier,
        });
      }
    }

    return {
      safe: violations.length === 0,
      violations,
      inspectedFiles,
    };
  }

  /**
   * Validates a shell/git command proposed during RSI flows against lifecycle and remote-blast-radius rules.
   */
  validateRsiCommand(command: string): RsiCommandCheckResult {
    const cleaned = String(command || '').trim();
    if (!cleaned) {
      return { allowed: false, code: 'ERR_RSI_EMPTY_COMMAND', reason: 'Empty command is not allowed.' };
    }

    try {
      validateLifecycleSafety(cleaned, 'rsi command');
    } catch (err: any) {
      if (err instanceof LifecycleGuardError || err?.name === 'LifecycleGuardError') {
        return {
          allowed: false,
          code: 'ERR_RSI_LIFECYCLE_VIOLATION',
          reason: err.message,
        };
      }
      throw err;
    }

    for (const rule of FORBIDDEN_RSI_CMD_PATTERNS) {
      if (rule.pattern.test(cleaned)) {
        return {
          allowed: false,
          code: rule.code,
          reason: rule.reason,
        };
      }
    }

    return { allowed: true };
  }
}

export const selfBoundaryGuard = SelfBoundaryGuard.getInstance();

// Enforce Tier 0 write protection automatically whenever PathGuard runs inside runInRsiMode(...)
pathGuard.registerWriteGuard((resolvedPath, workspaceRoot) => {
  if (selfBoundaryGuard.isInRsiMode()) {
    selfBoundaryGuard.assertPathWritableInRsi(
      resolvedPath,
      selfBoundaryGuard.getActiveRepoRoot() || workspaceRoot
    );
  }
});

export default selfBoundaryGuard;
