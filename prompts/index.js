const fs = require('fs');
const path = require('path');
const roleManager = require('../roles');
const guardManager = require('../guards');

class PromptBook {
  constructor() {
    this.templateDir = path.join(__dirname, 'templates');
  }

  /**
   * 작업 템플릿을 로드합니다.
   * @param {string} name - templates 폴더 내의 파일명 (확장자 제외)
   * @returns {string} - 템플릿 텍스트
   */
  getTemplate(name) {
    const filePath = path.join(this.templateDir, `${name}.txt`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Template '${name}' not found at ${filePath}`);
    }
    return fs.readFileSync(filePath, 'utf8');
  }

  /**
   * 역할, 가드레일, 템플릿, 사용자 입력을 조합합니다.
   */
  compose(roleName, templateName, guardNames = [], userInput = "") {
    const role = roleManager.getInstruction(roleName);
    const guards = guardManager.getGuards(guardNames);
    const template = this.getTemplate(templateName);

    // LLM API에 전달하기 적합한 구조로 반환
    return {
      system: `${role}\n\n[GUARDRAILS]\n${guards}`,
      user: `${template}\n\n[USER INPUT]\n${userInput}`
    };
  }
}

module.exports = new PromptBook();