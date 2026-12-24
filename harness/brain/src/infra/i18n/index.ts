// src/infra/i18n/index.ts
// Brain Internationalization (i18n) Engine — Multi-language localization for CLI, Prompts, and Dashboard

import { AsyncLocalStorage } from 'node:async_hooks';

export type SupportedLocale = 'en' | 'ko';

export const SUPPORTED_LOCALES: SupportedLocale[] = ['en', 'ko'];
export const DEFAULT_LOCALE: SupportedLocale = 'en';

const translations: Record<SupportedLocale, Record<string, string>> = {
  en: {
    // System & General
    'system.name': 'Brain Autonomous Agent Harness',
    'system.tagline': 'Personal AGI (J.A.R.V.I.S.) — Always-On Local-First Autonomous Runtime',
    'system.version': 'Version',
    'system.protocol': 'Protocol',
    'system.status.ready': 'System ready for autonomous operation.',
    'system.status.busy': 'Agent is actively executing tasks...',
    'system.error.generic': 'An unexpected error occurred during execution.',

    // CLI & REPL
    'cli.welcome': 'Welcome to Brain — Your Personal AGI (J.A.R.V.I.S.) Terminal',
    'cli.prompt.placeholder': 'Enter your instruction or slash command (/help)...',
    'cli.session.switched': 'Switched profile to: {profile}',
    'cli.cwd.changed': 'Working directory changed to: {cwd}',
    'cli.onboarding.title': 'Brain Interactive Environment Setup (.env)',
    'cli.onboarding.step1': 'Step 1: AI Model Provider API Keys',
    'cli.onboarding.step2': 'Step 2: Default LLM Model Selection',
    'cli.onboarding.step3': 'Step 3: Server Port & Host Configuration',
    'cli.onboarding.step4': 'Step 4: Save & Hot-Reload Validation',

    // Guardrails & Security
    'guard.schema.breach': 'Protocol schema breach detected. Enforcing auto-correction.',
    'guard.path.traversal': 'Path traversal attack blocked: target path escapes workspace boundary.',
    'guard.shell.readonly': 'Command classified as read-only inspection.',
    'guard.shell.destructive': 'Destructive mutation command requires explicit verification.',
    'guard.hitl.prompt': 'High-risk operation (Tier 4) requested: Approval required.',

    // Language Directives for Agent Prompting
    'prompt.directive.language': 'Respond in clear English unless the user explicitly requests another language.',
    'prompt.directive.coding': 'Write clean, robust, and well-typed code with strict error handling.',
  },
  ko: {
    // System & General
    'system.name': 'Brain 자율 에이전트 하네스',
    'system.tagline': '나만의 퍼스널 AGI (J.A.R.V.I.S.) — 로컬 퍼스트 상시 자율 실행 코어',
    'system.version': '버전',
    'system.protocol': '프로토콜',
    'system.status.ready': '자율 작업을 위한 시스템 준비 완료.',
    'system.status.busy': '에이전트가 작업을 실행 중입니다...',
    'system.error.generic': '실행 중 예기치 않은 오류가 발생했습니다.',

    // CLI & REPL
    'cli.welcome': '나만의 퍼스널 AGI (J.A.R.V.I.S.) — Brain 터미널에 오신 것을 환영합니다',
    'cli.prompt.placeholder': '지시문 또는 슬래시 명령어를 입력하세요 (/help)...',
    'cli.session.switched': '프로파일이 전환되었습니다: {profile}',
    'cli.cwd.changed': '작업 디렉터리가 변경되었습니다: {cwd}',
    'cli.onboarding.title': 'Brain 대화형 환경 설정 마법사 (.env)',
    'cli.onboarding.step1': '1단계: AI 모델 제공자 API 키 설정',
    'cli.onboarding.step2': '2단계: 기본 LLM 모델 선택',
    'cli.onboarding.step3': '3단계: 서버 포트 및 호스트 설정',
    'cli.onboarding.step4': '4단계: 저장 및 핫 리로딩 검증',

    // Guardrails & Security
    'guard.schema.breach': '프로토콜 스키마 위반이 감지되어 자동 교정을 수행합니다.',
    'guard.path.traversal': '경로 트래버설 공격 차단: 대상 경로가 작업 영역을 벗어났습니다.',
    'guard.shell.readonly': '읽기 전용 탐색 명령어로 분류되었습니다.',
    'guard.shell.destructive': '파괴적 변경 명령어는 명시적 승인이 필요합니다.',
    'guard.hitl.prompt': '고위험 작업(Tier 4)이 요청되었습니다: 사용자 승인이 필요합니다.',

    // Language Directives for Agent Prompting
    'prompt.directive.language': '사용자의 명시적 요청이 없는 한 모든 설명, 응답 및 주석은 한국어로 작성하라.',
    'prompt.directive.coding': '명확하고 견고하며 철저한 에러 핸들링을 갖춘 TypeScript 코드를 작성하라.',
  },
};

export function normalizeLocale(value: unknown): SupportedLocale | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(en|ko)(?:[-_][a-z0-9]+)*(?:\.[a-z0-9-]+)?$/i.exec(value.trim());
  return match ? match[1].toLowerCase() as SupportedLocale : undefined;
}

export interface LocaleResolution {
  explicit?: unknown;
  session?: unknown;
  channel?: unknown;
  configured?: unknown;
  environment?: NodeJS.ProcessEnv;
}

/** No mutable global state: resolve independently for each presentation context. */
export function resolveLocale(options: LocaleResolution = {}): SupportedLocale {
  const env = options.environment ?? process.env;
  return normalizeLocale(options.explicit) ?? normalizeLocale(options.session)
    ?? normalizeLocale(options.channel) ?? normalizeLocale(options.configured)
    ?? normalizeLocale(env.BRAIN_LOCALE) ?? normalizeLocale(env.LC_ALL)
    ?? normalizeLocale(env.LANG) ?? DEFAULT_LOCALE;
}

const localeScope = new AsyncLocalStorage<SupportedLocale>();
export const getScopedLocale = () => localeScope.getStore();
export function withLocale<T>(locale: SupportedLocale, operation: () => T): T {
  return localeScope.run(locale, operation);
}

export function translate(locale: SupportedLocale, key: string, params?: Record<string, unknown>): string {
  const template = translations[locale]?.[key] ?? translations[DEFAULT_LOCALE][key] ?? key;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

/** Legacy process-local preference only. Request handlers should use withLocale. */
class I18nManager {
  private currentLocale: SupportedLocale = resolveLocale();
  public getLocale(): SupportedLocale { return getScopedLocale() ?? this.currentLocale; }
  public setLocale(locale: string): void { this.currentLocale = normalizeLocale(locale) ?? DEFAULT_LOCALE; }
  public t(key: string, params?: Record<string, unknown>): string { return translate(this.getLocale(), key, params); }
  public getLanguageDirective(targetLocale?: string): string {
    return translate(normalizeLocale(targetLocale) ?? this.getLocale(), 'prompt.directive.language');
  }
}

export function explicitResponseLanguageDirective(value: unknown): string {
  const locale = normalizeLocale(value);
  return locale
    ? `Preferred conversational response language: ${locale === 'ko' ? 'Korean' : 'English'}. Respect any language explicitly requested in the current turn. Keep the persona voice, source quotations, code, tool names/arguments and XML protocol unchanged.`
    : '';
}

export const i18n = new I18nManager();
export const t = i18n.t.bind(i18n);
export const getLocale = i18n.getLocale.bind(i18n);
export const setLocale = i18n.setLocale.bind(i18n);
export const getLanguageDirective = i18n.getLanguageDirective.bind(i18n);
export default i18n;
