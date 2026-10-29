// core/artifact-manager.js
// Antigravity & Claude Code Style File-Based Transient Artifacts & Scratchpad Engine
// 메모리 컨텍스트 팽창을 방지하고 정적 파일 생성 -> 실시간 갱신 -> 작업 완료 후 자동 삭제/정리

'use strict';

const fs = require('fs');
const path = require('path');
const logger = require('../log');

class ArtifactManager {
  constructor(baseDir = null) {
    this.baseDir = baseDir || path.resolve(__dirname, '../.brain');
    this.plansDir = path.join(this.baseDir, 'plans');
    this.scratchDir = path.join(this.baseDir, 'scratch');
    this.ensureDirs();
  }

  ensureDirs() {
    try {
      if (!fs.existsSync(this.plansDir)) {
        fs.mkdirSync(this.plansDir, { recursive: true });
      }
      if (!fs.existsSync(this.scratchDir)) {
        fs.mkdirSync(this.scratchDir, { recursive: true });
      }
    } catch (err) {
      logger.warn(`[ArtifactManager] Dir creation failed: ${err.message}`);
    }
  }

  // ── 1. Plan Management (정적 마크다운 파일 플랜) ──────────────────────────

  /**
   * 플랜 마크다운 파일 생성
   * @param {string} sessionId
   * @param {string} goal
   * @param {Array<{ id: string, description: string, goal?: string }>} steps
   * @returns {string} 생성된 플랜 파일의 상대 경로
   */
  createPlanFile(sessionId, goal, steps = []) {
    this.ensureDirs();
    const filename = `plan_${sessionId || 'current'}.md`;
    const fullPath = path.join(this.plansDir, filename);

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

    fs.writeFileSync(fullPath, lines.join('\n'), 'utf8');
    logger.info(`[ArtifactManager] Plan file created: ${path.relative(path.resolve(__dirname, '..'), fullPath)}`);
    return fullPath;
  }

  /**
   * 플랜 스텝의 상태를 완료([x])로 실시간 마킹
   */
  updatePlanStep(sessionId, stepId, done = true, resultSummary = '') {
    const filename = `plan_${sessionId || 'current'}.md`;
    const fullPath = path.join(this.plansDir, filename);

    if (!fs.existsSync(fullPath)) return false;

    let content = fs.readFileSync(fullPath, 'utf8');
    const mark = done ? '[x]' : '[-]';
    const regex = new RegExp(`- \\[ \\] \\*\\*Step ${stepId}\\*\\*:`, 'g');

    if (regex.test(content)) {
      content = content.replace(regex, `- ${mark} **Step ${stepId}**:`);
      if (resultSummary) {
        content = content.replace(
          new RegExp(`(- \\${mark} \\*\\*Step ${stepId}\\*\\*:[^\\n]+)`),
          `$1\n  - Outcome: ${resultSummary.replace(/\n/g, ' ')}`
        );
      }
      fs.writeFileSync(fullPath, content, 'utf8');
      return true;
    }

    return false;
  }

  /**
   * 플랜 파일 읽기
   */
  readPlanFile(sessionId) {
    const filename = `plan_${sessionId || 'current'}.md`;
    const fullPath = path.join(this.plansDir, filename);
    if (fs.existsSync(fullPath)) {
      return fs.readFileSync(fullPath, 'utf8');
    }
    return null;
  }

  /**
   * 작업 완료 시 플랜 파일 자동 삭제 (또는 아카이브)
   */
  cleanupPlan(sessionId, archive = false) {
    const filename = `plan_${sessionId || 'current'}.md`;
    const fullPath = path.join(this.plansDir, filename);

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
    } catch (err) {
      logger.warn(`[ArtifactManager] Plan cleanup failed: ${err.message}`);
      return false;
    }
  }

  // ── 2. Scratchpad Management (임시 스크립트 및 일회성 데이터) ─────────────

  /**
   * 임시 스크래치 파일 생성
   * @param {string} filename - 예: 'test_script.js', 'temp_query.sql'
   * @param {string} content - 스크래치 코드/데이터 내용
   * @returns {string} 절대 파일 경로
   */
  createScratchFile(filename, content) {
    this.ensureDirs();
    const safeName = path.basename(filename);
    const fullPath = path.join(this.scratchDir, safeName);
    fs.writeFileSync(fullPath, content, 'utf8');
    logger.info(`[ArtifactManager] Scratch file created: ${fullPath}`);
    return fullPath;
  }

  /**
   * 임시 스크래치 파일 읽기
   */
  readScratchFile(filename) {
    const safeName = path.basename(filename);
    const fullPath = path.join(this.scratchDir, safeName);
    if (fs.existsSync(fullPath)) {
      return fs.readFileSync(fullPath, 'utf8');
    }
    return null;
  }

  /**
   * 임시 스크래치 파일 삭제
   */
  cleanupScratchFile(filename) {
    const safeName = path.basename(filename);
    const fullPath = path.join(this.scratchDir, safeName);
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
        logger.info(`[ArtifactManager] Scratch file deleted: ${fullPath}`);
        return true;
      } catch (err) {
        logger.warn(`[ArtifactManager] Scratch cleanup failed: ${err.message}`);
      }
    }
    return false;
  }

  /**
   * 모든 스크래치 파일 일괄 정리
   */
  cleanupAllScratch() {
    this.ensureDirs();
    try {
      const files = fs.readdirSync(this.scratchDir);
      for (const file of files) {
        const p = path.join(this.scratchDir, file);
        if (fs.statSync(p).isFile()) {
          fs.unlinkSync(p);
        }
      }
      logger.info(`[ArtifactManager] Cleaned up ${files.length} scratch files.`);
      return true;
    } catch (err) {
      logger.warn(`[ArtifactManager] Clear all scratch failed: ${err.message}`);
      return false;
    }
  }

  /**
   * 프롬프트에 주입할 플랜 포인터 XML (수천 자 대신 1줄 포인터)
   */
  buildPlanPointerXml(sessionId) {
    const filename = `plan_${sessionId || 'current'}.md`;
    const fullPath = path.join(this.plansDir, filename);
    if (!fs.existsSync(fullPath)) return '';

    const content = fs.readFileSync(fullPath, 'utf8');
    // 진행 중인 다음 스텝 한 줄 추출
    const nextStepMatch = content.match(/- \[ \] \*\*Step (\d+)\*\*: ([^\n]+)/);
    const statusSummary = nextStepMatch ? `Next: Step ${nextStepMatch[1]} (${nextStepMatch[2].substring(0, 50)})` : 'All steps completed';

    return `<active_plan_artifact file=".brain/plans/${filename}">${statusSummary}</active_plan_artifact>`;
  }
}

const defaultArtifactManager = new ArtifactManager();
defaultArtifactManager.artifactManager = defaultArtifactManager;
defaultArtifactManager.ArtifactManager = ArtifactManager;
module.exports = defaultArtifactManager;
