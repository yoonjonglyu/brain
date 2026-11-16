// guards/index.ts
import fs from 'fs';
import path from 'path';
import PATHS from '../infra/paths';

export * from './policies';
export * from './path-guard';
export * from './shell-guard';

export class GuardrailManager {
  public baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = baseDir || PATHS.guards;
  }

  /**
   * 가드레일 규칙을 가져옵니다.
   */
  getGuard(name: string): string {
    if (!name || name === 'safety') {
      return ''; // Safety rules are enforced 100% in runtime code; no prompt overhead
    }

    let filePath = path.join(this.baseDir, `${name}.md`);
    if (!fs.existsSync(filePath)) {
      filePath = path.join(__dirname, `${name}.md`);
    }
    if (!fs.existsSync(filePath)) {
      return '';
    }
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    // Frontmatter(--- 메타데이터 ---)는 시스템 정의용이므로 본문(Markdown Body)만 프롬프트로 추출
    const match = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n([\s\S]*)$/);
    return match ? match[1].trim() : raw;
  }

  /**
   * 여러 개의 가드레일을 결합하여 반환합니다.
   * compactMode=true(상대적으로 작거나 저용량 모델)일 때는 핵심 규칙만 요약해 프롬프트 부하를 줄입니다.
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
      '- Always respond inside valid `<agent_response>` XML (`<thinking>`, `<tool_call>`, or `<final_response>`). Never fabricate `<tool_result>`.',
      '- Use safe workspace-scoped tools only; never read `.env` or secret files directly (use `/env` or config defaults).',
      '- Keep tool arguments faithful to schema parameters; summarize concisely.',
    ].join('\n');
    return compactHeader;
  }
}

const defaultGuardrailManager = new GuardrailManager();
(defaultGuardrailManager as any).default = defaultGuardrailManager;
(defaultGuardrailManager as any).GuardrailManager = GuardrailManager;
export default defaultGuardrailManager;
module.exports = defaultGuardrailManager;

