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
  '안녕', '안녕하세요', '하이', '헬로', '반가워', '반가워요',
  '응', '어', '네', '예', 'ㅇㅇ', 'ㄴㄴ', 'ㅋㅋ', 'ㅋㅋㅋ', 'ㅎㅎ', 'ㅎㅎㅎ',
  '오키', '알겠어', '알겠어요', '그래', '좋아', '고마워', '고마워요', '잘자', '잘자요', '바이', '바이바이',
]);

export const CHARACTER_CONCERN_PATTERNS =
  /\b(hard|tough|tired|exhausted|hurt|pain|sad|depressed|worried|worry|anxious|stressed|stress|lonely|upset|crying|cried|rough|overwhelmed|struggling|burnout|frustrated)\b|(힘들|피곤|지쳤|지친|우울|슬퍼|슬프|아파|아프|스트레스|걱정|불안|외로|속상|울었|번아웃|야근)/i;

export const CHARACTER_NEGATION_PATTERNS =
  /\b(not\s+(hard|tough|tired|exhausted|hurt|sad|worried|stressed|upset|lonely|anxious)|no\s+(worry|worries|problem|stress)|don'?t\s+worry|i'?m\s+(fine|okay|ok|good|alright)|never\s+better|feeling\s+(fine|good|great|better))\b|(안\s*(힘들|피곤|아파|우울|슬퍼)|괜찮아|걱정\s*마|문제\s*없어)/i;

export const CHARACTER_AFFECTION_PATTERNS =
  /\b(love|cherish|adore|hug|hold\s+hands?|holding\s+hands?|campfire|heart\s*(racing|pounding|flutter)|miss\s+you|warmth|by\s+(my|your)\s+side|close\s+to\s+you|embrace|cuddle)\b|(사랑해|좋아해|보고\s*싶|안아|손\s*잡|두근|설레|소중|곁에\s*있|따뜻해)/i;

export const CHARACTER_PRAISE_PATTERNS =
  /\b(thank(s|\s+you)?|grateful|appreciate|awesome|amazing|wonderful|cute|best|great|happy|funny|hilarious|proud|kind|sweet|helpful)\b|(고마워|감사|최고|귀여|멋져|대단|행복해|다정해|기특해)/i;

export const CHARACTER_CURIOSITY_PATTERNS =
  /\b(magic|research|curious|wonder|how|why|think|idea|learn|principle|secret|history|book|theory|study)\b|(마법|연구|궁금|원리|비밀|역사|이론|공부|어떻게|왜\s*그럴)/i;
