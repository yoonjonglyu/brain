// src/core/intent/index.ts
// Public Exports for Semantic Intent Dictionary & Key-Value Matcher

export * from './types';
export * from './intent-dictionary';
export * from './semantic-matcher';

import intentDictionary from './intent-dictionary';
import semanticMatcher from './semantic-matcher';

export { intentDictionary, semanticMatcher };
export default semanticMatcher;

