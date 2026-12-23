// guards/index.ts
import fs from 'fs';
import path from 'path';
import PATHS from '../infra/paths.js';

export * from './policies/index.js';
export * from './path-guard.js';
export * from './shell-guard.js';
export * from './rsi-boundary.js';

export class GuardrailManager {
  public baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = baseDir || PATHS.guards;
  }

  /**
   * Retrieve guardrail rules by name.
   */
  getGuard(name: string): string {
    if (!name || name === 'safety') {
      return ''; // Safety rules are enforced 100% in runtime code; no prompt overhead
    }

    let filePath = path.join(this.baseDir, `${name}.md`);
    if (!fs.existsSync(filePath)) {
      filePath = path.join(import.meta.dirname, `${name}.md`);
    }
    if (!fs.existsSync(filePath)) {
      return '';
    }
    const raw = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n').trim();
    // Frontmatter (--- metadata ---) is for system definitions, so extract only the Markdown body for prompts
    const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n([\s\S]*)$/);
    return match ? match[1].trim() : raw;
  }

  /**
   * Combine and return multiple guardrails.
   * System prompt guardrails (agent.md, coding.md, etc.) are intentionally NEVER compressed
   * or stripped—even in compact model mode—so <system> remains intact and byte-stable for prefix caching.
   */
  getGuards(names: string[] = [], _compactMode: boolean = false): string {
    return names
      .map(name => this.getGuard(name).trim())
      .filter(Boolean)
      .join('\n\n');
  }
}

const defaultGuardrailManager = new GuardrailManager();
export default defaultGuardrailManager;
