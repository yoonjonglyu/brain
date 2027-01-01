// src/modules/action-deck/index.ts

export {
  ActionDeckService,
  defaultActionDeck,
  type RegisterDeckActionInput,
  type DeckOperationResult,
} from './service.js';

export {
  createBuiltinReadHandlers,
  registerBuiltinDeckHandlers,
  type BuiltinDeckRuntimeHooks,
} from './builtin-handlers.js';
