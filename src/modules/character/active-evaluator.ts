// src/modules/character/active-evaluator.ts
// Active Memory Cognitive Distillation Engine (Meta-Muse inspired)
// Distills fleeting chatter from lasting relationship milestones and infers emotional mood transitions.

import type { TurnEvaluationContext, TurnEvaluationResult, CharacterMood } from './types.js';

// Fleeting tokens that, when appearing exclusively, indicate trivial conversational chatter
const FLEETING_TOKENS = new Set([
  'hello', 'hi', 'hey', 'greetings',
  'bye', 'goodbye', 'seeya', 'gn', 'goodnight',
  'ok', 'okay', 'sure', 'yes', 'no', 'yep', 'nope', 'yeah', 'nah', 'gotcha', 'understood', 'alright',
  'good', 'morning', 'night', 'thanks', 'thx'
]);

// Sentiment & Emotional Cue Matchers
const CONCERN_PATTERNS = /\b(hard|tough|tired|exhausted|hurt|pain|sad|depressed|worried|worry|anxious|stressed|stress|lonely|upset|crying|cried|rough|overwhelmed|struggling|burnout|frustrated)\b/i;
const NEGATION_PATTERNS = /\b(not\s+(hard|tough|tired|exhausted|hurt|sad|worried|stressed|upset|lonely|anxious)|no\s+(worry|worries|problem|stress)|don'?t\s+worry|i'?m\s+(fine|okay|ok|good|alright)|never\s+better|feeling\s+(fine|good|great|better))\b/i;
const INTIMATE_AFFECTION_PATTERNS = /\b(love|cherish|adore|hug|hold\s+hands?|holding\s+hands?|campfire|heart\s*(racing|pounding|flutter)|miss\s+you|warmth|by\s+(my|your)\s+side|close\s+to\s+you|embrace|cuddle)\b/i;
const GRATITUDE_PRAISE_PATTERNS = /\b(thank(s|\s+you)?|grateful|appreciate|awesome|amazing|wonderful|cute|best|great|happy|funny|hilarious|proud|kind|sweet|helpful)\b/i;
const INTELLECTUAL_CURIOSITY_PATTERNS = /\b(magic|research|curious|wonder|how|why|think|idea|learn|principle|secret|history|book|theory|study)\b/i;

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
      // General conversational / reassuring turn
      mood = 'pleasant';
      affinityDelta = 1;
      if (!isFleeting && prompt.length >= 8) {
        memoryCandidate = hasNegation
          ? `Shared a warm, reassuring conversation: "${this.sanitizeMemorySnippet(prompt)}"`
          : `Shared daily conversation: "${this.sanitizeMemorySnippet(prompt)}"`;
      }
    }

    return {
      affinityDelta,
      mood,
      memoryToAdd: isFleeting ? undefined : memoryCandidate,
      reason: isFleeting ? 'Fleeting turn (filtered)' : `Active milestone: ${mood}`,
    };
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
