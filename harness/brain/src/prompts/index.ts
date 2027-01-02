import fs from 'fs';
import { explicitResponseLanguageDirective } from '../infra/i18n/index.js';
import path from 'path';
import { escapeXml, safeCDATA } from '../protocol/parser.js';
import { serializeTurnInputToXml } from '../protocol/builder.js';
import {
  isVoiceReplyRequested,
  projectDeckCapability,
  projectVoiceCapability,
} from '../core/self-awareness/index.js';
import {
  renderFactLedgerXml,
  renderLtmXml,
  renderDomainGuidanceXml,
  renderSkillCatalogXml,
  renderProfileContextXml,
  renderPortableRepoContextXml,
  renderMethodologyDirectiveXml,
  type MethodologyDirectiveRenderDto,
} from '../protocol/renderers.js';
import { loadPortableRepoContext } from '../core/context/portable-context.js';
import type { ContextPlan } from '../core/context/context-router.js';
import type { TurnInput } from 'types';
import { PACKAGE_VERSION, PROTOCOL_VERSION } from '../infra/version.js';
import PATHS from '../infra/paths.js';
import orchestrator from '../core/skills/orchestrator.js';
import guardManager from '../guards/index.js';
import approvalGrantManager from '../guards/approval-grants.js';
import modelManager from '../models/index.js';
import { sandboxManager } from '../core/sandbox/index.js';
import skillbookManager from '../agent-tools/index.js';
import pathGuard from '../guards/path-guard.js';
import skillLoader from '../core/skills/skill-loader.js';
import contextRouter from '../core/context/context-router.js';
import longTermMemory from '../core/memory/long-term-memory.js';
import domainLibrary from '../core/memory/domain-library.js';
import profileMemory from '../core/memory/profile-memory.js';
import factLedger from '../core/context/fact-ledger.js';
import { resolveCronTimezone } from '../infra/cron-utils.js';
import {
  getIdentityProvider,
  getSelfAwarenessAnchor,
  isDollMounted,
  renderPromptContributions,
} from './contributors.js';
export {
  registerIdentityProvider,
  getIdentityProvider,
  registerSelfAwarenessProvider,
  getSelfAwarenessAnchor,
  getChronicleSnapshot,
  registerDollMountedChecker,
  isDollMounted,
  registerPromptContributor,
  unregisterPromptContributor,
  listPromptContributors,
  renderPromptContributions,
  clearPromptContributors,
  type IdentityProviderFn,
  type SelfAwarenessProviderFn,
  type ChronicleSnapshot,
  type DollMountedCheckerFn,
} from './contributors.js';
import {
  formatContextLayerToXml,
  formatHistoryToXml,
  formatRuntimeTimestamp,
  formatSkillsToXml,
} from './xml-formatters.js';

export interface PromptComposeOptions {
  history?: any[];
  contextLayer?: any;
  longTermMemoryXml?: string;
  iteration?: number;
  contextPlan?: ContextPlan;
  session?: any;
  domain?: string;
  includeDomainLessons?: boolean;
  pullDomainLessons?: boolean;
  maxLtmChars?: number;
  maxLedgerChars?: number;
  skipHistorySlice?: boolean;
  methodologyDirective?: MethodologyDirectiveRenderDto | null;
  now?: Date;
  [key: string]: any;
}

export interface PromptComposeResult {
  system: string;
  user: string;
  contextPlan: ContextPlan;
}

export class PromptBook {
  public templateDir: string;

  constructor() {
    this.templateDir = path.join(import.meta.dirname, 'templates');
  }

