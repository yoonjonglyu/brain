// src/modules/dolls/expression-mapper.ts
// Single Responsibility: Pure Deterministic Progress Event -> Doll Expression State Mapping (0 LLM tokens)

import type { DollExpressionResolution, DollExpressionState } from './types.js';

export interface ProgressSignal {
  type?: string;
  skill?: string;
  skillName?: string;
  message?: string;
  success?: boolean;
  blocked?: boolean;
  code?: string;
  iteration?: number;
  summary?: string;
  isError?: boolean;
}

export interface ExpressionContext {
  inQuietHours?: boolean;
  dollName?: string;
}

interface ExpressionRule {
  match: (evt: ProgressSignal, ctx: ExpressionContext) => boolean;
  state: DollExpressionState;
  moodLabel: string;
  badgeEmoji: string;
  statusText: (evt: ProgressSignal) => string;
  isMilestone: boolean;
  isCritical: boolean;
  priority: number;
}

const OBSERVE_TOOL_PATTERN =
  /^(?:inspect|capture|list|read|find|grep|search|fetch|recall|get|status|health|overview|check)/i;
const OBSERVE_SKILL_NAMES = new Set(['web', 'memory', 'clarify']);

const EXPRESSION_RULES: readonly ExpressionRule[] = [
  {
    match: (e) => e.type === 'interrupt' || e.code === 'HITL_INTERRUPT_REQUIRED' || e.skill === 'clarify',
    state: 'awaiting',
    moodLabel: '승인 대기',
    badgeEmoji: '🙏',
    statusText: (e) =>
      e.skillName
        ? `${e.skill}.${e.skillName} 확인을 기다리고 있어요`
        : String(e.message || '확인을 기다리고 있어요'),
    isMilestone: true,
    isCritical: true,
    priority: 100,
  },
  {
    match: (e) =>
      e.type === 'takeover' ||
      e.code === 'HUMAN_TAKEOVER_DETECTED' ||
      e.code === 'KILL_SWITCH_ENGAGED' ||
      e.blocked === true,
    state: 'sweating',
    moodLabel: '잠시 멈춤',
    badgeEmoji: '💧',
    statusText: (e) =>
      e.code === 'HUMAN_TAKEOVER_DETECTED'
        ? '직접 조작이 감지되어 잠시 멈췄어요'
        : String(e.message || '안전 가드에 의해 멈췄어요'),
    isMilestone: true,
    isCritical: true,
    priority: 95,
  },
  {
    match: (e) =>
      e.type === 'error' ||
      e.isError === true ||
      (e.type === 'tool_result' && e.success === false) ||
      e.type === 'fallback',
    state: 'sweating',
    moodLabel: '조정/복구',
    badgeEmoji: '💧',
    statusText: (e) =>
      e.type === 'fallback'
        ? '응답 지연으로 대체 모델로 전환하고 있어요'
        : e.skillName
          ? `${e.skill}.${e.skillName} 오류를 복구하는 중이에요`
          : String(e.message || '문제를 다시 살펴보는 중이에요'),
    isMilestone: false,
    isCritical: false,
    priority: 80,
  },
  {
    match: (e) => e.type === 'final_response' || e.type === 'completed',
    state: 'success',
    moodLabel: '완료',
    badgeEmoji: '✨',
    statusText: () => '작업을 깔끔하게 마무리했어요!',
    isMilestone: true,
    isCritical: false,
    priority: 75,
  },
  {
    match: (e) =>
      (e.type === 'tool_call' || e.type === 'tool_result') &&
      Boolean(
        OBSERVE_SKILL_NAMES.has(String(e.skill || '')) ||
          OBSERVE_TOOL_PATTERN.test(String(e.skillName || ''))
      ),
    state: 'observing',
    moodLabel: '탐색/관찰',
    badgeEmoji: '🔍',
    statusText: (e) =>
      e.skillName ? `${e.skill}.${e.skillName} 살펴보는 중...` : '상황을 살펴보는 중...',
    isMilestone: false,
    isCritical: false,
    priority: 60,
  },
  {
    match: (e) => e.type === 'tool_call' || e.type === 'tool_result' || e.type === 'specialized_routing',
    state: 'working',
    moodLabel: '집중 작업',
    badgeEmoji: '⚡',
    statusText: (e) =>
      e.skillName ? `${e.skill}.${e.skillName} 처리 중...` : String(e.message || '열심히 작업 중...'),
    isMilestone: false,
    isCritical: false,
    priority: 55,
  },
  {
    match: (e) => e.type === 'thinking',
    state: 'working',
    moodLabel: '생각 중',
    badgeEmoji: '💭',
    statusText: (e) =>
      Number(e.iteration || 0) > 0
        ? `다음 단계(${Number(e.iteration) + 1}회차) 정리 중...`
        : '요청을 차분히 살피고 있어요...',
    isMilestone: false,
    isCritical: false,
    priority: 40,
  },
  {
    match: (_e, ctx) => Boolean(ctx.inQuietHours),
    state: 'resting',
    moodLabel: '휴식 중',
    badgeEmoji: '🌙',
    statusText: () => '조용한 시간대 휴식 중이에요',
    isMilestone: false,
    isCritical: false,
    priority: 10,
  },
];

export function resolveDollExpression(
  event: ProgressSignal = {},
  ctx: ExpressionContext = {}
): DollExpressionResolution {
  let winner: ExpressionRule | null = null;
  for (const rule of EXPRESSION_RULES) {
    if (rule.match(event, ctx)) {
      if (!winner || rule.priority > winner.priority) {
        winner = rule;
      }
    }
  }

  if (!winner) {
    return {
      state: 'idle',
      moodLabel: '대기 중',
      badgeEmoji: '🐉',
      statusText: '다음 지시를 기다리고 있어요',
      isMilestone: false,
      isCritical: false,
      priority: 0,
    };
  }

  return {
    state: winner.state,
    moodLabel: winner.moodLabel,
    badgeEmoji: winner.badgeEmoji,
    statusText: winner.statusText(event).slice(0, 140),
    isMilestone: winner.isMilestone,
    isCritical: winner.isCritical,
    priority: winner.priority,
  };
}
