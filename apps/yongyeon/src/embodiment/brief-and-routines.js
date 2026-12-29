// apps/yongyeon/src/embodiment/brief-and-routines.js
// Claude Duet-inspired Sanctuary Brief builder & executable Routines (Muse Spaces style).

import { getEntity, getZone, round2, sanitizePublicText } from '../kernel/rules.js';

export const SANCTUARY_ROUTINES = [
  {
    id: 'morning_brief',
    title: '신사 아침 브리핑',
    desc: 'Brain 상태를 동기화하고 관측대 종을 울린 뒤 수면 거울을 살펴 오늘의 브리핑 카드를 남깁니다.',
    drive: 'care',
    category: 'brief',
    estimatedSteps: 3,
    requiresApproval: false,
  },
  {
    id: 'sanctuary_care',
    title: '성역 자동 돌봄 (What-if)',
    desc: 'WorldBranch 롤아웃으로 휴식·정화·공방 계획을 비교하고 최적의 계획을 실행해 예측 오차를 기록합니다.',
    drive: 'order',
    category: 'world-model',
    estimatedSteps: 3,
    requiresApproval: false,
  },
  {
    id: 'craft_milestone',
    title: '공방 유물 기록',
    desc: 'Aria가 장인의 공방으로 이동해 기념 유물을 빚고 작업대를 정리해 성취 카드를 발행합니다.',
    drive: 'craft',
    category: 'craft',
    estimatedSteps: 3,
    requiresApproval: false,
  },
  {
    id: 'spirit_patrol',
    title: '정령 순찰 & 틱 진행',
    desc: '활성 Brain 크론·태스크 정령을 최신화하고 연못의 시간을 1틱 흘려보냅니다.',
    drive: 'curiosity',
    category: 'monitor',
    estimatedSteps: 2,
    requiresApproval: false,
  },
  {
    id: 'visitor_tea',
    title: '객청 손님 초대 (승인 게이트)',
    desc: '격리된 객청(courtyard)에 방문 DOLL을 초대하고 동행 피드에 인라인 승인/거절 카드를 올립니다.',
    drive: 'care',
    category: 'metaverse',
    estimatedSteps: 2,
    requiresApproval: true,
  },
];

export function buildSanctuaryBrief(state, bridgeStatus = {}, setupInfo = {}) {
  const now = new Date(state.clock?.nowIso || Date.now());
  const kstHour = (now.getUTCHours() + 9) % 24;
  let greeting = '고요한 밤입니다';
  if (kstHour >= 5 && kstHour <= 10) greeting = '좋은 아침입니다';
  else if (kstHour >= 11 && kstHour <= 16) greeting = '평온한 오후입니다';
  else if (kstHour >= 17 && kstHour <= 20) greeting = '노을 지는 저녁입니다';

  const aria = getEntity(state, 'aria');
  const zone = aria ? getZone(state, aria.zoneId) : getZone(state, 'pond');
  const energy = Math.round(aria?.state?.energy ?? 80);
  const clarity = Math.round((state.atmosphere?.pondClarity ?? 0.9) * 100);
  const spirits = state.entities.filter((e) => e.kind === 'spirit');
  const visitors = state.entities.filter((e) => e.kind === 'visitor');
  const pendingApprovals = (state.pendingApprovals || []).filter((g) => g.status === 'needs_input');
  const relics = state.objects.filter((o) => o.kind === 'relic' && o.id.startsWith('relic_'));

  const priorities = [];
  if (pendingApprovals.length > 0) {
    priorities.push({
      id: 'review_approvals',
      level: 'needs_input',
      label: `확인 대기 ${pendingApprovals.length}건 검토`,
      actionType: 'open_tab',
      target: 'feed',
    });
  }
  if (energy < 55) {
    priorities.push({
      id: 'rest_aria',
      level: 'working',
      label: `에너지 ${energy}% · 둥지 휴식 권고`,
      actionType: 'routine',
      target: 'sanctuary_care',
    });
  }
  if (clarity < 75) {
    priorities.push({
      id: 'tend_pond',
      level: 'needs_input',
      label: `연못 맑기 ${clarity}% · 수면 정화 필요`,
      actionType: 'act',
      payload: { type: 'interact', actorId: 'aria', objectId: 'pond_lotus', verb: 'tend', autoMove: true },
    });
  }
  if (priorities.length === 0) {
    priorities.push({
      id: 'run_rollout',
      level: 'ready',
      label: 'What-if 최적 행동 비교',
      actionType: 'routine',
      target: 'sanctuary_care',
    });
  }

  const dp = state.dollProfile || null;
  const openIntention = dp?.intentions?.find((i) => i.status === 'active' || i.status === 'blocked') || null;
  const dollSummary = dp
    ? {
        name: dp.name,
        archetype: dp.archetype,
        mounted: dp.mounted,
        energy: dp.state?.energy ?? energy,
        curiosity: dp.state?.curiosity ?? 50,
        attachment: dp.state?.attachment ?? 50,
        currentFocus: dp.state?.currentFocus || null,
        dailyRunsUsed: dp.state?.dailyRunsUsed ?? 0,
        maxDailyAutonomousRuns: dp.autonomy?.maxDailyAutonomousRuns ?? null,
        dailyTokensUsed: dp.state?.dailyTokensUsed ?? 0,
        dailyTokenBudget: dp.autonomy?.dailyTokenBudget ?? null,
        drives: dp.drives || [],
        beliefsCount: dp.beliefs?.length || 0,
        openIntention: openIntention
          ? { id: openIntention.id, driveId: openIntention.driveId, status: openIntention.status, focus: openIntention.focus }
          : null,
      }
    : null;

  return {
    greeting,
    headline: `${zone?.name || '용연 연못'}에서 ${aria?.name || 'Aria'}가 기다리고 있어요`,
    summary: `에너지 ${energy}% · 연못 맑기 ${clarity}% · 정령 ${spirits.length}마리 · 방문객 ${visitors.length}명 · 유물 ${relics.length}개`,
    dollSummary,
    stats: {
      energy,
      clarity,
      spiritsCount: spirits.length,
      visitorsCount: visitors.length,
      pendingApprovalsCount: pendingApprovals.length,
      relicsCount: relics.length,
      lighting: state.atmosphere?.lighting || 'day',
      weather: state.atmosphere?.weather || 'clear',
      zoneName: zone?.name || '용연 연못',
      expression: aria?.state?.expression || 'idle',
    },
    priorities,
    alreadyKnowsSetup: {
      bridgeMode: bridgeStatus?.mode || setupInfo?.mode || 'standalone',
      gatewayVersion: setupInfo?.gateway?.version || null,
      gatewayCommit: setupInfo?.gateway?.commit || null,
      gatewayAlive: Boolean(setupInfo?.gateway?.alive),
      telegramConnected: Boolean(setupInfo?.gateway?.telegram),
      defaultModel: setupInfo?.models?.defaultModel || null,
      stages: setupInfo?.models?.stages || null,
      dollsDbPresent: Boolean(setupInfo?.dollsDbPresent),
      tasksDbPresent: Boolean(setupInfo?.tasksDbPresent),
    },
  };
}

