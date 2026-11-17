// core/context-router.ts
// Elastic Context Engine — Intent-based Context Tiering & Dynamic Skill Router
// Compliant with HARNESS.md v2.0 & Adaptive Context Strategy

import orchestrator from '../skills/orchestrator.js';
import skillLoader from '../skills/skill-loader.js';
import { FlagParser } from '../utils/flag-parser.js';
import { isPersonaProfile } from '../profile/profile-utils.js';
import { INITIAL_SKILL_SEEDS, INITIAL_CONVERSATIONAL_PATTERNS } from '../seeds/index.js';
import intentDict from '../intent/intent-dictionary.js';
import semanticMatcher from '../intent/semantic-matcher.js';
import skillbookManager from '../../agent-tools/index.js';
import type { Session, ContextPlan, StandardSkill } from 'types';

export type { ContextPlan, StandardSkill };

export interface RouteOptions {
  iteration?: number;
  roleId?: string;
  templateId?: string;
  compactModel?: boolean;
  [key: string]: any;
}

export class ContextRouter {
  public skillKeywords: Record<string, string[]>;
  public conversationalPatterns: RegExp[];

  constructor() {
    // Per-skill keyword mapping table and conversational-only patterns (loaded from seeds)
    this.skillKeywords = INITIAL_SKILL_SEEDS;
    this.conversationalPatterns = INITIAL_CONVERSATIONAL_PATTERNS;
  }

