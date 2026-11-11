// src/core/intent/intent-dictionary.ts
// Persistent Semantic Dictionary for Deterministic Key-Value Matching & Autonomous Self-Learning

import path from 'path';
import fs from 'fs';
import Database from 'better-sqlite3';
import { createSqliteDatabase, safeCloseDatabase } from '../../infra/sqlite';
import PATHS from '../../infra/paths';
import logger from '../../infra/log';
import type {
  DictionaryCategory,
  DictionaryEntry,
  MatchResult,
  MultiMatchResult,
  SemanticLearnResult,
} from './types';

// Baseline seed data generated on first run / installation
const INITIAL_SEEDS: Record<string, Record<string, string[]>> = {
  skill: {
    file: [
      '파일', '디렉터리', '폴더', '읽기', '쓰기', '생성', '삭제', '목록', '경로', '확인',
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
      '사이트', '홈페이지', '웹사이트', '인터넷', '리서치', '블로그',
      'search', 'web', 'fetch', 'url', 'download', 'scrape', 'browse', 'site', 'website'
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
  },
  domain: {
    '3d-graphics': ['3d', 'blender', 'mesh', '게임', 'game', 'graphics', 'three.js', 'survivor', '블렌더'],
    'qa-testing': ['test', 'verify', '검증', '테스트', 'assert', 'spec', 'jest', 'mocha', 'vitest'],
    'devops': ['git', 'docker', 'server', 'daemon', 'deploy', '배포', '서버', '게이트웨이', 'k8s', 'kubernetes', 'ci/cd'],
    'web-scraping': ['crawl', 'scrape', 'html', 'dom', 'selector', '크롤링', '스크래핑', 'puppeteer'],
    'security': ['auth', 'jwt', 'token', 'vulnerability', '취약점', '보안', '인증', '권한', 'crypto'],
    'data-analytics': ['data', 'csv', 'pandas', 'sql', 'query', '분석', '데이터', '통계', 'chart', '비주얼'],
    'software-engineering': [
      'code', 'bug', 'refactor', 'function', 'class', 'js', 'ts', 'python',
      '코드', '버그', '리팩토링', '함수', '클래스', '개발', '로직',
      'software-engineering', 'software', 'engineer', 'engineering'
    ],
  },
  specialized_model: {
    image: ['이미지', '스크린샷', '화면 캡처', '사진', '그림', 'image', 'screenshot', 'visual', 'vision', 'diagram'],
    blender: ['blender', '3d 에셋', 'mesh', 'obj', 'fbx', '블렌더', '3d 메시', '3d 모델링'],
    reasoning: ['심층 추론', '수학 문제', '알고리즘 증명', 'proof', 'deep reasoning', 'theorem'],
  },
  conversational: {
    greeting: ['안녕', '안녕하세요', '반가워', '반가워요', '하이', 'hello', 'hi', 'hey', 'good morning'],
    gratitude: ['고마워', '감사', '감사합니다', '수고했어', 'thanks', 'thank you'],
    identity: ['누구니', '자기소개', '너 뭐야', '너는 누구야', 'who are you', 'what can you do'],
    help: ['도움말', '도와줘', 'help'],
    inquiry: ['설명해줘', '이란 뭐야', '뜻이 뭐야', 'what is', 'explain'],
  },
};

export class IntentDictionary {
  private _db: Database.Database | null = null;
  private _customDbPath?: string;
  // In-memory lookup tables for instant 0ms Tier 1 checks
  // category -> list of { keyword, targetKey, source, confidence }
  private _cache: Map<string, Array<{ keyword: string; targetKey: string; source: string; confidence: number }>> = new Map();

  constructor(customDbPath?: string) {
    if (customDbPath) {
      this._customDbPath = customDbPath;
    }
    this.reload();
  }

  get dbPath(): string {
    return this._customDbPath || PATHS.semanticDictionary;
  }

  set dbPath(customPath: string) {
    if (this._db) {
      safeCloseDatabase(this._db, 'IntentDictionary');
      this._db = null;
    }
    this._customDbPath = customPath;
    this.reload();
  }

  private get db(): Database.Database {
    if (!this._db) {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      this._db = createSqliteDatabase(this.dbPath);
      this._db.exec(`
        CREATE TABLE IF NOT EXISTS semantic_dictionary (
          category TEXT NOT NULL,
          target_key TEXT NOT NULL,
          keyword TEXT NOT NULL,
          confidence REAL DEFAULT 1.0,
          source TEXT DEFAULT 'seed',
          created_at TEXT NOT NULL,
          PRIMARY KEY (category, keyword)
        );
        CREATE INDEX IF NOT EXISTS idx_dict_category ON semantic_dictionary(category);
        CREATE INDEX IF NOT EXISTS idx_dict_target ON semantic_dictionary(category, target_key);
      `);
    }
    return this._db;
  }

  /**
   * DB에서 메모리 캐시를 로드하고, 테이블이 비어있으면 초기 시드를 주입합니다.
   */
  public reload(): void {
    this._cache.clear();
    const countRow = this.db.prepare('SELECT count(*) as count FROM semantic_dictionary').get() as { count: number };
    if (countRow.count === 0) {
      this._seedInitialData();
    }
    this._loadCache();
  }

  /**
   * 초기 설치 및 첫 구동 시 기본 시드 데이터 삽입
   */
  private _seedInitialData(): void {
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO semantic_dictionary (category, target_key, keyword, confidence, source, created_at)
      VALUES (?, ?, ?, ?, 'seed', ?)
    `);

    const now = new Date().toISOString();
    const insertMany = this.db.transaction(() => {
      for (const [category, targetMap] of Object.entries(INITIAL_SEEDS)) {
        for (const [targetKey, keywords] of Object.entries(targetMap)) {
          for (const kw of keywords) {
            insert.run(category, targetKey, kw.toLowerCase().trim(), 1.0, now);
          }
        }
      }
    });

    try {
      insertMany();
      logger.info(`[IntentDictionary] Successfully seeded initial semantic keywords into ${this.dbPath}`);
    } catch (err: any) {
      logger.debug('[IntentDictionary] Seeding notice:', err);
    }
  }

  private _loadCache(): void {
    try {
      const rows = this.db.prepare(`
        SELECT category, target_key, keyword, confidence, source
        FROM semantic_dictionary
      `).all() as Array<{ category: string; target_key: string; keyword: string; confidence: number; source: string }>;

      for (const row of rows) {
        if (!this._cache.has(row.category)) {
          this._cache.set(row.category, []);
        }
        this._cache.get(row.category)!.push({
          keyword: row.keyword.toLowerCase(),
          targetKey: row.target_key,
          confidence: row.confidence || 1.0,
          source: row.source || 'seed',
        });
      }

      // 긴 키워드가 우선 매칭되도록 길이 역순 정렬 (e.g. '3d 에셋' > '3d')
      for (const [, list] of this._cache.entries()) {
        list.sort((a, b) => b.keyword.length - a.keyword.length);
      }
    } catch (err: any) {
      logger.debug('[IntentDictionary] Failed to load cache:', err);
    }
  }

  /**
   * 0ms 결정론적 사전 조회 (단일 최적 매칭)
   */
  public lookup(category: DictionaryCategory | string, text: string): MatchResult {
    if (!text || typeof text !== 'string') {
      return { matched: false, targetKey: null, matchedKeyword: null, confidence: 0 };
    }

    const lower = text.toLowerCase().trim();
    const entries = this._cache.get(category) || [];

    for (const entry of entries) {
      if (lower.includes(entry.keyword)) {
        return {
          matched: true,
          targetKey: entry.targetKey,
          matchedKeyword: entry.keyword,
          source: entry.source as any,
          confidence: entry.confidence,
        };
      }
    }

    return { matched: false, targetKey: null, matchedKeyword: null, confidence: 0 };
  }

  /**
   * 0ms 결정론적 사전 다중 조회 (e.g. 쿼리에 포함된 여러 스킬 도구 탐지)
   */
  public lookupMultiple(category: DictionaryCategory | string, text: string): MultiMatchResult {
    if (!text || typeof text !== 'string') {
      return { matched: false, targetKeys: [], matches: [] };
    }

    const lower = text.toLowerCase().trim();
    const entries = this._cache.get(category) || [];
    const matchedKeys = new Set<string>();
    const matches: MultiMatchResult['matches'] = [];

    for (const entry of entries) {
      if (lower.includes(entry.keyword)) {
        if (!matchedKeys.has(entry.targetKey)) {
          matchedKeys.add(entry.targetKey);
          matches.push({
            targetKey: entry.targetKey,
            keyword: entry.keyword,
            confidence: entry.confidence,
            source: entry.source,
          });
        }
      }
    }

    return {
      matched: matches.length > 0,
      targetKeys: Array.from(matchedKeys),
      matches,
    };
  }

  /**
   * 신규 키워드 학습 또는 기존 Key-Value의 변형(Variant/Synonym) 업데이트
   * 사용자 요구사항 반영: 생소한 키워드가 기존 target_key의 변형 수준이면 기존 매칭을 업데이트!
   */
  public learnOrUpdate(
    category: DictionaryCategory | string,
    targetKey: string,
    keyword: string,
    confidence: number = 0.9,
    source: 'learned' | 'user' = 'learned'
  ): SemanticLearnResult {
    const cleanKey = targetKey.trim();
    const cleanKw = keyword.toLowerCase().trim();
    if (!cleanKey || !cleanKw) {
      throw new Error('targetKey and keyword must not be empty.');
    }

    const knownKeys = this.listKeys(category);
    const isVariant = knownKeys.includes(cleanKey);
    const isNewKey = !isVariant;

    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT OR REPLACE INTO semantic_dictionary (category, target_key, keyword, confidence, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(category, cleanKey, cleanKw, confidence, source, now);

    // 인메모리 캐시 갱신
    if (!this._cache.has(category)) {
      this._cache.set(category, []);
    }
    const list = this._cache.get(category)!;
    const existingIdx = list.findIndex((e) => e.keyword === cleanKw);
    if (existingIdx >= 0) {
      list[existingIdx] = {
        keyword: cleanKw,
        targetKey: cleanKey,
        confidence,
        source,
      };
    } else {
      list.push({
        keyword: cleanKw,
        targetKey: cleanKey,
        confidence,
        source,
      });
      list.sort((a, b) => b.keyword.length - a.keyword.length);
    }

    logger.info(
      `[IntentDictionary] ${isVariant ? 'Updated variant' : 'Learned new key'} [${cleanKey}] ➔ keyword "${cleanKw}" (${category})`
    );

    return {
      category,
      targetKey: cleanKey,
      keyword: cleanKw,
      isVariant,
      isNewKey,
    };
  }

  /**
   * 해당 카테고리에 등록된 모든 targetKey 목록 반환
   */
  public listKeys(category: DictionaryCategory | string): string[] {
    const entries = this._cache.get(category) || [];
    return Array.from(new Set(entries.map((e) => e.targetKey)));
  }

  /**
   * 특정 targetKey에 매핑된 모든 키워드 목록 반환
   */
  public getKeywordsForKey(category: DictionaryCategory | string, targetKey: string): string[] {
    const entries = this._cache.get(category) || [];
    return entries.filter((e) => e.targetKey === targetKey).map((e) => e.keyword);
  }

  public close(): void {
    if (this._db) {
      safeCloseDatabase(this._db, 'IntentDictionary');
      this._db = null;
    }
  }
}

export const intentDictionary = new IntentDictionary();
(intentDictionary as any).default = intentDictionary;
(intentDictionary as any).IntentDictionary = IntentDictionary;

export default intentDictionary;
module.exports = intentDictionary;

