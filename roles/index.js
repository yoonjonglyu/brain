const fs = require('fs');
const path = require('path');

class RoleManager {
  constructor() {
    this.baseDir = __dirname;
  }

  /**
   * 지정된 이름의 롤 정보를 로드합니다.
   * @param {string} name - roles 폴더 내의 파일명 (확장자 제외)
   * @returns {Object} - 롤 설정 객체 (instruction, context 등 포함)
   */
  getRole(name) {
    const filePath = path.join(this.baseDir, `${name}.json`);
    
    if (!fs.existsSync(filePath)) {
      throw new Error(`Role '${name}' not found at ${filePath}`);
    }

    const content = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(content);
  }

  /**
   * 롤의 주요 지침(instruction)만 문자열로 빠르게 가져옵니다.
   */
  getInstruction(name) {
    const role = this.getRole(name);
    return role.instruction || '';
  }
}

module.exports = new RoleManager();