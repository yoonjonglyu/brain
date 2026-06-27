const fs = require('fs');
const path = require('path');

class GuardrailManager {
  constructor() {
    this.baseDir = __dirname;
  }

  /**
   * 가드레일 규칙을 가져옵니다.
   * @param {string} name - 가드레일 파일명 (확장자 제외)
   * @returns {string} - 가드레일 규칙 텍스트
   */
  getGuard(name) {
    const filePath = path.join(this.baseDir, `${name}.txt`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Guardrail '${name}' not found at ${filePath}`);
    }
    return fs.readFileSync(filePath, 'utf8');
  }

  /**
   * 여러 개의 가드레일을 결합하여 반환합니다.
   * @param {string[]} names - 가드레일 파일명 배열
   * @returns {string} - 결합된 가드레일 규칙
   */
  getGuards(names = []) {
    return names.map(name => this.getGuard(name)).join('\n\n');
  }
}

module.exports = new GuardrailManager();