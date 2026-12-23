// core/artifact-manager.ts
// Antigravity & Claude Code Style File-Based Transient Artifacts & Scratchpad Engine
// Prevents memory context bloat via static file creation -> real-time updates -> automatic deletion/cleanup on completion

import fs from 'fs';
import path from 'path';
import logger from '../../infra/log/index.js';
import PATHS from '../../infra/paths.js';
import { writeTextAtomic } from '../../infra/fs-utils.js';

export interface PlanStepItem {
  id: string;
  description: string;
  goal?: string;
}

export class ArtifactManager {
  private _customBaseDir: string | null;

  get baseDir(): string {
    return this._customBaseDir || PATHS.brain;
  }
  get plansDir(): string {
    return path.join(this.baseDir, 'plans');
  }
  get scratchDir(): string {
    return path.join(this.baseDir, 'scratch');
  }

  constructor(baseDir: string | null = null) {
    this._customBaseDir = baseDir || null;
    this.ensureDirs();
  }

  ensureDirs(): void {
    try {
      if (!fs.existsSync(this.plansDir)) {
        fs.mkdirSync(this.plansDir, { recursive: true });
      }
      if (!fs.existsSync(this.scratchDir)) {
        fs.mkdirSync(this.scratchDir, { recursive: true });
      }
    } catch (err: any) {
      logger.warn(`[ArtifactManager] Dir creation failed: ${err.message}`);
    }
  }

  // ── 1. Plan Management (Static Markdown File Plans) ──────────────────────────

  private _escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private _getPlanFilePath(sessionId: string): string {
    const safeSessionId = path.basename(String(sessionId || 'current')).replace(/[^a-zA-Z0-9_\-]/g, '_') || 'current';
    return path.join(this.plansDir, `plan_${safeSessionId}.md`);
  }

  /**
   * Create plan markdown file
   */
  createPlanFile(sessionId: string, goal: string, steps: PlanStepItem[] = []): string {
    this.ensureDirs();
    const fullPath = this._getPlanFilePath(sessionId);

    const lines = [
      `# Task Execution Plan: ${goal || 'Current Task'}`,
      `> Created At: ${new Date().toISOString()} | Session: ${sessionId || 'active'}`,
      '',
      '## Progress Checklist',
    ];

    steps.forEach((step, idx) => {
      lines.push(`- [ ] **Step ${step.id || idx + 1}**: ${step.description}`);
      if (step.goal) {
        lines.push(`  - Goal: ${step.goal}`);
      }
    });

    lines.push('');
    lines.push('---');
    lines.push('*(This file is dynamically tracked by Brain Agent and will be cleaned up upon completion)*');

    writeTextAtomic(fullPath, lines.join('\n'));
    logger.info(`[ArtifactManager] Plan file created: ${path.relative(PATHS.root, fullPath)}`);
    return fullPath;
  }

  /**
   * Mark plan step status as completed ([x]) in real time
   */
  updatePlanStep(sessionId: string, stepId: string, done: boolean = true, resultSummary: string = ''): boolean {
    const fullPath = this._getPlanFilePath(sessionId);

    if (!fs.existsSync(fullPath)) return false;

    let content = fs.readFileSync(fullPath, 'utf8');
    const mark = done ? '[x]' : '[-]';
    const safeStepId = this._escapeRegExp(String(stepId));
    const safeMark = this._escapeRegExp(mark);
    const regex = new RegExp(`- \\[ \\] \\*\\*Step ${safeStepId}\\*\\*:`, 'g');

    if (regex.test(content)) {
      content = content.replace(regex, () => `- ${mark} **Step ${stepId}**:`);
      if (resultSummary) {
        const cleanSummary = String(resultSummary).replace(/\r?\n/g, ' ');
        content = content.replace(
          new RegExp(`(- ${safeMark} \\*\\*Step ${safeStepId}\\*\\*:[^\\n]+)`),
          (_match, linePrefix: string) => `${linePrefix}\n  - Outcome: ${cleanSummary}`
        );
      }
      writeTextAtomic(fullPath, content);
      return true;
    }

    return false;
  }

  /**
   * Read plan file
   */
  readPlanFile(sessionId: string): string | null {
    const fullPath = this._getPlanFilePath(sessionId);
    if (fs.existsSync(fullPath)) {
      return fs.readFileSync(fullPath, 'utf8');
    }
    return null;
  }

