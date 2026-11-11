// core/domain-library.ts
// Google Research Harness² Architecture: Harnessing-Level Recursion
// Domain Library & Experience Reflector for Cumulative Open-World Adaptation (arXiv:2610.14224)

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite';
import logger from '../../infra/log';
import config from '../../infra/config';
import PATHS from '../../infra/paths';
import { ensureDir, readJson, writeJsonAtomic } from '../../infra/fs-utils';
import type { DomainLesson, DomainRecord } from 'types';

export interface ReflectOptions {
  taskPrompt: string;
  resultOutput: string;
  toolCalls?: Array<{ tool?: string; output?: string; error?: any; result?: any; input?: any }>;
  success?: boolean;
  domain?: string | null;
}

/**
 * 텍스트 또는 마크다운 코드 블록에서 안전하게 JSON 객체를 추출합니다.
 */
function extractJsonFromText(rawText: string): any {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed);
  } catch {}

  const jsonMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (jsonMatch) {
    try {
      return JSON.parse(jsonMatch[1]);
    } catch {}
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {}
  }
  return null;
}

/**
 * 비동기 프로미스에 안전 타임아웃을 적용하여 오프라인/테스트 환경에서 지연을 방지합니다.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, fallbackValue: T): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallbackValue), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export class DomainLibrary {
  private _customStorageDir?: string;
  private _db: Database.Database | null = null;

  get storageDir(): string { return this._customStorageDir || PATHS.domainLibrary; }
  set storageDir(dir: string) {
    if (this._db) {
      safeCloseDatabase(this._db, 'DomainLibrary');
      this._db = null;
    }
    this._customStorageDir = dir;
  }
  public cache: Map<string, DomainRecord>;

  constructor(options: { storageDir?: string } = {}) {
    if (options.storageDir) this._customStorageDir = options.storageDir;
    ensureDir(this.storageDir);
    this.cache = new Map<string, DomainRecord>(); // domainName -> DomainRecord
    this.loadAll();
  }

  private get db(): Database.Database {
    if (!this._db) {
      this._initDb();
    }
    return this._db!;
  }

  private _initDb(): void {
    const dbPath = path.join(this.storageDir, 'domain_library.db');
    this._db = createSqliteDatabase(dbPath);

    this._db.exec(`
      CREATE TABLE IF NOT EXISTS domains (
        domain TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  close(): void {
    safeCloseDatabase(this._db, 'DomainLibrary');
    this._db = null;
  }

  ensureDirExists(): void {
    ensureDir(this.storageDir);
  }

  /**
   * 저장소의 모든 도메인 지식 라이브러리를 메모리에 로드합니다.
   */
  loadAll(): void {
    this.cache.clear();

    // 1. SQLite 우선 로드
    try {
      const rows = this.db.prepare('SELECT domain, data FROM domains').all() as { domain: string; data: string }[];
      for (const row of rows) {
        try {
          const record = JSON.parse(row.data);
          this.cache.set(row.domain, record);
        } catch (parseErr: any) {
          logger.debug(`[DomainLibrary] Failed to parse domain data for ${row.domain}:`, parseErr);
        }
      }
    } catch (dbErr: any) {
      logger.debug(`[DomainLibrary] SQLite loadAll fallback to files:`, dbErr);
    }

    // 2. 파일 시스템 폴백 및 신규 JSON 마이그레이션
    if (fs.existsSync(this.storageDir)) {
      const files = fs.readdirSync(this.storageDir);
      for (const file of files) {
        if (file.endsWith('.json')) {
          const domainName = file.replace('.json', '');
          if (!this.cache.has(domainName)) {
            const record = readJson<DomainRecord>(path.join(this.storageDir, file));
            if (record) {
              if (Array.isArray(record.lessons)) {
                const seen = new Set<string>();
                record.lessons = record.lessons.filter((l) => {
                  const sig = JSON.stringify({ kl: l.keyLearnings || [], tg: l.toolGuidance || [] });
                  if (seen.has(sig)) return false;
                  seen.add(sig);
                  return true;
                });
              }
              this.cache.set(domainName, record);
              this.saveDomain(domainName);
            }
          }
        }
      }
    }
    this.ensureSeedDomains();
    logger.info(`[DomainLibrary] Loaded ${this.cache.size} domain libraries: [${Array.from(this.cache.keys()).join(', ')}]`);
  }

  /**
   * 필수 기본 도메인(cron, security 등)의 초기 시드 지침을 보장합니다.
   */
  ensureSeedDomains(): void {
    const cronSeed: DomainLesson = {
      id: 'seed-cron-telegram-delivery',
      timestamp: new Date().toISOString(),
      taskSummary: 'Cronjob scheduling and Telegram notification dispatching',
      success: true,
      keyLearnings: [
        '텔레그램 전송 크론잡 등록 시 .env 파일을 직접 조회하지 말고 deliver: "telegram"을 지정할 것 (시스템 내부 배송 엔진이 봇 토큰 및 수신자를 자동 주입함).',
        '보안 가드레일에 의해 .env 접근이 차단되므로, 시크릿 파일을 읽으려는 반복 시도를 하지 말 것.',
      ],
      toolGuidance: [
        'cron.scheduleCronAsync({ name, schedule, prompt, deliver: "telegram" }) 형태로 호출 시 안전하게 즉시 연동됨.',
      ],
    };

    const secSeed: DomainLesson = {
      id: 'seed-security-guardrails',
      timestamp: new Date().toISOString(),
      taskSummary: 'Path security guardrails and sensitive file protection',
      success: true,
      keyLearnings: [
        '.env, .git, *.token 등 민감한 파일은 path-guard에 의해 읽기/쓰기가 차단되므로 직접 열람을 시도하지 말 것.',
        '필요한 설정값은 시스템이 실행 컨텍스트에 이미 주입해 두므로 환경변수 파일을 탐색할 필요가 없음.',
      ],
      toolGuidance: [
        '가드레일 차단 오류 발생 시 즉시 접근 방식을 변경하고 대체 도구를 사용할 것.',
      ],
    };

    if (!this.cache.has('cron')) {
      this.cache.set('cron', {
        domain: 'cron',
        updatedAt: new Date().toISOString(),
        lessons: [cronSeed],
      });
      this.saveDomain('cron');
    } else {
      const rec = this.cache.get('cron')!;
      if (!rec.lessons) rec.lessons = [];
      if (!rec.lessons.some((l) => l.id === cronSeed.id || (l.keyLearnings && l.keyLearnings.some((k) => k.includes('.env'))))) {
        rec.lessons.unshift(cronSeed);
        this.saveDomain('cron');
      }
    }

    if (!this.cache.has('security')) {
      this.cache.set('security', {
        domain: 'security',
        updatedAt: new Date().toISOString(),
        lessons: [secSeed],
      });
      this.saveDomain('security');
    } else {
      const rec = this.cache.get('security')!;
      if (!rec.lessons) rec.lessons = [];
      if (!rec.lessons.some((l) => l.id === secSeed.id || (l.keyLearnings && l.keyLearnings.some((k) => k.includes('.env'))))) {
        rec.lessons.unshift(secSeed);
        this.saveDomain('security');
      }
    }
  }

  /**
   * 도메인 라이브러리를 SQLite WAL 엔진에 영속화합니다.
   */
  saveDomain(domainName: string): void {
    const data = this.cache.get(domainName);
    if (!data) return;

    const now = new Date().toISOString();
    try {
      this.db.prepare(`
        INSERT INTO domains (domain, data, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(domain) DO UPDATE SET
          data = excluded.data,
          updated_at = excluded.updated_at
      `).run(domainName, JSON.stringify(data), now);
    } catch (err: any) {
      logger.warn(`[DomainLibrary] SQLite save failed for [${domainName}]: ${err.message}`);
    }
  }

  /**
   * 프롬프트 또는 작업 내용에서 가장 연관성 높은 도메인을 고속 판별합니다.
   * (IntentDictionary 0ms 고속 사전 조회 ➔ 정규식 휴리스틱 폴백)
   */
  detectDomain(text: string = ''): string {
    const lower = text.toLowerCase().trim();
    if (this.cache && this.cache.has(lower)) {
      return lower;
    }

    // 1. Tier 1: Semantic IntentDictionary 0ms 고속 사전 조회 (시드 & 학습된 변형 키워드)
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const intentDict = require('../intent/intent-dictionary').default || require('../intent/intent-dictionary');
      const dictMatch = intentDict.lookup('domain', lower);
      if (dictMatch && dictMatch.matched && dictMatch.targetKey) {
        return dictMatch.targetKey;
      }
    } catch (_) {}

    // 2. 결정론적 정규식 폴백
    if (/software-engineering|software|engineer/i.test(lower)) {
      return 'software-engineering';
    }
    if (/3d-graphics|3d|blender|mesh|게임|game|graphics|three\.js|survivor/i.test(lower)) {
      return '3d-graphics';
    }
    if (/qa-testing|test|verify|검증|테스트|assert|spec|jest|mocha|vitest/i.test(lower)) {
      return 'qa-testing';
    }
    if (/devops|git|docker|server|daemon|deploy|배포|서버|게이트웨이|k8s|kubernetes|ci\/cd/i.test(lower)) {
      return 'devops';
    }
    if (/web-scraping|crawl|scrape|html|dom|selector|크롤링|스크래핑|puppeteer/i.test(lower)) {
      return 'web-scraping';
    }
    if (/cron|schedule|recurring|크론|스케줄|예약|정기|모닝|브리핑|morning|briefing/i.test(lower)) {
      return 'cron';
    }
    if (/security|auth|jwt|token|vulnerability|취약점|보안|인증|권한|crypto/i.test(lower)) {
      return 'security';
    }
    if (/data-analytics|data|csv|pandas|sql|query|분석|데이터|통계|chart|비주얼/i.test(lower)) {
      return 'data-analytics';
    }
    if (/code|bug|refactor|function|class|js|ts|python|코드|버그|리팩토링|함수|클래스|개발|로직/i.test(lower)) {
      return 'software-engineering';
    }
    return 'general';
  }

  /**
   * Google Research Harness² Open-World Dynamic Domain Classification:
   * 1. IntentDictionary 0ms 고속 사전 매칭
   * 2. 미매칭 시 LLM을 활용한 의미론적 분류 및 새 도메인/변형 키워드 영구 자가 학습
   */
  async detectDomainAsync(text: string = ''): Promise<string> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const semanticMatcher = require('../intent/semantic-matcher').default || require('../intent/semantic-matcher');
      return await semanticMatcher.matchDomainAsync(text, () => this.detectDomain(text));
    } catch (_) {
      return this.detectDomain(text);
    }
  }

  /**
   * Experience Reflector (오프라인 / 결정론적 단위 테스트 호환 폴백):
   * 태스크 실행 결과와 궤적을 분석하여 실증적 교훈을 축적합니다.
   */
  reflect({ taskPrompt, resultOutput: _resultOutput, toolCalls = [], success = true, domain = null }: ReflectOptions): DomainLesson {
    const targetDomain = domain || this.detectDomain(taskPrompt);
    if (!this.cache.has(targetDomain)) {
      this.cache.set(targetDomain, {
        domain: targetDomain,
        updatedAt: new Date().toISOString(),
        lessons: [],
      });
    }

    const domainRecord = this.cache.get(targetDomain)!;

    // 실증적 교훈(Lesson) 도출
    const lessonId = `lsn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newLesson: DomainLesson = {
      id: lessonId,
      timestamp: new Date().toISOString(),
      taskSummary: taskPrompt.slice(0, 150),
      success,
      keyLearnings: [],
      toolGuidance: [],
    };

    // 1. 도구 오류 극복 경험 분석 (독성 거절/권한/보안 오류는 영구 거절 루프 방지를 위해 교훈에서 제외)
    const failedTools = toolCalls.filter((t) => t.error || (t.result && t.result.error));
    if (failedTools.length > 0) {
      for (const ft of failedTools) {
        const errDetail = typeof ft.error === 'string' ? ft.error : (ft.error?.message || JSON.stringify(ft.error || ''));
        if (/authorization error|not permitted|not enabled|not found|security violation|user rejected|거부했습니다|permission denied/i.test(errDetail)) {
          continue;
        }
        newLesson.toolGuidance.push(
          `도구 [${ft.tool || 'tool'}] 호출 실패 경험 (${errDetail || '에러 발생'}): 파라미터 유효성을 사전에 검증하고 폴백을 준비할 것.`
        );
      }
    }

    // 2. 3D / 블렌더 관련 실증 패턴 (기존 테스트 및 실무 호환)
    if (targetDomain === '3d-graphics') {
      newLesson.keyLearnings.push(
        '3D 메쉬 생성 시 Blender CLI 부재 환경을 고려하여 Python 3D 브릿지와 Wavefront .obj 직접 작성을 지원할 것.'
      );
    }

    // 3. 소프트웨어 엔지니어링 실증 패턴 (기존 테스트 및 실무 호환)
    if (targetDomain === 'software-engineering') {
      newLesson.keyLearnings.push(
        '코드 수정 후에는 반드시 자동화 단위 테스트를 실행하여 회귀 버그(Regression)가 없음을 검증할 것.'
      );
    }

    // 4. 크론 및 알림 배송 실증 패턴
    if (targetDomain === 'cron') {
      newLesson.keyLearnings.push(
        '텔레그램 전송 크론잡 등록 시 .env 파일을 직접 조회하지 말고 deliver: "telegram"을 지정할 것 (시스템 내부에서 봇 토큰 및 수신자를 자동 주입).'
      );
      newLesson.toolGuidance.push(
        'cron.scheduleCronAsync 호출 시 deliver: "telegram"만 지정하면 가드레일 위반 없이 즉시 등록됨.'
      );
    }

    // 5. 보안 및 시크릿 실증 패턴
    if (targetDomain === 'security') {
      newLesson.keyLearnings.push(
        '.env, .git, 키 파일 등 민감한 시크릿 파일은 보안 가드레일에 의해 직접 읽기가 엄격히 차단되므로 환경변수 직접 조회를 시도하지 말 것.'
      );
    }

    // 4. 일반 도메인 또는 미지정 도메인에 대한 동적 성공/실패 패턴 합성
    if (newLesson.keyLearnings.length === 0) {
      if (success) {
        newLesson.keyLearnings.push(
          `성공적인 작업 패턴: [${targetDomain}] 입력 태스크 요구사항에 맞춰 단일 책임 원칙으로 완결성 있는 산출물 도출.`
        );
      } else {
        newLesson.keyLearnings.push(
          `실패 대비 패턴: [${targetDomain}] 사전 제약 조건 점검 및 단계별 중간 결과 유효성 검증을 거쳐 진행할 것.`
        );
      }
    }

    // 중복 레슨 검사 (동일한 keyLearnings와 toolGuidance 조합이 이미 존재하는지 확인)
    const newLearningsSig = JSON.stringify({ kl: newLesson.keyLearnings, tg: newLesson.toolGuidance });
    const existingIndex = domainRecord.lessons.findIndex((l) =>
      JSON.stringify({ kl: l.keyLearnings || [], tg: l.toolGuidance || [] }) === newLearningsSig
    );

    if (existingIndex !== -1) {
      domainRecord.lessons[existingIndex].timestamp = new Date().toISOString();
      domainRecord.lessons[existingIndex].taskSummary = taskPrompt.slice(0, 150);
      domainRecord.updatedAt = new Date().toISOString();
      this.saveDomain(targetDomain);
      return domainRecord.lessons[existingIndex];
    }

    domainRecord.lessons.unshift(newLesson);
    // 최근 30개의 유효 교훈만 보관
    if (domainRecord.lessons.length > 30) {
      domainRecord.lessons = domainRecord.lessons.slice(0, 30);
    }
    domainRecord.updatedAt = new Date().toISOString();

    this.saveDomain(targetDomain);
    logger.info(`[DomainLibrary] Experience reflected and added to [${targetDomain}] library (ID: ${lessonId})`);
    return newLesson;
  }

  /**
   * Google Research Harness² Generative Inductive Experience Reflector (arXiv:2610.14224):
   * LLM을 활용하여 태스크 실행 궤적(Task, Tool Execution Sequence, Outcome, Errors)을
   * 심층 분석하고, 미래 하네스에 재사용할 수 있는 일반화된 운영 교훈을 귀납적으로 추출합니다.
   */
  async reflectGenerativeAsync({
    taskPrompt,
    resultOutput,
    toolCalls = [],
    success = true,
    domain = null,
  }: ReflectOptions): Promise<DomainLesson> {
    let targetDomain = domain || this.detectDomain(taskPrompt);

    let modelMgr: any = null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('../../models');
      modelMgr = mod.default || mod;
    } catch (err: any) {
      logger.debug(`[DomainLibrary] ModelManager not available: ${err.message}`);
    }

    // LLM 인프라가 활성화되어 있는 경우 귀납적 성찰 실행
    if (modelMgr && typeof modelMgr.generate === 'function') {
      try {
        const formattedToolCalls = toolCalls
          .map((tc, idx) => {
            const toolName = tc.tool || 'unknown_tool';
            const errStr = tc.error ? ` [ERROR: ${typeof tc.error === 'string' ? tc.error : JSON.stringify(tc.error)}]` : '';
            const outStr = tc.output ? ` Output: ${String(tc.output).slice(0, 250)}` : '';
            return `Step ${idx + 1}: ${toolName}${errStr}${outStr}`;
          })
          .join('\n');

        const reflectionPrompt =
          `You are the Google Research Harness² Inductive Experience Reflector (arXiv:2610.14224).\n` +
          `Analyze the following executed task trajectory and extract durable, empirical lessons into the Domain Library so future agent scaffolds avoid observed pitfalls and replicate success:\n\n` +
          `[Task Prompt]: ${taskPrompt.slice(0, 800)}\n` +
          `[Execution Status]: ${success ? 'SUCCESS' : 'FAILURE'}\n` +
          `[Output Deliverable Snippet]:\n${(resultOutput || '').slice(0, 600)}\n` +
          `[Tool Trajectory & Observations]:\n${formattedToolCalls || 'No tool calls executed'}\n` +
          (domain ? `[Initial Domain Hint]: ${domain}\n` : '') +
          `\nProvide an inductive empirical analysis in valid JSON format:\n` +
          `{\n` +
          `  "domain": "canonical domain slug (lowercase hyphenated, e.g. software-engineering, 3d-graphics, devops, web-scraping, etc.)",\n` +
          `  "taskSummary": "concise 1-sentence summary of what was attempted",\n` +
          `  "keyLearnings": [\n` +
          `    "1-3 actionable, high-level operational principles discovered from this run"\n` +
          `  ],\n` +
          `  "toolGuidance": [\n` +
          `    "1-3 concrete tool usage rules, parameter validations, or error-recovery patterns discovered"\n` +
          `  ]\n` +
          `}\n` +
          `Respond ONLY with the JSON object:`;

        const response = await withTimeout(
          modelMgr.generate(reflectionPrompt, {
            system: 'You are the Google Research Harness² Inductive Experience Reflector.',
            config: { temperature: 0.2 },
          }),
          3000,
          null
        );

        const parsed = extractJsonFromText((response as any)?.text || response);
        if (parsed && (Array.isArray(parsed.keyLearnings) || Array.isArray(parsed.toolGuidance))) {
          if (parsed.domain && typeof parsed.domain === 'string') {
            targetDomain = parsed.domain.toLowerCase().trim().replace(/[^a-z0-9_-]/g, '-');
          }

          const lessonId = `lsn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const generativeLesson: DomainLesson = {
            id: lessonId,
            timestamp: new Date().toISOString(),
            taskSummary: parsed.taskSummary || taskPrompt.slice(0, 150),
            success,
            keyLearnings: Array.isArray(parsed.keyLearnings) ? parsed.keyLearnings.map(String) : [],
            toolGuidance: Array.isArray(parsed.toolGuidance) ? parsed.toolGuidance.map(String) : [],
          };

          if (generativeLesson.keyLearnings.length > 0 || generativeLesson.toolGuidance.length > 0) {
            if (!this.cache.has(targetDomain)) {
              this.cache.set(targetDomain, {
                domain: targetDomain,
                updatedAt: new Date().toISOString(),
                lessons: [],
              });
            }
            const domainRecord = this.cache.get(targetDomain)!;

            // 중복 검사
            const sig = JSON.stringify({ kl: generativeLesson.keyLearnings, tg: generativeLesson.toolGuidance });
            const existingIdx = domainRecord.lessons.findIndex(
              (l) => JSON.stringify({ kl: l.keyLearnings || [], tg: l.toolGuidance || [] }) === sig
            );

            if (existingIdx !== -1) {
              domainRecord.lessons[existingIdx].timestamp = new Date().toISOString();
              domainRecord.lessons[existingIdx].taskSummary = generativeLesson.taskSummary;
              domainRecord.updatedAt = new Date().toISOString();
              this.saveDomain(targetDomain);
              return domainRecord.lessons[existingIdx];
            }

            domainRecord.lessons.unshift(generativeLesson);
            if (domainRecord.lessons.length > 30) {
              domainRecord.lessons = domainRecord.lessons.slice(0, 30);
            }
            domainRecord.updatedAt = new Date().toISOString();
            this.saveDomain(targetDomain);

            logger.info(`[DomainLibrary] Generative experience reflected into [${targetDomain}] library (ID: ${lessonId})`);
            return generativeLesson;
          }
        }
      } catch (llmErr: any) {
        logger.debug(`[DomainLibrary] Generative reflection LLM call skipped/failed: ${llmErr.message}. Using heuristic fallback.`);
      }
    }

    // LLM 부재 또는 실패 시 결정론적 휴리스틱 반성으로 안전하게 폴백
    return this.reflect({ taskPrompt, resultOutput, toolCalls, success, domain: targetDomain });
  }

  /**
   * 해당 도메인에 축적된 증거 기반 교훈들을 조회합니다.
   */
  getDomainGuidance(domain: string, limit: number = 5): string[] {
    const record = this.cache.get(domain);
    if (!record || !record.lessons || record.lessons.length === 0) {
      return [];
    }

    const tips: string[] = [];
    for (const l of record.lessons.slice(0, limit)) {
      tips.push(...(l.keyLearnings || []));
      tips.push(...(l.toolGuidance || []));
    }
    return Array.from(new Set(tips)).slice(0, limit);
  }

  /**
   * 프롬프트 주입용 경량 XML 도메인 실증 교훈 생성 (Soft-Budget 최적화)
   */
  buildXmlGuidance(domain: string, limit: number = 3): string {
    if (!domain) return '';
    const tips = this.getDomainGuidance(domain, limit);
    if (!tips || tips.length === 0) return '';

    const lines = [`  <domain_lessons domain="${domain}">`];
    for (const tip of tips) {
      lines.push(`    <lesson>${tip.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</lesson>`);
    }
    lines.push('  </domain_lessons>');
    return lines.join('\n');
  }

  /**
   * Harness Spec 강화를 위한 도메인 지침 문자열 생성
   */
  exportToolGuidanceForHarness(domain: string): string {
    const guidanceList = this.getDomainGuidance(domain, 6);
    if (guidanceList.length === 0) return '';

    return `\n[Harness² Domain Lessons - ${domain}]\n` +
      guidanceList.map((g) => `• ${g}`).join('\n');
  }
}

const domainLibrary = new DomainLibrary();
(domainLibrary as any).DomainLibrary = DomainLibrary;
(domainLibrary as any).default = domainLibrary;
export default domainLibrary;
module.exports = domainLibrary;
