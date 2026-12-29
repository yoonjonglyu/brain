// src/core/intent/types.ts
// Semantic Intent Dictionary & Key-Value Matcher Types

export type DictionaryCategory =
  | 'skill'
  | 'domain'
  | 'specialized_model'
  | 'conversational'
  | 'parameter_alias'
  | 'methodology_archetype'
  | 'methodology_verification';

export interface DictionaryEntry {
  category: DictionaryCategory | string;
  targetKey: string;
  keyword: string;
  confidence?: number;
  source: 'seed' | 'learned' | 'user';
  createdAt: string;
}

export interface MatchResult {
  matched: boolean;
  targetKey: string | null;
  matchedKeyword: string | null;
  source?: 'seed' | 'learned' | 'llm' | 'fallback';
  confidence: number;
  isVariant?: boolean;
  isNewKey?: boolean;
}

export interface MultiMatchResult {
  matched: boolean;
  targetKeys: string[];
  matches: Array<{
    targetKey: string;
    keyword: string;
    confidence: number;
    source: string;
  }>;
}

export interface SemanticLearnResult {
  category: string;
  targetKey: string;
  keyword: string;
  isVariant: boolean;
  isNewKey: boolean;
}
