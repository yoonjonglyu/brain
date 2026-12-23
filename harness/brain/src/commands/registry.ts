// src/commands/registry.ts

import { Registry } from '../kernel/registry.js';
import type { SlashCommandHandler } from './types.js';

export class CommandRegistry extends Registry<SlashCommandHandler> {
  constructor() {
    super('slash-commands');
  }

  generateHelpText(): string {
    const categories: Record<string, SlashCommandHandler[]> = {
      system: [],
      model: [],
      task: [],
      memory: [],
      session: [],
      tools: [],
      plugin: [],
    };

    for (const cmd of this.list()) {
      const cat = cmd.category || 'system';
      if (!categories[cat]) categories[cat] = [];
      categories[cat].push(cmd);
    }

    const lines: string[] = ['=== Brain Agent Commands ===\n'];

    const catLabels: Record<string, string> = {
      system: '⚙️ System & Environment',
      model: '🧠 Model & Presets',
      task: '📋 Tasks & Automation',
      memory: '💾 Memory & Chronicle',
      session: '📂 Workspace & Session',
      tools: '🛠️ Skills & Ecosystem',
      plugin: '🔌 Plugins',
    };

    for (const [cat, label] of Object.entries(catLabels)) {
      const list = categories[cat];
      if (list && list.length > 0) {
        lines.push(`${label}:`);
        for (const item of list) {
          const aliasText = item.aliases && item.aliases.length > 0 ? ` (${item.aliases.map((a) => `/${a}`).join(', ')})` : '';
          const usageText = item.usage ? ` ${item.usage}` : '';
          lines.push(`  • /${item.name}${aliasText}${usageText} - ${item.description}`);
        }
        lines.push('');
      }
    }

    return lines.join('\n').trim();
  }
}

export const commandRegistry = new CommandRegistry();
export default commandRegistry;
