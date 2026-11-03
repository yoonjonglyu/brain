// state/index.ts
import fs from 'fs';
import path from 'path';
import config from '../config';
import PATHS from '../paths';
import logger from '../log';
import { ensureDir, readJson, writeJsonAtomic } from '../fs-utils';
import type { Session } from 'types';

export class StateManager {
  private _stateDir?: string;
  get stateDir(): string {
    return this._stateDir || PATHS.sessions;
  }
  set stateDir(dir: string) {
    this._stateDir = dir;
  }
  public pendingFlushes: Map<string, Session>;
  public flushTimeout: number;

  constructor(stateDir?: string) {
    if (stateDir) {
      this._stateDir = stateDir;
    }
    this.pendingFlushes = new Map(); // Debounce flush queue
    this.flushTimeout = 100; // 100ms
    this.ensureDirExists();
    this._setupProcessHooks();
  }

  ensureDirExists(): void {
    ensureDir(this.stateDir);
  }

  /**
   * 프로세스 종료 시 잔여 버퍼 안전 플러시
   */
  _setupProcessHooks(): void {
    const flushAll = () => {
      for (const [, session] of this.pendingFlushes.entries()) {
        try {
          this.saveSessionSync(session);
        } catch (_) {}
      }
      this.pendingFlushes.clear();
    };

    process.on('beforeExit', flushAll);
    process.on('SIGINT', () => {
      flushAll();
      process.exit(0);
    });
  }

  /**
   * 세션 초기화
   */
  initSession(sessionId: string, profileId: string = 'developer'): Session {
    const session: Session = {
      schemaVersion: '2.0.0',
      sessionId,
      status: 'active',
      profile: {
        profileId,
        name: profileId,
        role: profileId,
        defaultTemplate: config.get('default.template', 'code-edit'),
      },
      context: {
        role: profileId,
        currentRole: profileId,
        template: config.get('default.template', 'code-edit'),
        currentTemplate: config.get('default.template', 'code-edit'),
        activeTask: false,
        model: config.get('default.model', 'gemma-4-26b'),
        activeModel: config.get('default.model', 'gemma-4-26b'),
        layer: {
          user_answer: '',
          chat_summary: '',
          working_memory: { item: [] },
          active_plan: { step: [] },
        },
        context_layer: {
          user_answer: '',
          chat_summary: '',
          working_memory: [],
          active_plan: [],
        },
        cache: {
          taskGoal: '',
          discoveredAssets: [],
          processedAssets: [],
          findings: {},
        },
        taskContext: {
          taskGoal: '',
          discoveredAssets: [],
          processedAssets: [],
          findings: {},
        },
      },
      history: [],
      interrupted: null,
      metadata: {
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
        totalApiCalls: 0,
        totalTokensUsed: 0,
      },
      lastUpdated: new Date().toISOString(),
    };

    this.saveSessionSync(session);
    return session;
  }

  /**
   * 세션 상태 로드 (v1.0 -> v2.0 정규화 포함)
   */
  loadSession(sessionId: string): Session {
    // 디바운스 대기 중인 세션이 있다면 디스크보다 우선 반환 (Read-Your-Writes 정합성 보장)
    if (this.pendingFlushes.has(sessionId)) {
      return this._normalizeSession(this.pendingFlushes.get(sessionId)!);
    }

    const filePath = path.join(this.stateDir, `${sessionId}.json`);
    const session = readJson<Session>(filePath);
    if (session) {
      return this._normalizeSession(session);
    }

    return this.initSession(sessionId);
  }

