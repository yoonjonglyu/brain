// core/context-router.ts
// Elastic Context Engine — Intent-based Context Tiering & Dynamic Skill Router
// Compliant with HARNESS.md v2.0 & Adaptive Context Strategy

import orchestrator from '../skills/orchestrator.js';
import skillLoader from '../skills/skill-loader.js';
import logger from '../../infra/log/index.js';
import { FlagParser } from '../../infra/flag-parser.js';
import { isPersonaProfile } from '../profile/profile-utils.js';
import { INITIAL_SKILL_SEEDS, INITIAL_CONVERSATIONAL_PATTERNS, HYDRATED_TOOL_TTL_TURNS } from '../seeds/index.js';
import intentDict from '../intent/intent-dictionary.js';
import semanticMatcher from '../intent/semantic-matcher.js';
import skillbookManager from '../../kernel/tool-facade.js';
import skillScorer, { extractDynamicToolTokens } from './skill-scorer.js';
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
    const hasSessionSkills = Array.isArray(session?.context?.skills);
    const hasProfileSkills = Array.isArray(profile?.skills);
    const hasProfileTools = Array.isArray(profile?.tools);
    const baseSkills: string[] = hasSessionSkills
      ? (session!.context!.skills as string[])
      : hasProfileSkills
        ? (profile!.skills as string[])
        : hasProfileTools
          ? (profile!.tools as string[])
          : ['file', 'shell'];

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
    const hasExplicitZeroSkills =
      (hasSessionSkills && session!.context!.skills!.length === 0) ||
      (!hasSessionSkills && hasProfileSkills && profile!.skills!.length === 0 && !profileHasTools);
    const hasExplicitProfileSkills = hasSessionSkills || hasProfileSkills || hasProfileTools;

    // Expand candidate pool with dynamic plugins/MCP; enforce profile skill allowlists when explicitly configured
    const allRegisteredEntries = typeof skillbookManager.listSkills === 'function'
      ? skillbookManager.listSkills()
      : [];
    const registeredSkills = allRegisteredEntries.length > 0
      ? allRegisteredEntries.map((s: any) => s.name).filter(Boolean)
      : Object.keys(this.skillKeywords);
    const builtInSkillNames = new Set(Object.keys(this.skillKeywords));
    const dynamicExtSkills = allRegisteredEntries
      .filter((s: any) => s?.name && (s?.category === 'plugin' || s?.category === 'mcp' || !builtInSkillNames.has(s.name)))
      .map((s: any) => s.name);

    const getSkillNamespace = (entry: string): string => {
      const dotIdx = entry.indexOf('.');
      return dotIdx === -1 ? entry : entry.slice(0, dotIdx);
    };
    const currentUserTurn = Number((session?.context as any)?._userTurnIndex || 0);
    const hydratedToolMeta: Record<string, { useCount?: number; lastUsedAt?: number; lastUsedTurn?: number; hydratedAt?: number }> =
      (session?.context as any)?.hydratedToolMeta && typeof (session?.context as any).hydratedToolMeta === 'object'
        ? (session?.context as any).hydratedToolMeta
        : {};

    const hydratedToolsRaw: string[] = Array.isArray((session?.context as any)?.hydratedTools)
      ? (session?.context as any).hydratedTools
      : [];
    const allowedHydratedTools = hydratedToolsRaw.filter((t: string) => {
      const ns = getSkillNamespace(t);
      if (hasExplicitProfileSkills && !baseSkills.includes(ns) && !dynamicExtSkills.includes(ns)) {
        return false;
      }
      // Expiration is for the entire user turn, including every subsequent model iteration.
      const lastUsedTurn = typeof hydratedToolMeta[t]?.lastUsedTurn === 'number' ? hydratedToolMeta[t].lastUsedTurn : undefined;
      if (lastUsedTurn !== undefined && currentUserTurn - lastUsedTurn >= HYDRATED_TOOL_TTL_TURNS) {
        return false;
      }
      return true;
    });
    const allowedHydratedNamespaces = Array.from(new Set(allowedHydratedTools.map(getSkillNamespace)));

    const candidateSkills = hasExplicitZeroSkills || (isCharOrChat && !profileHasTools)
      ? []
      : hasExplicitProfileSkills
        ? Array.from(new Set([...baseSkills, ...dynamicExtSkills, ...allowedHydratedNamespaces]))
        : Array.from(new Set([...baseSkills, ...(registeredSkills.length > 0 ? registeredSkills : Object.keys(this.skillKeywords))]));

    // 0. Pull-First standard SKILL.md matching: inject automatically only on explicit invocation or LLM-hydrated session skill
    skillLoader.ensureFresh();
    const explicitSkill = skillLoader.matchExplicitSkill(text);
    const hydratedSkillList: string[] = Array.isArray((session?.context as any)?.hydratedSkills)
      ? (session?.context as any).hydratedSkills
      : [];
    const lastHydratedSkillName = hydratedSkillList.length > 0 ? hydratedSkillList[hydratedSkillList.length - 1] : '';
    const hydratedSkill = lastHydratedSkillName ? skillLoader.getSkill(lastHydratedSkillName) : null;
    const matchedSkill: StandardSkill | null = explicitSkill || hydratedSkill || null;

    const hydratedTools: string[] = allowedHydratedTools.filter((t: string) =>
      candidateSkills.includes(getSkillNamespace(t))
    );
    const mergeActiveSkills = (base: string[], hydrated: string[]): string[] => {
      const result = new Set<string>(base);
      const fullNamespaces = new Set<string>(base.filter((s) => !s.includes('.')));
      for (const h of hydrated) {
        if (!h.includes('.')) {
          result.add(h);
          fullNamespaces.add(h);
        }
      }
      for (const h of hydrated) {
        if (h.includes('.') && !fullNamespaces.has(getSkillNamespace(h))) {
          result.add(h);
        }
      }
      return Array.from(result);
    };
    const buildInactiveSkills = (candidates: string[], active: string[]): string[] => {
      const fullActive = new Set<string>(active.filter((s) => !s.includes('.')));
      return candidates.filter((s) => !fullActive.has(s));
    };

    const parsed = FlagParser.extractTagsAndFlags(text, { promptMode: !text.startsWith('/') });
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
      const baseAgenticSet = ['file', 'editor', 'shell', 'git'];
      const coreAgenticSkills = candidateSkills.filter((s) => baseAgenticSet.includes(s));
      const matchedExtra = this._selectSkillsByKeywords(text, candidateSkills, session);
      const tier2Active = Array.from(new Set([...coreAgenticSkills, ...matchedExtra]));
      const activeSkills = mergeActiveSkills(tier2Active, hydratedTools);
      return {
        tier: 2,
        name: 'agentic',
        activeSkill: matchedSkill || null,
        activeSkills,
        inactiveSkills: buildInactiveSkills(candidateSkills, activeSkills),
        includeTemplate: Boolean(matchedSkill),
        includeLtm: iteration === 0,
        includeCache: true,
        historyLimit: isCompactModel ? 3 : 5,
        softBudget: resolveBudget(isCompactModel ? 4500 : 6000),
        reason: isPlanRequest ? 'Explicit plan or active task' : `High iteration count (${iteration})`,
      };
    }

    // ── Tier 0 Detection (Micro Conversational / Meta-Capability / On-Demand Mode) ──
    // Short greetings, capability/advisory questions without action verbs, and zero tool hints
    // Character chat and conversation-only profiles always stay in Tier 0 unless tool hints are present
    const isConversational = this._isConversationalText(text);
    const hasExplicitToolHint = this._hasToolHint(text, dynamicExtSkills);
    const isCapabilityQuestion = this._isCapabilityQuestion(text);
    const isExplicitTier0 = explicitTier === 0;
    const isCharacterQuery = isCharOrChat && !profileHasTools && !hasExplicitToolHint;

    if (
      (isExplicitTier0 && iteration === 0 && hydratedTools.length === 0) ||
      isCharacterQuery ||
      (iteration === 0 && (isCapabilityQuestion || (isConversational && !hasExplicitToolHint && text.length < 120)))
    ) {
      return {
        tier: 0,
        name: 'micro',
        activeSkill: null,
        activeSkills: [],
        inactiveSkills: candidateSkills,
        includeTemplate: false,
        includePullCatalog: !isCharOrChat && !isExplicitTier0 && isCapabilityQuestion,
        includeLtm: isCharOrChat,
        includeCache: false,
        historyLimit: isCharOrChat ? 8 : (isConversational && !hasExplicitToolHint && text.length < 40 ? 2 : 3),
        softBudget: resolveBudget(isCharOrChat ? 2000 : 1000),
        reason: isExplicitTier0
          ? 'Explicit Tier 0 flag'
          : isCharacterQuery
            ? `Character persona conversation (${profileId})`
            : isCapabilityQuestion
              ? 'Capability/advisory question (strict on-demand)'
              : 'Casual conversation or explanation query',
      };
    }

    // ── Tier 1 Detection (Focused Mode — On-Demand Only) ────────────────────
    // Targeted tasks requiring specific tools (scored via IDF + Entity Continuity + manifest metadata)
    const matchedTools = this._selectSkillsByKeywords(text, candidateSkills, session, {
      matchedSkill,
      maxActiveSkills: isCompactModel ? 3 : 4,
    });

    // Merge tools from explicitly pulled SKILL.md or LLM-called skill.hydrateToolsAsync
    if (matchedSkill?.tools && Array.isArray(matchedSkill.tools)) {
      matchedSkill.tools.forEach((t) => {
        if (candidateSkills.includes(t) && !matchedTools.includes(t)) matchedTools.push(t);
      });
    }
    const activeSkills = mergeActiveSkills(matchedTools, hydratedTools);

    // Strict on-demand policy: if zero tools matched, stay in Tier 0 (micro) so LLM decides whether to answer directly or pull tools
    if (activeSkills.length === 0) {
      return {
        tier: 0,
        name: 'micro',
        activeSkill: null,
        activeSkills: [],
        inactiveSkills: candidateSkills,
        includeTemplate: false,
        includePullCatalog: false,
        includeLtm: isCharOrChat,
        includeCache: false,
        historyLimit: isCharOrChat ? 8 : 3,
        softBudget: resolveBudget(isCharOrChat ? 2000 : 1000),
        reason: 'No specific tool intent matched (strict on-demand micro mode)',
      };
    }

    const inactiveSkills = buildInactiveSkills(candidateSkills, activeSkills);

    return {
      tier: 1,
      name: 'focused',
      activeSkill: matchedSkill,
      activeSkills,
      inactiveSkills,
      includeTemplate: Boolean(matchedSkill),
      includeLtm: iteration === 0, // Omit LTM when iteration > 0 for delta optimization
      includeCache: true,
      historyLimit: isCompactModel ? 2 : 3,
      softBudget: resolveBudget(isCompactModel ? 3500 : 4500),
      reason: `Targeted skill matching: [${activeSkills.join(', ')}]` + (matchedSkill ? ` with SKILL.md: ${matchedSkill.name}` : ''),
    };
  }

  _isCapabilityQuestion(text: string): boolean {
    if (!text) return false;
    const trimmed = text.trim();
    if (trimmed.length > 220) return false;
    const asksCapability =
      /(어디까지\s*가능|뭐\s*할\s*수\s*있|무엇을\s*할\s*수|가능한(지|가|가요| 영역)|할\s*수\s*있(는지|는\s*것|을까)|what\s+can\s+you\s+do|your\s+capabilities)/i.test(trimmed) ||
      (/(안내|알려|설명)\s*(해\s*줘|해줘|줘|주세요)?$/.test(trimmed) && /(가능|기능|영역|도구|할\s*수|권한)/.test(trimmed));
    if (!asksCapability) return false;

    const hasActionVerb =
      /(실행해|실행\s*시켜|찍어|캡처해|보내줘|보여줘|열어줘|수정해|고쳐줘|만들어줘|작성해|삭제해|클릭해|눌러줘|바꿔줘|run\b|execute\b|capture\b|screenshot\b|send\b|open\b|edit\b|patch\b|fix\b|create\b|delete\b)/i.test(trimmed);
    return !hasActionVerb;
  }

  _isConversationalText(text: string): boolean {
    if (!text) return true;
    try {
      const convMatch = intentDict.lookup('conversational', text);
      if (convMatch && convMatch.matched) return true;
    } catch (dictErr: any) {
      logger.debug(`[ContextRouter] Conversational intent lookup skipped: ${dictErr?.message || dictErr}`);
    }

    for (const pat of this.conversationalPatterns) {
      if (pat.test(text)) return true;
    }
    return false;
  }

  _hasToolHint(text: string, dynamicSkills: string[] = []): boolean {
    if (!text) return false;
    const lower = text.toLowerCase();
    const strongHints = [
      '\uD30C\uC77C', '\uD3F4\uB354', '\uCF54\uB4DC', '\uD568\uC218', '\uC2E4\uD589', '\uD14C\uC2A4\uD2B8', '\uC218\uC815', '\uC0DD\uC131', '\uC0AD\uC81C', '\uAC80\uC0C9', '\uCEE4\uBC0B', '\uBE0C\uB79C\uCE58',
      '\uD0DC\uC2A4\uD06C', '\uD06C\uB860', '\uC608\uC57D', '\uC2A4\uCF00\uC904', '\uC54C\uB9BC', '\uBE44\uC11C', '\uAE30\uC5B5', '\uAE30\uC5B5\uD574', '\uC78A\uC9C0\uB9C8', '\uC78A\uC9C0 \uB9D0', '\uBA54\uBAA8\uD574', '\uC55E\uC73C\uB85C\uB294', '\uC2A4\uD0AC', '\uB9C8\uB2E4', '\uB9E4\uC77C',
      '화면', '스크린', '스크린샷', '캡처', '클릭', '마우스', '드래그', '단축키', '포커스', '데스크톱', '원격', '포토샵',
      '크롬', '브라우저', '앱', '프로그램', '안티그래비티', '열어', '컴퓨터 유즈',
      'file', 'dir', 'code', 'exec', 'run', 'test', 'patch', 'git', 'search', 'grep',
      'task', 'cron', 'schedule', 'remind', 'memory', 'remember', 'recall', 'forget', 'skill',
      'desktop', 'screen', 'screenshot', 'capture', 'click', 'mouse', 'drag', 'window', 'focus', 'hotkey', 'photoshop',
      'chrome', 'browser', 'vscode', 'open', 'launch', 'computer use', 'voice-control', 'tts', 'stt', 'speak aloud', 'read aloud', 'microphone', '음성 제어', '음성으로', '마이크', '읽어줘', '받아쓰기'
    ];
    if (strongHints.some((h) => lower.includes(h))) return true;
    for (const skillName of dynamicSkills) {
      const lowerSkill = String(skillName || '').toLowerCase();
      if (!lowerSkill) continue;
      const escapedFull = lowerSkill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?:^|[^a-z0-9_])${escapedFull}(?:$|[^a-z0-9_])`, 'i').test(lower)) {
        return true;
      }
      const { primaryTokens } = extractDynamicToolTokens(skillName, skillbookManager[skillName]);
      for (const tok of primaryTokens) {
        if (/^[a-z0-9]+$/.test(tok) && tok.length < 3) continue;
        const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (
          /^[a-z0-9_.-]+$/i.test(tok)
            ? new RegExp(`(?:^|[^a-z0-9_])${escaped}(?:$|[^a-z0-9_])`, 'i').test(lower)
            : lower.includes(tok)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  _selectSkillsByKeywords(
    text: string,
    candidateSkills: string[],
    session?: Partial<Session>,
    opts: { matchedSkill?: StandardSkill | null; maxActiveSkills?: number } = {}
  ): string[] {
    const result = skillScorer.scoreAndSelect({
      text,
      candidateSkills,
      skillSeeds: this.skillKeywords,
      skillRegistryMap: skillbookManager,
      session,
      matchedSkill: opts.matchedSkill,
      maxActiveSkills: opts.maxActiveSkills ?? 3,
    });
    return result.activeSkills;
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
      } catch (semErr: any) {
        logger.debug(`[ContextRouter] Semantic multi-skill routing skipped: ${semErr?.message || semErr}`);
      }
    }
    return basePlan;
  }
}

const contextRouter = new ContextRouter();
export default contextRouter;
