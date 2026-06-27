const fs = require('fs');
const path = require('path');
const roleManager = require('../roles');
const guardManager = require('../guards');
const skillbookManager = require('../skillbook');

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
  compose(roleName, templateName, guardNames = [], userInput = '') {
    const role = roleManager.getRole(roleName);
    const guards = guardManager.getGuards(guardNames);
    const template = this.getTemplate(templateName);
    // 1. role.skills 리스트를 기반으로 해당 스킬들의 메타데이터 매핑
    const availableSkills = (role.skills || [])
      .map((skillName) => {
        if (skillbookManager[skillName]) {
          // skillbook에서 해당 스킬의 manifest 정보 추출
          const { name, description, functions } = skillbookManager[skillName];
          return { name, description, functions };
        }
        return null;
      })
      .filter(Boolean);

    // 2. 스킬 정의를 문자열로 직렬화하여 프롬프트에 삽입
    const skillLibrary = JSON.stringify(availableSkills, null, 2);

    // LLM API에 전달하기 적합한 구조로 반환
    return {
      system: `<ROLE>\n${role.instruction}\n</ROLE>\n\n<GUARDRAILS>\n${guards}</GUARDRAILS>\n\n<SKILL LIBRARY>\n${skillLibrary}\n</SKILL LIBRARY>`,
      user: `<TEMPLATE>\n${template}\n</TEMPLATE>\n\n<USER INPUT>\n${userInput}</USER INPUT>`,
    };
  }
}

module.exports = new PromptBook();
