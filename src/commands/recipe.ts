// src/commands/recipe.ts
// One-Click Automation Recipes Slash Command (/recipe)

import { installRecipe, listRecipes } from '../modules/recipes/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const recipeHandler: SlashCommandHandler = {
  name: 'recipe',
  aliases: ['recipes'],
  description: '원클릭 실무 자동화 레시피 목록 조회 및 설치 (/recipe [list|install <id> [platform] [channelId]])',
  category: 'task',
  async execute(args: string[], _ctx: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'install' || sub === 'add' || sub === 'run') {
      const recipeId = args[1];
      if (!recipeId) {
        return {
          output: '사용법: /recipe install <id> [telegram|slack|discord] [channelId]',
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
        `=== 🧩 원클릭 자동화 레시피 (${recipes.length}) ===\n` +
        rows.join('\n') +
        '\n\n👉 설치/실행: /recipe install <id> (예: /recipe install github-pr-review slack C0123456)',
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
