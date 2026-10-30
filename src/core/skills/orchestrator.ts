// core/orchestrator.ts
// Brain Agent Profile Orchestrator — 프로파일 로드, 바인딩 및 런타임 동적 전환 관리

import fs from 'fs';
import path from 'path';
import logger from '../../infra/log';
import PATHS from '../../infra/paths';
import type { AgentProfile, Session } from 'types';

export const ROLE_ALIASES: Record<string, string> = {
  coder: 'developer',
  manager: 'architect',
  tester: 'reviewer',
  designer: 'architect',
};

export class ProfileOrchestrator {
  public profilesDir: string;
  public profilesCache: Map<string, AgentProfile>;

  constructor() {
    this.profilesDir = PATHS.profiles;
    this.profilesCache = new Map<string, AgentProfile>();
    this.init();
  }

  init(): void {
    if (!fs.existsSync(this.profilesDir)) {
      fs.mkdirSync(this.profilesDir, { recursive: true });
    }
    this.reloadProfiles();
  }

  reloadProfiles(): void {
    this.profilesCache.clear();
    if (!fs.existsSync(this.profilesDir)) return;

    const files = fs.readdirSync(this.profilesDir);
    for (const file of files) {
      if (file.endsWith('.json')) {
        try {
          const raw = fs.readFileSync(path.join(this.profilesDir, file), 'utf8');
          const profile: AgentProfile = JSON.parse(raw);
          const id = profile.profileId || file.replace('.json', '');
          this.profilesCache.set(id, profile);
        } catch (err: any) {
          logger.warn(`[ProfileOrchestrator] Failed to load profile [${file}]: ${err.message}`);
        }
      }
    }
    logger.info(`[ProfileOrchestrator] Loaded ${this.profilesCache.size} agent profiles: [${Array.from(this.profilesCache.keys()).join(', ')}]`);
  }

  listProfiles(): AgentProfile[] {
    const list = Array.from(this.profilesCache.values());
    const canonicalOrder = ['architect', 'chat', 'developer', 'game-developer', 'reviewer'];
    return list.sort((a, b) => {
      const idxA = canonicalOrder.indexOf(a.profileId);
      const idxB = canonicalOrder.indexOf(b.profileId);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.profileId.localeCompare(b.profileId);
    });
  }

  getProfile(profileId: string): AgentProfile | null {
    if (!profileId) return null;
    const resolvedId = ROLE_ALIASES[profileId] || profileId;

    if (!this.profilesCache.has(resolvedId)) {
      this.reloadProfiles();
    }
    return this.profilesCache.get(resolvedId) || null;
  }

  /**
   * 세션에 에이전트 프로파일을 바인딩합니다.
   */
  bindProfile(session: Session, profileId: string): Session {
    const targetId = ROLE_ALIASES[profileId] || profileId;
    const profile = this.getProfile(targetId) || this.getProfile('developer');
    if (!profile) {
      throw new Error(`Profile [${profileId}] not found in registry.`);
    }

    if (!session.profile) session.profile = {} as AgentProfile;
    session.profile.profileId = profile.profileId;
    session.profile.name = profile.name;
    session.profile.role = profile.profileId;
    session.profile.instruction = profile.instruction;
    session.profile.context = profile.context;
    session.profile.constraints = profile.constraints;
    session.profile.traits = profile.traits;
    session.profile.guards = profile.guards || ['agent'];
    session.profile.tools = profile.tools || profile.skills || [];
    session.profile.skills = profile.skills || profile.tools || [];
    session.profile.standardSkills = profile.standardSkills || [];
    session.profile.defaultSkill = profile.defaultSkill || profile.defaultTemplate || '';
    session.profile.character = profile.character;

    if (!session.context) session.context = {};
    session.context.role = profile.profileId;
    session.context.currentRole = profile.profileId;
    session.context.instruction = profile.instruction || '';
    session.context.context = profile.context || '';
    session.context.character = profile.character;
    session.context.template = profile.defaultSkill || profile.defaultTemplate || '';
    session.context.currentTemplate = profile.defaultSkill || profile.defaultTemplate || '';
    session.context.defaultSkill = profile.defaultSkill || profile.defaultTemplate || '';
    session.context.tools = profile.tools || profile.skills || [];
    session.context.skills = profile.skills || profile.tools || [];
    session.context.standardSkills = profile.standardSkills || [];
    session.context.guards = profile.guards || ['agent'];

    // 런타임 제약조건 설정
    session.context.runtime = {
      maxIterations: profile.runtime?.maxIterations || profile.maxIterations || 20,
      streamEnabled: profile.runtime?.streamEnabled ?? profile.streamEnabled ?? true,
      ...(profile.runtime || {}),
    };

    logger.info(`[ProfileOrchestrator] Bound profile [${profile.profileId}] to session [${session.sessionId}]. Profile/Role: ${session.context.role}`);
    return session;
  }

  /**
   * 런타임 프로파일 동적 전환 (맥락 보존)
   */
  switchProfile(session: Session, newProfileId: string): Session {
    const oldProfileId = session.profile?.profileId;
    logger.info(`[ProfileOrchestrator] Switching session [${session.sessionId}] profile from [${oldProfileId}] to [${newProfileId}]. Preserving context layer & knowledge cache.`);

    // 1. 프로파일 바인딩 갱신
    this.bindProfile(session, newProfileId);

    // 2. 턴 히스토리에 프로파일 전환 안내 마커 기록
    if (Array.isArray(session.history)) {
      const boundProfile = this.getProfile(newProfileId);
      const greeting = boundProfile?.character?.greeting;
      const switchMsg = greeting
        ? `${greeting}\n\n*(프로파일이 '${newProfileId}'(으)로 전환되었습니다.)*`
        : `프로파일이 '${newProfileId}'(으)로 전환되었습니다. 이전 작업 맥락을 유지한 채 계속 진행합니다.`;

      session.history.push({
        turn: session.history.length + 1,
        input: `[SYSTEM: Profile switched to '${newProfileId}']`,
        output: `<agent_response><final_response>${switchMsg}</final_response></agent_response>`,
        timestamp: new Date().toISOString(),
      });
    }

    return session;
  }
}

const orchestrator = new ProfileOrchestrator();
(orchestrator as any).default = orchestrator;
export default orchestrator;
module.exports = orchestrator;

