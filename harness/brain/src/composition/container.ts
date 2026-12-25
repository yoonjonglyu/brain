// src/composition/container.ts
// Layer-5 Composition Root: wires concrete Brain harness implementations into the pure Layer-0 ServiceContainer.

import {
  TOKENS,
  ServiceContainer,
  defaultContainer,
  registerDefaultContainerBootstrapper,
} from '../kernel/container.js';
import { globalEventBus } from '../kernel/event-bus.js';
import { PathGuard } from '../guards/path-guard.js';
import { StateManager } from '../infra/state/index.js';
import { ModelManager } from '../models/index.js';
import { ConfigManager } from '../infra/config/index.js';
import { ContextBudgetManager } from '../core/context/budget.js';
import { BrainEngine } from '../core/engine/engine.js';
import { BrainRunner } from '../core/engine/runner.js';
import defaultAssistant, { AssistantEngine } from '../modules/tasks/index.js';
import * as CharacterModule from '../modules/character/index.js';
import * as ChronicleModule from '../modules/chronicle/index.js';
import commandRegistry from '../commands/registry.js';
import { AgentBackend } from '../server/agent-backend/index.js';

export function wireDefaultServices(container: ServiceContainer): ServiceContainer {
  container.registerSingleton(TOKENS.PathGuard, () => PathGuard.getInstance());
  container.registerSingleton(TOKENS.StateManager, () => StateManager.getInstance());
  container.registerSingleton(TOKENS.ModelManager, () => ModelManager.getInstance());
  container.registerSingleton(TOKENS.ConfigManager, () => ConfigManager.getInstance());
  container.registerSingleton(TOKENS.ContextBudgetManager, () => ContextBudgetManager.getInstance());
  container.registerSingleton(TOKENS.BrainEngine, () => BrainEngine.getInstance());
  container.registerSingleton(TOKENS.BrainRunner, () => BrainRunner.getInstance());
  container.registerSingleton(TOKENS.AssistantEngine, () =>
    AssistantEngine ? AssistantEngine.getInstance() : defaultAssistant
  );
  container.registerSingleton(TOKENS.CharacterModule, () => CharacterModule);
  container.registerSingleton(TOKENS.ChronicleModule, () => ChronicleModule);
  container.registerSingleton(TOKENS.CommandRegistry, () => commandRegistry);
  container.registerSingleton(TOKENS.EventBus, () => globalEventBus);
  container.registerSingleton(TOKENS.AgentBackend, () => AgentBackend.getInstance());
  return container;
}

registerDefaultContainerBootstrapper(wireDefaultServices);
wireDefaultServices(defaultContainer);

export { TOKENS, ServiceContainer, defaultContainer };
export default defaultContainer;
