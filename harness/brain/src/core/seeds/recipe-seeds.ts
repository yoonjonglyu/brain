// src/core/seeds/recipe-seeds.ts
// Built-in One-Click Automation Workflow Recipes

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
