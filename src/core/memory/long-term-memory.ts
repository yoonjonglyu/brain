// core/long-term-memory.ts
// Cross-Session Long-Term Memory & Episodic Knowledge Engine
// Claude Code & Hermes Style Persistent Project Memory

import fs from 'fs';
import path from 'path';
import logger from '../../infra/log';
import { escapeXml } from '../../protocol/parser';
import PATHS from '../../infra/paths';

const DEFAULT_MEMORY_PATH = PATHS.memories;

const INITIAL_TEMPLATE = `# Brain Long-Term Project Memory

## Project Overview & Architecture
- System: Brain Agentic CLI & Autonomous Multi-Agent Harness
- Core Stack: Pure TypeScript (Node.js), ANSI Terminal UI, Zod XML Protocol, Dual-Level Harness
- Storage Strategy: Persistent runtime state in \`data/\`, project configuration in \`config/\`, dynamic artifacts in \`.brain/\`

## User Preferences & Guidelines
- Commits: Always use \`--no-gpg-sign\` for git operations
- Testing: Ensure all test suites (\`pnpm run test:all\`) pass 100% and \`pnpm run typecheck\` produces 0 errors before commits
- Documentation: Maintain documentation integrity and synchronize changes with \`docs/\` and \`BRAIN.md\`
- Security: Strictly protect OS system folders (Windows/System32, Program Files, /etc) while permitting cross-drive developer workspaces
- UI: Use Claude Code & Hermes style clean ANSI outputs with live spinner & progress indicators
- Artifacts: Avoid holding heavy plans/scratchpads in memory; create transient markdown/scratch files in \`.brain/\` and clean up after task completion

## Operational Guidelines & Constraints
- Context Management: Keep short-term conversation sliding window compact while retaining long-term knowledge here
- Model Guardrails: Maintain robust feedback loops for self-correction on XML schema errors
- Semantic Truncation: Preserve head/tail and errors in tool observation logs rather than raw character slicing
`;

export class LongTermMemory {
  private _customPath: string | null = null;

  get memoryPath(): string {
    return this._customPath || PATHS.memories;
  }
  set memoryPath(val: string) {
    this._customPath = val;
  }

  constructor(customPath: string | null = null) {
    if (customPath) {
      this._customPath = customPath;
    }
    this.ensureInitialized();
  }