  /**
   * Auto-delete (or archive) plan file upon task completion
   */
  cleanupPlan(sessionId: string, archive: boolean = false): boolean {
    const fullPath = this._getPlanFilePath(sessionId);
    const filename = path.basename(fullPath);

    if (!fs.existsSync(fullPath)) return false;

    try {
      if (archive) {
        const archiveDir = path.join(this.plansDir, 'archive');
        if (!fs.existsSync(archiveDir)) fs.mkdirSync(archiveDir, { recursive: true });
        const archivePath = path.join(archiveDir, `${Date.now()}_${filename}`);
        fs.renameSync(fullPath, archivePath);
        logger.info(`[ArtifactManager] Plan archived to: ${archivePath}`);
      } else {
        fs.unlinkSync(fullPath);
        logger.info(`[ArtifactManager] Plan file cleaned up: ${fullPath}`);
      }
      return true;
    } catch (err: any) {
      logger.warn(`[ArtifactManager] Plan cleanup failed: ${err.message}`);
      return false;
    }
  }

  // ── 2. Scratchpad Management (Temporary Scripts & Ephemeral Data) ─────────────

  /**
   * Create temporary scratch file
   */
  createScratchFile(filename: string, content: string): string {
    this.ensureDirs();
    const rawName = String(filename || '').trim();
    const safeName = path.basename(rawName);
    if (!safeName || safeName !== rawName || safeName === '.' || safeName === '..' || rawName.includes('\0')) {
      throw new Error(`Invalid scratch filename: '${filename}'`);
    }
    const fullPath = path.join(this.scratchDir, safeName);
    writeTextAtomic(fullPath, content);
    logger.info(`[ArtifactManager] Scratch file created: ${fullPath}`);
    return fullPath;
  }

  /**
   * Read temporary scratch file
   */
  readScratchFile(filename: string): string | null {
    const safeName = path.basename(filename);
    const fullPath = path.join(this.scratchDir, safeName);
    if (fs.existsSync(fullPath)) {
      return fs.readFileSync(fullPath, 'utf8');
    }
    return null;
  }

  /**
   * Delete temporary scratch file
   */
  cleanupScratchFile(filename: string): boolean {
    const safeName = path.basename(filename);
    const fullPath = path.join(this.scratchDir, safeName);
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
        logger.info(`[ArtifactManager] Scratch file deleted: ${fullPath}`);
        return true;
      } catch (err: any) {
        logger.warn(`[ArtifactManager] Scratch cleanup failed: ${err.message}`);
      }
    }
    return false;
  }

  /**
   * Clean up all scratch files at once
   */
  cleanupAllScratch(): boolean {
    this.ensureDirs();
    try {
      let removed = 0;
      const entries = fs.readdirSync(this.scratchDir, { withFileTypes: true });
      for (const entry of entries) {
        const p = path.join(this.scratchDir, entry.name);
        if (entry.isFile()) {
          fs.unlinkSync(p);
          removed++;
        } else if (entry.isDirectory()) {
          fs.rmSync(p, { recursive: true, force: true });
          removed++;
        }
      }
      logger.info(`[ArtifactManager] Cleaned up ${removed} scratch item(s).`);
      return true;
    } catch (err: any) {
      logger.warn(`[ArtifactManager] Clear all scratch failed: ${err.message}`);
      return false;
    }
  }

  /**
   * Plan pointer XML for prompt injection (1-line pointer instead of thousands of characters)
   */
  buildPlanPointerXml(sessionId: string): string {
    const fullPath = this._getPlanFilePath(sessionId);
    if (!fs.existsSync(fullPath)) return '';

    const content = fs.readFileSync(fullPath, 'utf8');
    // Extract a single line for the next pending step
    const nextStepMatch = content.match(/- \[ \] \*\*Step (\d+)\*\*: ([^\n]+)/);
    const statusSummary = nextStepMatch ? `Next: Step ${nextStepMatch[1]} (${nextStepMatch[2].substring(0, 50)})` : 'All steps completed';

    return `<active_plan_artifact file="${fullPath.replace(/\\/g, '/')}">${statusSummary}</active_plan_artifact>`;
  }
}

const artifactManager = new ArtifactManager();
export default artifactManager;