export async function executeRoutine(kernel, bridge, routineId) {
  const routine = SANCTUARY_ROUTINES.find((r) => r.id === routineId);
  if (!routine) {
    return { ok: false, error: `Unknown routine '${routineId}'` };
  }

  if (routineId === 'morning_brief') {
    const syncRes = await bridge.syncIntoKernel(kernel).catch(() => ({ mode: 'standalone', applied: 0 }));
    kernel.act({ type: 'interact', actorId: 'aria', objectId: 'obs_cron_bell', verb: 'ring', autoMove: true });
    kernel.act({ type: 'interact', actorId: 'aria', objectId: 'pond_mirror', verb: 'inspect', autoMove: true });
    const brief = buildSanctuaryBrief(kernel.getState(), bridge.getStatus(), bridge.getSetupSnapshot());
    const cardRes = kernel.act({
      type: 'record_card',
      actorId: 'aria',
      kind: 'brief',
      status: 'ready',
      title: `${brief.greeting} — 신사 브리핑`,
      body: `${brief.summary} (동기화: ${syncRes.mode}, 반영 ${syncRes.applied}건)`,
      meta: { routineId },
    });
    return { ok: true, routine, card: cardRes.nextState.feedCards[0], world: kernel.getViewModel() };
  }

  if (routineId === 'sanctuary_care') {
    const sim = kernel.simulate({ goal: '성역 자동 돌봄 최적 계획' });
    const best = sim.evaluations[0];
    const committed = kernel.commitRolloutPlan(sim.traceId, best, best?.actions || []);
    if (!committed.ok) return { ok: false, routine, error: committed.error, world: kernel.getViewModel() };
    const errVal = round2(committed.errorCheck?.predictionError ?? 0);
    const cardRes = kernel.act({
      type: 'record_card',
      actorId: 'aria',
      kind: 'rollout',
      status: 'ready',
      title: `성역 돌봄 완료: ${best?.label || '최적 계획'}`,
      body: `${best?.predictedSummary || ''} · 실제 예측 오차 ${errVal}`,
      meta: { routineId, traceId: sim.traceId, predictionError: errVal },
    });
    return { ok: true, routine, simulation: sim, card: cardRes.nextState.feedCards[0], world: kernel.getViewModel() };
  }

  if (routineId === 'craft_milestone') {
    const seq = (kernel.getState().clock?.tickSeq || 0) + 1;
    const title = `청옥 신사 등불 #${seq}`;
    kernel.act({
      type: 'interact',
      actorId: 'aria',
      objectId: 'craft_workbench',
      verb: 'craft',
      autoMove: true,
      title,
      note: '루틴으로 기록된 공방 기념 유물',
    });
    kernel.act({ type: 'interact', actorId: 'aria', objectId: 'craft_workbench', verb: 'tidy', autoMove: true });
    const cardRes = kernel.act({
      type: 'record_card',
      actorId: 'aria',
      kind: 'relic',
      status: 'ready',
      title: `유물 완성: ${title}`,
      body: '장인의 공방 작업대에 새 기념 유물을 보관하고 주변을 정돈했습니다.',
      meta: { routineId, relicTitle: title },
    });
    return { ok: true, routine, card: cardRes.nextState.feedCards[0], world: kernel.getViewModel() };
  }

  if (routineId === 'spirit_patrol') {
    const syncRes = await bridge.syncIntoKernel(kernel).catch(() => ({ mode: 'standalone', applied: 0 }));
    kernel.act({ type: 'tick' });
    const spirits = kernel.getState().entities.filter((e) => e.kind === 'spirit');
    const cardRes = kernel.act({
      type: 'record_card',
      actorId: 'aria',
      kind: 'patrol',
      status: 'ready',
      title: `정령 순찰 완료 (${spirits.length}마리 활동 중)`,
      body: `브리지(${syncRes.mode})와 동기화 후 연못 시간을 1틱 진행했습니다.`,
      meta: { routineId, spiritCount: spirits.length },
    });
    return { ok: true, routine, card: cardRes.nextState.feedCards[0], world: kernel.getViewModel() };
  }

  if (routineId === 'visitor_tea') {
    const seq = (kernel.getState().clock?.tickSeq || 0) + 1;
    const visitorId = `visitor_${seq}`;
    const visitorName = `운산 나그네 #${seq}`;
    kernel.act({
      type: 'spawn_visitor',
      visitorId,
      name: visitorName,
      pendingApproval: true,
      publicBio: '용연 연못가 객청에서 차 한 잔과 방명록 인사를 청합니다.',
    });
    const gateRes = kernel.act({
      type: 'create_approval',
      actorId: 'aria',
      gateId: `gate_${visitorId}`,
      kind: 'visitor_entry',
      title: `${visitorName} 객청 차 대접 승인`,
      detail: '외부 방문 DOLL은 연못가 객청(courtyard)에만 머물며 내실·기억·도구에 접근할 수 없습니다.',
      payload: { visitorId, visitorName },
    });
    const gate = gateRes.nextState.pendingApprovals[0];
    return { ok: true, routine, gate, card: gateRes.nextState.feedCards[0], world: kernel.getViewModel() };
  }

  return { ok: false, error: `Unhandled routine '${routineId}'` };
}

