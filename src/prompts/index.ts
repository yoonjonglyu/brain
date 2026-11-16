import fs from 'fs';
import path from 'path';
import { escapeXml, safeCDATA } from '../protocol/parser';
import type { ContextPlan } from '../core/context/context-router';
import { PROTOCOL_VERSION } from '../infra/version';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const orchestratorMod = require('../core/skills/orchestrator');
const orchestrator = orchestratorMod.default || orchestratorMod;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const guardManager = require('../guards');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const skillbookManager = require('../agent-tools');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pathGuard = require('../guards/path-guard').default || require('../guards/path-guard');

export interface PromptComposeOptions {
  history?: any[];
  contextLayer?: any;
  cacheXml?: string;
  longTermMemoryXml?: string;
  iteration?: number;
  contextPlan?: ContextPlan;
  session?: any;
  domain?: string;
  includeDomainLessons?: boolean;
  pullDomainLessons?: boolean;
  [key: string]: any;
}

export interface PromptComposeResult {
  system: string;
  user: string;
  contextPlan: ContextPlan;
}

export class PromptBook {
  public templateDir: string;

  constructor() {
    this.templateDir = path.join(__dirname, 'templates');
  }

  /**
   * 작업 템플릿 또는 표준 SKILL.md 지침을 로드합니다 (레거시 호환 브릿지).
   */
  public getTemplate(name?: string): string {
    if (!name) return '';

    // 1순위: 표준 SkillLoader에서 해당 스킬의 instructions 우선 로드
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const skillLoader = require('../core/skills/skill-loader');
    const aliasMap: Record<string, string> = {
      'make-plan': 'task-planner',
      'review': 'code-review',
    };
    const targetSkillName = aliasMap[name] || name;
    const skill = skillLoader.getSkill ? skillLoader.getSkill(targetSkillName) : null;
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
   */
  public _formatSkillsToXml(skills?: any[]): string {
    if (!skills || skills.length === 0) return '<skill_library />\n';
    const lines = ['<skill_library>'];
    for (const skill of skills) {
      lines.push(`  <skill name="${escapeXml(skill.name)}" desc="${escapeXml(skill.description)}">`);
      for (const fn of skill.functions || []) {
        const required = fn.parameters?.required || [];
        const paramList = Object.entries(fn.parameters?.properties || {})
          .map(([k, v]: [string, any]) => `${k}${required.includes(k) ? '*' : ''}:${v.type || 'str'}`)
          .join(', ');
        const fnDesc = (fn.description || '').length > 50 ? (fn.description || '').slice(0, 47) + '...' : (fn.description || '');
        lines.push(`    <fn name="${escapeXml(fn.name)}" params="(${escapeXml(paramList)})" desc="${escapeXml(fnDesc)}" />`);
      }
      lines.push('  </skill>');
    }
    lines.push('</skill_library>');
    return lines.join('\n');
  }

  /**
   * 대화 히스토리를 XML 포맷으로 변환합니다 (컨텍스트 윈도우 폭발 방지 및 데이터 정제).
   */
  public _formatHistoryToXml(history?: any[]): string {
    if (!history || history.length === 0) return '';
    const lines = ['<conversation_history>'];
    history.forEach((h: any, idx: number) => {
      const turnNum = typeof h === 'object' && h && h.turn ? h.turn : (idx + 1);
      let userText = typeof h === 'string' ? h : (h?.input || '');
      let aiText = typeof h === 'object' && h && h.output ? h.output : '';

      // 문자열 보장
      if (typeof userText !== 'string') userText = String(userText || '');
      if (typeof aiText !== 'string') aiText = String(aiText || '');

      // 통계 푸터 제거
      aiText = aiText.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: [^\n]+$/g, '').trim();

      // 루프 중 히스토리 과대 팽창 방지를 위한 길이 제한 (충분한 롤플레잉/코드 맥락 유지를 위해 1500자 확보)
      if (aiText.length > 1500) {
        aiText = aiText.substring(0, 1500) + '... (truncated)';
      }
      if (userText.length > 1500) {
        userText = userText.substring(0, 1500) + '... (truncated)';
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
   */
  public _formatContextLayerToXml(contextLayer?: any, currentInput: string = ''): string {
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
      memItems.forEach((item: string) => {
        lines.push(`    <item>${escapeXml(item)}</item>`);
      });
      lines.push('  </working_memory>');
    }
    const planSteps = contextLayer?.active_plan?.step ||
      (Array.isArray(contextLayer?.active_plan) ? contextLayer.active_plan : null);
    if (planSteps && planSteps.length) {
      const hasPendingSteps = planSteps.some(
        (step: any) => step.done === false || step.done === 'false'
      );
      if (hasPendingSteps) {
        lines.push('  <active_plan>');
        planSteps.forEach((step: any) => {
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
   */
  public compose(
    roleName: string,
    templateName: string,
    guardNames: string[] = [],
    userInput: string = '',
    options: PromptComposeOptions = {}
  ): PromptComposeResult {
    const profile = orchestrator.getProfile(roleName);
    const role = profile ? {
      name: profile.name || profile.profileId,
      instruction: profile.instruction || profile.description || `You are ${profile.name || profile.profileId}.`,
      context: profile.context || '',
      skills: profile.skills || profile.tools || [],
      constraints: profile.constraints || [],
      character: profile.character,
    } : {
      name: roleName,
      instruction: `You are ${roleName}.`,
      context: '',
      skills: [],
      constraints: [],
      character: undefined,
    };
    const compactMode = Boolean(
      options.modelCapabilities?.compactPromptMode ?? options.compactMode
    );
    const guards = guardManager.getGuards(guardNames, compactMode);
    const rawTemplate = this.getTemplate(templateName);

    // 0. 적응형 컨텍스트 플랜 산출 (Elastic Context Router)
    // iteration > 0 시 userInput이 <tool_feedback>이어도 최초 질문(user_answer)의 의도/스킬이 유지되도록 결합
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const contextRouter = require('../core/context/context-router');
    const originQuestion = options.contextLayer?.user_answer || options.session?.context?.layer?.user_answer || '';
    const routingInput = (options.iteration && options.iteration > 0 && originQuestion)
      ? `${originQuestion}\n${userInput}`
      : userInput;
    const plan: ContextPlan = options.contextPlan || contextRouter.route(routingInput, options.session, {
      iteration: options.iteration || 0,
      roleId: roleName,
      templateId: templateName,
      compactModel: compactMode,
    });

    // 1. 활성 스킬 선정 (Context Router의 activeSkills 기반)
    const activeSkillNames = Array.isArray(plan.activeSkills) ? plan.activeSkills : (role.skills || []);
    const availableSkills = activeSkillNames
      .map((skillName: string) => {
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
      ? `  <available_skill_index desc="Dormant background tools not active in current focused context. Active executable tools are in <skill_library>.">${escapeXml(plan.inactiveSkills.join(', '))}</available_skill_index>`
      : '';

    // 3. 히스토리 슬라이싱 (티어별 제한 적용)
    const historyLimit = plan.historyLimit || 5;
    const effectiveHistory = Array.isArray(options.history) ? options.history.slice(-historyLimit) : [];
    const historyXml = this._formatHistoryToXml(effectiveHistory);

    // 4. 컨텍스트 레이어, 장기 기억, 캐시 직렬화 (티어 플랜 반영)
    const contextLayerXml = this._formatContextLayerToXml(options.contextLayer, userInput);
    const cacheXml = plan.includeCache !== false ? (options.cacheXml || '') : '';
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const longTermMemory = require('../core/memory/long-term-memory');
    let longTermMemoryXml = '';
    if (plan.includeLtm !== false) {
      const maxLtmChars = plan.tier === 1 ? 1200 : (plan.tier === 2 ? 1400 : 2000);
      longTermMemoryXml = options.longTermMemoryXml !== undefined ? options.longTermMemoryXml : longTermMemory.buildXmlContext(userInput, maxLtmChars);
    }

    const template = (!plan.activeSkill && plan.includeTemplate !== false) ? rawTemplate : '';

    // 4.5 표준 SKILL.md 활성 지침 및 생태계 카탈로그 빌드 (iteration > 0 델타 모드 시 카탈로그 생략)
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const skillLoader = require('../core/skills/skill-loader');
    let activeSkillXml = '';
    if (plan.activeSkill && plan.includeTemplate !== false && (options.iteration || 0) === 0) {
      const resourceLines: string[] = [];
      if (Array.isArray(plan.activeSkill.scripts) && plan.activeSkill.scripts.length > 0) {
        resourceLines.push(
          `    <bundled_scripts dir="${escapeXml(plan.activeSkill.skillDir + '/scripts')}" files="${escapeXml(plan.activeSkill.scripts.join(', '))}" />`
        );
      }
      if (Array.isArray(plan.activeSkill.references) && plan.activeSkill.references.length > 0) {
        resourceLines.push(
          `    <bundled_references dir="${escapeXml(plan.activeSkill.skillDir + '/references')}" files="${escapeXml(plan.activeSkill.references.join(', '))}" />`
        );
      }
      const rawInstr = String(plan.activeSkill.instructions || '');
      const effectiveInstr = compactMode && rawInstr.length > 1000
        ? `${rawInstr.slice(0, 1000)}\n... [Compact Mode truncated]`
        : rawInstr;
      activeSkillXml = [
        `  <active_skill name="${escapeXml(plan.activeSkill.name)}" version="${escapeXml(plan.activeSkill.version || '1.0.0')}">`,
        `    <description>${escapeXml(plan.activeSkill.description || '')}</description>`,
        ...resourceLines,
        '    <workflow_instructions>',
        `      ${safeCDATA(effectiveInstr)}`,
        '    </workflow_instructions>',
        '  </active_skill>',
      ].join('\n');
    }

    const skillCatalogXml = (plan.tier > 0 && (options.iteration || 0) === 0 && !compactMode) ? skillLoader.buildCatalogXml(plan.activeSkill?.name) : '';

    // 4.6 캐릭터/대화형 식별 및 Google Research Harness² 도메인 실증 교훈 온디맨드/선별 참조
    const isChar = Boolean(role.character || roleName.startsWith('character-') || (role as any).isConversational || roleName === 'chat');

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const domainLibrary = require('../core/memory/domain-library').default || require('../core/memory/domain-library');
    const targetDomain = options.domain || domainLibrary.detectDomain(userInput);

    // 조건: 캐릭터/대화형이 아니며, 명시적 제외(includeDomainLessons: false)가 아니고,
    // 일반 잡담('general')이 아닌 명확한 기술 도메인이 감지되었거나 온디맨드 요청 시에만 선별 주입 (토큰 낭비 방지)
    const shouldInjectDomainLessons =
      !isChar &&
      options.includeDomainLessons !== false &&
      (options.includeDomainLessons === true || options.pullDomainLessons === true || (plan.tier > 0 && targetDomain && targetDomain !== 'general')) &&
      (options.iteration || 0) === 0;

    const domainLessonsXml = shouldInjectDomainLessons ? domainLibrary.buildXmlGuidance(targetDomain, compactMode ? 1 : 2) : '';

    // 4.7 캐릭터 및 프로파일 제약사항/시나리오 빌드
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const profileMemory = require('../core/memory/profile-memory').default || require('../core/memory/profile-memory');

    // 동적 진행 씬이 존재하면 기본 정적 시나리오 대신 동적 씬을 최우선 반영
    const dynamicScene = isChar ? profileMemory.getCurrentScene(roleName) : '';
    const effectiveScenario = dynamicScene ? `[Current Context / Scene]: ${dynamicScene}` : (role.character?.scenario || '');
    const characterScenario = effectiveScenario ? `    <scenario>${escapeXml(effectiveScenario)}</scenario>` : '';

    const characterExamples = Array.isArray(role.character?.examples) && role.character.examples.length > 0
      ? `    <dialogue_examples>\n      ${role.character.examples.map((ex: string) => `<example>${escapeXml(ex)}</example>`).join('\n      ')}\n    </dialogue_examples>`
      : '';
    const roleConstraints = Array.isArray(role.constraints) && role.constraints.length > 0
      ? `    <constraints>\n${role.constraints.map((c: string) => `      <constraint>${escapeXml(c)}</constraint>`).join('\n')}\n    </constraints>`
      : '';

    // 4.8 프로파일 지속 에피소딕/작업 기억 마이크로 헤더 (Micro-Header Capping: 최대 ~200 토큰 엄격 제어)
    const profileContextXml = ((plan.tier > 0 || isChar) && (options.iteration || 0) === 0)
      ? profileMemory.buildMicroHeaderXml(roleName, 250)
      : '';

    // 4.9 에이전트 자아 성찰/연대기 앵커 (Zero-Prompt Ingestion: ~20 토큰의 초경량 자각 메타데이터)
    // 캐릭터 프로파일인 경우 도구 힌트가 포함된 자아 연대기 앵커를 제외하여 역할 순수성 보장
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { agentChronicle } = require('../modules/chronicle');
    const selfAwarenessXml = ((options.iteration || 0) === 0 && !isChar)
      ? `  ${agentChronicle.getSelfAwarenessAnchor()}`
      : '';

    // 4.10 Hermes 런타임 채널 및 환경 자각 메타데이터 (멀티 게이트웨이 Telegram/Slack/Discord 동적 인식)
    let runtimeEnvXml = '';
    if ((options.iteration || 0) === 0 && !isChar) {
      const sessId = String(options.session?.sessionId || options.session?.id || 'default');
      const gwCtx = options.session?.context?.gateway as { platform?: string; targetId?: string } | undefined;
      const prefixMatch = sessId.match(/^(telegram|slack|discord)-(.+)$/);
      const channel = gwCtx?.platform || (prefixMatch ? prefixMatch[1] : (sessId.startsWith('assistant-') ? 'background_worker' : 'cli'));
      const targetId = gwCtx?.targetId || (prefixMatch ? prefixMatch[2] : '');
      const defaultDeliver = gwCtx?.platform && targetId ? `${gwCtx.platform}:${targetId}` : (prefixMatch ? `${prefixMatch[1]}:${prefixMatch[2]}` : 'local');
      const wsRoot = pathGuard.getWorkspaceRoot();
      runtimeEnvXml = `  <runtime_environment session="${escapeXml(sessId)}" channel="${escapeXml(channel)}" default_deliver="${escapeXml(defaultDeliver)}" workspace_root="${escapeXml(wsRoot)}" />`;
    }

    // 5. 순수 XML 시스템 및 유저 메시지 빌드
    const systemParts = [
      '<system>',
      `  <protocol version="${PROTOCOL_VERSION}">Brain Agent XML Protocol</protocol>`,
      runtimeEnvXml,
      guards ? `  <guardrails>\n    ${guards}\n  </guardrails>` : '',
      '  <role>',
      `    <name>${escapeXml(role.name || roleName)}</name>`,
      `    <instruction>${escapeXml(role.instruction)}</instruction>`,
      role.context ? `    <context>${escapeXml(role.context)}</context>` : '',
      roleConstraints,
      characterScenario,
      characterExamples,
      '  </role>',
      `  ${skillLibraryXml}`,
      activeSkillXml,
      domainLessonsXml,
      profileContextXml,
      selfAwarenessXml,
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
(defaultPromptBook as any).PromptBook = PromptBook;
(defaultPromptBook as any).default = defaultPromptBook;
export default defaultPromptBook;
module.exports = defaultPromptBook;

