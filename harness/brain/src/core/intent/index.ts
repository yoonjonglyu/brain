// src/core/intent/index.ts
// Public Exports for Semantic Intent Dictionary & Key-Value Matcher

export * from './types.js';
export * from './intent-dictionary.js';
export * from './semantic-matcher.js';

import intentDictionary from './intent-dictionary.js';
import semanticMatcher from './semantic-matcher.js';

export { intentDictionary, semanticMatcher };
export default semanticMatcher;
