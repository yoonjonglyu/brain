// src/modules/action-deck/index.ts

export {
  ActionDeckService,
  DeckUncertainOutcomeError,
  defaultActionDeck,
  type RegisterDeckActionInput,
  type DeckOperationResult,
} from './service.js';

export {
  createBuiltinReadHandlers,
  createBuiltinControlHandlers,
  registerBuiltinDeckHandlers,
  type BuiltinDeckRuntimeHooks,
} from './builtin-handlers.js';
