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
   * 작업 템플릿 또는 표준 SKILL.md 지침을 로드합니다 (레거시 호환 브릿지).
   * @param {string} name - 스킬명 또는 템플릿명 (확장자 제외)
   * @returns {string} - 지침/템플릿 텍스트
   */
  getTemplate(name) {
    if (!name) return '';

    // 1순위: 표준 SkillLoader에서 해당 스킬의 instructions 우선 로드
    const skillLoader = require('../core/skill-loader');
    const aliasMap = {
      'make-plan': 'task-planner',
      'review': 'code-review',
    };
    const targetSkillName = aliasMap[name] || name;
    const skill = skillLoader.getSkill(targetSkillName);
    if (skill && skill.instructions) {
      return skill.instructions;
    }

    // 2순위: 레거시 templates 디렉터리 폴백
    const filePath = path.join(this.templateDir, `${name}.txt`);
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8');
    }
    return '';
  }

  /**
   * 스킬 라이브러리를 순수 XML 포맷으로 변환합니다 (로컬/경량 모델 최적화 컴팩트 포맷).
   * @param {Array} skills
   * @returns {string}
   */
  _formatSkillsToXml(skills) {
    if (!skills || skills.length === 0) return '<skill_library />\n';
    const lines = ['<skill_library>'];
    for (const skill of skills) {
      lines.push(`  <skill name="${escapeXml(skill.name)}" desc="${escapeXml(skill.description)}">`);
      for (const fn of skill.functions || []) {
        const required = fn.parameters?.required || [];
        const paramList = Object.entries(fn.parameters?.properties || {})
          .map(([k, v]) => `${k}${required.includes(k) ? '*' : ''}:${v.type || 'str'}`)
          .join(', ');
        lines.push(`    <fn name="${escapeXml(fn.name)}" params="(${escapeXml(paramList)})" desc="${escapeXml(fn.description)}" />`);
      }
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
      aiText = aiText.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: [^\n]+$/g, '').trim();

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
   * Elastic Context Engine: Tier 및 의도에 따라 동적 스킬 라우팅 및 델타 프롬프팅 적용
   * @param {string} roleName
   * @param {string} templateName
   * @param {Array<string>} guardNames
   * @param {string} userInput
   * @param {Object} options - { history, contextLayer, cacheXml, iteration, contextPlan, session }
   * @returns {{ system: string, user: string, contextPlan: Object }}
   */
  compose(roleName, templateName, guardNames = [], userInput = '', options = {}) {
    const role = roleManager.getRole(roleName);
    const guards = guardManager.getGuards(guardNames);
    const rawTemplate = this.getTemplate(templateName);

    // 0. 적응형 컨텍스트 플랜 산출 (Elastic Context Router)
    const contextRouter = require('../core/context-router');
    const plan = options.contextPlan || contextRouter.route(userInput, options.session, {
      iteration: options.iteration || 0,
      roleId: roleName,
      templateId: templateName,
    });

    // 1. 활성 스킬 선정 (Context Router의 activeSkills 기반)
    const activeSkillNames = Array.isArray(plan.activeSkills) ? plan.activeSkills : (role.skills || []);
    const availableSkills = activeSkillNames
      .map((skillName) => {
        if (skillbookManager[skillName]) {
          const { name, description, functions } = skillbookManager[skillName];
          return { name, description, functions };
        }
        return null;
      })
      .filter(Boolean);

    // 2. 스킬 정의 및 비활성 스킬 인덱스 빌드
    const skillLibraryXml = this._formatSkillsToXml(availableSkills);
    const inactiveIndexXml = Array.isArray(plan.inactiveSkills) && plan.inactiveSkills.length > 0
      ? `  <available_skill_index>${escapeXml(plan.inactiveSkills.join(', '))}</available_skill_index>`
      : '';

    // 3. 히스토리 슬라이싱 (티어별 제한 적용)
    const historyLimit = plan.historyLimit || 5;
    const effectiveHistory = Array.isArray(options.history) ? options.history.slice(-historyLimit) : [];
    const historyXml = this._formatHistoryToXml(effectiveHistory);

    // 4. 컨텍스트 레이어, 장기 기억, 캐시 직렬화 (티어 플랜 반영)
    const contextLayerXml = this._formatContextLayerToXml(options.contextLayer, userInput);
    const cacheXml = plan.includeCache !== false ? (options.cacheXml || '') : '';
    const longTermMemory = require('../core/long-term-memory');
    let longTermMemoryXml = '';
    if (plan.includeLtm !== false) {
      longTermMemoryXml = options.longTermMemoryXml !== undefined ? options.longTermMemoryXml : longTermMemory.buildXmlContext();
    }

    const template = (!plan.activeSkill && plan.includeTemplate !== false) ? rawTemplate : '';

    // 4.5 표준 SKILL.md 활성 지침 및 생태계 카탈로그 빌드
    const skillLoader = require('../core/skill-loader');
    let activeSkillXml = '';
    if (plan.activeSkill && plan.includeTemplate !== false) {
      activeSkillXml = [
        `  <active_skill name="${escapeXml(plan.activeSkill.name)}" version="${escapeXml(plan.activeSkill.version || '1.0.0')}">`,
        `    <description>${escapeXml(plan.activeSkill.description || '')}</description>`,
        '    <workflow_instructions>',
        `      ${safeCDATA(plan.activeSkill.instructions)}`,
        '    </workflow_instructions>',
        '  </active_skill>',
      ].join('\n');
    }

    const skillCatalogXml = (plan.tier > 0) ? skillLoader.buildCatalogXml(plan.activeSkill?.name) : '';

    // 4.6 Google Research Harness² 도메인 실증 교훈 자동 주입 (최근 핵심 2개로 Soft-Budget 최적화)
    const domainLibrary = require('../core/domain-library');
    const targetDomain = domainLibrary.detectDomain(userInput);
    const domainLessonsXml = (plan.tier > 0) ? domainLibrary.buildXmlGuidance(targetDomain, 2) : '';

    // 5. 순수 XML 시스템 및 유저 메시지 빌드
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
      activeSkillXml,
      domainLessonsXml,
      skillCatalogXml,
      inactiveIndexXml,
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
      contextPlan: plan,
    };
  }
}

const defaultPromptBook = new PromptBook();
defaultPromptBook.PromptBook = PromptBook;
defaultPromptBook.default = defaultPromptBook;
module.exports = defaultPromptBook;
