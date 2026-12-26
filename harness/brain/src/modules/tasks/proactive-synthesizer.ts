// src/modules/tasks/proactive-synthesizer.ts
// Persona-Driven Proactive Check-in Synthesizer & Interruption Backoff Gate (Phase A)

import type { AgentProfile } from 'types';
import config from '../../infra/config/index.js';
import { isTestEnvironment } from '../../infra/paths.js';
import { runWithAbortTimeout } from '../../infra/async-utils.js';

export type CompanionImpulseType = 'due_commitment' | 'emotional_care' | 'absence_checkin';

export interface SynthesizeImpulseInput {
  profile: AgentProfile;
  type: CompanionImpulseType;
  commitmentContent?: string;
  recentMemories?: string[];
  elapsedHours?: number;
  language?: string;
}

export interface SynthesizeImpulseOptions {
  enableLlm?: boolean;
  timeoutMs?: number;
  generateFn?: (prompt: string, system: string) => Promise<string>;
}

export function evaluateInterruptionGate(meta: {
  unansweredCount?: number;
  maxUnansweredPings?: number;
}): { allowed: boolean; reason?: string } {
  const maxUnanswered = Math.max(1, meta.maxUnansweredPings ?? 2);
  const count = Math.max(0, Number(meta.unansweredCount || 0));
  if (count >= maxUnanswered) {
    return { allowed: false, reason: 'unanswered_backoff' };
  }
  return { allowed: true };
}

function preferEnglish(profile: AgentProfile, language?: string): boolean {
  const explicit = (language || '').toLowerCase();
  if (explicit.startsWith('en')) return true;
  if (explicit.startsWith('ko')) return false;
  const sample = `${profile?.name || ''} ${profile?.instruction || ''} ${profile?.character?.greeting || ''}`;
  if (/[\uAC00-\uD7A3]/.test(sample)) {
    return false;
  }
  const systemLocale = String(config.get('system.locale') || '').toLowerCase();
  if (systemLocale.startsWith('en')) return true;
  if (systemLocale.startsWith('ko')) return false;
  return false;
}

export function buildFallbackImpulseMessage(input: SynthesizeImpulseInput): string {
  const displayName = input.profile?.name || input.profile?.profileId || 'Brain';
  const useEn = preferEnglish(input.profile, input.language);

  if (input.type === 'due_commitment') {
    const item = (input.commitmentContent || '').trim();
    if (useEn) {
      return `[${displayName}] Hey, I remembered "${item}" — how did it go?`;
    }
    return `[${displayName}] "${item}" 일정이 지났는데 어떻게 됐나요? 궁금해서 들렀어요.`;
  }

  if (input.type === 'emotional_care') {
    if (useEn) {
      return `[${displayName}] You seemed quite tired earlier, so I wanted to check in. How are you feeling now?`;
    }
    return `[${displayName}] 지난번에 많이 피곤해 보이셔서 걱정됐어요. 요즘은 좀 괜찮으신가요?`;
  }

  if (useEn) {
    return `[${displayName}] It's been a little while since we last talked — hope your day is going smoothly.`;
  }
  return `[${displayName}] 며칠째 소식이 없어서 안부 인사 남겨요. 오늘 하루도 무탈하시길 바랄게요.`;
}

function sanitizeSynthesizedMessage(raw: string): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
}

export async function synthesizeImpulseMessageAsync(
  input: SynthesizeImpulseInput,
  opts: SynthesizeImpulseOptions = {}
): Promise<{ message: string; synthesizedByLlm: boolean }> {
  const fallback = buildFallbackImpulseMessage(input);
  if (opts.enableLlm === false || (!opts.generateFn && isTestEnvironment())) {
    return { message: fallback, synthesizedByLlm: false };
  }

  const prof = input.profile;
  const displayName = prof?.name || prof?.profileId || 'Companion';
  const langHint = preferEnglish(prof, input.language) ? 'English' : 'Korean';
  const tone = prof?.traits?.tone || 'warm, natural';
  const memContext =
    Array.isArray(input.recentMemories) && input.recentMemories.length > 0
      ? input.recentMemories.slice(0, 2).join(' | ')
      : '(none)';

  let triggerDesc = 'Gentle absence check-in after several days without talking.';
  if (input.type === 'due_commitment') {
    triggerDesc = `Follow up warmly on past commitment: "${input.commitmentContent || ''}".`;
  } else if (input.type === 'emotional_care') {
    triggerDesc = 'User seemed stressed or exhausted earlier; check how they are holding up.';
  }

  const systemPrompt =
    `You are "${displayName}". Write ONE short, natural proactive check-in message (1-2 sentences, max 160 chars) ` +
    `strictly in ${langHint} matching this persona tone (${tone}). Do not output XML, labels, or explanations.`;

  const userPrompt =
    `Persona Summary: ${(prof?.instruction || prof?.description || displayName).slice(0, 260)}\n` +
    `Trigger: ${triggerDesc}\n` +
    `Recent Shared Memories: ${memContext}\n\n` +
    `Message:`;

  try {
    let rawOut: any = null;
    if (opts.generateFn) {
      rawOut = await opts.generateFn(userPrompt, systemPrompt);
    } else {
      const { default: modelManager } = await import('../../models/index.js');
      if (!modelManager || typeof modelManager.generate !== 'function') {
        return { message: fallback, synthesizedByLlm: false };
      }
      const fastModel = modelManager.getSpecializedModel
        ? modelManager.getSpecializedModel('fast')
        : undefined;
      const res = await runWithAbortTimeout(
        (signal) =>
          modelManager.generate(userPrompt, {
            modelOverride: fastModel,
            system: systemPrompt,
            sessionId: 'proactive-synthesizer',
            signal,
          }),
        opts.timeoutMs ?? 5000,
        'Proactive voice synthesis timed out'
      );
      rawOut = (res as any)?.text || res;
    }

    const clean = sanitizeSynthesizedMessage(
      typeof rawOut === 'string' ? rawOut : JSON.stringify(rawOut || '')
    );
    if (!clean || clean.length < 4) {
      return { message: fallback, synthesizedByLlm: false };
    }
    const prefixed = clean.startsWith(`[${displayName}]`) ? clean : `[${displayName}] ${clean}`;
    return { message: prefixed.slice(0, 300), synthesizedByLlm: true };
  } catch {
    return { message: fallback, synthesizedByLlm: false };
  }
}

export default {
  evaluateInterruptionGate,
  buildFallbackImpulseMessage,
  synthesizeImpulseMessageAsync,
};
