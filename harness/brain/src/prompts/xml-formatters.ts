// src/prompts/xml-formatters.ts
// Zone B (Atomic Functional): Pure wire-boundary XML formatters for PromptBook
// (runtime timestamp, skill library, conversation history, and context layer).

import { escapeXml, safeCDATA } from '../protocol/parser.js';
import type { TurnInput } from 'types';

export function formatRuntimeTimestamp(date: Date, timeZone: string): string {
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

/**
 * Convert the skill library into pure XML format with 3-level density scaling:
 * - full: name + params + desc
 * - params: name + params
 * - signature: single-line fn(required*) signature per skill
 */
export function formatSkillsToXml(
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
export function formatHistoryToXml(history?: any[], compactMode: boolean = false): string {
  if (!history || history.length === 0) return '';
  const latestAssistantCap = compactMode ? 1500 : 2500;
  const olderAssistantCap = compactMode ? 600 : 900;
  const maxUserChars = 8000;
  const lines = ['<conversation_history>'];
  history.forEach((h: any, idx: number) => {
    const isLatest = idx === history.length - 1;
    const maxAssistantChars = isLatest ? latestAssistantCap : olderAssistantCap;
    const turnNum = typeof h === 'object' && h && h.turn ? h.turn : idx + 1;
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
export function formatContextLayerToXml(contextLayer?: any, currentInput: TurnInput = ''): string {
  if (!contextLayer && !currentInput) return '';
  const memItems =
    contextLayer?.working_memory?.item ||
    (Array.isArray(contextLayer?.working_memory) ? contextLayer.working_memory : null);
  const planSteps =
    contextLayer?.active_plan?.step ||
    (Array.isArray(contextLayer?.active_plan) ? contextLayer.active_plan : null);
  const hasPendingSteps =
    Array.isArray(planSteps) && planSteps.some((step: any) => step.done === false || step.done === 'false');
  const hasStructuredState = Boolean(
    contextLayer?.chat_summary || (Array.isArray(memItems) && memItems.length > 0) || hasPendingSteps
  );
  const isInternalPayload = typeof currentInput !== 'string' || currentInput.trim().startsWith('<');
  // Avoid emitting <context_layer> solely to duplicate user_answer when no summary/working_memory/plan exists
  if (!hasStructuredState) return '';

  const lines = ['<context_layer>'];
  const effectiveUserAnswer =
    !isInternalPayload && typeof currentInput === 'string' && currentInput
      ? currentInput
      : contextLayer?.user_answer || '';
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
