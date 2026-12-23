// src/models/task-classifier.ts
// Transparent, criteria-driven classification and model routing for specialized tasks

import logger from '../infra/log/index.js';
import FlagParser from '../core/utils/flag-parser.js';
import intentDict from '../core/intent/intent-dictionary.js';
import { SPECIALIZED_ALIAS_MAP } from './presets.js';

export type SpecializedRoutingSource = 'explicit-tag' | 'attachment' | 'intent-dict' | 'heuristic';

export interface SpecializedTaskCriterion {
  slot: 'image' | 'coding' | 'reasoning' | 'fast' | 'blender';
  label: string;
  tags: string[];
  autoRuleSummary: string;
  regex: RegExp;
}

export const SPECIALIZED_TASK_CRITERIA: SpecializedTaskCriterion[] = [
  {
    slot: 'image',
    label: 'Vision/Image',
    tags: ['[image]', '[vision]'],
    autoRuleSummary: 'Auto on image attachments, [image]/[vision] tags, or visual analysis cues',
    regex: /(이미지|스크린샷|화면\s*캡처|사진|그림|\bimage\b|\bscreenshot\b|\bvisual\b|\bvision\b|\bdiagram\b)/i,
  },
  {
    slot: 'blender',
    label: '3D/Blender',
    tags: ['[blender]', '[3d]'],
    autoRuleSummary: 'Auto on [blender]/[3d] tags or 3D mesh/Blender cues',
    regex: /(blender|3d\s*에셋|\bmesh\b|\bobj\b|\bfbx\b|블렌더|3d\s*메시|3d\s*모델링)/i,
  },
  {
    slot: 'reasoning',
    label: 'Reasoning/Math',
    tags: ['[reasoning]', '[math]'],
    autoRuleSummary: 'Auto on [reasoning]/[math] tags or deep proof/theorem cues',
    regex: /(심층\s*추론|수학\s*문제|알고리즘\s*증명|\bproof\b|\bdeep reasoning\b|\btheorem\b)/i,
  },
  {
    slot: 'coding',
    label: 'Coding/Arch',
    tags: ['[coding]', '[code]'],
    autoRuleSummary: 'Auto on [coding]/[code] tags or refactoring/architecture/implementation cues',
    regex: /(리팩토링|아키텍처\s*설계|코드\s*리뷰|코드\s*구현|\brefactor(?:ing)?\b|\barchitecture\b|\bcode\s*review\b|\bimplement\s+(?:a|the|new)?\s*(?:feature|module|service|api|algorithm)\b)/i,
  },
  {
    slot: 'fast',
    label: 'Fast/Summary',
    tags: ['[fast]'],
    autoRuleSummary: 'Used for background compaction/extraction, [fast] tag, or quick summarize/TL;DR cues',
    regex: /(간단히?\s*요약|한\s*줄\s*요약|빠르게\s*요약|\bsummarize\b|\btl;?dr\b)/i,
  },
];

export interface SpecializedTaskMatch {
  task: string;
  modelId: string;
  cleanInput: string;
  explicit: boolean;
  source: SpecializedRoutingSource;
  reason: string;
}

export interface DetectSpecializedTaskOptions {
  allowAuto?: boolean;
  hasImages?: boolean;
}

/**
 * Identify specialized model tasks via explicit tags/flags, image attachments, IntentDictionary, and documented cues.
 */
