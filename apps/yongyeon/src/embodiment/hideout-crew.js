// apps/yongyeon/src/embodiment/hideout-crew.js
// Pure-ESM Hideout Crew builder, zero-cost deterministic bot-to-bot collaboration generator,
// and role-grounded 1:1 chat responder. Always preserves honest provenance (`brain-profile` vs `world-local`).

import { DEFAULT_HIDEOUT_CREW } from '../kernel/seed.js';
import { sanitizePublicText } from '../kernel/rules.js';

const ROLE_STAGE_MAP = {
  architect: 'planner',
  builder: 'worker',
  researcher: 'verifier',
};

/**
 * Builds deterministic `register_bot` actions for the Hideout crew.
 * Marks provenance as `brain-profile` only when a matching configured stage model exists;
 * otherwise marks strictly `world-local`.
 */
export function buildHideoutCrewActions(_state, setupSnapshot = null) {
  const stages = setupSnapshot?.models?.stages || null;
  return DEFAULT_HIDEOUT_CREW.map((spec) => {
    const stageKey = ROLE_STAGE_MAP[spec.role];
    const stageModel = stageKey && typeof stages?.[stageKey] === 'string' && stages[stageKey].trim()
      ? sanitizePublicText(stages[stageKey].trim(), 48)
      : null;
    return {
      type: 'register_bot',
      actorId: 'system',
      botId: spec.id,
      name: spec.name,
      zoneId: spec.zoneId,
      role: spec.role,
      accentColor: spec.accentColor,
      bio: spec.bio,
      provenance: stageModel ? 'brain-profile' : 'world-local',
      currentTask: stageModel ? `스테이지(${stageKey}): ${stageModel}` : '아지트 상주 대기',
    };
  });
}

const COLLAB_SCRIPTS = [
  {
    fromRole: 'architect',
    toRole: 'builder',
    kind: 'task_assigned',
    summary: '다음 마일스톤 구조 초안을 공방 작업대로 공유했어요.',
    gather: true,
  },
  {
    fromRole: 'builder',
    toRole: 'aria',
    kind: 'result_reported',
    summary: '공방에서 시제품 유물 점검을 마쳤어요. 한번 살펴봐 주세요!',
    gather: true,
  },
  {
    fromRole: 'researcher',
    toRole: 'architect',
    kind: 'artifact_shared',
    summary: '서고에서 관련 설계 노트와 기존 기록 요약을 전달했어요.',
    gather: true,
  },
  {
    fromRole: 'aria',
    toRole: 'researcher',
    kind: 'acknowledge',
    summary: '고마워요! 정리해 준 메모를 다음 브리핑에 담아둘게요.',
    gather: false,
  },
  {
    fromRole: 'builder',
    toRole: 'researcher',
    kind: 'help_requested',
    summary: '호환성 기준 문서를 잠깐 같이 확인해 줄 수 있을까요?',
    gather: true,
  },
  {
    fromRole: 'architect',
    toRole: 'aria',
    kind: 'message',
    summary: '연못 수면 맑기랑 전체 팀 컨디션 모두 안정적이에요.',
    gather: false,
  },
];

/**
 * Picks a zero-LLM-cost deterministic collaboration step between active hideout bots and Aria.
 * Always marked `worldLocal: true` so it is clearly distinguished from real Brain task execution.
 */
export function generateBotCollabStep(state, { stepIndex = 0 } = {}) {
  const bots = (state?.entities || []).filter((e) => e.kind === 'agent_bot');
  if (bots.length === 0) return null;

  const byRole = (role) => bots.find((b) => b.state?.role === role) || null;
  const pickEntityId = (role, fallbackIdx) => {
    if (role === 'aria') return 'aria';
    return byRole(role)?.id || bots[fallbackIdx % bots.length].id;
  };

  const script = COLLAB_SCRIPTS[Math.abs(Math.floor(Number(stepIndex) || 0)) % COLLAB_SCRIPTS.length];
  let fromId = pickEntityId(script.fromRole, 0);
  let toId = pickEntityId(script.toRole, 1);
  if (fromId === toId) {
    toId = fromId === 'aria' ? bots[0].id : 'aria';
  }

  return {
    type: 'collab_event',
    actorId: fromId,
    envelopeId: `local_collab_${state.clock?.tickSeq || 0}_${stepIndex}`,
    kind: script.kind,
    fromId,
    toId,
    summary: script.summary,
    worldLocal: true,
    gather: script.gather,
  };
}

/**
 * Generates a role-grounded 1:1 VRChat-style reply from a specific hideout bot.
 */
export function replyAsHideoutBot(bot, message, state) {
  const role = bot?.state?.role || 'member';
  const zone = (state?.zones || []).find((z) => z.id === bot?.zoneId);
  const zoneName = zone?.name || bot?.zoneId || '아지트';
  const lastCollab = (state?.collabLog || []).find(
    (c) => c.fromId === bot?.id || c.toId === bot?.id
  );
  const cleanMsg = sanitizePublicText(message || '', 120);
  const lower = cleanMsg.toLowerCase();

  let emote = 'wave';
  if (/고마워|좋아|멋져|수고|축하|nice|good/.test(lower)) emote = 'celebrate';
  else if (/설계|분석|코드|작업|집중|계획|help/.test(lower)) emote = 'focus';

  const provTag = bot?.provenance === 'brain-profile' ? 'Brain 프로필 연동' : '아지트 로컬';
  const taskLine = bot?.state?.currentTask ? ` 현재 담당은 '${bot.state.currentTask}'이에요.` : '';
  const collabLine = lastCollab ? ` 방금 협업 로그: "${lastCollab.summary}"` : '';

  if (role === 'architect') {
    return {
      reply: `안녕하세요! 설계자 노아예요 (${zoneName} · ${provTag}).${taskLine} "${cleanMsg}"는 구조랑 리스크 관점에서 먼저 살펴볼게요.${collabLine}`,
      emote,
    };
  }
  if (role === 'builder') {
    return {
      reply: `반가워요, 장인 카이예요! (${zoneName} · ${provTag}).${taskLine} "${cleanMsg}" 바로 손으로 만들어볼 수 있어요.${collabLine}`,
      emote,
    };
  }
  if (role === 'researcher') {
    return {
      reply: `어서 오세요, 서기관 미라예요 (${zoneName} · ${provTag}).${taskLine} "${cleanMsg}" 관련 자료와 맥락을 차근차근 찾아둘게요.${collabLine}`,
      emote,
    };
  }
  return {
    reply: `${bot?.name || '봇'}이에요 (${zoneName} · ${provTag}).${taskLine} "${cleanMsg}" 잘 전달받았어요!`,
    emote,
  };
}
