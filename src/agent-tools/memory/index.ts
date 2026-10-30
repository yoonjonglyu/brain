// agent-tools/memory/index.ts
// Autonomous Long-Term Memory tool for Brain Agent

import longTermMemory from '../../core/memory/long-term-memory';

/**
 * 사용자 선호도나 프로젝트 규칙을 영구 장기 기억(.brain/memories.md)에 저장합니다.
 */
export async function rememberAsync(entry: string, section: string = 'User Preferences & Guidelines'): Promise<any> {
  if (!entry || !entry.trim()) {
    throw new Error('Entry text is required to remember.');
  }
  const cleanEntry = entry.trim();
  const success = longTermMemory.appendEntry(section, cleanEntry);
  return {
    success,
    entry: cleanEntry,
    section,
    message: `Stored into persistent memory under [${section}].`,
  };
}

/**
 * 키워드 또는 질의와 관련된 장기 기억 항목을 검색합니다.
 */
export async function recallAsync(query: string = ''): Promise<any> {
  const results = longTermMemory.search(query);
  return {
    success: true,
    query,
    count: results.length,
    results,
  };
}

/**
 * 특정 키워드와 일치하는 장기 기억 항목을 영구 삭제합니다.
 */
export async function forgetAsync(keyword: string): Promise<any> {
  if (!keyword || !keyword.trim()) {
    throw new Error('Keyword is required to forget.');
  }
  const result = longTermMemory.forget(keyword.trim());
  return {
    success: result.removed > 0,
    removedCount: result.removed,
    removedEntries: result.removedEntries,
    message: result.removed > 0
      ? `Successfully forgot ${result.removed} memory entries matching '${keyword}'.`
      : `No memory entries found matching '${keyword}'.`,
  };
}

/**
 * 영구 장기 기억의 모든 섹션 및 항목을 조회합니다.
 */
export async function listAsync(): Promise<any> {
  const sections = longTermMemory.getSections();
  return {
    success: true,
    sections,
  };
}

const memoryTool = {
  rememberAsync,
  recallAsync,
  forgetAsync,
  listAsync,
};

export default memoryTool;
module.exports = memoryTool;

