// core/context-router.ts
// Elastic Context Engine — 의도 기반 컨텍스트 티어링 및 동적 스킬 라우터
// HARNESS.md v2.0 & Adaptive Context Strategy 준수

import orchestrator from '../skills/orchestrator';
import skillLoader from '../skills/skill-loader';
import { FlagParser } from '../utils/flag-parser';
import { isPersonaProfile } from '../profile/profile-utils';
import type { Session, ContextPlan, StandardSkill } from 'types';

export type { ContextPlan, StandardSkill };

export interface RouteOptions {
  iteration?: number;
  roleId?: string;
  templateId?: string;
  [key: string]: any;
}

export class ContextRouter {
  public skillKeywords: Record<string, string[]>;
  public conversationalPatterns: RegExp[];

  constructor() {
    // 스킬별 키워드 매핑 테이블
    this.skillKeywords = {
      file: [
        '파일', '디렉터리', '폴더', '읽', '쓰', '생성', '삭제', '목록', '경로', '확인',
        'file', 'dir', 'directory', 'folder', 'read', 'write', 'create', 'delete', 'list', 'path'
      ],
      editor: [
        '수정', '편집', '패치', '코드', '교체', '함수', '클래스', '줄', '라인', '버그',
        'edit', 'patch', 'replace', 'snippet', 'code', 'refactor', 'fix', 'bug', 'grep', 'search'
      ],
      shell: [
        '실행', '명령', '터미널', '쉘', '스크립트', '테스트', 'npm', 'node', 'python', 'git', '설치',
        'exec', 'run', 'shell', 'bash', 'cmd', 'command', 'terminal', 'test', 'install'
      ],
      git: [
        '커밋', '브랜치', '깃', '로그', '디프', '체크아웃', '머지', '풀', '푸시', '상태',
        'git', 'commit', 'branch', 'log', 'diff', 'status', 'checkout', 'merge', 'stash'
      ],
      system: [
        '시스템', '포트', '메모리', 'cpu', '프로세스', '의존성', '진단', 'os', '환경',
        'system', 'port', 'process', 'dependency', 'diagnostic', 'diagnostics', 'env'
      ],
      web: [
        '검색', '웹', '조회', 'url', 'http', 'https', 'api', '문서', '다운로드', '페이지',
        '사이트', '홈페이지', '웹사이트', '인터넷', '리서치', '블로그', '깃허브', '도메인',
        'search', 'web', 'fetch', 'url', 'download', 'scrape', 'browse', 'site', 'website',
        '.com', '.org', '.net', '.io', '.dev', '.kr', '.ai', '.app'
      ],
      memory: [
        '기억', '기억해', '기록해', '선호', '규칙', '원칙', '잊어', '삭제해줘', '지난번', '예전에', '히스토리', '대화',
        'remember', 'recall', 'forget', 'memory', 'preference', 'history', 'chronicle'
      ],
      task: [
        '태스크', '비서', '업무', '백그라운드', '큐', '대기열', '작업등록', '브리핑', '알림',
        'task', 'tasks', 'queue', 'enqueue', 'assistant', 'secretary', 'briefing', 'background'
      ],
      cron: [
        '크론', '크론잡', '스케줄', '예약', '정기', '마다', '매일', '매주', '매시간', '아침', '저녁', '타이머',
        'cron', 'cronjob', 'schedule', 'recurring', 'daily', 'weekly', 'hourly', 'remind', 'reminder', 'timer'
      ],
      skill: [
        '스킬', '워크플로우', '절차', '스킬생성', '스킬저장', '스킬설치', '학습', '가이드',
        'skill', 'skills', 'workflow', 'skill.md', 'install-skill', 'create-skill'
      ],
    };

    // 대화 전용 키워드 (도구 불필요 확률 99%)
    this.conversationalPatterns = [
      /^(안녕|반가워|하이|hello|hi|hey|good\s*(morning|afternoon|evening))/i,
      /^(고마워|감사|수고|thanks|thank\s*you)/i,
      /^(누구니|자기소개|너\s*뭐야|who\s*are\s*you|what\s*can\s*you\s*do)/i,
      /^(도움말|도와줘|help)$/i,
      /^(설명해줘|이란\s*\?|뜻이\s*뭐야|what\s*is|explain)/i,
    ];
  }