  /**
   * Load a task template or standard SKILL.md instructions (legacy compatibility bridge).
   */
  public getTemplate(name?: string): string {
    if (!name) return '';

    // 1st priority: load skill instructions from standard SkillLoader
    const aliasMap: Record<string, string> = {
      'make-plan': 'task-planner',
      'review': 'code-review',
    };
    const targetSkillName = aliasMap[name] || name;
    const skill = skillLoader.getSkill ? skillLoader.getSkill(targetSkillName) : null;
    if (skill && skill.instructions) {
      return skill.instructions;
    }

    // 2nd priority: fallback to legacy templates directory
    const filePath = path.join(this.templateDir, `${name}.txt`);
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8');
    }
    return '';
  }

  /**
   * Convert the skill library into pure XML format with 3-level density scaling:
   * - full: name + params + desc
   * - params: name + params
   * - signature: single-line fn(required*) signature per skill
   */
  public _formatSkillsToXml(
    skills?: any[],
    compactMode: boolean = false,
    density: 'full' | 'params' | 'signature' = 'full'
  ): string {
    return formatSkillsToXml(skills, compactMode, density);
  }

  public _formatHistoryToXml(history?: any[], compactMode: boolean = false): string {
    return formatHistoryToXml(history, compactMode);
  }

  public _formatContextLayerToXml(contextLayer?: any, currentInput: TurnInput = ''): string {
    return formatContextLayerToXml(contextLayer, currentInput);
  }

  /**
   * Combine role, guardrails, template, and user input to generate a pure XML-based prompt.
   * Elastic Context Engine: applies dynamic skill routing and delta prompting based on tier and intent.
   */
  public compose(
    roleName: string,
    templateName: string,
    guardNames: string[] = [],
    userInput: TurnInput = '',
    options: PromptComposeOptions = {}
  ): PromptComposeResult {
    const profile = orchestrator.getProfile(roleName);
    const role = profile ? {
      name: profile.name || profile.profileId,
      instruction: profile.instruction || profile.description || `You are ${profile.name || profile.profileId}.`,
      context: profile.context || '',
      skills: profile.skills || profile.tools || [],
      constraints: profile.constraints || [],
      character: profile.character,
    } : {
      name: roleName,
      instruction: `You are ${roleName}.`,
      context: '',
      skills: [],
      constraints: [],
      character: undefined,
    };
    const compactMode = Boolean(
      options.modelCapabilities?.compactPromptMode ?? options.compactMode
    );
    const guards = guardManager.getGuards(guardNames, compactMode);
    const isExplicitWorkflowTemplate = templateName === 'make-plan' || templateName === 'review';
    const rawTemplate = isExplicitWorkflowTemplate ? this.getTemplate(templateName) : '';

    // 0. Compute adaptive context plan (Elastic Context Router)
    // Serialize structured TurnFeedbackPayload at the LLM wire boundary; keep routing text pure plain-text
    const serializedInput = serializeTurnInputToXml(userInput);
    const originQuestion = options.contextLayer?.user_answer || options.session?.context?.layer?.user_answer || '';
    const isFeedbackPayload = serializedInput.isHarnessPayload;
    const plainUserText = typeof userInput === 'string' ? userInput : '';
    const routingInput = (options.iteration && options.iteration > 0 && originQuestion)
      ? (isFeedbackPayload ? originQuestion : `${originQuestion}\n${plainUserText}`)
      : (isFeedbackPayload ? originQuestion : plainUserText);
    const plan: ContextPlan = options.contextPlan || contextRouter.route(routingInput, options.session, {
      iteration: options.iteration || 0,
      roleId: roleName,
      templateId: templateName,
      compactModel: compactMode,
    });

    // 1. Select active skills (based on Context Router's activeSkills, or strict Doll allowlist when in Doll Sandbox)
    const isolatedSaas = String(options.session?.sessionId || '').startsWith('saas_');
    const showPullCatalog = plan.tier > 0 || plan.includePullCatalog === true;
    const isDollSandbox =
      options.session?.context?.unattendedDoll === true &&
      Array.isArray(options.session?.context?.dollAllowedTools);

    let availableSkills: any[];
    let inactiveIndexXml = '';
    if (isDollSandbox) {
      const allowedSkillMap = new Map<string, Set<string> | null>();
      for (const rawEntry of options.session.context.dollAllowedTools as string[]) {
        const entry = String(rawEntry || '').trim();
        if (!entry) continue;
        const dotIdx = entry.indexOf('.');
        const skillName = dotIdx === -1 ? entry : entry.slice(0, dotIdx);
        const fnName = dotIdx === -1 ? '*' : entry.slice(dotIdx + 1);
        if (!skillName) continue;
        if (fnName === '*') {
          allowedSkillMap.set(skillName, null);
        } else {
          const existing = allowedSkillMap.get(skillName);
          if (existing !== null) {
            const set = existing || new Set<string>();
            set.add(fnName);
            allowedSkillMap.set(skillName, set);
          }
        }
      }
      availableSkills = Array.from(allowedSkillMap.entries())
        .map(([skillName, fnSet]) => {
          const skillObj = skillbookManager[skillName];
          if (!skillObj) return null;
          const allFns = Array.isArray(skillObj.functions) ? skillObj.functions : [];
          const filteredFns = fnSet === null ? allFns : allFns.filter((fn: any) => fnSet.has(fn.name));
          if (filteredFns.length === 0) return null;
          return { name: skillObj.name, description: skillObj.description, functions: filteredFns };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));
    } else {
      const activeSkillNames = Array.isArray(plan.activeSkills) ? plan.activeSkills : (role.skills || []);
      const activeSkillMap = new Map<string, Set<string> | null>();
      for (const rawEntry of activeSkillNames) {
        const entry = String(rawEntry || '').trim();
        if (!entry) continue;
        const dotIdx = entry.indexOf('.');
        const skillName = dotIdx === -1 ? entry : entry.slice(0, dotIdx);
        const fnName = dotIdx === -1 ? '*' : entry.slice(dotIdx + 1);
        if (!skillName) continue;
        if (fnName === '*') {
          activeSkillMap.set(skillName, null);
        } else {
          const existing = activeSkillMap.get(skillName);
          if (existing !== null) {
            const set = existing || new Set<string>();
            set.add(fnName);
            activeSkillMap.set(skillName, set);
          }
        }
      }
      availableSkills = Array.from(activeSkillMap.entries())
        .map(([skillName, fnSet]) => {
          const skillObj = skillbookManager[skillName];
          if (!skillObj) return null;
          const allFns = Array.isArray(skillObj.functions) ? skillObj.functions : [];
          const filteredFns = fnSet === null ? allFns : allFns.filter((fn: any) => fnSet.has(fn.name));
          if (filteredFns.length === 0) return null;
          return { name: skillObj.name, description: skillObj.description, functions: filteredFns };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));
      const sortedInactiveSkills = Array.isArray(plan.inactiveSkills)
        ? [...plan.inactiveSkills].sort((a, b) => String(a).localeCompare(String(b)))
        : [];
      inactiveIndexXml = sortedInactiveSkills.length > 0
        ? `    <tools via="skill.hydrateToolsAsync(names)">${escapeXml(sortedInactiveSkills.join(', '))}</tools>`
        : '';
    }

    // 2. Build skill definitions (3-level density scaling from budget slotAlloc; downgrade full -> params on iteration > 0)
    let schemaDensity: 'full' | 'params' | 'signature' = options.schemaDensity || 'full';
    if (!options.schemaDensity && options.slotAlloc && typeof options.targetBudget === 'number' && options.targetBudget > 0) {
      const availableRatio = Number(options.slotAlloc.available ?? 0) / options.targetBudget;
      schemaDensity = availableRatio >= 0.45 ? 'full' : availableRatio >= 0.25 ? 'params' : 'signature';
    }
    if (!options.schemaDensity && (options.iteration || 0) > 0 && schemaDensity === 'full') {
      schemaDensity = 'params';
    }
    if (isolatedSaas) availableSkills = availableSkills.filter(s => String(s.name).toLowerCase() !== 'memory');
    const skillLibraryXml = this._formatSkillsToXml(availableSkills, compactMode, schemaDensity);

    // 3. Slice history (respecting BudgetManager pre-allocation when skipHistorySlice is true; cap to 2 turns mid-loop)
    const baseHistoryLimit = plan.historyLimit || 5;
    const historyLimit = (options.iteration || 0) > 0 ? Math.min(baseHistoryLimit, 2) : baseHistoryLimit;
    const rawHistory = Array.isArray(options.history) ? options.history : [];
    const effectiveHistory = options.skipHistorySlice
      ? rawHistory
      : (() => {
          const summaryTurn = rawHistory.find((h: any) => h && h.turn === 'summary-past');
          const nonSummaryTurns = rawHistory.filter((h: any) => h && h.turn !== 'summary-past').slice(-historyLimit);
          return summaryTurn ? [summaryTurn, ...nonSummaryTurns] : nonSummaryTurns;
        })();
    const historyXml = this._formatHistoryToXml(effectiveHistory, compactMode);

    // 4. Identify pure persona characters vs conversational advisor ('chat') vs operational profiles
    // - Pure persona characters: isolate from dev project LTM (<long_term_memory>), push query-aware <profile_context>
    // - Chat advisor: push user preferences LTM + <profile_context>
    // - Operational profiles: Pull-First index pushed, full payload pulled on demand via memory/skill tools
    const isPersona = Boolean(role.character || roleName.startsWith('character-') || profile?.category === 'persona');
    const isChar = Boolean(isPersona || profile?.isConversational || roleName === 'chat');
    const isChatAdvisor = isChar && !isPersona;
    const forcePushLtm = Boolean(options.forcePushMemory || options.longTermMemoryXml !== undefined || isChatAdvisor);
    const policyAutoRecall = Boolean(
      profile?.memoryPolicy?.enableAutoRecall === true ||
      profile?.memoryPolicy?.enableCrossChannelContinuity === true ||
      profile?.memoryPolicy?.enablePresence === true
    );
    const isUnattendedDoll = options.session?.context?.unattendedDoll === true;
    const forcePushProfileContext = Boolean(
      options.forcePushMemory ||
      options.includeProfileContext === true ||
      (!isUnattendedDoll && (isChar || policyAutoRecall))
    );

    const contextLayerXml = this._formatContextLayerToXml(options.contextLayer, userInput);
    const queryText = plainUserText || originQuestion;
    let longTermMemoryXml = '';
    if (!isolatedSaas && plan.includeLtm !== false && forcePushLtm) {
      const tierLtmCap = plan.tier === 1 ? 1200 : (plan.tier === 2 ? 1400 : 2000);
      const maxLtmChars = typeof options.maxLtmChars === 'number' ? Math.min(tierLtmCap, options.maxLtmChars) : tierLtmCap;
      const ltmOpts = isChatAdvisor && !options.forcePushMemory
        ? { includeArchitecture: false, allowedSections: ['User Preferences & Guidelines'] }
        : {};
      longTermMemoryXml = options.longTermMemoryXml !== undefined
        ? options.longTermMemoryXml
        : renderLtmXml(longTermMemory.getSnapshot(queryText, maxLtmChars, ltmOpts));
    }

    // 4.5 Build standard SKILL.md active instructions (absorbs legacy make-plan/review templates into <active_skill>)
    const effectiveActiveSkill = plan.activeSkill || (
      (templateName === 'make-plan' || templateName === 'review') && rawTemplate
        ? {
            name: templateName === 'make-plan' ? 'task-planner' : 'code-review',
            version: '1.0.0',
            description: '',
            instructions: rawTemplate,
            scripts: [],
            references: [],
            skillDir: '',
          }
        : null
    );
    let activeSkillXml = '';
    if (effectiveActiveSkill && plan.includeTemplate !== false) {
      const isContinuation = (options.iteration || 0) > 0;
      const rawInstr = String(effectiveActiveSkill.instructions || '');
      if (isContinuation) {
        const contCap = compactMode ? 250 : 450;
        const contInstr = rawInstr.length > contCap ? `${rawInstr.slice(0, contCap)}\n... [continued]` : rawInstr;
        activeSkillXml = [
          `  <active_skill name="${escapeXml(effectiveActiveSkill.name)}" version="${escapeXml(effectiveActiveSkill.version || '1.0.0')}" mode="continuation">`,
          '    <workflow_instructions>',
          `      ${safeCDATA(contInstr)}`,
          '    </workflow_instructions>',
          '  </active_skill>',
        ].join('\n');
      } else {
        const resourceLines: string[] = [];
        if (Array.isArray(effectiveActiveSkill.scripts) && effectiveActiveSkill.scripts.length > 0) {
          resourceLines.push(
            `    <bundled_scripts dir="${escapeXml(effectiveActiveSkill.skillDir + '/scripts')}" files="${escapeXml(effectiveActiveSkill.scripts.join(', '))}" />`
          );
        }
        if (Array.isArray(effectiveActiveSkill.references) && effectiveActiveSkill.references.length > 0) {
          resourceLines.push(
            `    <bundled_references dir="${escapeXml(effectiveActiveSkill.skillDir + '/references')}" files="${escapeXml(effectiveActiveSkill.references.join(', '))}" />`
          );
        }
        const effectiveInstr = compactMode && rawInstr.length > 1000
          ? `${rawInstr.slice(0, 1000)}\n... [Compact Mode truncated]`
          : rawInstr;
        activeSkillXml = [
          `  <active_skill name="${escapeXml(effectiveActiveSkill.name)}" version="${escapeXml(effectiveActiveSkill.version || '1.0.0')}">`,
          effectiveActiveSkill.description ? `    <description>${escapeXml(effectiveActiveSkill.description)}</description>` : '',
          ...resourceLines,
          '    <workflow_instructions>',
          `      ${safeCDATA(effectiveInstr)}`,
          '    </workflow_instructions>',
          '  </active_skill>',
        ].filter(Boolean).join('\n');
      }
    }

    const canExposePullCatalog = !isDollSandbox && !isPersona && (!isChar || (Array.isArray(role.skills) && role.skills.length > 0));
    const skillCatalogXml = (canExposePullCatalog && (options.iteration || 0) === 0)
      ? renderSkillCatalogXml(
          skillLoader.getCatalogSnapshot(plan.activeSkill?.name, profile?.standardSkills),
          { maxDescLength: compactMode ? 28 : 42, compactNamesOnly: !showPullCatalog }
        )
      : '';

    // 4.6 Domain lessons: push when caller explicitly requests it OR conditionally on failure recovery for non-general domains
    // Retained across stateless mid-loop iterations so failure-recovery guidance is not lost after the first tool call
    const targetDomain = options.domain || domainLibrary.detectDomain(routingInput || queryText);
    const recoverFromFailure = Boolean(options.session?.context?._lastTurnFailed) && targetDomain !== 'general';
    const shouldInjectDomainLessons =
      !isChar &&
      options.includeDomainLessons !== false &&
      (options.includeDomainLessons === true || options.pullDomainLessons === true || recoverFromFailure);

    const lessonTenantId = typeof options.session?.context?.tenantId === 'string'
      ? options.session.context.tenantId.trim()
      : '';
    const lessonOwnerScope = lessonTenantId ? `tenant:${lessonTenantId}` : undefined;
    const domainLessonsXml = shouldInjectDomainLessons && (!isolatedSaas || Boolean(lessonOwnerScope))
      ? renderDomainGuidanceXml(
          domainLibrary.getGuidanceSnapshot(
            targetDomain,
            compactMode ? 1 : 2,
            lessonOwnerScope ? { ownerScope: lessonOwnerScope } : undefined
          )
        )
      : '';

    // 4.7 Build immutable character/profile constraints and static scenario for <system>;
    // runtime-mutable dynamicScene goes to <user_request> (<current_scene>) so <system> stays 100% byte-stable
    const dynamicScene = isChar && !isolatedSaas ? profileMemory.getCurrentScene(roleName) : '';
    const staticScenario = role.character?.scenario || '';
    const characterScenario = staticScenario ? `    <scenario>${escapeXml(staticScenario)}</scenario>` : '';
    const currentSceneXml = dynamicScene ? `  <current_scene>${escapeXml(dynamicScene)}</current_scene>` : '';

    const characterExamples = Array.isArray(role.character?.examples) && role.character.examples.length > 0
      ? `    <dialogue_examples>\n      ${role.character.examples.map((ex: string) => `<example>${escapeXml(ex)}</example>`).join('\n      ')}\n    </dialogue_examples>`
      : '';
    const constraintList = Array.isArray(role.constraints) ? [...role.constraints] : [];
    if (!isPersona) {
      constraintList.push(
        "Reply in the user's language unless <response_language> is set."
      );
    }
    const roleConstraints = constraintList.length > 0
      ? `    <constraints>\n${constraintList.map((c: string) => `      <constraint>${escapeXml(c)}</constraint>`).join('\n')}\n    </constraints>`
      : '';

    // 4.8 Profile persistent episodic/working memory: query-aware eager-push for persona/chat or explicit push; otherwise Pull-First index
    const preloadedAtoms = Array.isArray(options.session?.context?._turnMemoryRecall)
      ? options.session.context._turnMemoryRecall
      : undefined;
    const rawCrossChannel = Array.isArray(options.session?.context?._turnCrossChannelLines)
      ? options.session.context._turnCrossChannelLines
      : undefined;
    const crossChannelEvents = rawCrossChannel && rawCrossChannel.length > 0 && typeof rawCrossChannel[0] === 'object'
      ? rawCrossChannel
      : undefined;
    const crossChannelLines = rawCrossChannel && rawCrossChannel.length > 0 && typeof rawCrossChannel[0] === 'string'
      ? rawCrossChannel
      : undefined;
    const basePresenceBudget = isPersona ? 750 : (profile?.memoryPolicy?.enablePresence || policyAutoRecall ? 550 : 250);
    const presenceBudget = rawCrossChannel && rawCrossChannel.length > 0 ? Math.max(950, basePresenceBudget) : basePresenceBudget;
    // Retained across stateless mid-loop iterations (touchRecall only on iteration 0 to avoid double-counting)
    const profileContextXml = (!isolatedSaas && forcePushProfileContext && (plan.tier > 0 || isChar || policyAutoRecall || Boolean(options.forcePushMemory) || options.includeProfileContext === true))
      ? renderProfileContextXml(
          profileMemory.getMicroHeaderSnapshot(roleName, presenceBudget, routingInput || queryText, {
            readScopes: profile?.memoryPolicy?.readScopes,
            enablePresence: profile?.memoryPolicy?.enablePresence,
            preloadedAtoms,
            ...(crossChannelEvents ? { crossChannelEvents } : {}),
            ...(crossChannelLines ? { crossChannelLines } : {}),
            touchRecall: !options.dryRunProbe && (options.iteration || 0) === 0,
            includeLocalTime: isChar,
          }),
          presenceBudget
        )
      : '';

    // 4.9 Expose pull-first memory catalog (chronicle stays pull-on-demand via memory.recallChronicleAsync, no per-turn SQLite probe)
    let memoryCatalogXml = '';
    if (!isolatedSaas && canExposePullCatalog && (options.iteration || 0) === 0) {
      const domainNames = Array.from(domainLibrary.cache?.keys?.() || []);
      const ltmSections = Object.keys(longTermMemory.getSections ? longTermMemory.getSections() : {});
      const roleSkillSet = new Set(Array.isArray(role.skills) ? role.skills : []);
      const canWriteMemory = roleSkillSet.size === 0 || roleSkillSet.has('memory');
      const memoryViaAttr = showPullCatalog
        ? [
            'memory.recallAsync(query, scope)',
            'memory.recallDomainGuidanceAsync(query)',
            'memory.searchHistoryAsync(query)',
            'memory.listAsync()',
            'memory.recallChronicleAsync()',
            ...(canWriteMemory
              ? [
                  'memory.rememberAsync(entry, section)',
                  'memory.upsertAtomAsync(content, kind, slotKey, dueAt)',
                  'memory.resolveAtomAsync(atomId, status)',
                ]
              : []),
          ].join(', ')
        : 'memory.recallAsync(query, scope)';
      const sectionsAttr = showPullCatalog && ltmSections.length > 0 ? ` sections="${escapeXml(ltmSections.join(', '))}"` : '';
      memoryCatalogXml = `    <memory via="${memoryViaAttr}" domains="${escapeXml(domainNames.join(', '))}"${sectionsAttr} />`;
    }

    const pullCatalogChildren = [inactiveIndexXml, skillCatalogXml, memoryCatalogXml].filter(Boolean);
    const pullCatalogXml = pullCatalogChildren.length > 0
      ? `  <pull_catalog>\n${pullCatalogChildren.join('\n')}\n  </pull_catalog>`
      : '';

    let dollIdentityXml = '';
    const identityProvider = !isPersona && !isolatedSaas ? getIdentityProvider() : null;
    if (identityProvider) {
      try {
        dollIdentityXml = identityProvider({
          session: options.session,
          roleName,
          iteration: options.iteration || 0,
          capacityClass: options.modelCapabilities?.capacityClass,
        }) || '';
      } catch {
        dollIdentityXml = '';
      }
    }

    // 4.10 Hermes runtime channel and environment awareness metadata (emitted on all iterations for stateless calls)
    let runtimeEnvXml = '';
    if (!isChar) {
      const sessId = String(options.session?.sessionId || options.session?.id || 'default');
      const gwCtx = options.session?.context?.gateway as { platform?: string; targetId?: string } | undefined;
      const prefixMatch = sessId.match(/^(telegram|slack|discord)-(.+)$/);
      const channel = gwCtx?.platform || (prefixMatch ? prefixMatch[1] : (sessId.startsWith('assistant-') ? 'background_worker' : 'cli'));
      const targetId = gwCtx?.targetId || (prefixMatch ? prefixMatch[2] : '');
      const rawDeliverTarget = options.session?.context?.deliverTarget;
      const defaultDeliver = gwCtx?.platform && targetId
        ? `${gwCtx.platform}:${targetId}`
        : prefixMatch
          ? `${prefixMatch[1]}:${prefixMatch[2]}`
          : (typeof rawDeliverTarget === 'string' && rawDeliverTarget.trim() ? rawDeliverTarget.trim() : 'local');
      const rawSessWs = options.session?.context?.workspaceRoot;
      const wsRoot =
        rawSessWs && typeof rawSessWs === 'string' && fs.existsSync(rawSessWs)
          ? rawSessWs
          : pathGuard.getWorkspaceRoot();
      const tz = resolveCronTimezone(options.session?.context?.timezone);
      const nowFormatted = formatRuntimeTimestamp(options.now instanceof Date ? options.now : new Date(), tz);
      const channelCaps = channel === 'telegram'
        ? ' auto_photo_delivery="true" snapshot_cmd="/desktop snap"'
        : '';
      const isOperationalEnv = plan.tier > 0 || (options.iteration || 0) > 0 || showPullCatalog;
      const isMessengerChannel = channel === 'telegram' || channel === 'slack' || channel === 'discord';
      const deliverAttr = defaultDeliver !== 'local' ? ` default_deliver="${escapeXml(defaultDeliver)}"` : '';
      let selfAwarenessAttrs = '';
      if (isOperationalEnv || isMessengerChannel) {
        try {
          const voiceSnap = projectVoiceCapability({ channel, session: options.session });
          const voiceTts = String(voiceSnap.effectiveConfig?.ttsProvider || 'browser:local');
          const voiceReply = isMessengerChannel
            ? String(voiceSnap.effectiveConfig?.outboundVoiceReply || 'disabled')
            : (voiceSnap.availability === 'disabled' ? 'disabled' : 'local');
          selfAwarenessAttrs += ` voice_reply="${escapeXml(voiceReply)}" voice_tts="${escapeXml(voiceTts)}"`;
        } catch {}
        try {
          const deckSnap = projectDeckCapability({ transport: isMessengerChannel ? channel : 'cli' });
          if (deckSnap.effectiveConfig?.initialized) {
            selfAwarenessAttrs += ` deck_actions="${Number(deckSnap.effectiveConfig.enabledActionCount || 0)}"`;
          }
        } catch {}
      }
      if (isOperationalEnv) {
        const activeModel = String(options.session?.context?.activeModel || options.session?.context?.model || modelManager.getActiveModelId?.() || 'unknown');
        let approvalMode = 'auto';
        try {
          approvalMode = approvalGrantManager.getMode(options.session);
        } catch {}
        let sandboxDriver = 'host-jail';
        try {
          sandboxDriver = sandboxManager.getActiveDriverName();
        } catch {}
        const dollMounted = Boolean(dollIdentityXml || isDollMounted());
        const dirAttrs = ` home_dir="${escapeXml(String(PATHS.brain || ''))}" workspace_root="${escapeXml(wsRoot)}" scratch_dir="${escapeXml(String(PATHS.scratch || ''))}"`;
        runtimeEnvXml = `  <runtime_environment session="${escapeXml(sessId)}" channel="${escapeXml(channel)}"${deliverAttr}${dirAttrs} now="${escapeXml(nowFormatted)}" tz="${escapeXml(tz)}" version="${escapeXml(PACKAGE_VERSION)}" protocol="${escapeXml(PROTOCOL_VERSION)}" profile="${escapeXml(roleName)}" active_model="${escapeXml(activeModel)}" approval_mode="${escapeXml(approvalMode)}" sandbox="${escapeXml(sandboxDriver)}" doll="${dollMounted ? 'mounted' : 'off'}"${selfAwarenessAttrs}${channelCaps} />`;
      } else {
        runtimeEnvXml = `  <runtime_environment channel="${escapeXml(channel)}"${deliverAttr} now="${escapeXml(nowFormatted)}" tz="${escapeXml(tz)}"${selfAwarenessAttrs}${channelCaps} />`;
      }
    }

    // 4.11 Deterministic Verified State Ledger (Plane 1 SSOT — zero narrative drift; omit on fresh Tier 0 greetings)
    const maxLedgerChars = typeof options.maxLedgerChars === 'number' ? options.maxLedgerChars : (compactMode ? 700 : 1000);
    const verifiedStateXml = !isChar && options.session && (plan.tier > 0 || (options.iteration || 0) > 0)
      ? renderFactLedgerXml(
          factLedger.getSnapshot(options.session, { omitLastAction: (options.iteration || 0) > 0 }),
          maxLedgerChars
        )
      : '';
    const harnessGuidanceXml = !isChar && options.session?.context?.guidance
      ? String(options.session.context.guidance).trim()
      : '';

    // 5. Build immutable <system> prefix (protocol + guardrails + role) vs dynamic <user_request> context
    // Keeping <system> byte-stable across turns and iterations enables prefix caching & prevents schema drift.
    const contributionCtx = {
      session: options.session,
      roleName,
      iteration: options.iteration || 0,
      tier: plan.tier,
      isPersona,
      isConversational: isChar,
      capacityClass: options.modelCapabilities?.capacityClass,
      userInput: queryText,
    };
    const customSystemSections = renderPromptContributions('system', contributionCtx);
    const customUserSections = renderPromptContributions('user', contributionCtx);

    const systemParts = [
      '<system>',
      `  <protocol schema="${PROTOCOL_VERSION}">Brain v${PACKAGE_VERSION} XML Protocol</protocol>`,
      guards ? `  <guardrails>\n    ${guards}\n  </guardrails>` : '',
      '  <role>',
      `    <name>${escapeXml(role.name || roleName)}</name>`,
      `    <instruction>${escapeXml(role.instruction)}</instruction>`,
      role.context ? `    <context>${escapeXml(role.context)}</context>` : '',
      roleConstraints,
      characterScenario,
      characterExamples,
      '  </role>',
      ...customSystemSections,
      '</system>',
    ].filter(Boolean);

    // Wire-boundary <user_input> serialization already computed via serializeTurnInputToXml(userInput)

    // Group 1: Dynamic turn directives (<response_language>, <execution_policy>, <methodology>, harness guidance, <domain_lessons>)
    const methodologyXml = !isChar && !isUnattendedDoll && options.methodologyDirective
      ? renderMethodologyDirectiveXml(options.methodologyDirective)
      : '';
    // JIT voice policy awareness: zero tokens on normal turns; emitted only when user asks for voice on a disabled messenger channel.
    let selfAwarenessDirectiveXml = '';
    if (!isChar && !isUnattendedDoll && isVoiceReplyRequested(routingInput || queryText)) {
      try {
        const voiceSnap = projectVoiceCapability({ session: options.session });
        if (
          voiceSnap.capabilityId.startsWith('voice.outbound.') &&
          voiceSnap.availability === 'disabled'
        ) {
          selfAwarenessDirectiveXml =
            `    <self_awareness capability="${escapeXml(voiceSnap.capabilityId)}" availability="disabled" reason="policy_disabled">Outbound voice replies are disabled for this channel. Answer in text and never claim a voice message was sent; do not enable settings unless explicitly asked.</self_awareness>`;
        }
      } catch {}
    }

    const directiveChildren = [
      options.session?.context?.responseLocale
        ? `    <response_language>${escapeXml(explicitResponseLanguageDirective(options.session.context.responseLocale))}</response_language>`
        : '',
      !isPersona && typeof options.adaptiveInstruction === 'string'
        ? `    <execution_policy>${escapeXml(options.adaptiveInstruction)}</execution_policy>`
        : '',
      methodologyXml,
      selfAwarenessDirectiveXml,
      harnessGuidanceXml ? `    ${harnessGuidanceXml}` : '',
      domainLessonsXml,
    ].filter(Boolean);
    const directivesXml = directiveChildren.length > 0
      ? `  <directives>\n${directiveChildren.join('\n')}\n  </directives>`
      : '';

    // Group 2: Memory & scene context (<long_term_memory>, <current_scene>, <profile_context>)
    const memoryContextChildren = [
      longTermMemoryXml ? `    ${longTermMemoryXml}` : '',
      currentSceneXml ? `  ${currentSceneXml}` : '',
      profileContextXml,
    ].filter(Boolean);
    const memoryContextXml = memoryContextChildren.length > 0
      ? `  <memory_context>\n${memoryContextChildren.join('\n')}\n  </memory_context>`
      : '';

    // Portable workspace context (AGENTS.md preferred, BRAIN.md fallback) — untrusted data in <user_request> only.
    // Never injected into <system>, persona chats, unattended Doll heartbeats, Tier 0 greetings, or continuation turns.
    const repoContextXml =
      !isChar && !isUnattendedDoll && plan.tier > 0 && (options.iteration || 0) === 0
        ? renderPortableRepoContextXml(
            loadPortableRepoContext(
              options.session?.context?.workspaceRoot || pathGuard.getWorkspaceRoot(),
              compactMode ? 900 : 1800
            )
          )
        : '';

    // Group 3: Active session working state (<verified_state>, <context_layer>)
    const sessionStateChildren = [
      verifiedStateXml,
      contextLayerXml ? `    ${contextLayerXml}` : '',
    ].filter(Boolean);
    const sessionStateXml = sessionStateChildren.length > 0
      ? `  <session_state>\n${sessionStateChildren.join('\n')}\n  </session_state>`
      : '';

    const userParts = [
      '<user_request>',
      `  ${skillLibraryXml}`,
      activeSkillXml,
      pullCatalogXml,
      directivesXml,
      dollIdentityXml,
      repoContextXml,
      memoryContextXml,
      sessionStateXml,
      historyXml ? `  ${historyXml}` : '',
      ...customUserSections,
      runtimeEnvXml,
      '  <user_input>',
      `    ${serializedInput.isHarnessPayload ? serializedInput.xml : safeCDATA(plainUserText)}`,
      '  </user_input>',
      '</user_request>',
    ].filter(Boolean);

    return {
      system: systemParts.join('\n'),
      user: userParts.join('\n'),
      contextPlan: plan,
    };
  }
}

const defaultPromptBook = new PromptBook();
export default defaultPromptBook;
