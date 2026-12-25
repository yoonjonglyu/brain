// src/core/memory/profile-memory-scoring.ts
// Pure query tokenization & lexical relevance scoring helpers extracted from profile-memory.ts

const MEMORY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'what', 'when', 'where', 'have', 'about',
  '하고', '해서', '해줘', '어떻게', '있는', '대한', '그냥', '오늘', '지금', '정말', '진짜',
]);

export function tokenizeMemoryQuery(query: string): string[] {
  const q = (query || '').toLowerCase().trim();
  if (!q) return [];
  const raw = q
    .split(/[\s,.;:!?`'"()[\]{}<>\/\\]+/)
    .filter((t) => t.length >= 2 && !MEMORY_STOP_WORDS.has(t));
  return raw.length > 0 ? Array.from(new Set(raw)) : [q];
}

export function scoreMemoryText(text: string, fullQuery: string, tokens: string[]): number {
  if (!fullQuery) return 1;
  const lower = (text || '').toLowerCase();
  let score = 0;
  if (lower.includes(fullQuery)) score += 5;
  for (const tok of tokens) {
    if (lower.includes(tok)) score += 2;
  }
  return score;
}
