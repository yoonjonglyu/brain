// src/modules/recipes/index.ts
// One-Click Automation Workflow Recipes (Morning Briefing, PR Review, Error Triage, Daily Worklog)

import assistant from '../tasks/index.js';
import webhookStore from '../webhooks/webhook-store.js';
import { BUILTIN_RECIPES, type WorkflowRecipe } from '../../core/seeds/index.js';

export { BUILTIN_RECIPES, type WorkflowRecipe };

export function listRecipes(): WorkflowRecipe[] {
  return BUILTIN_RECIPES;
}

export function installRecipe(
  recipeId: string,
  options: { platform?: string; channelId?: string; profileId?: string; priority?: 'low' | 'normal' | 'high' | 'critical'; secret?: string } = {}
): { ok: boolean; detail: string; hookId?: string; taskId?: string } {
  const recipe = BUILTIN_RECIPES.find((r) => r.id === recipeId);
  if (!recipe) {
    return { ok: false, detail: `Unknown recipe: ${recipeId}` };
  }

  if (recipe.kind === 'webhook') {
    const hook = webhookStore.registerWebhook({
      id: recipe.id,
      name: recipe.name,
      ...(options.secret !== undefined ? { secret: options.secret } : {}),
      targetPlatform: options.platform || 'telegram',
      targetChannelId: options.channelId || '',
      promptTemplate: recipe.promptTemplate,
    });
    return {
      ok: true,
      hookId: hook.id,
      detail:
        `✅ Webhook recipe [${recipe.name}] registered!\n` +
        `• Endpoint: POST /v1/hooks/${hook.id}\n` +
        `• Header:   X-Brain-Webhook-Secret: ${hook.secret}`,
    };
  }

  const task = assistant.enqueueTask({
    title: `[Recipe] ${recipe.name}`,
    prompt: recipe.promptTemplate,
    profileId: options.profileId || 'developer',
    priority: options.priority || 'normal',
  });
  return {
    ok: true,
    taskId: task.id,
    detail: `✅ Automation recipe [${recipe.name}] queued for execution! (Task ID: ${task.id})`,
  };
}
