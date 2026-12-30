// src/modules/rsi/overlay-manager.ts
// RSI-4 Tier 2 Overlay Manager
// Writes verified Tier 2 evolutions (skills/**, config/profiles/**) into ~/.brain/ user overlays
// so upstream git pulls or npm-global reinstalls never conflict with or erase user customizations.

import fs from 'fs';
import path from 'path';
import PATHS from '../../infra/paths.js';
import logger from '../../infra/log/index.js';

export interface OverlayApplyOptions {
  worktreePath: string;
  changedFiles: string[];
  userHome?: string;
  backupDir?: string;
}

export interface OverlayApplyResult {
  success: boolean;
  code?: string;
  message: string;
  overlayPaths: string[];
  backups: string[];
}

export function isOverlayEligibleFile(relPath: string): boolean {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  return (
    /^skills\/.+/i.test(norm) ||
    /^config\/profiles\/.+/i.test(norm) ||
    /^config\/methodology-rules\.json$/i.test(norm)
  );
}

function copyMissingSkillSiblings(
  srcSkillDir: string,
  targetSkillDir: string,
  userHome: string,
  overlayPaths: string[]
): void {
  if (!fs.existsSync(srcSkillDir)) return;
  const walk = (srcCurr: string, dstCurr: string) => {
    const entries = fs.readdirSync(srcCurr, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = path.join(srcCurr, entry.name);
      const dstPath = path.join(dstCurr, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(dstPath, { recursive: true });
        walk(srcPath, dstPath);
      } else if (entry.isFile() && !fs.existsSync(dstPath)) {
        const relCheck = path.relative(userHome, dstPath).replace(/\\/g, '/');
        if (!relCheck || relCheck === '..' || relCheck.startsWith('../') || path.isAbsolute(relCheck)) continue;
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        const tmpTarget = `${dstPath}.tmp-${Date.now()}`;
        fs.copyFileSync(srcPath, tmpTarget);
        fs.renameSync(tmpTarget, dstPath);
        overlayPaths.push(dstPath);
      }
    }
  };
  walk(srcSkillDir, targetSkillDir);
}
export function mapRepoPathToOverlayTarget(relPath: string, userHome: string): string | null {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (/^skills\/(.+)$/i.test(norm)) {
    const sub = norm.replace(/^skills\//i, '');
    return path.resolve(userHome, 'skills', sub);
  }
  if (/^config\/profiles\/(.+)$/i.test(norm)) {
    const sub = norm.replace(/^config\/profiles\//i, '');
    return path.resolve(userHome, 'profiles', sub);
  }
  if (/^config\/methodology-rules\.json$/i.test(norm)) {
    return path.resolve(userHome, 'config', 'methodology-rules.json');
  }
  return null;
}

export class RsiOverlayManager {
  public canPromoteAsOverlay(changedFiles: string[]): boolean {
    return Array.isArray(changedFiles) && changedFiles.length > 0 && changedFiles.every(isOverlayEligibleFile);
  }

  public async applyTier2Overlay(options: OverlayApplyOptions): Promise<OverlayApplyResult> {
    const userHome = path.resolve(options.userHome || PATHS.userHome);
    const worktreePath = path.resolve(options.worktreePath);
    const changedFiles = Array.isArray(options.changedFiles) ? options.changedFiles : [];

    if (!this.canPromoteAsOverlay(changedFiles)) {
      return {
        success: false,
        code: 'ERR_RSI_NOT_OVERLAY_ELIGIBLE',
        message: 'All changed files must reside under skills/**, config/profiles/**, or config/methodology-rules.json for Tier 2 overlay placement.',
        overlayPaths: [],
        backups: [],
      };
    }

    const backupDir = path.resolve(
      options.backupDir || path.join(userHome, 'backups', `rsi-overlay-${Date.now()}`)
    );
    const overlayPaths: string[] = [];
    const backups: string[] = [];
    const touchedSkillSlugs = new Set<string>();
    const appliedOps: Array<{ targetAbs: string; backupPath?: string; existedBefore: boolean }> = [];

    const rollbackAppliedOverlay = (): void => {
      for (let i = appliedOps.length - 1; i >= 0; i--) {
        const op = appliedOps[i];
        try {
          if (op.backupPath && fs.existsSync(op.backupPath)) {
            fs.mkdirSync(path.dirname(op.targetAbs), { recursive: true });
            fs.copyFileSync(op.backupPath, op.targetAbs);
          } else if (!op.existedBefore && fs.existsSync(op.targetAbs)) {
            fs.unlinkSync(op.targetAbs);
          }
        } catch (rbErr: any) {
          logger.warn(`[RsiOverlayManager] Failed to roll back overlay file '${op.targetAbs}': ${rbErr?.message || rbErr}`);
        }
      }
    };

    try {
      // Pre-validate all target paths before mutating any file on disk
      const plannedTargets: Array<{ normRel: string; relCheck: string; targetAbs: string; srcAbs: string }> = [];
      for (const rel of changedFiles) {
        const normRel = rel.replace(/\\/g, '/').replace(/^\.\//, '');
        const targetAbs = mapRepoPathToOverlayTarget(normRel, userHome);
        if (!targetAbs) {
          return {
            success: false,
            code: 'ERR_RSI_OVERLAY_PATH_INVALID',
            message: `Could not map overlay target for '${rel}'.`,
            overlayPaths,
            backups,
          };
        }

        // Prevent symlink/path escape outside userHome
        const relCheck = path.relative(userHome, targetAbs).replace(/\\/g, '/');
        if (!relCheck || relCheck === '..' || relCheck.startsWith('../') || path.isAbsolute(relCheck)) {
          return {
            success: false,
            code: 'ERR_RSI_OVERLAY_ESCAPE',
            message: `Overlay target escapes userHome: '${targetAbs}'.`,
            overlayPaths,
            backups,
          };
        }
        plannedTargets.push({ normRel, relCheck, targetAbs, srcAbs: path.resolve(worktreePath, normRel) });
      }

      for (const { normRel, relCheck, targetAbs, srcAbs } of plannedTargets) {
        const existedBefore = fs.existsSync(targetAbs);
        let backupPath: string | undefined;

        if (!fs.existsSync(srcAbs)) {
          // Deletion in worktree -> back up and remove existing overlay file if present
          if (existedBefore) {
            backupPath = path.join(backupDir, relCheck);
            fs.mkdirSync(path.dirname(backupPath), { recursive: true });
            fs.copyFileSync(targetAbs, backupPath);
            backups.push(backupPath);
            fs.unlinkSync(targetAbs);
            appliedOps.push({ targetAbs, backupPath, existedBefore: true });
          }
          continue;
        }

        if (existedBefore) {
          backupPath = path.join(backupDir, relCheck);
          fs.mkdirSync(path.dirname(backupPath), { recursive: true });
          fs.copyFileSync(targetAbs, backupPath);
          backups.push(backupPath);
        }

        fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
        const tmpTarget = `${targetAbs}.tmp-${Date.now()}`;
        fs.copyFileSync(srcAbs, tmpTarget);
        fs.renameSync(tmpTarget, targetAbs);
        appliedOps.push({ targetAbs, backupPath, existedBefore });
        overlayPaths.push(targetAbs);

        if (/^skills\/([^/]+)\//i.test(normRel)) {
          const slugMatch = normRel.match(/^skills\/([^/]+)\//i);
          if (slugMatch?.[1]) touchedSkillSlugs.add(slugMatch[1]);
        }
      }

      // Preserve sibling scripts/, references/, and SKILL.md for any shadowed skill directory
      for (const slug of touchedSkillSlugs) {
        const srcSkillDir = path.resolve(worktreePath, 'skills', slug);
        const dstSkillDir = path.resolve(userHome, 'skills', slug);
        if (fs.existsSync(dstSkillDir)) {
          copyMissingSkillSiblings(srcSkillDir, dstSkillDir, userHome, overlayPaths);
        }
      }

      if (touchedSkillSlugs.size > 0) {
        const { default: skillLoader } = await import('../../core/skills/skill-loader.js');
        if (typeof skillLoader?.reload === 'function') {
          skillLoader.reload();
        }
      }

      if (changedFiles.some((f) => /^config\/methodology-rules\.json$/i.test(String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')))) {
        const { clearMethodologyRulesCache } = await import('../../core/methodology/rules-loader.js');
        clearMethodologyRulesCache();
      }

      return {
        success: true,
        message: `Applied ${overlayPaths.length} Tier 2 overlay file(s) under '${userHome}' cleanly (backups: ${backups.length}).`,
        overlayPaths,
        backups,
      };
    } catch (err: any) {
      rollbackAppliedOverlay();
      return {
        success: false,
        code: 'ERR_RSI_OVERLAY_APPLY_FAILED',
        message: `Tier 2 overlay placement failed (reverted ${appliedOps.length} applied file(s)): ${err?.message || String(err)}`,
        overlayPaths: [],
        backups,
      };
    }
  }
}

export const rsiOverlayManager = new RsiOverlayManager();
export default rsiOverlayManager;
