// src/core/seeds/character-seeds.ts
// Baseline seed templates and sentiment/noise evaluation constants for Character & Persona modules

/**
 * Default romance/roleplay soft-landing templates when safety triggers occur.
 */
export const DEFAULT_SOFT_LANDING_TEMPLATES: Record<string, string> = {
  elena:
    `*At the sudden shift in atmosphere, her heart pounds furiously as warmth rushes to her face. ` +
    `Her usual playfulness and clumsiness vanish completely as she cups her flushed cheeks and tightly grips the hem of your coat.*\n\n` +
    `"Senior... you dummy... if you look at me with such serious eyes all of a sudden... my heart feels like it's going to burst..."\n\n` +
    `*Outside the cave, the heavy rain gradually softens into a gentle patter, while the orange glow of the crackling campfire wraps warmly around the small space shared by just the two of you. ` +
    `Only shared warmth and quickened breaths fill the quiet cave as the night deepens...*`,

  generic:
    `*A sudden flush rises to their cheeks, warming all the way to the tips of their ears. ` +
    `Lowering their gaze shyly for a moment, they still step closer to gently share their warmth.*\n\n` +
    `"...If you stare at me like that... it's way too embarrassing..."\n\n` +
    `*A quiet stillness settles over the space between the two of you, and in the gentle crackling warmth, only each other's soft breaths fill the night air...*`,
};

/**
 * Fleeting tokens that indicate trivial conversational chatter when appearing exclusively.
 */
export const CHARACTER_FLEETING_TOKENS = new Set([
  'hello', 'hi', 'hey', 'greetings',
  'bye', 'goodbye', 'seeya', 'gn', 'goodnight',
  'ok', 'okay', 'sure', 'yes', 'no', 'yep', 'nope', 'yeah', 'nah', 'gotcha', 'understood', 'alright',
  'good', 'morning', 'night', 'thanks', 'thx',
]);

export const CHARACTER_CONCERN_PATTERNS =
  /\b(hard|tough|tired|exhausted|hurt|pain|sad|depressed|worried|worry|anxious|stressed|stress|lonely|upset|crying|cried|rough|overwhelmed|struggling|burnout|frustrated)\b/i;

export const CHARACTER_NEGATION_PATTERNS =
  /\b(not\s+(hard|tough|tired|exhausted|hurt|sad|worried|stressed|upset|lonely|anxious)|no\s+(worry|worries|problem|stress)|don'?t\s+worry|i'?m\s+(fine|okay|ok|good|alright)|never\s+better|feeling\s+(fine|good|great|better))\b/i;

export const CHARACTER_AFFECTION_PATTERNS =
  /\b(love|cherish|adore|hug|hold\s+hands?|holding\s+hands?|campfire|heart\s*(racing|pounding|flutter)|miss\s+you|warmth|by\s+(my|your)\s+side|close\s+to\s+you|embrace|cuddle)\b/i;

export const CHARACTER_PRAISE_PATTERNS =
  /\b(thank(s|\s+you)?|grateful|appreciate|awesome|amazing|wonderful|cute|best|great|happy|funny|hilarious|proud|kind|sweet|helpful)\b/i;

export const CHARACTER_CURIOSITY_PATTERNS =
  /\b(magic|research|curious|wonder|how|why|think|idea|learn|principle|secret|history|book|theory|study)\b/i;
