// guards/index.ts
import fs from 'fs';
import path from 'path';
import PATHS from '../infra/paths.js';

export * from './policies/index.js';
export * from './path-guard.js';
export * from './shell-guard.js';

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
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    // Frontmatter (--- metadata ---) is for system definitions, so extract only the Markdown body for prompts
    const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n([\s\S]*)$/);
    return match ? match[1].trim() : raw;
  }

  /**
   * Combine and return multiple guardrails.
   * When compactMode=true (for relatively small or low-capacity models), summarize core rules to reduce prompt load.
   */
  getGuards(names: string[] = [], compactMode: boolean = false): string {
    const full = names
      .map(name => this.getGuard(name).trim())
      .filter(Boolean)
      .join('\n\n');
    if (!compactMode || full.length <= 900) {
      return full;
    }
    const compactHeader = [
      '- Always wrap your reply in `<agent_response>` with `<thinking>plain text</thinking>` and EITHER `<tool_call>`(s) OR `<final_response>`:',
      '  `<tool_call><skill>SKILL</skill><skillName>FUNC</skillName><args>{"key":"value"}</args></tool_call>` (ALWAYS use `<skill>` + `<skillName>` + JSON `<args>`; NEVER use `fn=`).',
      '- Keep `<thinking>` as plain text without inner XML tags, and never fabricate `<tool_result>`.',
      '- Use workspace-scoped tools only; never read `.env` or secret files directly (use `/env` or config defaults).',
    ].join('\n');
    return compactHeader;
  }
}

const defaultGuardrailManager = new GuardrailManager();
export default defaultGuardrailManager;
