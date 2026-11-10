// src/core/tasks/assistant.ts
// Backward-compatibility bridge (Canonical module: src/modules/tasks/assistant)

import defaultAssistant from '../../modules/tasks/assistant';

export * from '../../modules/tasks/assistant';
export { default } from '../../modules/tasks/assistant';

module.exports = defaultAssistant;