  /**
   * 사용자 입력, 세션 상태, 턴 정보를 분석하여 적응형 컨텍스트 플랜 생성
   */
  route(userInput: string, session?: Partial<Session>, options: RouteOptions = {}): ContextPlan {
    const text = (userInput || '').trim();
    const iteration = options.iteration || 0;
    const profileId = options.roleId || session?.profile?.profileId || session?.context?.role || 'developer';
    const profile = orchestrator.getProfile(profileId);
    const baseSkills: string[] = Array.isArray(session?.context?.skills) && session.context.skills.length > 0
      ? session.context.skills
      : (profile?.skills || profile?.tools || ['file', 'shell']);

    // 대화형/페르소나 챗 프로파일 판별
    const isCharOrChat = Boolean(
      profile?.isConversational ||
      profile?.category === 'persona' ||
      profileId === 'chat' ||
      isPersonaProfile(profile || session?.profile, profileId)
    );
    const profileHasTools = (session?.profile?.tools && session.profile.tools.length > 0) ||
                            (session?.context?.tools && session.context.tools.length > 0) ||
                            (profile?.skills && profile.skills.length > 0) ||
                            (profile?.tools && profile.tools.length > 0);

    // 전체 시스템 스킬북을 후보군으로 확장하여 JIT 스킬 마운팅 지원 (단, 도구가 전혀 없는 캐릭터 프로파일은 제외)
    const allKnownSkills = (isCharOrChat && !profileHasTools)
      ? []
      : ['file', 'editor', 'shell', 'git', 'system', 'web', 'memory', 'task', 'cron', 'skill'];
    const candidateSkills = Array.from(new Set([...baseSkills, ...allKnownSkills]));

    // 0. 표준 SKILL.md 생태계 지침 자동 매칭 및 인라인 태그/플래그 파싱
    const matchedSkill: StandardSkill | null = skillLoader.matchSkill(text, session || {});
    const parsed = FlagParser.extractTagsAndFlags(text);
    const flags = { ...(options.flags || {}), ...parsed.flags };
    const explicitTier = flags.tier !== undefined ? Number(flags.tier) : null;
    const customBudget = flags.budget || flags['soft-budget'] || flags.softbudget;
    const resolveBudget = (defaultBudget: number) => {
      if (typeof customBudget === 'number' && customBudget > 0) return customBudget;
      if (typeof customBudget === 'string' && !isNaN(Number(customBudget))) return Number(customBudget);
      return defaultBudget;
    };

    // ── Tier 2 판별 (Agentic Deep Mode) ───────────────────────────────────
    // 플랜 키워드/태그([plan], [플랜], plan:), 활성 작업(activeTask), 명시적 Tier 2
    // 주의: iteration >= 3 이라는 이유만으로 단순 도구 질의를 Tier 2로 강제 승격하지 않음 (토큰 폭증 방지)
    const isPlanRequest = Boolean(flags.plan) || session?.context?.activeTask === true || explicitTier === 2;
    if (isPlanRequest) {
      const coreAgenticSkills = candidateSkills.filter((s) => !['task', 'cron', 'skill'].includes(s));
      const matchedExtra = this._selectSkillsByKeywords(text, candidateSkills, session);
      const tier2Active = Array.from(new Set([...coreAgenticSkills, ...matchedExtra]));
      const tier2Inactive = candidateSkills.filter((s) => !tier2Active.includes(s));
      return {
        tier: 2,
        name: 'agentic',
        activeSkill: matchedSkill || skillLoader.getSkill('task-planner') || null,
        activeSkills: tier2Active,
        inactiveSkills: tier2Inactive,
        includeTemplate: iteration === 0,
        includeLtm: iteration === 0,
        includeCache: true,
        historyLimit: 5,
        softBudget: resolveBudget(3500),
        reason: isPlanRequest ? 'Explicit plan or active task' : `High iteration count (${iteration})`,
      };
    }

    // ── Tier 0 판별 (Micro Conversational Mode) ───────────────────────────
    // 짧은 인사, 단순 설명 질문, 도구 실행 신호가 전혀 없는 경우 (iteration === 0)
    // 캐릭터 챗 및 대화 전용 프로파일은 도구 힌트가 없는 한 항상 Tier 0 대화 모드 유지
    const isConversational = this._isConversationalText(text);
    const hasExplicitToolHint = this._hasToolHint(text);
    const isExplicitTier0 = explicitTier === 0;
    const isCharacterQuery = isCharOrChat && !profileHasTools && !hasExplicitToolHint;

    if (isExplicitTier0 || isCharacterQuery || (iteration === 0 && isConversational && !hasExplicitToolHint && text.length < 120)) {
      return {
        tier: 0,
        name: 'micro',
        activeSkill: null,
        activeSkills: [],
        inactiveSkills: candidateSkills,
        includeTemplate: false,
        includeLtm: isCharOrChat,
        includeCache: false,
        historyLimit: isCharOrChat ? 8 : 4,
        softBudget: resolveBudget(isCharOrChat ? 2000 : 1000),
        reason: isExplicitTier0 ? 'Explicit Tier 0 flag' : isCharacterQuery ? `Character persona conversation (${profileId})` : 'Casual conversation or explanation query',
      };
    }

    // ── Tier 1 판별 (Focused Mode) ─────────────────────────────────────────
    // 특정 도구가 필요한 타겟형 작업 (키워드 매칭으로 필요한 스킬만 선별)
    const matchedTools = this._selectSkillsByKeywords(text, candidateSkills, session);

    // 매칭된 표준 스킬에서 요구하는 도구가 있으면 후보에 추가
    if (matchedSkill?.tools && Array.isArray(matchedSkill.tools)) {
      matchedSkill.tools.forEach((t) => {
        if (candidateSkills.includes(t)) matchedTools.push(t);
      });
    }

    // 최소 1개는 포함하도록 보장 (없으면 기본 후보의 상위 2개)
    const activeSkills = matchedTools.length > 0
      ? Array.from(new Set(matchedTools))
      : candidateSkills.slice(0, 2);

    const inactiveSkills = candidateSkills.filter((s) => !activeSkills.includes(s));

    return {
      tier: 1,
      name: 'focused',
      activeSkill: matchedSkill || (options.templateId ? skillLoader.getSkill(options.templateId) : null),
      activeSkills,
      inactiveSkills,
      includeTemplate: iteration === 0,
      includeLtm: iteration === 0, // iteration > 0 시 LTM 생략하여 델타 최적화
      includeCache: true,
      historyLimit: 3,
      softBudget: resolveBudget(2500),
      reason: `Targeted skill matching: [${activeSkills.join(', ')}]` + (matchedSkill ? ` with SKILL.md: ${matchedSkill.name}` : ''),
    };
  }

