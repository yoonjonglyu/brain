// src/models/task-classifier.ts
// Automatic classification and model routing for specialized tasks (vision, 3D, deep reasoning, etc.)

import logger from '../infra/log/index.js';
import FlagParser from '../core/utils/flag-parser.js';
import intentDict from '../core/intent/intent-dictionary.js';

export interface SpecializedTaskMatch {
  task: string;
  modelId: string;
  cleanInput: string;
  explicit: boolean;
}

/**
 * Identify specialized model tasks via explicit user-input flags/tags, IntentDictionary, and context regexes.
 */
export function detectSpecializedTask(
  input: string,
  resolveModel: (task: string) => string
): SpecializedTaskMatch | null {
  if (!input || typeof input !== 'string') return null;
  const text = input.trim();

  // 1. Detect explicit directive tags and flags via general FlagParser
  const parsed = FlagParser.parse(text, { promptMode: !text.startsWith('/') });
  if (parsed.flags.task) {
    const task = String(parsed.flags.task).toLowerCase();
    return {
      task,
      modelId: resolveModel(task),
      cleanInput: parsed.cleanInput,
      explicit: true,
    };
  }

  const tagMatch = text.match(/^\[(image|vision|coding|code|reasoning|math|fast|blender|3d)\]\s*/i);
  if (tagMatch) {
    const task = tagMatch[1].toLowerCase();
    const cleanInput = text.replace(tagMatch[0], '').trim();
    return {
      task,
      modelId: resolveModel(task),
      cleanInput,
      explicit: true,
    };
  }

  // 2. 0ms fast dictionary lookup via IntentDictionary
  try {
    const dictMatch = intentDict.lookup('specialized_model', text);
    if (dictMatch && dictMatch.matched && dictMatch.targetKey) {
      return {
        task: dictMatch.targetKey,
        modelId: resolveModel(dictMatch.targetKey),
        cleanInput: text,
        explicit: false,
      };
    }
  } catch (err: any) {
    logger.debug(`[ModelTaskClassifier] IntentDictionary lookup skipped: ${err?.message || err}`);
  }

  // 3. Fallback routing based on context keyword regexes
  if (/(이미지|스크린샷|화면\s*캡처|사진|그림|\bimage\b|\bscreenshot\b|\bvisual\b|\bvision\b|\bdiagram\b)/i.test(text)) {
    return {
      task: 'image',
      modelId: resolveModel('image'),
      cleanInput: text,
      explicit: false,
    };
  }

  if (/(blender|3d\s*에셋|\bmesh\b|\bobj\b|\bfbx\b|블렌더|3d\s*메시|3d\s*모델링)/i.test(text)) {
    return {
      task: 'blender',
      modelId: resolveModel('blender'),
      cleanInput: text,
      explicit: false,
    };
  }

  if (/(심층\s*추론|수학\s*문제|알고리즘\s*증명|\bproof\b|\bdeep reasoning\b|\btheorem\b)/i.test(text)) {
    return {
      task: 'reasoning',
      modelId: resolveModel('reasoning'),
      cleanInput: text,
      explicit: false,
    };
  }

  return null;
}

/**
 * Run synchronous classification followed by asynchronous semantic matcher evaluation.
 */
export async function detectSpecializedTaskAsync(
  userInput: string,
  resolveModel: (task: string) => string
): Promise<SpecializedTaskMatch | null> {
  const fast = detectSpecializedTask(userInput, resolveModel);
  if (fast) return fast;

  try {
    const { default: semanticMatcher } = await import('../core/intent/semantic-matcher.js');
    const task = await semanticMatcher.matchSpecializedModelAsync(userInput);
    if (task) {
      return {
        task,
        modelId: resolveModel(task),
        cleanInput: (userInput || '').trim(),
        explicit: false,
      };
    }
  } catch (err: any) {
    logger.debug(`[ModelTaskClassifier] Semantic matcher lookup skipped: ${err?.message || err}`);
  }

  return null;
}
