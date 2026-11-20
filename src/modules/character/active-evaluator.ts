// src/modules/character/active-evaluator.ts
// Active Memory Cognitive Distillation Engine (Meta-Muse inspired)
// Distills fleeting chatter from lasting relationship milestones and infers emotional mood transitions.

import type { TurnEvaluationContext, TurnEvaluationResult, CharacterMood } from './types.js';
import {
  CHARACTER_FLEETING_TOKENS as FLEETING_TOKENS,
  CHARACTER_CONCERN_PATTERNS as CONCERN_PATTERNS,
  CHARACTER_NEGATION_PATTERNS as NEGATION_PATTERNS,
  CHARACTER_AFFECTION_PATTERNS as INTIMATE_AFFECTION_PATTERNS,
  CHARACTER_PRAISE_PATTERNS as GRATITUDE_PRAISE_PATTERNS,
  CHARACTER_CURIOSITY_PATTERNS as INTELLECTUAL_CURIOSITY_PATTERNS,
} from '../../core/seeds/index.js';

export class ActiveMemoryEvaluator {
  /**
   * Evaluates a completed conversation turn to distill:
   * 1. Affinity Delta (0 ~ 3)
   * 2. Mood State Transition
   * 3. Lasting Shared Memory (filtered to ignore fleeting noise)
   */
  public evaluateTurn(ctx: TurnEvaluationContext): TurnEvaluationResult {
    const prompt = (ctx.taskPrompt || '').trim();

    // 1. Safety Refusal Soft-Landing Turn (Boundary enforcement: zero reward, no romantic memory milestone)
    if (ctx.isSafetyRefusal) {
      return {
        affinityDelta: 0,
        mood: 'neutral',
        memoryToAdd: undefined,
        reason: 'Safety soft-landing (no reward)',
      };
    }

    // 2. Check if the turn is fleeting noise (simple greeting, slash command, trivial acknowledgement)
    const isSlash = /^\/[a-zA-Z0-9_\-]+/.test(prompt);
    const tokens = prompt
      .replace(/[!?,.~^_\-#`*]/g, '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const isAllFleetingTokens = tokens.length > 0 && tokens.every((t) => FLEETING_TOKENS.has(t));
    const isFleeting = isSlash || isAllFleetingTokens || prompt.length < 4;

    // 3. Emotional Sentiment Inference (with Negation Handling)
    let mood: CharacterMood = 'pleasant';
    let affinityDelta = 1;
    let memoryCandidate: string | undefined;

    const hasNegation = NEGATION_PATTERNS.test(prompt);
    const factsToAdd = isFleeting ? undefined : this.extractUserFacts(prompt);
    const hasExtractedFacts = Boolean(factsToAdd && Object.keys(factsToAdd).length > 0);

    if (CONCERN_PATTERNS.test(prompt) && !hasNegation) {
      mood = 'concerned';
      affinityDelta = 2;
      memoryCandidate = `Shared and comforted the user through fatigue and worries: "${this.sanitizeMemorySnippet(prompt)}"`;
    } else if (INTIMATE_AFFECTION_PATTERNS.test(prompt)) {
      mood = 'touched';
      affinityDelta = 3;
      memoryCandidate = `Deepened bond while sharing warmth and feelings: "${this.sanitizeMemorySnippet(prompt)}"`;
    } else if (GRATITUDE_PRAISE_PATTERNS.test(prompt)) {
      mood = 'playful';
      affinityDelta = 2;
      memoryCandidate = `Shared warm praise and gratitude from the user: "${this.sanitizeMemorySnippet(prompt)}"`;
    } else if (INTELLECTUAL_CURIOSITY_PATTERNS.test(prompt)) {
      mood = 'thoughtful';
      affinityDelta = 1;
      memoryCandidate = `Shared a curious conversation exploring ideas: "${this.sanitizeMemorySnippet(prompt)}"`;
    } else {
      // General conversational / reassuring turn — only distill substantive turns or explicit user facts
      mood = 'pleasant';
      affinityDelta = 1;
      if (!isFleeting && (hasExtractedFacts || prompt.length >= 25)) {
        memoryCandidate = hasNegation
          ? `Shared a warm, reassuring conversation: "${this.sanitizeMemorySnippet(prompt)}"`
          : `Shared daily conversation: "${this.sanitizeMemorySnippet(prompt)}"`;
      }
    }

    return {
      affinityDelta,
      mood,
      memoryToAdd: isFleeting ? undefined : memoryCandidate,
      ...(hasExtractedFacts ? { factsToAdd } : {}),
      reason: isFleeting ? 'Fleeting turn (filtered)' : `Active milestone: ${mood}`,
    };
  }

  /**
   * Deterministically extracts durable personal user facts (name, birthday, likes, dislikes) from natural dialogue.
   */
  public extractUserFacts(prompt: string): Record<string, string> {
    const facts: Record<string, string> = {};
    const clean = prompt.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 4) return facts;

    // 1. Name (Korean & English)
    const koName = clean.match(/(?:내\s*이름은|제\s*이름은|나를|날)\s*([가-힣A-Za-z0-9_]{2,15})(?:이야|야|이에요|예요|라고\s*불러|이라고\s*불러)/);
    const enName = clean.match(/\b(?:my name is|call me)\s+([A-Za-z0-9_\-]{2,20})\b/i);
    if (koName?.[1]) facts.userName = koName[1].trim();
    else if (enName?.[1]) facts.userName = enName[1].trim();

    // 2. Birthday
    const koBday = clean.match(/(?:내|제)\s*생일은?\s*([0-9]{1,2}\s*월\s*[0-9]{1,2}\s*일|[0-9]{1,2}[./-][0-9]{1,2})/);
    const enBday = clean.match(/\bmy birthday is\s+([A-Za-z]+\s+\d{1,2}|\d{1,2}[./-]\d{1,2})\b/i);
    if (koBday?.[1]) facts.birthday = koBday[1].trim();
    else if (enBday?.[1]) facts.birthday = enBday[1].trim();

    // 3. Likes / Favorites
    const koLike = clean.match(/(?:나는|난|저는|전|내가\s*제일)\s+([가-힣A-Za-z0-9\s]{1,24}?)(?:을|를)?\s*(?:제일\s*)?좋아해/);
    const enLike = clean.match(/\b(?:my favorite\s+\w+\s+is|i really like|i love)\s+([A-Za-z0-9\s\-]{2,30}?)(?:[.!?,]|$)/i);
    if (koLike?.[1] && !/너|당신|그거|이거/.test(koLike[1])) facts.likes = koLike[1].trim();
    else if (enLike?.[1] && !/^(you|it|this|that)$/i.test(enLike[1].trim())) facts.likes = enLike[1].trim();

    // 4. Dislikes
    const koDislike = clean.match(/(?:나는|난|저는|전)\s+([가-힣A-Za-z0-9\s]{1,24}?)(?:을|를)?\s*싫어해/);
    const enDislike = clean.match(/\bi\s+(?:hate|dislike)\s+([A-Za-z0-9\s\-]{2,30}?)(?:[.!?,]|$)/i);
    if (koDislike?.[1]) facts.dislikes = koDislike[1].trim();
    else if (enDislike?.[1]) facts.dislikes = enDislike[1].trim();

    return facts;
  }

  /**
   * Sanitizes prompt text to create a compact, clean memory snippet (~50 chars)
   */
  private sanitizeMemorySnippet(text: string): string {
    const clean = text
      .replace(/<[^>]+>/g, '') // remove xml/html tags
      .replace(/[*_#`~]/g, '')  // remove markdown styling
      .replace(/\s+/g, ' ')     // collapse whitespace
      .trim();

    return clean.length > 50 ? `${clean.slice(0, 47)}...` : clean;
  }
}

export const activeMemoryEvaluator = new ActiveMemoryEvaluator();
export default activeMemoryEvaluator;
