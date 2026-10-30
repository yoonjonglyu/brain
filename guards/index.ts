// guards/index.ts
import fs from 'fs';
import path from 'path';

export class GuardrailManager {
  public baseDir: string;

  constructor() {
    this.baseDir = __dirname;
  }

  /**
   * 가드레일 규칙을 가져옵니다.
   */
  getGuard(name: string): string {
    const filePath = path.join(this.baseDir, `${name}.md`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Guardrail '${name}' not found at ${filePath}`);
    }
    return fs.readFileSync(filePath, 'utf8');
  }

  /**
   * 여러 개의 가드레일을 결합하여 반환합니다.
   */
  getGuards(names: string[] = []): string {
    return names.map(name => this.getGuard(name)).join('\n\n');
  }
}

const defaultGuardrailManager = new GuardrailManager();
(defaultGuardrailManager as any).default = defaultGuardrailManager;
(defaultGuardrailManager as any).GuardrailManager = GuardrailManager;
export default defaultGuardrailManager;
module.exports = defaultGuardrailManager;

