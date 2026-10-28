const fs = require('fs');
const path = require('path');
const roleManager = require('../roles');
const guardManager = require('../guards');
const skillbookManager = require('../skillbook');
const { escapeXml, safeCDATA } = require('../protocol/parser');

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
    if (!name) return '';
    const filePath = path.join(this.templateDir, `${name}.txt`);
    if (!fs.existsSync(filePath)) {
      return '';
    }
    return fs.readFileSync(filePath, 'utf8');
  }

  /**
   * 스킬 라이브러리를 순수 XML 포맷으로 변환합니다.
   * @param {Array} skills
   * @returns {string}
   */
  _formatSkillsToXml(skills) {
    if (!skills || skills.length === 0) return '<skill_library />\n';
    const lines = ['<skill_library>'];
    for (const skill of skills) {
      lines.push(`  <skill name="${escapeXml(skill.name)}">`);
      lines.push(`    <description>${escapeXml(skill.description)}</description>`);
      lines.push('    <functions>');
      for (const fn of skill.functions || []) {
        lines.push(`      <function name="${escapeXml(fn.name)}">`);
        lines.push(`        <description>${escapeXml(fn.description)}</description>`);
        if (fn.parameters && fn.parameters.properties) {
          lines.push('        <parameters>');
          const required = fn.parameters.required || [];
          for (const [paramName, paramDef] of Object.entries(fn.parameters.properties)) {
            const isReq = required.includes(paramName);
            lines.push(`          <param name="${escapeXml(paramName)}" type="${escapeXml(paramDef.type || 'string')}" required="${isReq}">${escapeXml(paramDef.description || '')}</param>`);
          }
          lines.push('        </parameters>');
        }
        lines.push('      </function>');
      }
      lines.push('    </functions>');
      lines.push('  </skill>');
    }
    lines.push('</skill_library>');
    return lines.join('\n');
  }

  /**
   * 대화 히스토리를 XML 포맷으로 변환합니다 (컨텍스트 윈도우 폭발 방지 및 데이터 정제).
   * @param {Array} history
   * @returns {string}
   */
  _formatHistoryToXml(history) {
    if (!history || history.length === 0) return '';
    const lines = ['<conversation_history>'];
    history.forEach((h, idx) => {
      const turnNum = typeof h === 'object' && h.turn ? h.turn : (idx + 1);
      let userText = typeof h === 'string' ? h : (h.input || '');
      let aiText = typeof h === 'object' && h.output ? h.output : '';

      // 문자열 보장
      if (typeof userText !== 'string') userText = String(userText || '');
      if (typeof aiText !== 'string') aiText = String(aiText || '');

      // 통계 푸터 제거
      aiText = aiText.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: \d+$/g, '').trim();

      // 루프 중 히스토리 과대 팽창 방지를 위한 길이 제한
      if (aiText.length > 500) {
        aiText = aiText.substring(0, 500) + '... (truncated)';
      }
      if (userText.length > 500) {
        userText = userText.substring(0, 500) + '... (truncated)';
      }

      lines.push(`  <turn index="${turnNum}">`);
      lines.push(`    <user>${safeCDATA(userText)}</user>`);
      if (aiText) {
        lines.push(`    <assistant>${safeCDATA(aiText)}</assistant>`);
      }
      lines.push('  </turn>');
    });
    lines.push('</conversation_history>');
    return lines.join('\n');
  }

  /**
   * 컨텍스트 레이어를 XML 포맷으로 변환합니다.
   * user_answer는 반드시 이전 턴의 잔여물이 아닌 현재 유저의 입력을 우선합니다.
   * @param {Object} contextLayer
   * @param {string} currentInput
   * @returns {string}
   */
  _formatContextLayerToXml(contextLayer, currentInput = '') {
    if (!contextLayer && !currentInput) return '';
    const lines = ['<context_layer>'];
    const isInternalXml = typeof currentInput === 'string' && currentInput.trim().startsWith('<');
    const effectiveUserAnswer = (!isInternalXml && currentInput) ? currentInput : (contextLayer?.user_answer || '');
    if (effectiveUserAnswer && !effectiveUserAnswer.trim().startsWith('<')) {
      lines.push(`  <user_answer>${safeCDATA(effectiveUserAnswer)}</user_answer>`);
    }
    if (contextLayer?.chat_summary) {
      lines.push(`  <chat_summary>${escapeXml(contextLayer.chat_summary)}</chat_summary>`);
    }
    const memItems = contextLayer?.working_memory?.item ||
      (Array.isArray(contextLayer?.working_memory) ? contextLayer.working_memory : null);
    if (memItems && memItems.length) {
      lines.push('  <working_memory>');
      memItems.forEach((item) => {
        lines.push(`    <item>${escapeXml(item)}</item>`);
      });
      lines.push('  </working_memory>');
    }
    const planSteps = contextLayer?.active_plan?.step ||
      (Array.isArray(contextLayer?.active_plan) ? contextLayer.active_plan : null);
    if (planSteps && planSteps.length) {
      // Check if all steps are already completed
      const hasPendingSteps = planSteps.some(
        (step) => step.done === false || step.done === 'false'
      );
      if (hasPendingSteps) {
        lines.push('  <active_plan>');
        planSteps.forEach((step) => {
          lines.push(`    <step id="${escapeXml(String(step.id))}" done="${step.done}">${escapeXml(step.description)}</step>`);
        });
        lines.push('  </active_plan>');
      }
    }
    lines.push('</context_layer>');
    return lines.join('\n');
  }

  /**
   * 역할, 가드레일, 템플릿, 사용자 입력을 조합하여 순수 XML 기반 프롬프트를 생성합니다.
   * @param {string} roleName
   * @param {string} templateName
   * @param {Array<string>} guardNames
   * @param {string} userInput
   * @param {Object} options - { history, contextLayer, cacheXml }
   * @returns {{ system: string, user: string }}
   */
  compose(roleName, templateName, guardNames = [], userInput = '', options = {}) {
    const role = roleManager.getRole(roleName);
    const guards = guardManager.getGuards(guardNames);
    const template = this.getTemplate(templateName);

    // 1. role.skills 리스트를 기반으로 해당 스킬들의 메타데이터 매핑
    const availableSkills = (role.skills || [])
      .map((skillName) => {
        if (skillbookManager[skillName]) {
          const { name, description, functions } = skillbookManager[skillName];
          return { name, description, functions };
        }
        return null;
      })
      .filter(Boolean);

    // 2. 스킬 정의, 히스토리, 컨텍스트 레이어, 장기 기억 순수 XML 직렬화
    const longTermMemory = require('../core/long-term-memory');
    const skillLibraryXml = this._formatSkillsToXml(availableSkills);
    const historyXml = this._formatHistoryToXml(options.history);
    const contextLayerXml = this._formatContextLayerToXml(options.contextLayer, userInput);
    const cacheXml = options.cacheXml || '';
    const longTermMemoryXml = options.longTermMemoryXml !== undefined ? options.longTermMemoryXml : longTermMemory.buildXmlContext();

    // 3. 순수 XML 시스템 및 유저 메시지 빌드
    const systemParts = [
      '<system>',
      '  <protocol version="2.0.0">Brain Agent XML Protocol</protocol>',
      '  <guardrails>',
      `    ${guards}`,
      '  </guardrails>',
      '  <role>',
      `    <name>${escapeXml(role.name || roleName)}</name>`,
      `    <instruction>${escapeXml(role.instruction)}</instruction>`,
      role.context ? `    <context>${escapeXml(role.context)}</context>` : '',
      '  </role>',
      `  ${skillLibraryXml}`,
      '</system>',
    ].filter(Boolean);

    const userParts = [
      '<user_request>',
      template ? `  <template>\n    ${safeCDATA(template)}\n  </template>` : '',
      longTermMemoryXml ? `  ${longTermMemoryXml}` : '',
      contextLayerXml ? `  ${contextLayerXml}` : '',
      cacheXml ? `  ${cacheXml}` : '',
      historyXml ? `  ${historyXml}` : '',
      '  <user_input>',
      `    ${safeCDATA(userInput)}`,
      '  </user_input>',
      '</user_request>',
    ].filter(Boolean);

    return {
      system: systemParts.join('\n'),
      user: userParts.join('\n'),
    };
  }
}

module.exports = new PromptBook();