/**
 * Pure read-only projection mapping harness/brain cron schedules into
 * Routine Cards for the Spatial Whiteboard & Company Office.
 * Never fabricates routines when Brain is offline/standalone.
 */
export function projectBrainRoutineCards({ overview = null, bridgeStatus = {} } = {}) {
  const mode = bridgeStatus?.mode || 'standalone';
  const rawCrons = Array.isArray(overview?.assistant?.crons) ? overview.assistant.crons : [];
  const rawRoutines = Array.isArray(overview?.assistant?.routines) ? overview.assistant.routines : [];
  const combined = [...rawCrons, ...rawRoutines];
  if (combined.length === 0) return [];

  const provenance = mode === 'brain-api' ? 'brain-session' : 'brain-profile';
  const seen = new Set();
  const cards = [];
  for (const item of combined.slice(0, 32)) {
    const id = sanitizePublicText(String(item?.id || `cron_${cards.length + 1}`), 64);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const failureStreak = Number(item?.failureStreak || 0);
    const rawStatus = String(item?.status || 'active').trim().toLowerCase();
    let status = 'active';
    if (failureStreak > 0 || rawStatus === 'error' || rawStatus === 'failed' || rawStatus === 'failing') {
      status = 'failing';
    } else if (rawStatus === 'paused' || rawStatus === 'disabled' || rawStatus === 'inactive') {
      status = 'paused';
    } else if (rawStatus !== 'active' && rawStatus !== 'enabled' && rawStatus !== 'ok' && rawStatus !== 'running') {
      status = 'unknown';
    }
    cards.push({
      id,
      title: sanitizePublicText(String(item?.title || item?.name || '정기 루틴'), 120),
      schedule: sanitizePublicText(String(item?.cron || item?.schedule || ''), 64),
      status,
      failureStreak,
      lastRunAt: item?.lastRunAt || item?.updatedAt || null,
      nextRunAt: item?.nextRunAt || item?.scheduledAt || null,
      error: item?.error ? sanitizePublicText(String(item.error), 140) : null,
      provenance,
      readOnly: true,
    });
  }
  return cards;
}
