// core/domain-library.ts
// Google Research Harness² Architecture: Harnessing-Level Recursion
// Domain Library & Experience Reflector for Cumulative Open-World Adaptation

import fs from 'fs';
import path from 'path';
import logger from '../../infra/log';
import config from '../../infra/config';
import PATHS from '../../infra/paths';
import { ensureDir, readJson, writeJsonAtomic } from '../../infra/fs-utils';
import type { DomainLesson, DomainRecord } from 'types';

export interface ReflectOptions {
  taskPrompt: string;
  resultOutput: string;
  toolCalls?: Array<{ tool?: string; output?: string; error?: any; result?: any }>;
  success?: boolean;
  domain?: string | null;
}

export class DomainLibrary {
  public storageDir: string;
  public cache: Map<string, DomainRecord>;

  constructor(options: { storageDir?: string } = {}) {
    this.storageDir = options.storageDir || config.get('paths.domainLibrary', PATHS.domainLibrary);
    // Legacy fallback/auto-migration from data/domain_library
    const legacyDir = path.join(config.get('paths.data', PATHS.data), 'domain_library');
    if (!fs.existsSync(this.storageDir) && fs.existsSync(legacyDir)) {
      ensureDir(this.storageDir);
      try {
        const files = fs.readdirSync(legacyDir);
        for (const f of files) {
          if (f.endsWith('.json') && !fs.existsSync(path.join(this.storageDir, f))) {
            fs.copyFileSync(path.join(legacyDir, f), path.join(this.storageDir, f));
          }
        }
      } catch (_) {}
    }
    ensureDir(this.storageDir);
    this.cache = new Map<string, DomainRecord>(); // domainName -> DomainRecord
    this.loadAll();
  }

  ensureDirExists(): void {
    ensureDir(this.storageDir);
  }

  /**
   * 저장소의 모든 도메인 지식 라이브러리를 메모리에 로드합니다.
   */
  loadAll(): void {
    this.cache.clear();
    if (!fs.existsSync(this.storageDir)) return;

    const files = fs.readdirSync(this.storageDir);
    for (const file of files) {
      if (file.endsWith('.json')) {
        const domainName = file.replace('.json', '');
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
        }
      }
    }
    logger.info(`[DomainLibrary] Loaded ${this.cache.size} domain libraries: [${Array.from(this.cache.keys()).join(', ')}]`);
  }

  /**
   * 도메인 라이브러리를 파일에 영속화합니다.
   */
  saveDomain(domainName: string): void {
    const data = this.cache.get(domainName);
    if (!data) return;

    const filePath = path.join(this.storageDir, `${domainName}.json`);
    const success = writeJsonAtomic(filePath, data);
    if (!success) {
      logger.error(`[DomainLibrary] Failed to persist domain [${domainName}]`);
    }
  }

  /**
   * 프롬프트 또는 작업 내용에서 가장 연관성 높은 도메인을 판별합니다.
   */
  detectDomain(text: string = ''): string {
    const lower = text.toLowerCase();
    if (/3d|blender|mesh|게임|game|graphics|three\.js|survivor/i.test(lower)) {
      return '3d-graphics';
    }
    if (/test|verify|검증|테스트|assert|spec|jest|mocha/i.test(lower)) {
      return 'qa-testing';
    }
    if (/git|docker|server|daemon|deploy|배포|서버|게이트웨이/i.test(lower)) {
      return 'devops';
    }
    if (/code|bug|refactor|function|class|js|ts|python|코드|버그|리팩토링|함수|클래스|개발|로직/i.test(lower)) {
      return 'software-engineering';
    }
    return 'general';
  }

  /**
   * Experience Reflector: 태스크 실행 결과와 궤적을 분석하여 실증적 교훈을 축적합니다.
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

    // 1. 도구 오류 극복 경험 분석
    const failedTools = toolCalls.filter((t) => t.error || (t.result && t.result.error));
    if (failedTools.length > 0) {
      for (const ft of failedTools) {
        newLesson.toolGuidance.push(
          `도구 [${ft.tool || 'tool'}] 호출 실패 경험 (${ft.error || '에러 발생'}): 파라미터 유효성을 사전에 검증하고 폴백을 준비할 것.`
        );
      }
    }

    // 2. 3D / 블렌더 관련 실증 패턴
    if (targetDomain === '3d-graphics') {
      newLesson.keyLearnings.push(
        '3D 메쉬 생성 시 Blender CLI 부재 환경을 고려하여 Python 3D 브릿지와 Wavefront .obj 직접 작성을 지원할 것.'
      );
    }

    // 3. 소프트웨어 엔지니어링 실증 패턴
    if (targetDomain === 'software-engineering') {
      newLesson.keyLearnings.push(
        '코드 수정 후에는 반드시 자동화 단위 테스트를 실행하여 회귀 버그(Regression)가 없음을 검증할 것.'
      );
    }

    if (newLesson.keyLearnings.length === 0 && success) {
      newLesson.keyLearnings.push(
        `성공적인 작업 패턴: 입력 태스크 요구사항에 맞춰 단일 책임 원칙으로 완결성 있는 산출물 도출.`
      );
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
export default domainLibrary;
module.exports = domainLibrary;

