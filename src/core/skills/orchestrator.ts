// core/orchestrator.ts
// Brain Agent Profile Orchestrator — Manages profile loading, binding, and dynamic runtime switching

import fs from 'fs';
import path from 'path';
import logger from '../../infra/log/index.js';
import PATHS from '../../infra/paths.js';
import type { AgentProfile, Session } from 'types';

export const ROLE_ALIASES: Record<string, string> = {};

export class ProfileOrchestrator {
  public profilesDir: string;
  public profilesCache: Map<string, AgentProfile>;
  public roleAliases: Map<string, string>;

  constructor() {
    this.profilesDir = PATHS.profiles;
    this.profilesCache = new Map<string, AgentProfile>();
    this.roleAliases = new Map<string, string>();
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
    this.roleAliases.clear();
    for (const key of Object.keys(ROLE_ALIASES)) {
      delete ROLE_ALIASES[key];
    }

    const dirsToScan: string[] = [];
    const userProfilesDir = path.join(PATHS.userHome, 'profiles');
    if (userProfilesDir !== this.profilesDir && fs.existsSync(userProfilesDir)) {
      dirsToScan.push(userProfilesDir);
    }
    dirsToScan.push(this.profilesDir);

    for (const dir of dirsToScan) {
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir);
      for (const file of files) {
        if (file.endsWith('.json')) {
          try {
            const raw = fs.readFileSync(path.join(dir, file), 'utf8');
            const profile: AgentProfile = JSON.parse(raw);
            const id = profile.profileId || file.replace('.json', '');
            this.profilesCache.set(id, profile);

            // Manifest-driven role aliases registration
            if (Array.isArray(profile.aliases)) {
              for (const alias of profile.aliases) {
                const lower = alias.toLowerCase();
                this.roleAliases.set(lower, id);
                ROLE_ALIASES[lower] = id;
              }
            }
          } catch (err: any) {
            logger.warn(`[ProfileOrchestrator] Failed to load profile [${file}]: ${err.message}`);
          }
        }
      }
    }
    logger.info(`[ProfileOrchestrator] Loaded ${this.profilesCache.size} agent profiles: [${Array.from(this.profilesCache.keys()).join(', ')}] with ${this.roleAliases.size} aliases`);
  }

  getDefaultProfileId(): string {
    for (const profile of this.profilesCache.values()) {
      if (profile.isDefault) {
        return profile.profileId;
      }
    }
    return this.listProfiles()[0]?.profileId || 'developer';
  }

  listProfiles(): AgentProfile[] {
    const list = Array.from(this.profilesCache.values());
    return list.sort((a, b) => {
      const pA = a.priority ?? 999;
      const pB = b.priority ?? 999;
      if (pA !== pB) return pA - pB;
      return a.profileId.localeCompare(b.profileId);
    });
  }

  getProfile(profileId: string): AgentProfile | null {
    if (!profileId) return null;
    const lower = profileId.toLowerCase();
    const resolvedId = this.roleAliases.get(lower) || ROLE_ALIASES[profileId] || profileId;

    if (!this.profilesCache.has(resolvedId)) {
      this.reloadProfiles();
    }
    return this.profilesCache.get(resolvedId) || null;
  }

  /**
   * Binds an agent profile to the session.
   */
  bindProfile(session: Session, profileId: string): Session {
    const lower = profileId ? profileId.toLowerCase() : '';
    const targetId = this.roleAliases.get(lower) || ROLE_ALIASES[profileId] || profileId;
    const defaultId = this.getDefaultProfileId();
    const profile = this.getProfile(targetId) || this.getProfile(defaultId);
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

    // Set runtime constraints
    session.context.runtime = {
      maxIterations: profile.runtime?.maxIterations || profile.maxIterations || 20,
      streamEnabled: profile.runtime?.streamEnabled ?? profile.streamEnabled ?? true,
      ...(profile.runtime || {}),
    };

    logger.info(`[ProfileOrchestrator] Bound profile [${profile.profileId}] to session [${session.sessionId}]. Profile/Role: ${session.context.role}`);
    return session;
  }

  /**
   * Synchronize session profile definitions (tools, skills, standardSkills, etc.) with the latest configuration
   */
  syncSessionProfile(session: Session): Session {
    if (!session || !session.profile?.profileId) return session;
    const profile = this.getProfile(session.profile.profileId);
    if (!profile) return session;

    session.profile.tools = profile.tools || profile.skills || [];
    session.profile.skills = profile.skills || profile.tools || [];
    session.profile.standardSkills = profile.standardSkills || [];
    if (profile.instruction) session.profile.instruction = profile.instruction;
    if (profile.context) session.profile.context = profile.context;
    if (profile.constraints) session.profile.constraints = profile.constraints;

    if (!session.context) session.context = {};
    session.context.tools = session.profile.tools;
    session.context.skills = session.profile.skills;
    session.context.standardSkills = session.profile.standardSkills;

    if (profile.runtime) {
      if (!session.context.runtime) session.context.runtime = {};
      session.context.runtime.maxIterations = profile.runtime.maxIterations || 20;
    }
    return session;
  }

  /**
   * Dynamically switch runtime profile (preserving context)
   */
  switchProfile(session: Session, newProfileId: string): Session {
    const oldProfileId = session.profile?.profileId;
    if (oldProfileId === newProfileId) {
      if (!session.context?.runtime) {
        this.bindProfile(session, newProfileId);
      }
      return session;
    }

    logger.info(`[ProfileOrchestrator] Switching session [${session.sessionId}] profile from [${oldProfileId}] to [${newProfileId}]. Preserving per-profile conversation scope.`);

    if (!session.profileHistories) {
      session.profileHistories = {};
    }
    const sessAny = session as any;
    if (!sessAny.profileContexts) {
      sessAny.profileContexts = {};
    }

    // 1. Preserve the previous active profile's history and context layer/cache in isolated storage
    if (oldProfileId) {
      if (Array.isArray(session.history) && session.history.length > 0) {
        session.profileHistories[oldProfileId] = [...session.history];
      }
      sessAny.profileContexts[oldProfileId] = {
        layer: session.context?.layer ? JSON.parse(JSON.stringify(session.context.layer)) : undefined,
        cache: session.context?.cache ? JSON.parse(JSON.stringify(session.context.cache)) : undefined,
        taskContext: session.context?.taskContext ? JSON.parse(JSON.stringify(session.context.taskContext)) : undefined,
      };
    }

    // 2. Bind new profile
    this.bindProfile(session, newProfileId);

    // 3. Restore or initialize context layer/cache for the new profile (prevent summary/asset leakage across profiles)
    const savedProfileCtx = sessAny.profileContexts[newProfileId];
    if (savedProfileCtx && savedProfileCtx.layer) {
      session.context.layer = JSON.parse(JSON.stringify(savedProfileCtx.layer));
      session.context.cache = savedProfileCtx.cache ? JSON.parse(JSON.stringify(savedProfileCtx.cache)) : { taskGoal: '', discoveredAssets: [], processedAssets: [], findings: {} };
      session.context.taskContext = savedProfileCtx.taskContext ? JSON.parse(JSON.stringify(savedProfileCtx.taskContext)) : { taskGoal: '', discoveredAssets: [], processedAssets: [], findings: {} };
    } else {
      session.context.layer = { user_answer: '', chat_summary: '', working_memory: [], active_plan: [] };
      session.context.cache = { taskGoal: '', discoveredAssets: [], processedAssets: [], findings: {} };
      session.context.taskContext = { taskGoal: '', discoveredAssets: [], processedAssets: [], findings: {} };
    }

    // 4. Determine whether to restore previous history for the new profile
    const boundProfile = this.getProfile(newProfileId);
    const existingHistory = session.profileHistories[newProfileId];

    if (Array.isArray(existingHistory) && existingHistory.length > 0) {
      // If conversation/story was already in progress with this profile: restore previous history & insert resume marker
      session.history = [...existingHistory];
      const resumeMsg = `*(Switched profile to '${newProfileId}'. Continuing from where you left off.)*`;
      session.history.push({
        turn: session.history.length + 1,
        input: `[SYSTEM: Profile switched back to '${newProfileId}']`,
        output: `<agent_response><final_response>${resumeMsg}</final_response></agent_response>`,
        timestamp: new Date().toISOString(),
      });
    } else {
      // First conversation with this profile: insert initial introduction/greeting
      session.history = [];
      const greeting = boundProfile?.character?.greeting;
      const switchMsg = greeting
        ? `${greeting}\n\n*(Switched profile to '${newProfileId}'.)*`
        : `Switched profile to '${newProfileId}'.`;

      session.history.push({
        turn: 1,
        input: `[SYSTEM: Profile switched to '${newProfileId}']`,
        output: `<agent_response><final_response>${switchMsg}</final_response></agent_response>`,
        timestamp: new Date().toISOString(),
      });
      session.profileHistories[newProfileId] = [...session.history];
    }

    return session;
  }
}

const orchestrator = new ProfileOrchestrator();
export default orchestrator;
