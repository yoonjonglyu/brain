// src/modules/character/active-evaluator.ts
// Active Memory Cognitive Distillation Engine (Meta-Muse inspired)
// Distills fleeting chatter from lasting relationship milestones and infers emotional mood transitions.

import type { TurnEvaluationContext, TurnEvaluationResult, CharacterMood } from './types.js';

// Fleeting tokens that, when appearing exclusively, indicate trivial conversational chatter
const FLEETING_TOKENS = new Set([
  '안녕', '안녕하세요', '반가워', '반가워요', '하이', 'ㅎㅇ', 'hello', 'hi', 'hey',
  '잘자', '잘자요', '굿나잇', '좋은꿈', 'bye', 'goodbye', 'seeya',
  '응', '어', '그래', 'ㅇㅇ', 'ㅇㅋ', '알겠어', '알았어', '네', '예', '아니',
  'ok', 'okay', 'sure', 'yes', 'no', 'yep', 'nope', 'good', 'morning', 'night'
]);

// Sentiment & Emotional Cue Matchers
const CONCERN_PATTERNS = /(힘들|지쳐|아파|슬퍼|피곤|우울|걱정|고민|눈물|속상|괴로|울었|스트레스|외로|불안|답답)/i;
const NEGATION_PATTERNS = /(안\s*(힘들|지쳐|아파|슬퍼|피곤|우울|걱정|속상|괴로|외로|불안|울었)|(힘들|지쳐|아파|슬퍼|피곤|우울|걱정|속상|괴로|외로|불안|울)지\s*(않|안|못)|별로\s*안|전혀\s*안|걱정\s*(마|마라|마요|하지\s*마)|괜찮|문제\s*없)/i;
const INTIMATE_AFFECTION_PATTERNS = /(사랑|애틋|좋아해|안아|손잡|모닥불|설레|보고\s*싶|두근|품에|따뜻해|곁에)/i;
const GRATITUDE_PRAISE_PATTERNS = /(고마워|감사|칭찬|멋져|귀여워|최고|좋아|행복|웃겨|재밌|덕분|대단|든든|착하)/i;
const INTELLECTUAL_CURIOSITY_PATTERNS = /(마법|연구|궁금|어떻게|왜|생각해|아이디어|배우|원리|비결|역사|책)/i;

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
      memoryCandidate = `사용자의 지친 일상과 고민을 나누고 위로함: "${this.sanitizeMemorySnippet(prompt)}"`;
    } else if (INTIMATE_AFFECTION_PATTERNS.test(prompt)) {
      mood = 'touched';
      affinityDelta = 3;
      memoryCandidate = `서로의 온기와 감정을 확인하며 깊어진 유대: "${this.sanitizeMemorySnippet(prompt)}"`;
    } else if (GRATITUDE_PRAISE_PATTERNS.test(prompt)) {
      mood = 'playful';
      affinityDelta = 2;
      memoryCandidate = `사용자의 따뜻한 칭찬과 감사를 함께 나눔: "${this.sanitizeMemorySnippet(prompt)}"`;
    } else if (INTELLECTUAL_CURIOSITY_PATTERNS.test(prompt)) {
      mood = 'thoughtful';
      affinityDelta = 1;
      memoryCandidate = `함께 호기심을 갖고 나눈 대화: "${this.sanitizeMemorySnippet(prompt)}"`;
    } else {
      // General conversational / reassuring turn
      mood = 'pleasant';
      affinityDelta = 1;
      if (!isFleeting && prompt.length >= 8) {
        memoryCandidate = hasNegation
          ? `서로를 안심시키며 나눈 따뜻한 대화: "${this.sanitizeMemorySnippet(prompt)}"`
          : `나눈 일상 이야기: "${this.sanitizeMemorySnippet(prompt)}"`;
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
