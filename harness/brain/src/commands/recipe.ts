// src/commands/recipe.ts
// One-Click Automation Recipes Slash Command (/recipe)

import { installRecipe, listRecipes } from '../modules/recipes/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const recipeHandler: SlashCommandHandler = {
  name: 'recipe',
  aliases: ['recipes'],
  description: 'List and install one-click workflow automation recipes (/recipe [list|install <id> [platform] [channelId]])',
  category: 'task',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'install' || sub === 'add' || sub === 'run') {
      const recipeId = args[1];
      if (!recipeId) {
        return {
          output: 'Usage: /recipe install <id> [telegram|slack|discord] [channelId]',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const res = installRecipe(recipeId, {
        platform: args[2],
        channelId: args[3],
      });
      return {
        output: res.detail,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const recipes = listRecipes();
    const rows = recipes.map(
      (r) => `  • ${r.id.padEnd(20)} [${r.kind}] — ${r.name}\n    ${r.description}`
    );
    return {
      output:
        `=== 🧩 One-Click Automation Recipes (${recipes.length}) ===\n` +
        rows.join('\n') +
        '\n\n👉 Install/Run: /recipe install <id> (e.g., /recipe install github-pr-review slack C0123456)',
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
