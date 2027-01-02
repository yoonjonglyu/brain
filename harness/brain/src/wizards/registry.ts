// src/wizards/registry.ts
// Centralized Wizard Registry for onboarding, gateway setup, and slash setup workflows

import type readline from 'readline';
import { runInteractiveEnvWizard, type EnvWizardOptions } from './init-wizard.js';
import { runInteractiveGatewayWizard, type GatewayWizardOptions } from './gateway-wizard.js';

import { runInteractiveDeckWizard, type DeckWizardOptions } from './deck-wizard.js';

export type InteractiveWizardId = 'init' | 'gateway' | 'deck';

export interface WizardDescriptor {
  id: InteractiveWizardId;
  aliases: string[];
  title: string;
  description: string;
  cliInvocation: string;
  slashInvocation?: string;
}

const WIZARD_DESCRIPTORS: WizardDescriptor[] = [
  {
    id: 'init',
    aliases: ['env', 'onboarding', 'setup'],
    title: 'Interactive Onboarding & .env Setup Wizard',
    description: 'Configure language, AI provider API keys, 3-stage pipeline, HITL approval mode, gateways, STT, paths, and Web Cockpit port.',
    cliInvocation: 'brain init',
    slashInvocation: '/init',
  },
  {
    id: 'gateway',
    aliases: ['gw', 'messenger'],
    title: '24/7 Messaging Gateway Setup Wizard',
    description: 'Configure and live-verify Telegram, Slack, and Discord gateway bot tokens and channel allowlists.',
    cliInvocation: 'brain gateway setup',
    slashInvocation: '/setup 8',
  },
  {
    id: 'deck',
    aliases: ['action-deck', 'stream-deck'],
    title: 'Action Deck Setup Wizard',
    description: 'Select starter read-only actions and optionally bind a scoped messenger actor.',
    cliInvocation: 'brain deck setup',
  },
];

export function listWizards(): WizardDescriptor[] {
  return WIZARD_DESCRIPTORS.map((w) => ({ ...w, aliases: [...w.aliases] }));
}

export function resolveWizardId(input: string): InteractiveWizardId | null {
  const norm = String(input || '').trim().toLowerCase();
  if (!norm) return null;
  const found = WIZARD_DESCRIPTORS.find(
    (w) => w.id === norm || w.aliases.includes(norm)
  );
  return found ? found.id : null;
}

export function getWizard(idOrAlias: string): WizardDescriptor | null {
  const id = resolveWizardId(idOrAlias);
  if (!id) return null;
  const found = WIZARD_DESCRIPTORS.find((w) => w.id === id);
  return found ? { ...found, aliases: [...found.aliases] } : null;
}

export async function runWizard(
  idOrAlias: 'init' | 'env' | 'onboarding' | 'setup',
  options?: readline.Interface | EnvWizardOptions
): Promise<Awaited<ReturnType<typeof runInteractiveEnvWizard>>>;
export async function runWizard(
  idOrAlias: 'gateway' | 'gw' | 'messenger',
  options?: GatewayWizardOptions
): Promise<Awaited<ReturnType<typeof runInteractiveGatewayWizard>>>;
export async function runWizard(
  idOrAlias: 'deck' | 'action-deck' | 'stream-deck',
  options?: DeckWizardOptions
): Promise<Awaited<ReturnType<typeof runInteractiveDeckWizard>>>;
export async function runWizard(
  idOrAlias: string,
  options?: readline.Interface | EnvWizardOptions | GatewayWizardOptions | DeckWizardOptions
): Promise<unknown> {
  const id = resolveWizardId(idOrAlias);
  if (id === 'init') {
    return runInteractiveEnvWizard(options as readline.Interface | EnvWizardOptions | undefined);
  }
  if (id === 'gateway') {
    return runInteractiveGatewayWizard((options as GatewayWizardOptions) || {});
  }
  if (id === 'deck') {
    return runInteractiveDeckWizard((options as DeckWizardOptions) || {});
  }
  const available = WIZARD_DESCRIPTORS.map((w) => w.id).join(', ');
  throw new Error(`Unknown wizard '${idOrAlias}'. Available wizards: ${available}`);
}
