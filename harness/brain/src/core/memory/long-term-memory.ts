// core/long-term-memory.ts
// Cross-Session Long-Term Memory & Episodic Knowledge Engine
// Claude Code & Hermes Style Persistent Project Memory

import fs from 'fs';
import path from 'path';
import logger from '../../infra/log/index.js';
import { renderLtmXml, type LtmSnapshot } from '../../protocol/renderers.js';
import PATHS from '../../infra/paths.js';
import { writeTextAtomic } from '../../infra/fs-utils.js';
import { INITIAL_LTM_TEMPLATE } from '../seeds/index.js';

const DEFAULT_MEMORY_PATH = PATHS.memories;
const INITIAL_TEMPLATE = INITIAL_LTM_TEMPLATE;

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
   * Load full long-term memory markdown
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
   * Save long-term memory markdown atomically (multi-process safe)
   */
  saveMemory(content: string): boolean {
    try {
      this.ensureInitialized();
      const ok = writeTextAtomic(this.memoryPath, content);
      if (ok) {
        logger.info('[LongTermMemory] Memory updated successfully.');
      } else {
        logger.error('[LongTermMemory] Atomic write returned false.');
      }
      return ok;
    } catch (err: any) {
      logger.error(`[LongTermMemory] Save error: ${err.message}`);
      return false;
    }
  }

  /**
   * Parses markdown into bullets per section while also preserving non-bullet notes/sub-bullets per section
   */
  private _parseStructured(): { sections: Record<string, string[]>; notes: Record<string, string[]> } {
    const raw = this.loadMemory();
    const sections: Record<string, string[]> = {};
    const notes: Record<string, string[]> = {};
    const lines = raw.split(/\r?\n/);
    let currentSection: string | null = null;

    for (const line of lines) {
      const headerMatch = line.match(/^##\s+(.+)$/);
      if (headerMatch) {
        currentSection = headerMatch[1].trim();
        if (!sections[currentSection]) sections[currentSection] = [];
        if (!notes[currentSection]) notes[currentSection] = [];
        continue;
      }
      if (/^#\s+/.test(line)) {
        continue;
      }
      const bulletMatch = line.match(/^-\s+(.+)$/);
      if (bulletMatch) {
        const sec = currentSection || 'General';
        if (!sections[sec]) sections[sec] = [];
        sections[sec].push(bulletMatch[1].trim());
        continue;
      }
      if (line.trim() && currentSection) {
        if (!notes[currentSection]) notes[currentSection] = [];
        notes[currentSection].push(line);
      }
    }

    return { sections, notes };
  }

  /**
   * Structured parsing by section (## header -> item list)
   */
  getSections(): Record<string, string[]> {
    return this._parseStructured().sections;
  }

  /**
   * Return all memory entries or entries for a specific section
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
   * Append an entry to a specific section (with deduplication and update support)
   */
  appendEntry(sectionTitle: string, entry: string): boolean {
    const raw = this.loadMemory();
    const cleanText = entry.trim().replace(/^-\s+/, '').trim();
    if (!cleanText) return false;

    // Extract key identifier (e.g., "Commits: Always use..." -> "Commits")
    const keyMatch = cleanText.match(/^([A-Za-z0-9_\-\uAC00-\uD7A3\s]{2,25}):/);
    const itemKey = keyMatch ? keyMatch[1].trim().toLowerCase() : null;

    const sections = this.getSections();
    const targetSection = sections[sectionTitle] || [];

    // Deduplication check: verify exact match or matching key identifier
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
      // Update existing entry
      targetSection[existingIndex] = cleanText;
    } else {
      // Add new entry
      targetSection.push(cleanText);
    }
    sections[sectionTitle] = targetSection;

    // Reconstruct markdown
    return this._reconstructFromSections(sections);
  }

  /**
   * Remove memory matching a specific entry or keyword
   */
  removeEntry(entryOrKeyword: string): boolean {
    const result = this.forget(entryOrKeyword);
    return result.removed > 0;
  }

  /**
   * Batch remove memory entries matching a keyword (Forget)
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
   * Clear all entries in a specific section
   */
  clearSection(sectionTitle: string): boolean {
    const sections = this.getSections();
    if (!sections[sectionTitle]) return false;
    sections[sectionTitle] = [];
    return this._reconstructFromSections(sections);
  }

  /**
   * Search memory entries by keyword or multi-term query with relevance ranking
   */
  search(keyword: string): string[] {
    const kw = (keyword || '').toLowerCase().trim();
    if (!kw) return this.listEntries();

    const extracted = this._extractQueryTokens(kw);
    const tokens = extracted.length > 0 ? extracted : [kw];

    return this.listEntries()
      .map((entry, idx) => {
        const lower = entry.toLowerCase();
        let score = 0;
        if (lower.includes(kw)) score += 5;
        for (const tok of tokens) {
          if (lower.includes(tok)) score += 2;
        }
        return { entry, score, idx };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
      .map((item) => item.entry);
  }

  /**
   * Dynamic XML context builder based on query/task relevance
   * Prioritizes rules relevant to the user's query and actively enforces token budget
   */
  /**
   * Returns pure relevance-ranked long-term memory DTO (zero XML formatting).
   */
  getSnapshot(
    queryOrMaxChars: string | number = '',
    maxChars: number = 2200,
    options: { includeArchitecture?: boolean; allowedSections?: string[] } = {}
  ): LtmSnapshot | null {
    const query = typeof queryOrMaxChars === 'string' ? queryOrMaxChars : '';
    const effectiveMaxChars = typeof queryOrMaxChars === 'number' ? queryOrMaxChars : maxChars;
    const sections = this.getSections();
    if (Object.keys(sections).length === 0) return null;
    const allowedSet = Array.isArray(options.allowedSections) ? new Set(options.allowedSections) : null;

    const lines: string[] = ['# Brain Long-Term Project Memory\n'];

    // 1. Always keep core architecture overview at the top unless omitted (e.g. non-dev chat advisor)
    if (options.includeArchitecture !== false && sections['Project Overview & Architecture']) {
      lines.push('## Project Overview & Architecture');
      sections['Project Overview & Architecture'].forEach((item) => lines.push(`- ${item}`));
      lines.push('');
    }

    // 2. Apply relevance scoring when a search query is present
    const qTokens = this._extractQueryTokens(query);

    // Collect guideline and constraint entries
    const candidateSections = ['User Preferences & Guidelines', 'Operational Guidelines & Constraints'];
    const candidates: Array<{ section: string; text: string; score: number }> = [];

    for (const sec of candidateSections) {
      if (allowedSet && !allowedSet.has(sec)) continue;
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

    // Sort highest-relevance items first (preserve original order on ties)
    candidates.sort((a, b) => b.score - a.score);

    // Regroup by section
    const grouped: Record<string, string[]> = {};
    for (const c of candidates) {
      if (!grouped[c.section]) grouped[c.section] = [];
      grouped[c.section].push(c.text);
    }

    // Include other custom sections
    for (const [sec, items] of Object.entries(sections)) {
      if (sec === 'Project Overview & Architecture' || candidateSections.includes(sec)) continue;
      if (allowedSet && !allowedSet.has(sec)) continue;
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
    return { text: fullText };
  }

  /**
   * @deprecated Prefer `getSnapshot()` + wire-boundary `renderLtmXml()`.
   */
  buildXmlContext(
    queryOrMaxChars: string | number = '',
    maxChars: number = 2200,
    options: { includeArchitecture?: boolean; allowedSections?: string[] } = {}
  ): string {
    return renderLtmXml(this.getSnapshot(queryOrMaxChars, maxChars, options));
  }

  /**
   * Tokenize query
   */
  private _extractQueryTokens(query: string): string[] {
    if (!query) return [];
    const rawTokens = query.toLowerCase().split(/[\s,.;:!?`'"()[\]{}<>\/\\]+/);
    const stopWords = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'code', 'about', '\uD558\uACE0', '\uD574\uC11C', '\uD574\uC918', '\uC5B4\uB5BB\uAC8C', '\uC788\uB294', '\uB300\uD55C']);
    return rawTokens.filter((t) => t.length >= 2 && !stopWords.has(t));
  }

  /**
   * Reconstruct full markdown file content from section map (preserving custom non-bullet notes) and save atomically
   */
  private _reconstructFromSections(sections: Record<string, string[]>): boolean {
    const existingNotes = this._parseStructured().notes;
    const lines: string[] = ['# Brain Long-Term Project Memory\n'];
    for (const [title, items] of Object.entries(sections)) {
      lines.push(`## ${title}`);
      const notesForSec = existingNotes[title] || [];
      notesForSec.forEach((n) => lines.push(n));
      items.forEach((item) => lines.push(`- ${item}`));
      lines.push('');
    }
    return this.saveMemory(lines.join('\n').trim() + '\n');
  }
}

const longTermMemory = new LongTermMemory();
export default longTermMemory;