  ensureInitialized(): void {
    try {
      const dir = path.dirname(this.memoryPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (!fs.existsSync(this.memoryPath)) {
        fs.writeFileSync(this.memoryPath, INITIAL_TEMPLATE, 'utf8');
        logger.info(`[LongTermMemory] Initialized new persistent memory file: ${this.memoryPath}`);
      }
    } catch (err: any) {
      logger.warn(`[LongTermMemory] Failed to initialize memory file: ${err.message}`);
    }
  }

  /**
   * 장기 기억 마크다운 전문 로드
   */
  loadMemory(): string {
    try {
      if (fs.existsSync(this.memoryPath)) {
        return fs.readFileSync(this.memoryPath, 'utf8');
      }
    } catch (err: any) {
      logger.warn(`[LongTermMemory] Read error: ${err.message}`);
    }
    return '';
  }

  /**
   * 장기 기억 마크다운 저장
   */
  saveMemory(content: string): boolean {
    try {
      this.ensureInitialized();
      fs.writeFileSync(this.memoryPath, content, 'utf8');
      logger.info('[LongTermMemory] Memory updated successfully.');
      return true;
    } catch (err: any) {
      logger.error(`[LongTermMemory] Save error: ${err.message}`);
      return false;
    }
  }

  /**
   * 섹션별 구조화 파싱 (## 헤더 -> 항목 목록)
   */
  getSections(): Record<string, string[]> {
    const raw = this.loadMemory();
    const sections: Record<string, string[]> = {};
    const lines = raw.split(/\r?\n/);
    let currentSection = 'General';

    for (const line of lines) {
      const headerMatch = line.match(/^##\s+(.+)$/);
      if (headerMatch) {
        currentSection = headerMatch[1].trim();
        if (!sections[currentSection]) sections[currentSection] = [];
        continue;
      }
      const bulletMatch = line.match(/^-\s+(.+)$/);
      if (bulletMatch) {
        if (!sections[currentSection]) sections[currentSection] = [];
        sections[currentSection].push(bulletMatch[1].trim());
      }
    }

    return sections;
  }

  /**
   * 모든 기억 항목 또는 특정 섹션 항목 목록 반환
   */
  listEntries(sectionTitle?: string): string[] {
    const sections = this.getSections();
    if (sectionTitle) {
      return sections[sectionTitle] || [];
    }
    const all: string[] = [];
    for (const items of Object.values(sections)) {
      all.push(...items);
    }
    return all;
  }

  /**
   * 특정 섹션에 항목 추가 (중복 방지 및 갱신 지원)
   */
  appendEntry(sectionTitle: string, entry: string): boolean {
    const raw = this.loadMemory();
    const cleanText = entry.trim().replace(/^-\s+/, '').trim();
    if (!cleanText) return false;

    // 키 식별자 추출 (예: "Commits: Always use..." -> "Commits")
    const keyMatch = cleanText.match(/^([A-Za-z0-9_\-\uAC00-\uD7A3\s]{2,25}):/);
    const itemKey = keyMatch ? keyMatch[1].trim().toLowerCase() : null;

    const sections = this.getSections();
    const targetSection = sections[sectionTitle] || [];

    // 중복 검사: 완전히 동일하거나 같은 Key 식별자를 가졌는지 확인
    const existingIndex = targetSection.findIndex((item) => {
      const itemLower = item.toLowerCase();
      if (itemLower === cleanText.toLowerCase()) return true;
      if (itemKey) {
        const existingKeyMatch = item.match(/^([A-Za-z0-9_\-\uAC00-\uD7A3\s]{2,25}):/);
        if (existingKeyMatch && existingKeyMatch[1].trim().toLowerCase() === itemKey) {
          return true;
        }
      }
      return false;
    });

    if (existingIndex !== -1) {
      // 기존 항목 갱신
      targetSection[existingIndex] = cleanText;
    } else {
      // 신규 항목 추가
      targetSection.push(cleanText);
    }
    sections[sectionTitle] = targetSection;

    // 마크다운 재생성
    return this._reconstructFromSections(sections);
  }

  /**
   * 특정 항목 또는 키워드와 일치하는 기억 삭제
   */
  removeEntry(entryOrKeyword: string): boolean {
    const result = this.forget(entryOrKeyword);
    return result.removed > 0;
  }

  /**
   * 키워드와 매칭되는 기억 항목 일괄 삭제 (Forget)
   */
  forget(keyword: string): { removed: number; removedEntries: string[] } {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return { removed: 0, removedEntries: [] };

    const sections = this.getSections();
    let removedCount = 0;
    const removedEntries: string[] = [];

    for (const [title, items] of Object.entries(sections)) {
      sections[title] = items.filter((item) => {
        if (item.toLowerCase().includes(kw)) {
          removedCount++;
          removedEntries.push(`[${title}] ${item}`);
          return false;
        }
        return true;
      });
    }

    if (removedCount > 0) {
      this._reconstructFromSections(sections);
    }

    return { removed: removedCount, removedEntries };
  }

  /**
   * 특정 섹션의 모든 항목 초기화
   */
  clearSection(sectionTitle: string): boolean {
    const sections = this.getSections();
    if (!sections[sectionTitle]) return false;
    sections[sectionTitle] = [];
    return this._reconstructFromSections(sections);
  }

  /**
   * 키워드로 기억 항목 검색
   */
  search(keyword: string): string[] {
    const kw = keyword.toLowerCase().trim();
    if (!kw) return this.listEntries();
    return this.listEntries().filter((e) => e.toLowerCase().includes(kw));
  }

  /**
   * 질문/태스크 관련도(Relevance) 기반 동적 XML 컨텍스트 빌드
   * 사용자 질문과 연관된 규칙을 우선 배치하고 토큰 버짓을 능동 제어
   */
  buildXmlContext(queryOrMaxChars: string | number = '', maxChars: number = 2200): string {
    const query = typeof queryOrMaxChars === 'string' ? queryOrMaxChars : '';
    const effectiveMaxChars = typeof queryOrMaxChars === 'number' ? queryOrMaxChars : maxChars;
    const sections = this.getSections();
    if (Object.keys(sections).length === 0) return '';

    const lines: string[] = ['# Brain Long-Term Project Memory\n'];

    // 1. 핵심 아키텍처 개요는 항상 최상단 유지
    if (sections['Project Overview & Architecture']) {
      lines.push('## Project Overview & Architecture');
      sections['Project Overview & Architecture'].forEach((item) => lines.push(`- ${item}`));
      lines.push('');
    }

    // 2. 검색 쿼리가 있는 경우 관련도 스코어링 적용
    const qTokens = this._extractQueryTokens(query);

    // 가이드라인 및 제약사항 항목 수집
    const candidateSections = ['User Preferences & Guidelines', 'Operational Guidelines & Constraints'];
    const candidates: Array<{ section: string; text: string; score: number }> = [];

    for (const sec of candidateSections) {
      if (!sections[sec]) continue;
      for (const item of sections[sec]) {
        let score = 0;
        const itemLower = item.toLowerCase();
        for (const token of qTokens) {
          if (itemLower.includes(token)) {
            score += 2;
          }
        }
        candidates.push({ section: sec, text: item, score });
      }
    }

    // 관련도 높은 항목 우선 정렬 (동점 시 원래 순서 보존)
    candidates.sort((a, b) => b.score - a.score);

    // 섹션별 재그룹화
    const grouped: Record<string, string[]> = {};
    for (const c of candidates) {
      if (!grouped[c.section]) grouped[c.section] = [];
      grouped[c.section].push(c.text);
    }

    // 기타 사용자 정의 섹션 포함
    for (const [sec, items] of Object.entries(sections)) {
      if (sec === 'Project Overview & Architecture' || candidateSections.includes(sec)) continue;
      grouped[sec] = items;
    }

    for (const [sec, items] of Object.entries(grouped)) {
      if (items.length === 0) continue;
      lines.push(`## ${sec}`);
      items.forEach((item) => lines.push(`- ${item}`));
      lines.push('');
    }

    let fullText = lines.join('\n').trim();
    if (fullText.length > effectiveMaxChars) {
      fullText = fullText.substring(0, effectiveMaxChars) + '\n... (truncated for budget)';
    }

    return [
      '<long_term_memory>',
      escapeXml(fullText),
      '</long_term_memory>',
    ].join('\n');
  }

  /**
   * 쿼리 토큰화
   */
  private _extractQueryTokens(query: string): string[] {
    if (!query) return [];
    const rawTokens = query.toLowerCase().split(/[\s,.;:!?`'"()[\]{}<>\/\\]+/);
    const stopWords = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'code', 'about', '하고', '해서', '해줘', '어떻게', '있는', '대한']);
    return rawTokens.filter((t) => t.length >= 2 && !stopWords.has(t));
  }

  /**
   * 섹션 맵으로부터 전체 마크다운 파일 내용 재구성 및 저장
   */
  private _reconstructFromSections(sections: Record<string, string[]>): boolean {
    const lines: string[] = ['# Brain Long-Term Project Memory\n'];
    for (const [title, items] of Object.entries(sections)) {
      lines.push(`## ${title}`);
      items.forEach((item) => lines.push(`- ${item}`));
      lines.push('');
    }
    return this.saveMemory(lines.join('\n').trim() + '\n');
  }
}

const longTermMemory = new LongTermMemory();
(longTermMemory as any).LongTermMemory = LongTermMemory;
(longTermMemory as any).default = longTermMemory;
export default longTermMemory;
module.exports = longTermMemory;