export function detectSpecializedTask(
  input: string,
  resolveModel: (task: string) => string,
  options: DetectSpecializedTaskOptions = {}
): SpecializedTaskMatch | null {
  if (!input || typeof input !== 'string') {
    if (options.hasImages) {
      return {
        task: 'image',
        modelId: resolveModel('image'),
        cleanInput: '',
        explicit: false,
        source: 'attachment',
        reason: 'Multimodal image attachment detected',
      };
    }
    return null;
  }

  const text = input.trim();

  // 1. Explicit directive tags and flags (always honored even when allowAuto is false)
  const parsed = FlagParser.parse(text, { promptMode: !text.startsWith('/') });
  if (parsed.flags.task) {
    const rawTask = String(parsed.flags.task).toLowerCase();
    const task = SPECIALIZED_ALIAS_MAP[rawTask] || rawTask;
    return {
      task,
      modelId: resolveModel(task),
      cleanInput: parsed.cleanInput,
      explicit: true,
      source: 'explicit-tag',
      reason: `Explicit [${rawTask}] directive`,
    };
  }

  const tagMatch = text.match(/^\[(image|vision|coding|code|reasoning|math|fast|blender|3d)\]\s*/i);
  if (tagMatch) {
    const rawTask = tagMatch[1].toLowerCase();
    const task = SPECIALIZED_ALIAS_MAP[rawTask] || rawTask;
    const cleanInput = text.replace(tagMatch[0], '').trim();
    return {
      task,
      modelId: resolveModel(task),
      cleanInput,
      explicit: true,
      source: 'explicit-tag',
      reason: `Explicit [${rawTask}] prefix tag`,
    };
  }

  // 2. Multimodal image attachments always route to vision slot
  if (options.hasImages) {
    return {
      task: 'image',
      modelId: resolveModel('image'),
      cleanInput: text,
      explicit: false,
      source: 'attachment',
      reason: 'Multimodal image attachment detected',
    };
  }

  if (options.allowAuto === false) {
    return null;
  }

  // 3. 0ms fast dictionary lookup via IntentDictionary
  try {
    const dictMatch = intentDict.lookup('specialized_model', text);
    if (dictMatch && dictMatch.matched && dictMatch.targetKey) {
      const slot = SPECIALIZED_ALIAS_MAP[dictMatch.targetKey.toLowerCase()] || dictMatch.targetKey.toLowerCase();
      return {
        task: slot,
        modelId: resolveModel(slot),
        cleanInput: text,
        explicit: false,
        source: 'intent-dict',
        reason: `IntentDictionary match for '${slot}'`,
      };
    }
  } catch (err: any) {
    logger.debug(`[ModelTaskClassifier] IntentDictionary lookup skipped: ${err?.message || err}`);
  }

  // 4. Transparent criteria-based heuristic lookup across all 5 slots
  for (const criterion of SPECIALIZED_TASK_CRITERIA) {
    const hit = text.match(criterion.regex);
    if (hit) {
      return {
        task: criterion.slot,
        modelId: resolveModel(criterion.slot),
        cleanInput: text,
        explicit: false,
        source: 'heuristic',
        reason: `Matched ${criterion.label} cue '${hit[0]}'`,
      };
    }
  }

  return null;
}

/**
 * Run synchronous classification followed by asynchronous semantic matcher evaluation.
 */
export async function detectSpecializedTaskAsync(
  userInput: string,
  resolveModel: (task: string) => string,
  options: DetectSpecializedTaskOptions = {}
): Promise<SpecializedTaskMatch | null> {
  const fast = detectSpecializedTask(userInput, resolveModel, options);
  if (fast) return fast;
  if (options.allowAuto === false) return null;

  try {
    const { default: semanticMatcher } = await import('../core/intent/semantic-matcher.js');
    const task = await semanticMatcher.matchSpecializedModelAsync(userInput);
    if (task) {
      const slot = SPECIALIZED_ALIAS_MAP[task.toLowerCase()] || task.toLowerCase();
      return {
        task: slot,
        modelId: resolveModel(slot),
        cleanInput: (userInput || '').trim(),
        explicit: false,
        source: 'intent-dict',
        reason: `Semantic matcher match for '${slot}'`,
      };
    }
  } catch (err: any) {
    logger.debug(`[ModelTaskClassifier] Semantic matcher lookup skipped: ${err?.message || err}`);
  }

  return null;
}