  /**
   * Generates an adaptive context plan by analyzing user input, session state, and turn info
   */
  route(userInput: string, session?: Partial<Session>, options: RouteOptions = {}): ContextPlan {
    const text = (userInput || '').trim();
    const iteration = options.iteration || 0;
    const profileId = options.roleId || session?.profile?.profileId || session?.context?.role || 'developer';
    const profile = orchestrator.getProfile(profileId);
    const baseSkills: string[] = Array.isArray(session?.context?.skills) && session.context.skills.length > 0
      ? session.context.skills
      : (profile?.skills || profile?.tools || ['file', 'shell']);

    // Identify conversational / persona chat profile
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

    // Expand candidate pool to all registered skillbook skills (including built-in + dynamic plugins/MCP) to support JIT skill mounting
    const registeredSkills = typeof skillbookManager.listSkills === 'function'
      ? skillbookManager.listSkills().map((s: any) => s.name).filter(Boolean)
      : Object.keys(this.skillKeywords);
    const allKnownSkills = (isCharOrChat && !profileHasTools)
      ? []
      : (registeredSkills.length > 0 ? registeredSkills : Object.keys(this.skillKeywords));
    const candidateSkills = Array.from(new Set([...baseSkills, ...allKnownSkills]));

    // 0. Auto-match standard SKILL.md ecosystem instructions & parse inline tags/flags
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

    // ── Tier 2 Detection (Agentic Deep Mode) ────────────────────────────────
    // Plan keyword/tag ([plan], plan:, etc.), active task (activeTask), explicit Tier 2
    // Note: Do not force-promote simple tool queries to Tier 2 merely because iteration >= 3 (prevents token explosion)
    const isPlanRequest = Boolean(flags.plan) || session?.context?.activeTask === true || explicitTier === 2;
    const isCompactModel = Boolean(options.compactModel);
    if (isPlanRequest) {
      const baseAgenticSet = isCompactModel
        ? ['file', 'editor', 'shell', 'git']
        : candidateSkills.filter((s) => !['task', 'cron', 'skill'].includes(s));
      const coreAgenticSkills = candidateSkills.filter((s) => baseAgenticSet.includes(s));
      const matchedExtra = this._selectSkillsByKeywords(text, candidateSkills, session);
      const tier2Active = Array.from(new Set([...coreAgenticSkills, ...matchedExtra]));
      const tier2Inactive = candidateSkills.filter((s) => !tier2Active.includes(s));
      return {
        tier: 2,
        name: 'agentic',
        activeSkill: matchedSkill || skillLoader.getSkill('task-planner') || null,
        activeSkills: tier2Active,
        inactiveSkills: tier2Inactive,
        includeTemplate: iteration === 0 && !isCompactModel,
        includeLtm: iteration === 0,
        includeCache: true,
        historyLimit: isCompactModel ? 3 : 5,
        softBudget: resolveBudget(isCompactModel ? 4500 : 6000),
        reason: isPlanRequest ? 'Explicit plan or active task' : `High iteration count (${iteration})`,
      };
    }

    // ── Tier 0 Detection (Micro Conversational Mode) ────────────────────────
    // Short greetings, simple explanation questions, and zero tool execution signals (iteration === 0)
    // Character chat and conversation-only profiles always stay in Tier 0 unless tool hints are present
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

    // ── Tier 1 Detection (Focused Mode) ─────────────────────────────────────
    // Targeted tasks requiring specific tools (selects only needed skills via keyword matching)
    const matchedTools = this._selectSkillsByKeywords(text, candidateSkills, session);

    // Add any tools required by a matched standard skill to candidates
    if (matchedSkill?.tools && Array.isArray(matchedSkill.tools)) {
      matchedSkill.tools.forEach((t) => {
        if (candidateSkills.includes(t)) matchedTools.push(t);
      });
    }

    // Ensure at least 1 skill is included (fallback to top 2 default candidates)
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
      includeTemplate: iteration === 0 && !isCompactModel,
      includeLtm: iteration === 0, // Omit LTM when iteration > 0 for delta optimization
      includeCache: true,
      historyLimit: isCompactModel ? 2 : 3,
      softBudget: resolveBudget(isCompactModel ? 3500 : 4500),
      reason: `Targeted skill matching: [${activeSkills.join(', ')}]` + (matchedSkill ? ` with SKILL.md: ${matchedSkill.name}` : ''),
    };
  }

  _isConversationalText(text: string): boolean {
    if (!text) return true;
    try {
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
      '\uD30C\uC77C', '\uD3F4\uB354', '\uCF54\uB4DC', '\uD568\uC218', '\uC2E4\uD589', '\uD14C\uC2A4\uD2B8', '\uC218\uC815', '\uC0DD\uC131', '\uC0AD\uC81C', '\uAC80\uC0C9', '\uCEE4\uBC0B', '\uBE0C\uB79C\uCE58',
      '\uD0DC\uC2A4\uD06C', '\uD06C\uB860', '\uC608\uC57D', '\uC2A4\uCF00\uC904', '\uC54C\uB9BC', '\uBE44\uC11C', '\uAE30\uC5B5', '\uC2A4\uD0AC', '\uB9C8\uB2E4', '\uB9E4\uC77C',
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

    // 1. Tier 1: IntentDictionary 0ms fast multi-lookup (seeds and learned variant keywords)
    try {
      const dictMatch = intentDict.lookupMultiple('skill', searchTarget);
      for (const k of dictMatch.targetKeys) {
        if (candidateSkills.includes(k)) {
          selected.add(k);
        }
      }
    } catch (_) {}

    // 2. Direct matching against legacy skill keyword table and dynamically registered skill names
    for (const skill of candidateSkills) {
      if (selected.has(skill)) continue;
      const lowerSkill = skill.toLowerCase();
      if (searchTarget.includes(lowerSkill)) {
        selected.add(skill);
        continue;
      }
      const keywords = this.skillKeywords[skill] || [];
      for (const kw of keywords) {
        if (searchTarget.includes(kw.toLowerCase())) {
          selected.add(skill);
          break;
        }
      }
    }

    // editor and file are complementary, so bundle them together when appropriate
    if (selected.has('editor') && candidateSkills.includes('file')) {
      selected.add('file');
    }
    if (selected.has('file') && searchTarget.includes('\uC218\uC815') && candidateSkills.includes('editor')) {
      selected.add('editor');
    }
    // Guarantee file skill for file/folder search queries to prevent full-disk shell traversal (dir /s)
    if ((searchTarget.includes('\uCC3E\uC544') || searchTarget.includes('\uD3F4\uB354') || searchTarget.includes('\uC5B4\uB514')) && candidateSkills.includes('file')) {
      selected.add('file');
    }
    // Immediately guarantee web skill when URL, domain, or website queries are detected
    if (
      (searchTarget.includes('\uC0AC\uC774\uD2B8') ||
        searchTarget.includes('\uD648\uD398\uC774\uC9C0') ||
        searchTarget.includes('\uC6F9') ||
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
   * Generates an intent-based asynchronous context plan (with SemanticMatcher integration)
   */
  async routeAsync(userInput: string, session?: Partial<Session>, options: RouteOptions = {}): Promise<ContextPlan> {
    const basePlan = this.route(userInput, session, options);
    if (basePlan.tier === 1 && basePlan.activeSkills.length <= 1) {
      try {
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