  _isConversationalText(text: string): boolean {
    if (!text) return true;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const intentDict = require('../intent/intent-dictionary').default || require('../intent/intent-dictionary');
      const convMatch = intentDict.lookup('conversational', text);
      if (convMatch && convMatch.matched) return true;
    } catch (_) {}

    for (const pat of this.conversationalPatterns) {
      if (pat.test(text)) return true;
    }
    return false;
  }

  _hasToolHint(text: string): boolean {
    if (!text) return false;
    const lower = text.toLowerCase();
    const strongHints = [
      '파일', '폴더', '코드', '함수', '실행', '테스트', '수정', '생성', '삭제', '검색', '커밋', '브랜치',
      '태스크', '크론', '예약', '스케줄', '알림', '비서', '기억', '스킬', '마다', '매일',
      'file', 'dir', 'code', 'exec', 'run', 'test', 'patch', 'git', 'search', 'grep',
      'task', 'cron', 'schedule', 'remind', 'memory', 'remember', 'recall', 'skill'
    ];
    return strongHints.some((h) => lower.includes(h));
  }

  _selectSkillsByKeywords(text: string, candidateSkills: string[], session?: Partial<Session>): string[] {
    const lower = text.toLowerCase();
    const workingMemory = session?.context?.layer?.working_memory;
    const memStr = Array.isArray(workingMemory)
      ? workingMemory.join(' ')
      : (workingMemory?.item ? (Array.isArray(workingMemory.item) ? workingMemory.item.join(' ') : String(workingMemory.item)) : '');
    const searchTarget = (lower + ' ' + memStr.toLowerCase()).trim();

    const selected = new Set<string>();

    // 1. Tier 1: IntentDictionary 0ms 고속 다중 사전 조회 (시드 및 학습된 변형 키워드)
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const intentDict = require('../intent/intent-dictionary').default || require('../intent/intent-dictionary');
      const dictMatch = intentDict.lookupMultiple('skill', searchTarget);
      for (const k of dictMatch.targetKeys) {
        if (candidateSkills.includes(k)) {
          selected.add(k);
        }
      }
    } catch (_) {}

    // 2. 레거시 스킬 키워드 테이블 매칭
    for (const skill of candidateSkills) {
      if (selected.has(skill)) continue;
      const keywords = this.skillKeywords[skill] || [];
      for (const kw of keywords) {
        if (searchTarget.includes(kw.toLowerCase())) {
          selected.add(skill);
          break;
        }
      }
    }

    // editor와 file은 상호 보완적이므로 한쪽이 선택되면 함께 묶어주는 것이 안정적
    if (selected.has('editor') && candidateSkills.includes('file')) {
      selected.add('file');
    }
    if (selected.has('file') && searchTarget.includes('수정') && candidateSkills.includes('editor')) {
      selected.add('editor');
    }
    // 파일/폴더 탐색성 질의 시 전체 디스크 쉘 순회(dir /s) 방지를 위해 file 스킬 보장
    if ((searchTarget.includes('찾아') || searchTarget.includes('폴더') || searchTarget.includes('어디')) && candidateSkills.includes('file')) {
      selected.add('file');
    }
    // URL, 도메인, 웹사이트 질의 감지 시 web 스킬 즉시 보장
    if (
      (searchTarget.includes('사이트') ||
        searchTarget.includes('홈페이지') ||
        searchTarget.includes('웹') ||
        /https?:\/\/|www\.|\.[a-z]{2,6}(\/|\s|$)/i.test(searchTarget)) &&
      candidateSkills.includes('web')
    ) {
      selected.add('web');
    }
    if (selected.has('cron') && candidateSkills.includes('task')) {
      selected.add('task');
    }
    if (selected.has('task') && candidateSkills.includes('cron')) {
      selected.add('cron');
    }

    return Array.from(selected);
  }

  /**
   * 의도 기반 비동기 컨텍스트 플랜 생성 (SemanticMatcher 연동)
   */
  async routeAsync(userInput: string, session?: Partial<Session>, options: RouteOptions = {}): Promise<ContextPlan> {
    const basePlan = this.route(userInput, session, options);
    if (basePlan.tier === 1 && basePlan.activeSkills.length <= 1) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const semanticMatcher = require('../intent/semantic-matcher').default || require('../intent/semantic-matcher');
        const candidateSkills = [...basePlan.activeSkills, ...basePlan.inactiveSkills];
        const matched = await semanticMatcher.matchMultiple('skill', userInput, candidateSkills);
        if (matched.length > 0) {
          const newActive = Array.from(new Set([...basePlan.activeSkills, ...matched]));
          basePlan.activeSkills = newActive;
          basePlan.inactiveSkills = candidateSkills.filter((s: string) => !newActive.includes(s));
          basePlan.reason = `Semantic intent routing: [${newActive.join(', ')}]`;
        }
      } catch (_) {}
    }
    return basePlan;
  }
}

const contextRouter = new ContextRouter();
export default contextRouter;
module.exports = contextRouter;

