// src/wizards/index.ts
// First-class Wizards Module: Init/Onboarding, Gateway Setup, Slash Setup/Env, and Wizard Registry

export {
  runInteractiveEnvWizard,
  runInitWizard,
  type EnvWizardOptions,
  type InitWizardResult,
  type WizardLocale,
} from './init-wizard.js';

export {
  runInteractiveGatewayWizard,
  verifyGatewayConnection,
  type GatewayWizardOptions,
} from './gateway-wizard.js';

export { runInteractiveDeckWizard, type DeckWizardOptions, type DeckWizardResult } from './deck-wizard.js';
export { setupHandler, envHandler } from './setup-commands.js';

export {
  listWizards,
  getWizard,
  resolveWizardId,
  runWizard,
  type InteractiveWizardId,
  type WizardDescriptor,
} from './registry.js';
