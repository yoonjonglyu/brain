// src/models/task-classifier.ts
// 특화 작업(비전, 3D, 심층 추론 등) 자동 분류 및 모델 라우팅 판별

import logger from '../infra/log';
import FlagParser from '../core/utils/flag-parser';

export interface SpecializedTaskMatch {
  task: string;
  modelId: string;
  cleanInput: string;
  explicit: boolean;
}

/**
 * 사용자 입력의 명시적 플래그/태그, IntentDictionary, 맥락 정규식을 통해 특화 모델 작업을 판별합니다.
 */
export function detectSpecializedTask(
  input: string,
  resolveModel: (task: string) => string
): SpecializedTaskMatch | null {
  if (!input || typeof input !== 'string') return null;
  const text = input.trim();

  // 1. 범용 FlagParser를 통한 명시적 지시 태그 및 플래그 감지
  const parsed = FlagParser.parse(text);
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

  // 2. IntentDictionary 0ms 고속 사전 조회
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const intentDict = require('../core/intent/intent-dictionary').default || require('../core/intent/intent-dictionary');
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

  // 3. 맥락 키워드 정규식 기반 폴백 라우팅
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
 * 동기 분류 후 시맨틱 매처 비동기 판별까지 수행합니다.
 */
export async function detectSpecializedTaskAsync(
  userInput: string,
  resolveModel: (task: string) => string
): Promise<SpecializedTaskMatch | null> {
  const fast = detectSpecializedTask(userInput, resolveModel);
  if (fast) return fast;

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const semanticMatcher = require('../core/intent/semantic-matcher').default || require('../core/intent/semantic-matcher');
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
