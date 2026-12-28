// apps/yongyeon/src/bridge/local-dialogue.js
// Deterministic offline sanctuary action inference and Aria local fallback replies.

import { getEntity, getZone } from '../kernel/rules.js';

export function inferSanctuaryAction(message = '', reply = '') {
  const text = `${String(message || '')} ${String(reply || '')}`.toLowerCase();
  if (/쉬어|휴식|잠깐\s*쉬|피곤|nest|둥지/.test(text)) {
    return {
      expression: 'resting',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'nest_cushion', verb: 'rest', autoMove: true },
    };
  }
  if (/유물|만들|제작|공방|craft|relic/.test(text)) {
    return {
      expression: 'success',
      suggestedAction: {
        type: 'interact',
        actorId: 'aria',
        objectId: 'craft_workbench',
        verb: 'craft',
        autoMove: true,
        title: '용연의 청옥 쪽지',
        note: String(message || '').slice(0, 60),
      },
    };
  }
  if (/연못|물빛|수면|청소|정화|돌봐|pond|lotus/.test(text)) {
    return {
      expression: 'observing',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'pond_lotus', verb: 'tend', autoMove: true },
    };
  }
  if (/종|크론|별|관측|bell|ring|시뮬/.test(text)) {
    return {
      expression: 'observing',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'obs_cron_bell', verb: 'ring', autoMove: true },
    };
  }
  if (/안녕|반가|인사|hi\b|hello\b/.test(text)) {
    return {
      expression: 'idle',
      suggestedAction: { type: 'emote', actorId: 'aria', emote: 'wave' },
    };
  }
  return { expression: 'idle', suggestedAction: null };
}

export function buildLocalAriaReply(message, state, dollProfile = null) {
  const aria = state ? getEntity(state, 'aria') : null;
  const zone = state && aria ? getZone(state, aria.zoneId) : null;
  const profile = state?.dollProfile || dollProfile || null;
  const energy = aria?.state?.energy ?? profile?.state?.energy ?? 80;
  const clarity = state?.atmosphere?.pondClarity ?? 0.9;
  const spirits = state ? state.entities.filter((e) => e.kind === 'spirit') : [];
  const lower = message.toLowerCase();

  const openIntention = profile?.intentions?.find((i) => i.status === 'active' || i.status === 'blocked') || null;
  const topDrive = profile?.drives?.slice().sort((a, b) => b.weight - a.weight)[0] || null;
  const latestJournal = profile?.recentJournal?.[0] || null;
  const firstBelief = profile?.beliefs?.[0] || null;

  if (/쉬어|휴식|잠|피곤|nest|둥지/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `알겠어요! 지금 에너지가 ${energy}%인데, 청룡의 둥지로 가서 잠깐 숨을 고를게요.${openIntention ? ` 진행 중이던 '${openIntention.focus.slice(0, 32)}'은 체크포인트에 잘 담아둘게요.` : ''}`,
      expression: 'resting',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'nest_cushion', verb: 'rest', autoMove: true },
    };
  }
  if (/유물|만들|제작|공방|craft|relic/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `장인의 공방 작업대에서 작은 기념 유물을 빚어볼게요!${topDrive ? ` (${topDrive.id} 드라이브 ${Math.round(topDrive.weight * 100)}% 흐름)` : ''}`,
      expression: 'success',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'craft_workbench', verb: 'craft', autoMove: true, title: '용연의 청옥 쪽지', note: message.slice(0, 60) },
    };
  }
  if (/연못|물빛|수면|청소|정화|돌봐|pond|lotus/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `비취 연꽃을 돌보고 연못을 맑게 가꿔둘게요. 현재 수면 맑기는 ${(clarity * 100).toFixed(0)}%예요.`,
      expression: 'observing',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'pond_lotus', verb: 'tend', autoMove: true },
    };
  }
  if (/종|크론|별|관측|bell|ring|시뮬/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `별빛 관측대에서 크론 알림 종을 울려볼게요. '만들기 · 예측' 탭에서 What-if 롤아웃도 바로 비교할 수 있어요!`,
      expression: 'observing',
      suggestedAction: { type: 'interact', actorId: 'aria', objectId: 'obs_cron_bell', verb: 'ring', autoMove: true },
    };
  }
  if (/목표|신념|저널|기억|생각|focus|intention|journal/.test(lower) && profile) {
    const parts = [];
    if (openIntention) parts.push(`현재 목표(${openIntention.status}): "${openIntention.focus.slice(0, 52)}"`);
    if (firstBelief) parts.push(`소중한 신념: "${firstBelief.statement.slice(0, 60)}"`);
    if (latestJournal) parts.push(`최근 기록: "${latestJournal.summary.slice(0, 64)}"`);
    if (parts.length > 0) {
      return {
        source: 'sanctuary-local',
        reply: `${parts.join(' · ')} — 늘 여기서 이어가고 있어요.`,
        expression: 'observing',
        suggestedAction: null,
      };
    }
  }
  if (/안녕|반가|인사|hi|hello/.test(lower)) {
    return {
      source: 'sanctuary-local',
      reply: `어서 오세요! '${zone?.name || '용연 연못'}'의 물빛이 고요하네요. 에너지 ${energy}%${profile?.state?.currentFocus ? `, 지금 마음속 주제는 '${profile.state.currentFocus.slice(0, 34)}'` : ''}이에요.`,
      expression: 'idle',
      suggestedAction: { type: 'emote', actorId: 'aria', emote: 'wave' },
    };
  }

  return {
    source: 'sanctuary-local',
    reply: `지금 '${zone?.name || '용연 연못'}'에 있어요 (에너지 ${energy}%, 맑기 ${(clarity * 100).toFixed(0)}%, 정령 ${spirits.length}마리${openIntention ? `, 목표 '${openIntention.focus.slice(0, 28)}'` : ''}). "${message.slice(0, 40)}" 마음속에 잘 담아둘게요!`,
    expression: 'observing',
    suggestedAction: null,
  };
}
