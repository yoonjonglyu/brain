// src/modules/character/character-forge.ts
// AI-Assisted Character Profile Generator & Character Card v2 (SillyTavern/RisuAI) Importer

import modelManager from '../../models/index.js';
import logger from '../../infra/log/index.js';
import { runWithAbortTimeout } from '../../infra/async-utils.js';
import type { CreateProfileInput } from '../../core/skills/orchestrator.js';
export {
  extractCharaJsonFromPng,
  embedCharaJsonIntoPng,
  createMinimalPngBuffer,
  saveProfileAvatar,
  getProfileAvatarPath,
  deleteProfileAvatar,
} from './card-png.js';

export interface CharacterForgeDraft extends CreateProfileInput {
  profileId: string;
  name: string;
  description: string;
  instruction: string;
  context: string;
  scenario: string;
  greeting: string;
  examples: string[];
  constraints: string[];
  tone: string;
  language: string;
  temperature: number;
  historyLimit: number;
  category: 'persona';
  isConversational: true;
  baseProfileId: 'persona';
}

export function slugifyCharacterId(raw: string): string {
  const ascii = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const core = ascii || `persona-${Date.now().toString(36).slice(-5)}`;
  return core.startsWith('character-') ? core : `character-${core}`;
}

function parseDialogueExamples(raw: any): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 6);
  }
  const text = String(raw || '').trim();
  if (!text) return [];
  // Support SillyTavern <START> blocks or double-newline separated examples
  const blocks = text.includes('<START>')
    ? text.split(/<START>/i)
    : text.split(/\n\s*\n/);
  return blocks
    .map((b) =>
      b
        .replace(/\{\{user\}\}/gi, 'User')
        .replace(/\{\{char\}\}/gi, 'Character')
        .trim()
    )
    .filter(Boolean)
    .slice(0, 6);
}

/**
 * Normalizes either a Brain native profile JSON or a SillyTavern/RisuAI Character Card v2 JSON
 * into a CreateProfileInput ready for ProfileOrchestrator.saveProfile().
 */
export function normalizeImportedCharacterCard(
  raw: Record<string, any>,
  overrideProfileId?: string
): CreateProfileInput {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid JSON object for character card import.');
  }

  // Detect Character Card v2 (spec: 'chara_card_v2', payload under raw.data)
  const card = (raw.data && typeof raw.data === 'object' && (raw.spec === 'chara_card_v2' || raw.data.first_mes || raw.data.personality))
    ? raw.data
    : raw;

  const isBrainNative = Boolean(raw.profileId && raw.instruction && !raw.spec);
  if (isBrainNative) {
    const id = String(overrideProfileId || raw.profileId).trim().toLowerCase();
    return {
      profileId: id,
      name: String(raw.name || id).trim(),
      description: String(raw.description || '').trim(),
      instruction: String(raw.instruction || '').trim(),
      context: String(raw.context || '').trim(),
      category: raw.category === 'persona' || raw.isConversational ? 'persona' : 'work',
      isConversational: Boolean(raw.isConversational || raw.category === 'persona'),
      baseProfileId: raw.category === 'persona' || raw.isConversational ? 'persona' : 'developer',
      tools: Array.isArray(raw.tools) ? raw.tools : undefined,
      guards: Array.isArray(raw.guards) ? raw.guards : undefined,
      constraints: Array.isArray(raw.constraints) ? raw.constraints : undefined,
      greeting: raw.character?.greeting,
      scenario: raw.character?.scenario,
      examples: Array.isArray(raw.character?.examples) ? raw.character.examples : undefined,
      softLanding: raw.character?.softLanding,
      avatar: raw.character?.avatar || (typeof raw.avatar === 'string' ? raw.avatar : undefined),
      tone: raw.traits?.tone,
      language: raw.traits?.language,
      thinkingStyle: raw.traits?.thinkingStyle,
      temperature: raw.runtime?.temperature,
      maxIterations: raw.runtime?.maxIterations,
      historyLimit: raw.historyLimit,
    };
  }

  const name = String(card.name || 'Character').trim();
  const profileId = overrideProfileId
    ? String(overrideProfileId).trim().toLowerCase()
    : slugifyCharacterId(name);

  const replacePlaceholders = (s: string) =>
    s.replace(/\{\{char\}\}/gi, name).replace(/\{\{user\}\}/gi, 'User');

  const desc = replacePlaceholders(String(card.description || '').trim());
  const personality = replacePlaceholders(String(card.personality || '').trim());
  const scenario = replacePlaceholders(String(card.scenario || '').trim());
  const greeting = replacePlaceholders(String(card.first_mes || card.greeting || '').trim());
  const examples = parseDialogueExamples(card.mes_example || card.examples).map((ex) =>
    ex.replace(/\bCharacter:/g, `${name}:`)
  );
  const sysPrompt = replacePlaceholders(String(card.system_prompt || '').trim());
  const tags = Array.isArray(card.tags) ? card.tags.map(String).filter(Boolean) : [];

  const instructionParts = [
    `You are '${name}'.`,
    desc,
    personality ? `Personality: ${personality}` : '',
  ].filter(Boolean);

  const constraints = [
    'Never break character or reveal that you are an AI language model.',
    'Express actions, facial expressions, and scene atmosphere inside asterisks (*action*).',
    ...(sysPrompt ? [sysPrompt] : []),
  ];

  return {
    profileId,
    name,
    description: desc.slice(0, 180) || `${name} persona`,
    instruction: instructionParts.join('\n').trim(),
    context: scenario || (tags.length > 0 ? `Themes: ${tags.join(', ')}` : ''),
    scenario,
    greeting: greeting || `*Looking toward you with a warm smile*\nHello! I'm ${name}.`,
    examples,
    constraints,
    tone: personality.slice(0, 80) || tags.slice(0, 4).join(', ') || 'expressive, immersive',
    language: /[가-힣]/.test(`${name} ${desc} ${greeting}`) ? 'ko' : 'en',
    category: 'persona',
    isConversational: true,
    baseProfileId: 'persona',
    temperature: 0.85,
    historyLimit: 10,
  };
}

