import fs from 'fs';
import { explicitResponseLanguageDirective } from '../infra/i18n/index.js';
import path from 'path';
import { escapeXml, safeCDATA } from '../protocol/parser.js';
import { serializeTurnInputToXml } from '../protocol/builder.js';
import {
  renderFactLedgerXml,
  renderLtmXml,
  renderDomainGuidanceXml,
  renderSkillCatalogXml,
  renderProfileContextXml,
} from '../protocol/renderers.js';
import cacheManager from '../infra/cache/index.js';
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
  getChronicleSnapshot,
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

function formatRuntimeTimestamp(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(date);
    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    const hour = map.hour === '24' ? '00' : (map.hour || '00');
    return `${map.year}-${map.month}-${map.day} ${map.weekday} ${hour}:${map.minute}`;
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export interface PromptComposeOptions {
  history?: any[];
  contextLayer?: any;
  cacheXml?: string;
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
    if (!skills || skills.length === 0) return '<skill_library />\n';
    const typeAbbrev: Record<string, string> = {
      string: 'str',
      boolean: 'bool',
      number: 'num',
      integer: 'int',
      object: 'obj',
      array: 'arr',
    };
    const descCap = compactMode ? 32 : 47;
    const lines = ['<skill_library>'];
    for (const skill of skills) {
      if (density === 'signature') {
        const sigs = (skill.functions || [])
          .map((fn: any) => {
            const required: string[] = Array.isArray(fn.parameters?.required) ? fn.parameters.required : [];
            const paramNames = Object.keys(fn.parameters?.properties || {})
              .map((k) => `${k}${required.includes(k) ? '*' : ''}`)
              .join(', ');
            return `${fn.name}(${paramNames})`;
          })
          .join(', ');
        lines.push(`  <skill name="${escapeXml(skill.name)}">${escapeXml(sigs)}</skill>`);
        continue;
      }

      lines.push(
        compactMode || density === 'params'
          ? `  <skill name="${escapeXml(skill.name)}">`
          : `  <skill name="${escapeXml(skill.name)}" desc="${escapeXml(skill.description)}">`
      );
      for (const fn of skill.functions || []) {
        const required = fn.parameters?.required || [];
        const paramList = Object.entries(fn.parameters?.properties || {})
          .map(([k, v]: [string, any]) => {
            const rawType = v.type || 'str';
            const shortType = typeAbbrev[rawType] || rawType;
            return `${k}${required.includes(k) ? '*' : ''}:${shortType}`;
          })
          .join(', ');
        if (density === 'params') {
          lines.push(`    <fn name="${escapeXml(fn.name)}" params="(${escapeXml(paramList)})" />`);
        } else {
          const rawFnDesc = fn.description || '';
          const fnDesc = rawFnDesc.length > descCap + 3 ? rawFnDesc.slice(0, descCap) + '...' : rawFnDesc;
          lines.push(`    <fn name="${escapeXml(fn.name)}" params="(${escapeXml(paramList)})" desc="${escapeXml(fnDesc)}" />`);
        }
      }
      lines.push('  </skill>');
    }
    lines.push('</skill_library>');
    return lines.join('\n');
  }

  /**
   * Convert conversation history into XML format (preserves user inputs generously while bounding assistant/tool bloat).
   */
  public _formatHistoryToXml(history?: any[], compactMode: boolean = false): string {
    if (!history || history.length === 0) return '';
    const latestAssistantCap = compactMode ? 1500 : 2500;
    const olderAssistantCap = compactMode ? 600 : 900;
    const maxUserChars = 8000;
    const lines = ['<conversation_history>'];
    history.forEach((h: any, idx: number) => {
      const isLatest = idx === history.length - 1;
      const maxAssistantChars = isLatest ? latestAssistantCap : olderAssistantCap;
      const turnNum = typeof h === 'object' && h && h.turn ? h.turn : (idx + 1);
      let userText = '';
      let aiText = '';

      if (typeof h === 'object' && h && h.kind === 'tool_observation' && h.toolMeta) {
        const m = h.toolMeta;
        const argsAttr = m.args ? ` args="${escapeXml(m.args)}"` : '';
        const refAttr = m.offloadedRef ? ` artifact_ref="${escapeXml(m.offloadedRef)}"` : '';
        const rawObs = String(m.summary || h.output || '').trim();
        const boundedObs = rawObs.length > maxAssistantChars ? rawObs.substring(0, maxAssistantChars) + '... (truncated)' : rawObs;
        userText = `<tool_call skill="${escapeXml(m.skill)}" skillName="${escapeXml(m.skillName)}"${argsAttr} />`;
        aiText = `<tool_observation skill="${escapeXml(m.skill)}" status="${m.status === 'error' ? 'error' : 'success'}"${refAttr}>${escapeXml(boundedObs)}</tool_observation>`;
      } else if (typeof h === 'object' && h && h.kind === 'summary' && h.summaryMeta) {
        userText = typeof h.input === 'string' && h.input ? h.input : '[Previous conversation summary]';
        const rawSum = String(h.summaryMeta.text || h.output || '').trim();
        const boundedSum = rawSum.length > maxAssistantChars ? rawSum.substring(0, maxAssistantChars) + '... (truncated)' : rawSum;
        aiText = `<turn_summary count="${Number(h.summaryMeta.count) || 0}">${escapeXml(boundedSum)}</turn_summary>`;
      } else {
        userText = typeof h === 'string' ? h : (h?.input || '');
        aiText = typeof h === 'object' && h && h.output ? h.output : '';

        // Ensure strings
        if (typeof userText !== 'string') userText = String(userText || '');
        if (typeof aiText !== 'string') aiText = String(aiText || '');

        // Strip statistics footer
        aiText = aiText.replace(/\n\n---\nAPI Calls: \d+ \| Tokens: [^\n]+$/g, '').trim();

        // Distance-based decay: latest turn keeps full detail, older turns shrink to save tokens
        if (aiText.length > maxAssistantChars) {
          aiText = aiText.substring(0, maxAssistantChars) + '... (truncated)';
        }
      }
      if (userText.length > maxUserChars) {
        userText = userText.substring(0, maxUserChars) + '... (truncated)';
      }

      lines.push(`  <turn index="${turnNum}">`);
      lines.push(`    <user>${safeCDATA(userText)}</user>`);
      if (aiText) {
        lines.push(`    <assistant>${safeCDATA(aiText)}</assistant>`);
      }
      lines.push('  </turn>');
    });
    lines.push('</conversation_history>');
    return lines.join('\n');
  }

  /**
   * Convert the context layer into XML format.
   */
  public _formatContextLayerToXml(contextLayer?: any, currentInput: TurnInput = ''): string {
    if (!contextLayer && !currentInput) return '';
    const memItems = contextLayer?.working_memory?.item ||
      (Array.isArray(contextLayer?.working_memory) ? contextLayer.working_memory : null);
    const planSteps = contextLayer?.active_plan?.step ||
      (Array.isArray(contextLayer?.active_plan) ? contextLayer.active_plan : null);
    const hasPendingSteps = Array.isArray(planSteps) && planSteps.some(
      (step: any) => step.done === false || step.done === 'false'
    );
    const hasStructuredState = Boolean(
      contextLayer?.chat_summary ||
      (Array.isArray(memItems) && memItems.length > 0) ||
      hasPendingSteps
    );
    const isInternalPayload = typeof currentInput !== 'string' || currentInput.trim().startsWith('<');
    // Avoid emitting <context_layer> solely to duplicate user_answer when no summary/working_memory/plan exists
    if (!hasStructuredState) return '';

    const lines = ['<context_layer>'];
    const effectiveUserAnswer = (!isInternalPayload && typeof currentInput === 'string' && currentInput)
      ? currentInput
      : (contextLayer?.user_answer || '');
    if (effectiveUserAnswer && !effectiveUserAnswer.trim().startsWith('<')) {
      lines.push(`  <user_answer>${safeCDATA(effectiveUserAnswer)}</user_answer>`);
    }
    if (contextLayer?.chat_summary) {
      lines.push(`  <chat_summary>${escapeXml(contextLayer.chat_summary)}</chat_summary>`);
    }
    if (memItems && memItems.length) {
      lines.push('  <working_memory>');
      memItems.forEach((item: string) => {
        lines.push(`    <item>${escapeXml(item)}</item>`);
      });
      lines.push('  </working_memory>');
    }
    if (hasPendingSteps && planSteps) {
      lines.push('  <active_plan>');
      planSteps.forEach((step: any) => {
        lines.push(`    <step id="${escapeXml(String(step.id))}" done="${step.done}">${escapeXml(step.description)}</step>`);
      });
      lines.push('  </active_plan>');
    }
    lines.push('</context_layer>');
    return lines.join('\n');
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
    const forcePushProfileContext = Boolean(options.forcePushMemory || options.includeProfileContext === true || isChar || policyAutoRecall);

    const contextLayerXml = this._formatContextLayerToXml(options.contextLayer, userInput);
    const cacheXml = plan.includeCache !== false
      ? (options.cacheXml !== undefined ? options.cacheXml : (options.session ? cacheManager.buildXmlContext(options.session) : ''))
      : '';
    const queryText = plainUserText || originQuestion;
    let longTermMemoryXml = '';
    if (plan.includeLtm !== false && forcePushLtm) {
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

    const domainLessonsXml = shouldInjectDomainLessons
      ? renderDomainGuidanceXml(domainLibrary.getGuidanceSnapshot(targetDomain, compactMode ? 1 : 2))
      : '';

    // 4.7 Build immutable character/profile constraints and static scenario for <system>;
    // runtime-mutable dynamicScene goes to <user_request> (<current_scene>) so <system> stays 100% byte-stable
    const dynamicScene = isChar ? profileMemory.getCurrentScene(roleName) : '';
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
    const profileContextXml = (forcePushProfileContext && (plan.tier > 0 || isChar || policyAutoRecall || Boolean(options.forcePushMemory) || options.includeProfileContext === true))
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

    // 4.9 Absorb chronicle snapshot DTO into <pull_catalog><memory> (zero XML regex parsing)
    const chronicleSnap = ((options.iteration || 0) === 0 && !isChar && plan.tier > 0)
      ? getChronicleSnapshot()
      : { entries: 0 };
    const chronicleEntries = chronicleSnap.entries;
    const chronicleAttr = chronicleEntries > 0 ? ` chronicle="${chronicleEntries}"` : '';

    let memoryCatalogXml = '';
    if (canExposePullCatalog && (options.iteration || 0) === 0) {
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
            ...(chronicleEntries > 0 ? ['memory.recallChronicleAsync()'] : []),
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
      memoryCatalogXml = `    <memory via="${memoryViaAttr}" domains="${escapeXml(domainNames.join(', '))}"${sectionsAttr}${chronicleAttr} />`;
    }

    const pullCatalogChildren = [inactiveIndexXml, skillCatalogXml, memoryCatalogXml].filter(Boolean);
    const pullCatalogXml = pullCatalogChildren.length > 0
      ? `  <pull_catalog>\n${pullCatalogChildren.join('\n')}\n  </pull_catalog>`
      : '';

    let dollIdentityXml = '';
    const identityProvider = !isPersona ? getIdentityProvider() : null;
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
      const deliverAttr = defaultDeliver !== 'local' ? ` default_deliver="${escapeXml(defaultDeliver)}"` : '';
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
        runtimeEnvXml = `  <runtime_environment session="${escapeXml(sessId)}" channel="${escapeXml(channel)}"${deliverAttr}${dirAttrs} now="${escapeXml(nowFormatted)}" tz="${escapeXml(tz)}" version="${escapeXml(PACKAGE_VERSION)}" protocol="${escapeXml(PROTOCOL_VERSION)}" profile="${escapeXml(roleName)}" active_model="${escapeXml(activeModel)}" approval_mode="${escapeXml(approvalMode)}" sandbox="${escapeXml(sandboxDriver)}" doll="${dollMounted ? 'mounted' : 'off'}"${channelCaps} />`;
      } else {
        runtimeEnvXml = `  <runtime_environment channel="${escapeXml(channel)}"${deliverAttr} now="${escapeXml(nowFormatted)}" tz="${escapeXml(tz)}"${channelCaps} />`;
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

    // Group 1: Dynamic turn directives (<response_language>, <execution_policy>, harness guidance, <domain_lessons>)
    const directiveChildren = [
      options.session?.context?.responseLocale
        ? `    <response_language>${escapeXml(explicitResponseLanguageDirective(options.session.context.responseLocale))}</response_language>`
        : '',
      !isPersona && typeof options.adaptiveInstruction === 'string'
        ? `    <execution_policy>${escapeXml(options.adaptiveInstruction)}</execution_policy>`
        : '',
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

    // Group 3: Active session working state (<verified_state>, <context_layer>, <knowledge_cache>)
    const sessionStateChildren = [
      verifiedStateXml,
      contextLayerXml ? `    ${contextLayerXml}` : '',
      cacheXml ? `    ${cacheXml}` : '',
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