  /**
   * 세션 스키마 정규화 (구버전 호환)
   */
  _normalizeSession(session: any): Session {
    if (!session.schemaVersion || session.schemaVersion !== '2.0.0') {
      session.schemaVersion = '2.0.0';
    }
    if (!session.context) session.context = {};
    if (!session.context.context_layer) {
      session.context.context_layer = {
        user_answer: '',
        chat_summary: '',
        working_memory: [],
        active_plan: [],
      };
    }
    if (!session.context.taskContext) {
      session.context.taskContext = {
        taskGoal: '',
        discoveredAssets: [],
        processedAssets: [],
        findings: {},
      };
    }
    if (session.interrupted && !session.interrupted.interruptId) {
      session.interrupted = null;
    }

    // 프로파일과 롤 통합 동기화 및 레거시 roleId 정리
    if (!session.profileHistories) session.profileHistories = {};
    if (!session.profile) {
      session.profile = { profileId: 'developer', name: 'Fullstack Developer Agent' };
    }
    const targetProfileId = session.profile.profileId || session.context?.role || 'developer';
    session.profile.profileId = targetProfileId;
    delete session.profile.roleId;

    session.context.role = targetProfileId;
    session.context.currentRole = targetProfileId;

    // 레거시 가드 'safety'를 최신 'agent'로 대체
    if (Array.isArray(session.context.guards)) {
      session.context.guards = session.context.guards
        .map((g: string) => (g === 'safety' ? 'agent' : g))
        .filter((v: string, i: number, a: string[]) => a.indexOf(v) === i);
      if (!session.context.guards.includes('agent')) {
        session.context.guards.unshift('agent');
      }
    }

    if (!session.metadata) {
      session.metadata = {
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      };
    }
    return session as Session;
  }

  /**
   * 원자적(Atomic) 동기 저장
   */
  saveSessionSync(session: Session): void {
    this.ensureDirExists();
    session.lastUpdated = new Date().toISOString();
    if (session.metadata) {
      session.metadata.lastActiveAt = session.lastUpdated;
    }

    // 히스토리 무한 누적 방지: 세션 파일 내 턴 수가 100을 초과하면 가장 최근 60개 턴만 슬라이딩 윈도우로 유지
    if (Array.isArray(session.history) && session.history.length > 100) {
      session.history = session.history.slice(-60);
    }

    const targetPath = path.join(this.stateDir, `${session.sessionId}.json`);
    const success = writeJsonAtomic(targetPath, session);
    if (!success) {
      logger.error(`[StateManager] Atomic save failed for session ${session.sessionId}`);
    }
  }

  /**
   * 디바운스된 비동기 저장 (고빈도 갱신 시 I/O 병목 완화)
   */
  saveSession(session: Session): void {
    this.pendingFlushes.set(session.sessionId, session);
    setTimeout(() => {
      const pending = this.pendingFlushes.get(session.sessionId);
      if (pending) {
        this.pendingFlushes.delete(session.sessionId);
        try {
          this.saveSessionSync(pending);
        } catch (_) {}
      }
    }, this.flushTimeout);
  }

  viewSessions(): string[] {
    this.ensureDirExists();
    const files = fs.readdirSync(this.stateDir);
    return files
      .filter((file) => file.endsWith('.json') && !file.includes('.tmp.'))
      .map((file) => file.replace('.json', ''));
  }

  /**
   * 활성 인터럽트 ID를 보유한 세션을 전체 세션 저장소에서 탐색합니다.
   * 백그라운드 비서 태스크(assistant-task-*) 등에서 발생한 HITL 인터럽트 연결에 활용됩니다.
   */
  findSessionByInterruptId(interruptId: string): Session | null {
    if (!interruptId) return null;
    const sessionIds = this.viewSessions();
    for (const sid of sessionIds) {
      try {
        const s = this.loadSession(sid);
        if (s.interrupted?.interruptId === interruptId) {
          return s;
        }
      } catch (_) {}
    }
    return null;
  }

  deleteSession(sessionId: string): boolean {
    const filePath = path.join(this.stateDir, `${sessionId}.json`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  }

  setStateDir(newDir: string): void {
    this.stateDir = newDir;
    this.ensureDirExists();
  }
}

const defaultStateManager = new StateManager();
(defaultStateManager as any).default = defaultStateManager;
(defaultStateManager as any).StateManager = StateManager;
export default defaultStateManager;
module.exports = defaultStateManager;

