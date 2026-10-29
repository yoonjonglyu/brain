// core/long-term-memory.js
// Cross-Session Long-Term Memory & Episodic Knowledge Engine
// Claude Code & Hermes Style Persistent Project Memory

'use strict';

const fs = require('fs');
const path = require('path');
const logger = require('../log');
const { escapeXml } = require('../protocol/parser');

const DEFAULT_MEMORY_PATH = path.resolve(__dirname, '../.brain/memories.md');

const INITIAL_TEMPLATE = `# Brain Long-Term Project Memory

## Project Overview & Architecture
- System: Brain Agentic CLI & Autonomous Multi-Agent Harness
- Core Stack: Node.js, ANSI Terminal UI, Zod XML Protocol, Dual-Level Harness

## User Preferences & Guidelines
- Commits: Always use \`--no-gpg-sign\` for git operations
- Security: Strictly protect OS system folders (Windows/System32, Program Files, /etc) while permitting cross-drive developer workspaces
- UI: Use Claude Code & Hermes style clean ANSI outputs with live spinner & progress indicators

## Lessons Learned & Key Patterns
- Context Management: Keep short-term conversation sliding window compact while retaining long-term knowledge here
- Model Guardrails: Maintain robust feedback loops for self-correction on XML schema errors
`;

class LongTermMemory {
  constructor(customPath = null) {
    this.memoryPath = customPath || DEFAULT_MEMORY_PATH;
    this.ensureInitialized();
  }

  ensureInitialized() {
    try {
      const dir = path.dirname(this.memoryPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (!fs.existsSync(this.memoryPath)) {
        fs.writeFileSync(this.memoryPath, INITIAL_TEMPLATE, 'utf8');
        logger.info(`[LongTermMemory] Initialized new persistent memory file: ${this.memoryPath}`);
      }
    } catch (err) {
      logger.warn(`[LongTermMemory] Failed to initialize memory file: ${err.message}`);
    }
  }

  /**
   * 장기 기억 마크다운 전문 로드
   */
  loadMemory() {
    try {
      if (fs.existsSync(this.memoryPath)) {
        return fs.readFileSync(this.memoryPath, 'utf8');
      }
    } catch (err) {
      logger.warn(`[LongTermMemory] Read error: ${err.message}`);
    }
    return '';
  }

  /**
   * 장기 기억 마크다운 저장
   */
  saveMemory(content) {
    try {
      this.ensureInitialized();
      fs.writeFileSync(this.memoryPath, content, 'utf8');
      logger.info('[LongTermMemory] Memory updated successfully.');
      return true;
    } catch (err) {
      logger.error(`[LongTermMemory] Save error: ${err.message}`);
      return false;
    }
  }

  /**
   * 특정 섹션에 항목 추가
   * @param {string} sectionTitle - 섹션 헤더 (예: 'User Preferences', 'Lessons Learned')
   * @param {string} entry - 추가할 글 머리 기호 내용
   */
  appendEntry(sectionTitle, entry) {
    const raw = this.loadMemory();
    const cleanEntry = entry.trim().startsWith('-') ? entry.trim() : `- ${entry.trim()}`;
    const headerPattern = new RegExp(`(##\\s*${sectionTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*\\n)`, 'i');

    let updated;
    if (headerPattern.test(raw)) {
      updated = raw.replace(headerPattern, `$1${cleanEntry}\n`);
    } else {
      updated = raw.trim() + `\n\n## ${sectionTitle}\n${cleanEntry}\n`;
    }

    return this.saveMemory(updated);
  }

  /**
   * LLM 프롬프트에 주입할 XML 컨텍스트 빌드
   * @param {number} maxChars - 최대 글자 수 (컨텍스트 절약)
   */
  buildXmlContext(maxChars = 4000) {
    const memory = this.loadMemory().trim();
    if (!memory) return '';

    const truncated = memory.length > maxChars ? memory.substring(0, maxChars) + '\n... (truncated)' : memory;

    return [
      '<long_term_memory>',
      escapeXml(truncated),
      '</long_term_memory>',
    ].join('\n');
  }

  /**
   * 키워드로 기억 항목 검색
   */
  search(keyword) {
    const memory = this.loadMemory();
    const lines = memory.split('\n');
    const matched = lines.filter(l => l.toLowerCase().includes(keyword.toLowerCase()));
    return matched.map(l => l.trim());
  }
}

const defaultMemory = new LongTermMemory();
defaultMemory.longTermMemory = defaultMemory;
defaultMemory.LongTermMemory = LongTermMemory;
module.exports = defaultMemory;
