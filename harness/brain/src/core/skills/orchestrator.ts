// core/orchestrator.ts
// Brain Agent Profile Orchestrator — Manages profile loading, binding, and dynamic runtime switching

import fs from 'fs';
import path from 'path';
import logger from '../../infra/log/index.js';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import { writeJsonAtomic, ensureDir } from '../../infra/fs-utils.js';
import { isPersonaProfile } from '../profile/profile-utils.js';
import { isForbiddenDynamicKey, hasOwn, sanitizeDynamicObject } from '../../kernel/safe-identifiers.js';
import type { AgentProfile, MemoryPolicy, Session } from 'types';

const SAFE_PROFILE_ID_RE = /^[a-z0-9][a-z0-9-_]{0,47}$/;

export interface CreateProfileInput {
  profileId: string;
  name?: string;
  description?: string;
  instruction: string;
  context?: string;
  baseProfileId?: string;
  category?: 'work' | 'persona';
  isConversational?: boolean;
  tools?: string[];
  guards?: string[];
  constraints?: string[];
  standardSkills?: string[];
  defaultSkill?: string;
  memoryPolicy?: MemoryPolicy;
  aliases?: string[];
  greeting?: string;
  scenario?: string;
  examples?: string[];
  softLanding?: string;
  avatar?: string;
  tone?: string;
  thinkingStyle?: string;
  temperature?: number;
  maxIterations?: number;
  historyLimit?: number;
}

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

    // Load built-in profiles first, then user custom profiles second (isolated under PATHS.data in tests).
    // Stale legacy copies of built-in profiles in ~/.brain/profiles do NOT shadow updated package built-ins
    // unless explicitly marked with isUserCustom: true (set by saveProfile/cloneProfile).
    const userProfilesDir = this.getUserProfilesDir();
    const dirsToScan: Array<{ dir: string; isUserDir: boolean }> = [{ dir: this.profilesDir, isUserDir: false }];
    if (userProfilesDir !== this.profilesDir && fs.existsSync(userProfilesDir)) {
      dirsToScan.push({ dir: userProfilesDir, isUserDir: true });
    }

    for (const { dir, isUserDir } of dirsToScan) {
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir);
      for (const file of files) {
        if (file.endsWith('.json')) {
          try {
            const raw = fs.readFileSync(path.join(dir, file), 'utf8');
            const profile: AgentProfile & { isUserCustom?: boolean } = sanitizeDynamicObject(JSON.parse(raw));
            const rawId = String(profile.profileId || file.replace('.json', '')).trim();
            const id = rawId.toLowerCase();
            if (!SAFE_PROFILE_ID_RE.test(id) || isForbiddenDynamicKey(id)) {
              logger.warn(`[ProfileOrchestrator] Skipping profile [${file}] due to unsafe profileId '${rawId}'.`);
              continue;
            }
            profile.profileId = id;
            if (isUserDir && this.profilesCache.has(id) && profile.isUserCustom !== true) {
              continue;
            }
            this.profilesCache.set(id, profile);

            // Manifest-driven role aliases registration
            if (Array.isArray(profile.aliases)) {
              for (const alias of profile.aliases) {
                if (typeof alias !== 'string' || !alias.trim()) continue;
                const lower = alias.trim().toLowerCase();
                if (isForbiddenDynamicKey(alias.trim()) || isForbiddenDynamicKey(lower)) {
                  logger.warn(`[ProfileOrchestrator] Skipping forbidden alias '${alias}' in profile [${id}].`);
                  continue;
                }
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

  getUserProfilesDir(): string {
    if (isTestEnvironment()) {
      return path.join(PATHS.data, 'user-profiles');
    }
    return path.join(PATHS.userHome, 'profiles');
  }

  isBuiltInProfile(profileId: string): boolean {
    const clean = String(profileId || '').trim().toLowerCase();
    if (!clean) return false;
    return fs.existsSync(path.join(this.profilesDir, `${clean}.json`));
  }

  isCustomProfile(profileId: string): boolean {
    const clean = String(profileId || '').trim().toLowerCase();
    if (!clean) return false;
    return fs.existsSync(path.join(this.getUserProfilesDir(), `${clean}.json`));
  }

  /**
   * Create or update a user profile in ~/.brain/profiles/<id>.json and hot-reload immediately.
   */
  saveProfile(input: CreateProfileInput): { profile: AgentProfile; filePath: string; created: boolean } {
    const rawId = String(input?.profileId || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-_]{0,47}$/.test(rawId)) {
      throw new Error('Invalid profileId: use 1-48 lowercase letters, digits, hyphens, or underscores (e.g. "jarvis", "tech-writer").');
    }
    const instruction = String(input?.instruction || '').trim();
    if (!instruction) {
      throw new Error('Profile instruction is required.');
    }

    const baseKey = String(input.baseProfileId || '').trim().toLowerCase();
    const isPersona =
      input.category === 'persona' ||
      input.isConversational === true ||
      baseKey === 'persona' ||
      rawId.startsWith('character-');

    const baseProfile =
      baseKey && baseKey !== 'persona'
        ? this.getProfile(baseKey)
        : !isPersona
          ? this.getProfile('developer')
          : null;

    const tools = Array.isArray(input.tools)
      ? input.tools
      : isPersona
        ? []
        : Array.isArray(baseProfile?.tools)
          ? [...baseProfile.tools]
          : ['file', 'shell', 'editor', 'git', 'web', 'system', 'memory', 'task', 'cron', 'skill', 'clarify'];

    const guards = Array.isArray(input.guards) && input.guards.length > 0
      ? input.guards
      : isPersona
        ? ['agent']
        : Array.isArray(baseProfile?.guards) && baseProfile.guards.length > 0
          ? [...baseProfile.guards]
          : ['agent'];

    const defaultPersonaConstraints = [
      'Never break character or reveal that you are an AI language model.',
      'Enclose actions, facial expressions, and scene descriptions in asterisks (*action cue*).',
      'Vary expressions, dialogue, and pacing naturally instead of repeating stock phrases every turn.',
    ];
    const resolvedConstraints =
      Array.isArray(input.constraints) && input.constraints.filter((c) => typeof c === 'string' && c.trim()).length > 0
        ? input.constraints.map((c) => c.trim()).filter(Boolean)
        : isPersona
          ? defaultPersonaConstraints
          : [...(baseProfile?.constraints || [])];

    const resolvedExamples = Array.isArray(input.examples)
      ? input.examples.map((ex) => String(ex || '').trim()).filter(Boolean)
      : [];

    const profile: AgentProfile & { isUserCustom?: boolean } = {
      profileId: rawId,
      name: String(input.name || rawId).trim(),
      version: '1.0.0',
      isUserCustom: true,
      priority: isPersona ? 20 : 10,
      description: String(input.description || `${String(input.name || rawId).trim()} custom profile`).trim(),
      instruction,
      context: String(input.context || baseProfile?.context || '').trim(),
      tools,
      skills: [...tools],
      standardSkills: Array.isArray(input.standardSkills)
        ? [...input.standardSkills]
        : (isPersona ? [] : [...(baseProfile?.standardSkills || [])]),
      defaultSkill: input.defaultSkill !== undefined
        ? input.defaultSkill
        : (isPersona ? '' : (baseProfile?.defaultSkill || '')),
      defaultTemplate: input.defaultSkill !== undefined
        ? input.defaultSkill
        : (isPersona ? '' : (baseProfile?.defaultTemplate || '')),
      guards,
      constraints: resolvedConstraints,
      ...((input.memoryPolicy || baseProfile?.memoryPolicy || isPersona)
        ? {
            memoryPolicy: input.memoryPolicy || baseProfile?.memoryPolicy || {
              enablePresence: true,
              enableConsolidation: false,
              enableProactive: false,
            },
          }
        : {}),
      ...(input.tone || input.thinkingStyle || isPersona
        ? {
            traits: {
              tone: String(input.tone || (isPersona ? 'expressive, immersive, natural' : 'clear, concise')).trim(),
              thinkingStyle: String(
                input.thinkingStyle || (isPersona ? 'first-person-roleplay' : 'chain-of-thought')
              ).trim(),
            },
          }
        : {}),
      ...(Array.isArray(input.aliases) && input.aliases.length > 0 ? { aliases: input.aliases } : {}),
      ...(isPersona
        ? {
            category: 'persona',
            isConversational: true,
            historyLimit:
              typeof input.historyLimit === 'number' && input.historyLimit > 0
                ? Math.min(30, Math.max(4, Math.floor(input.historyLimit)))
                : 10,
            character: {
              greeting: String(
                input.greeting ||
                  (/[가-힣]/.test(`${input.name || ''} ${instruction}`)
                    ? `*반갑게 미소 지으며*\n안녕하세요, ${String(input.name || rawId).trim()}입니다. 오늘 어떤 이야기를 나눠볼까요?`
                    : `*Looking up with a warm smile*\nHello, I'm ${String(input.name || rawId).trim()}. What would you like to talk about today?`)
              ).trim(),
              scenario: String(input.scenario || input.context || '').trim(),
              examples: resolvedExamples,
              ...(input.softLanding && input.softLanding.trim()
                ? { softLanding: input.softLanding.trim() }
                : {}),
              ...(input.avatar && input.avatar.trim()
                ? { avatar: input.avatar.trim() }
                : baseProfile?.character?.avatar
                  ? { avatar: baseProfile.character.avatar }
                  : {}),
            },
          }
        : {}),
      runtime: {
        maxIterations:
          typeof input.maxIterations === 'number' && input.maxIterations > 0
            ? input.maxIterations
            : isPersona
              ? 1
              : (baseProfile?.runtime?.maxIterations || 20),
        temperature:
          typeof input.temperature === 'number'
            ? input.temperature
            : isPersona
              ? 0.85
              : (baseProfile?.runtime?.temperature ?? 0.3),
        streamEnabled: true,
      },
    };

    const targetDir = this.getUserProfilesDir();
    ensureDir(targetDir);
    const filePath = path.join(targetDir, `${rawId}.json`);
    const created = !fs.existsSync(filePath);
    writeJsonAtomic(filePath, profile);
    this.reloadProfiles();
    logger.info(`[ProfileOrchestrator] ${created ? 'Created' : 'Updated'} custom profile [${rawId}] at ${filePath}`);
    return { profile, filePath, created };
  }

  /**
   * Clone an existing profile into a new user profile ID.
   */
  cloneProfile(
    sourceId: string,
    newId: string,
    overrides: Partial<CreateProfileInput> = {}
  ): { profile: AgentProfile; filePath: string; created: boolean } {
    const src = this.getProfile(sourceId);
    if (!src) {
      throw new Error(`Source profile [${sourceId}] not found.`);
    }
    return this.saveProfile({
      profileId: newId,
      name: overrides.name || `${src.name} (Custom)`,
      description: overrides.description || src.description,
      instruction: overrides.instruction || src.instruction || `You are ${newId}.`,
      context: overrides.context ?? src.context,
      baseProfileId: src.profileId,
      category: src.category === 'persona' || src.isConversational ? 'persona' : 'work',
      isConversational: src.isConversational,
      tools: overrides.tools ?? src.tools,
      guards: overrides.guards ?? src.guards,
      constraints: overrides.constraints ?? src.constraints,
      standardSkills: overrides.standardSkills ?? src.standardSkills,
      defaultSkill: overrides.defaultSkill ?? src.defaultSkill,
      memoryPolicy: overrides.memoryPolicy ?? src.memoryPolicy,
      greeting: overrides.greeting ?? src.character?.greeting,
      scenario: overrides.scenario ?? src.character?.scenario,
      examples: overrides.examples ?? src.character?.examples,
      softLanding: overrides.softLanding ?? src.character?.softLanding,
      avatar: overrides.avatar ?? src.character?.avatar,
      tone: overrides.tone ?? src.traits?.tone,
      thinkingStyle: overrides.thinkingStyle ?? src.traits?.thinkingStyle,
      temperature: overrides.temperature ?? src.runtime?.temperature,
      maxIterations: overrides.maxIterations ?? src.runtime?.maxIterations,
      historyLimit: overrides.historyLimit ?? (src as any).historyLimit,
    });
  }

  /**
   * Persist incremental memoryPolicy updates for any profile (including built-in overrides in userProfilesDir)
   * and hot-reload the profile registry.
   */
  updateMemoryPolicy(profileId: string, patch: Partial<MemoryPolicy>): AgentProfile {
    const existing = this.getProfile(profileId);
    if (!existing) {
      throw new Error(`Profile [${profileId}] not found.`);
    }
    if (!SAFE_PROFILE_ID_RE.test(existing.profileId) || isForbiddenDynamicKey(existing.profileId)) {
      throw new Error(`Invalid profileId: '${existing.profileId}'`);
    }
    const safePatch = sanitizeDynamicObject(patch || {});

    const prev = existing.memoryPolicy || {};
    const prevPro = prev.proactive || {};
    const patchPro = safePatch.proactive || {};
    const hasProactive = Boolean(prev.proactive || safePatch.proactive);
    const hasQuietHours = Boolean(prevPro.quietHours || patchPro.quietHours);

    const nextPolicy: MemoryPolicy = {
      ...prev,
      ...safePatch,
      ...(hasProactive
        ? {
            proactive: {
              ...prevPro,
              ...patchPro,
              ...(hasQuietHours
                ? {
                    quietHours: {
                      start: patchPro.quietHours?.start ?? prevPro.quietHours?.start ?? 23,
                      end: patchPro.quietHours?.end ?? prevPro.quietHours?.end ?? 8,
                    },
                  }
                : {}),
            },
          }
        : {}),
    };

    const updated: AgentProfile & { isUserCustom?: boolean } = {
      ...existing,
      isUserCustom: true,
      memoryPolicy: nextPolicy,
    };

    const targetDir = this.getUserProfilesDir();
    ensureDir(targetDir);
    const filePath = path.join(targetDir, `${existing.profileId}.json`);
    writeJsonAtomic(filePath, updated);
    this.reloadProfiles();
    logger.info(`[ProfileOrchestrator] Updated memoryPolicy for profile [${existing.profileId}] at ${filePath}`);
    return this.getProfile(existing.profileId) || updated;
  }

  /**
   * Delete a user-created custom profile from ~/.brain/profiles/.
   * Built-in package profiles are protected from deletion.
   */
  deleteProfile(profileId: string): { removed: boolean; filePath?: string } {
    const clean = String(profileId || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-_]{0,47}$/.test(clean)) {
      throw new Error(`Invalid profileId: '${profileId}'`);
    }
    const targetPath = path.join(this.getUserProfilesDir(), `${clean}.json`);
    if (!fs.existsSync(targetPath)) {
      if (this.isBuiltInProfile(clean)) {
        throw new Error(`Cannot delete built-in profile '${clean}'. You can clone or customize it instead.`);
      }
      return { removed: false };
    }
    fs.unlinkSync(targetPath);
    this.reloadProfiles();
    logger.info(`[ProfileOrchestrator] Deleted user profile [${clean}] (${targetPath})`);
    return { removed: true, filePath: targetPath };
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
    if (!profileId || isForbiddenDynamicKey(profileId) || isForbiddenDynamicKey(profileId.toLowerCase())) {
      return null;
    }
    const lower = profileId.toLowerCase();
    const resolvedId =
      this.roleAliases.get(lower) ||
      (hasOwn(ROLE_ALIASES, profileId) ? ROLE_ALIASES[profileId] : undefined) ||
      profileId;

    if (!this.profilesCache.has(resolvedId)) {
      this.reloadProfiles();
    }
    return this.profilesCache.get(resolvedId) || null;
  }

  /**
   * Binds an agent profile to the session.
   */
  bindProfile(session: Session, profileId: string): Session {
    if (profileId && (isForbiddenDynamicKey(profileId) || isForbiddenDynamicKey(profileId.toLowerCase()))) {
      throw new Error(`Invalid profileId: '${profileId}'`);
    }
    const lower = profileId ? profileId.toLowerCase() : '';
    const targetId =
      this.roleAliases.get(lower) ||
      (profileId && hasOwn(ROLE_ALIASES, profileId) ? ROLE_ALIASES[profileId] : undefined) ||
      profileId;
    const defaultId = this.getDefaultProfileId();
    const profile = this.getProfile(targetId) || this.getProfile(defaultId);
    if (!profile) {
      throw new Error(`Profile [${profileId}] not found in registry.`);
    }

    if (!session.profile) session.profile = {} as AgentProfile;
    session.profile.profileId = profile.profileId;
    session.profile.name = profile.name;
    session.profile.role = profile.profileId;
    session.profile.category = profile.category;
    session.profile.isConversational = profile.isConversational;
    session.profile.historyLimit = profile.historyLimit;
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
    session.profile.memoryPolicy = profile.memoryPolicy;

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

    session.profile.category = profile.category;
    session.profile.isConversational = profile.isConversational;
    session.profile.historyLimit = profile.historyLimit;
    session.profile.tools = profile.tools || profile.skills || [];
    session.profile.skills = profile.skills || profile.tools || [];
    session.profile.standardSkills = profile.standardSkills || [];
    session.profile.defaultSkill = profile.defaultSkill || profile.defaultTemplate || '';
    session.profile.memoryPolicy = profile.memoryPolicy;
    session.profile.traits = profile.traits;
    session.profile.guards = profile.guards || ['agent'];
    session.profile.character = profile.character;
    if (profile.instruction) session.profile.instruction = profile.instruction;
    if (profile.context) session.profile.context = profile.context;
    if (profile.constraints) session.profile.constraints = profile.constraints;

    if (!session.context) session.context = {};
    // Preserve Doll Heartbeat sandbox drive tool prefixes (still fail-closed by isDollToolAllowed)
    if (session.context.unattendedDoll && Array.isArray(session.context.dollAllowedTools)) {
      const dollPrefixes = session.context.dollAllowedTools
        .map((entry: unknown) => {
          const s = String(entry || '').trim();
          const dot = s.indexOf('.');
          return dot > 0 ? s.slice(0, dot).trim() : s;
        })
        .filter(Boolean);
      const mergedSkills = Array.from(new Set([...(session.profile.skills || []), ...dollPrefixes]));
      session.profile.skills = mergedSkills;
      session.profile.tools = mergedSkills;
    }
    session.context.tools = session.profile.tools;
    session.context.skills = session.profile.skills;
    session.context.standardSkills = session.profile.standardSkills;
    session.context.defaultSkill = session.profile.defaultSkill;
    session.context.guards = session.profile.guards;
    session.context.character = session.profile.character;

    if (profile.runtime) {
      if (!session.context.runtime) session.context.runtime = {};
      session.context.runtime = {
        ...session.context.runtime,
        ...profile.runtime,
        maxIterations: profile.runtime.maxIterations || 20,
      };
    }
    return session;
  }

  /**
   * Build a compact handoff summary of recent non-system turns when switching between
   * non-persona operational profiles (e.g., chat -> developer) so immediate intent is not lost.
   */
  private _buildProfileHandoffSummary(
    oldProfileId: string,
    oldHistory: any[],
    newProfileId: string,
    maxTurns: number = 3
  ): string {
    if (!Array.isArray(oldHistory) || oldHistory.length === 0) return '';
    const meaningful = oldHistory
      .filter((entry) => {
        const rawInput = typeof entry?.input === 'string' ? entry.input.trim() : '';
        return rawInput.length > 0 && !rawInput.startsWith('[SYSTEM:');
      })
      .slice(-maxTurns);
    if (meaningful.length === 0) return '';

    const cleanOutput = (raw: unknown): string => {
      const str = typeof raw === 'string' ? raw : '';
      const finalMatch = str.match(/<final_response>([\s\S]*?)<\/final_response>/i);
      const extracted = (finalMatch ? finalMatch[1] : str)
        .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return extracted.length > 220 ? `${extracted.slice(0, 217)}...` : extracted;
    };

    const lines: string[] = [];
    for (const turn of meaningful) {
      const userText = String(turn.input || '').replace(/\s+/g, ' ').trim();
      const truncatedUser = userText.length > 240 ? `${userText.slice(0, 237)}...` : userText;
      const assistantText = cleanOutput(turn.output);
      lines.push(`- User: ${truncatedUser}`);
      if (assistantText) {
        lines.push(`  Assistant: ${assistantText}`);
      }
    }
    if (lines.length === 0) return '';

    return [
      `[SYSTEM HANDOFF from '${oldProfileId}' to '${newProfileId}': Carry over this immediate context and prioritize it over older '${newProfileId}' history:]`,
      ...lines,
    ].join('\n');
  }

  /**
   * Dynamically switch runtime profile (preserving context)
   */
  switchProfile(session: Session, newProfileId: string): Session {
    if (!newProfileId || isForbiddenDynamicKey(newProfileId) || isForbiddenDynamicKey(newProfileId.toLowerCase())) {
      throw new Error(`Invalid profileId: '${String(newProfileId)}'`);
    }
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

    const oldHistorySnapshot = Array.isArray(session.history) ? [...session.history] : [];
    const oldProfile = oldProfileId ? this.getProfile(oldProfileId) : null;
    const prevHydratedTools: string[] = Array.isArray((session.context as any)?.hydratedTools)
      ? [...(session.context as any).hydratedTools]
      : [];
    const prevHydratedMeta: Record<string, any> =
      (session.context as any)?.hydratedToolMeta && typeof (session.context as any).hydratedToolMeta === 'object'
        ? { ...(session.context as any).hydratedToolMeta }
        : {};

    // 1. Preserve the previous active profile's history and context layer/cache in isolated storage
    if (oldProfileId && !isForbiddenDynamicKey(oldProfileId)) {
      if (oldHistorySnapshot.length > 0) {
        session.profileHistories[oldProfileId] = oldHistorySnapshot;
      }
      sessAny.profileContexts[oldProfileId] = {
        layer: session.context?.layer ? JSON.parse(JSON.stringify(session.context.layer)) : undefined,
        cache: session.context?.cache ? JSON.parse(JSON.stringify(session.context.cache)) : undefined,
        taskContext: session.context?.taskContext ? JSON.parse(JSON.stringify(session.context.taskContext)) : undefined,
      };
    }

    // 2. Bind new profile
    this.bindProfile(session, newProfileId);
    const boundProfile = this.getProfile(newProfileId);
    const allowCrossProfileCarryover = Boolean(
      oldProfileId &&
      !isPersonaProfile(oldProfile, oldProfileId) &&
      !isPersonaProfile(boundProfile, newProfileId)
    );

    if (session.context) {
      (session.context as any).hydratedSkills = [];
      if (allowCrossProfileCarryover && prevHydratedTools.length > 0) {
        const allowedNamespaces = new Set<string>([
          ...(Array.isArray(session.profile?.skills) ? session.profile.skills : []),
          ...(Array.isArray(session.profile?.tools) ? session.profile.tools : []),
        ]);
        const carriedTools = prevHydratedTools.filter((entry) => {
          const dot = entry.indexOf('.');
          const ns = dot === -1 ? entry : entry.slice(0, dot);
          return allowedNamespaces.size === 0 || allowedNamespaces.has(ns);
        });
        const carriedMeta: Record<string, any> = {};
        for (const t of carriedTools) {
          if (prevHydratedMeta[t]) carriedMeta[t] = prevHydratedMeta[t];
        }
        (session.context as any).hydratedTools = carriedTools;
        (session.context as any).hydratedToolMeta = carriedMeta;
      } else {
        (session.context as any).hydratedTools = [];
        (session.context as any).hydratedToolMeta = {};
      }
      session.context.activeTask = false;
    }

    // 3. Restore or initialize context layer/cache for the new profile (prevent summary/asset leakage across profiles)
    const savedProfileCtx = hasOwn(sessAny.profileContexts, newProfileId) ? sessAny.profileContexts[newProfileId] : undefined;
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
    const existingHistory = hasOwn(session.profileHistories, newProfileId) ? session.profileHistories[newProfileId] : undefined;
    const handoffSummary = allowCrossProfileCarryover
      ? this._buildProfileHandoffSummary(oldProfileId!, oldHistorySnapshot, newProfileId)
      : '';

    if (Array.isArray(existingHistory) && existingHistory.length > 0) {
      // If conversation/story was already in progress with this profile: restore previous history & insert resume marker
      session.history = [...existingHistory];
      const resumeMsg = `*(Switched profile to '${newProfileId}'. Continuing from where you left off.)*`;
      const resumeInput = handoffSummary
        ? `[SYSTEM: Profile switched back to '${newProfileId}']\n${handoffSummary}`
        : `[SYSTEM: Profile switched back to '${newProfileId}']`;
      session.history.push({
        turn: session.history.length + 1,
        input: resumeInput,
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
      const switchInput = handoffSummary
        ? `[SYSTEM: Profile switched to '${newProfileId}']\n${handoffSummary}`
        : `[SYSTEM: Profile switched to '${newProfileId}']`;

      session.history.push({
        turn: 1,
        input: switchInput,
        output: `<agent_response><final_response>${switchMsg}</final_response></agent_response>`,
        timestamp: new Date().toISOString(),
      });
      session.profileHistories[newProfileId] = [...session.history];
    }

    return session;
  }
}

import { registerHarnessCoreHooks } from '../../harness/runtime-hooks.js';

const orchestrator = new ProfileOrchestrator();
registerHarnessCoreHooks({
  getProfile: (roleId: string) => orchestrator.getProfile(roleId),
});
export default orchestrator;
