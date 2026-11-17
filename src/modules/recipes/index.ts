// src/modules/recipes/index.ts
// One-Click Automation Workflow Recipes (Morning Briefing, PR Review, Error Triage, Daily Worklog)

import assistant from '../tasks/index.js';
import webhookStore from '../webhooks/webhook-store.js';

export interface WorkflowRecipe {
  id: string;
  name: string;
  kind: 'task' | 'webhook';
  description: string;
  promptTemplate: string;
}

export const BUILTIN_RECIPES: WorkflowRecipe[] = [
  {
    id: 'morning-briefing',
    name: 'Morning Briefing',
    kind: 'task',
    description: 'Summarizes current Git status, recent commits, and pending assistant tasks into a briefing.',
    promptTemplate:
      'Inspect the current workspace git status, commits from the last 24 hours, and pending tasks to write a concise 5-line morning briefing.',
  },
  {
    id: 'github-pr-review',
    name: 'GitHub PR Auto First-Pass Review (Webhook)',
    kind: 'webhook',
    description: 'Summarizes change intent, potential bugs, and missing tests upon receiving a GitHub PR webhook.',
    promptTemplate:
      'Analyze the GitHub PR webhook event and summarize risks, missing tests, and key review points in English:\n\n{{payload}}',
  },
  {
    id: 'error-log-triage',
    name: 'Incident / Error Log Auto-Triage (Webhook)',
    kind: 'webhook',
    description: 'Traces stack traces and related code to suggest root causes and patch proposals upon receiving Sentry or server error webhooks.',
    promptTemplate:
      'Analyze the incoming error webhook payload and propose the relevant root cause and fix from the codebase:\n\n{{payload}}',
  },
  {
    id: 'daily-worklog',
    name: 'Daily Worklog Generator',
    kind: 'task',
    description: "Compiles today's Git commits and agent task history into a Markdown daily worklog.",
    promptTemplate:
      "Gather today's git log and completed task history to write a concise daily worklog (Markdown).",
  },
];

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
