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
    name: '아침 출근 브리핑 (Morning Briefing)',
    kind: 'task',
    description: '현재 Git 상태, 최근 커밋, 미완료 비서 태스크를 요약해 브리핑합니다.',
    promptTemplate:
      '현재 워크스페이스의 git status, 최근 24시간 커밋, 미완료 태스크를 점검하여 5줄 핵심 아침 브리핑을 작성하세요.',
  },
  {
    id: 'github-pr-review',
    name: 'GitHub PR 자동 1차 리뷰 (Webhook)',
    kind: 'webhook',
    description: 'GitHub PR 웹훅 수신 시 변경 의도, 잠재 버그, 테스트 누락을 요약 보고합니다.',
    promptTemplate:
      'GitHub PR 웹훅 이벤트를 분석해 리스크/테스트 누락/주요 리뷰 포인트를 한국어로 요약하세요:\n\n{{payload}}',
  },
  {
    id: 'error-log-triage',
    name: '장애/에러 로그 자동 트리아지 (Webhook)',
    kind: 'webhook',
    description: 'Sentry 또는 서버 에러 웹훅 수신 시 스택트레이스와 관련 코드를 추적해 원인·패치안을 제시합니다.',
    promptTemplate:
      '수신된 에러 웹훅 페이로드를 분석하고 코드베이스에서 관련 원인과 수정 방안을 제시하세요:\n\n{{payload}}',
  },
  {
    id: 'daily-worklog',
    name: '일일 개발 업무일지 생성 (Daily Worklog)',
    kind: 'task',
    description: '오늘의 Git 커밋과 에이전트 작업 이력을 정리해 마크다운 일지를 생성합니다.',
    promptTemplate:
      '오늘 날짜의 git log와 완료된 태스크 내역을 모아 간결한 일일 업무일지(Markdown)를 작성하세요.',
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
    return { ok: false, detail: `알 수 없는 레시피입니다: ${recipeId}` };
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
        `✅ 웹훅 레시피 [${recipe.name}] 등록 완료!\n` +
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
    detail: `✅ 자동화 레시피 [${recipe.name}] 실행 큐 등록 완료! (Task ID: ${task.id})`,
  };
}