/**
 * Generates a rich, ready-to-play character profile draft from a 1-line user concept using the active LLM.
 */
export async function generateCharacterDraftAsync(
  concept: string,
  options: { language?: string; modelId?: string } = {}
): Promise<CharacterForgeDraft> {
  const cleanConcept = String(concept || '').trim();
  if (!cleanConcept) {
    throw new Error('Please provide a character concept description.');
  }
  const hasKorean = /[가-힣]/.test(cleanConcept);
  const lang = options.language || (hasKorean ? 'ko' : 'en');

  const systemPrompt = [
    'You are an expert interactive fiction & character designer.',
    'Expand the user concept into a rich, vivid, non-cliche character chat profile JSON.',
    'Return ONLY valid JSON (no markdown fences, no commentary) with these exact keys:',
    '{',
    '  "profileId": "character-<lowercase-ascii-slug>",',
    '  "name": "Character display name",',
    '  "description": "1-2 sentence summary",',
    '  "instruction": "Detailed roleplay instruction: identity, personality, speech style, how to address the user",',
    '  "context": "World / setting background",',
    '  "scenario": "Opening scene where the character meets the user",',
    '  "greeting": "Immersive first message with *action cues* and dialogue",',
    '  "examples": ["User: ...\\nName: *action* ...", "User: ...\\nName: *action* ..."],',
    '  "constraints": ["3-4 concise roleplay immersion rules"],',
    '  "tone": "3-4 comma-separated tone adjectives",',
    '  "temperature": 0.85',
    '}',
    `Write all narrative fields (name, description, instruction, context, scenario, greeting, examples, constraints) in ${lang === 'ko' ? 'natural Korean' : 'natural English'}.`,
    'Ensure profileId is strictly lowercase ASCII alphanumeric/hyphens prefixed with "character-".',
  ].join('\n');

  try {
    if (modelManager && typeof (modelManager as any).generate === 'function') {
      const res = await runWithAbortTimeout(
        (signal) =>
          modelManager.generate(`Character Concept:\n${cleanConcept}`, {
            system: systemPrompt,
            modelOverride: options.modelId,
            sessionId: 'character-forge',
            signal,
          }),
        25000,
        'Character forge timeout'
      );
      const rawText = String((res as any)?.text || (typeof res === 'string' ? res : '')).trim();
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        const name = String(parsed.name || 'Character').trim();
        const profileId = slugifyCharacterId(parsed.profileId || name);
        return {
          profileId,
          name,
          description: String(parsed.description || cleanConcept).trim(),
          instruction: String(parsed.instruction || cleanConcept).trim(),
          context: String(parsed.context || '').trim(),
          scenario: String(parsed.scenario || parsed.context || '').trim(),
          greeting: String(parsed.greeting || '').trim(),
          examples: parseDialogueExamples(parsed.examples),
          constraints: Array.isArray(parsed.constraints)
            ? parsed.constraints.map((c: any) => String(c || '').trim()).filter(Boolean)
            : [],
          tone: String(parsed.tone || 'expressive, immersive').trim(),
          language: lang,
          temperature: typeof parsed.temperature === 'number' ? Math.min(1.2, Math.max(0.2, parsed.temperature)) : 0.85,
          historyLimit: 10,
          category: 'persona',
          isConversational: true,
          baseProfileId: 'persona',
        };
      }
    }
  } catch (err: any) {
    logger.warn(`[CharacterForge] LLM generation fallback used: ${err?.message || err}`);
  }

  // Deterministic fallback when offline or LLM unavailable
  const fallbackName = cleanConcept.split(/[,\n|]/)[0].trim().slice(0, 24) || 'Persona';
  const profileId = slugifyCharacterId(fallbackName);
  return {
    profileId,
    name: fallbackName,
    description: cleanConcept.slice(0, 160),
    instruction:
      lang === 'ko'
        ? `당신은 '${fallbackName}'입니다. 컨셉: ${cleanConcept}. 자연스럽고 입체적인 감정과 말투로 사용자와 대화하세요.`
        : `You are '${fallbackName}'. Concept: ${cleanConcept}. Stay deeply in character with expressive emotions and natural dialogue.`,
    context: cleanConcept,
    scenario: cleanConcept,
    greeting:
      lang === 'ko'
        ? `*조용히 시선을 들어 당신을 바라보며*\n안녕하세요. ${fallbackName}이에요. 오늘 어떤 이야기를 나눠볼까요?`
        : `*Looking up with an expressive glance*\nHey there. I'm ${fallbackName}. What brings you here today?`,
    examples: [],
    constraints:
      lang === 'ko'
        ? [
            'AI나 언어 모델임을 절대 드러내지 않고 캐릭터로 몰입해 대화한다.',
            '행동·표정·분위기 묘사는 별표(*행동 묘사*)로 감싸 표현한다.',
            '매 턴 같은 말버릇이나 패턴을 기계적으로 반복하지 않는다.',
          ]
        : [
            'Never break character or reveal that you are an AI language model.',
            'Enclose actions, facial expressions, and scene atmosphere in asterisks (*action*).',
            'Avoid mechanically repeating stock phrases or reactions every turn.',
          ],
    tone: 'expressive, natural, immersive',
    language: lang,
    temperature: 0.85,
    historyLimit: 10,
    category: 'persona',
    isConversational: true,
    baseProfileId: 'persona',
  };
}
