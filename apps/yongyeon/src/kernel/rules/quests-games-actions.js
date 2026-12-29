// apps/yongyeon/src/kernel/rules/quests-games-actions.js
// Transition handlers for shared hideout quests and orb_hunt mini-game.

import {
  VALID_QUEST_STATUSES,
  VALID_QUEST_PRIORITIES,
  clamp,
  round2,
  getZone,
  getEntity,
  computeZonePos,
  sanitizePublicText,
} from './helpers.js';

export const QUESTS_GAMES_ACTION_HANDLERS = {
  create_quest({ next, action, nowIso, nextSeq, violations, emit }) {
    next.quests = Array.isArray(next.quests) ? [...next.quests] : [];
    const title = sanitizePublicText(action.title || '', 90);
    if (!title) {
      violations.push('Quest title is required');
      return;
    }
    const zoneId = getZone(next, action.zoneId) ? action.zoneId : 'craft';
    const priority = VALID_QUEST_PRIORITIES.has(action.priority) ? action.priority : 'normal';
    const questId = sanitizePublicText(action.questId || `q_${nextSeq}`, 48).replace(/[^a-zA-Z0-9_-]/g, '_');
    if (next.quests.some((q) => q.id === questId)) {
      violations.push(`Quest '${questId}' already exists`);
      return;
    }
    const assigneeId = action.assigneeId && getEntity(next, action.assigneeId) ? action.assigneeId : null;
    const quest = {
      id: questId,
      title,
      description: sanitizePublicText(action.description || '', 220),
      zoneId,
      assigneeId,
      priority,
      status: assigneeId ? 'in_progress' : 'open',
      progress: 0,
      rewardRelic: action.rewardRelic ? sanitizePublicText(action.rewardRelic, 60) : null,
      note: null,
      worldLocal: action.worldLocal !== false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    next.quests = [quest, ...next.quests].slice(0, 30);
    emit('create_quest', `새 퀘스트: ${title} (${zoneId})`, { questId, zoneId, priority });
  },

  claim_quest({ next, action, actorId, nowIso, nextSeq, violations, emit }) {
    next.quests = Array.isArray(next.quests) ? [...next.quests] : [];
    const q = next.quests.find((item) => item.id === String(action.questId || ''));
    if (!q) {
      violations.push(`Quest '${action.questId}' not found`);
      return;
    }
    const assigneeId = String(action.assigneeId || actorId);
    const assignee = getEntity(next, assigneeId);
    if (!assignee || assignee.kind === 'visitor') {
      violations.push(`Invalid quest assignee '${assigneeId}'`);
      return;
    }
    q.assigneeId = assignee.id;
    q.status = q.status === 'done' ? 'done' : 'in_progress';
    q.updatedAt = nowIso;
    const z = getZone(next, q.zoneId);
    if (z) {
      assignee.zoneId = z.id;
      assignee.pos = computeZonePos(next, z, assignee.id, nextSeq);
      assignee.state.currentTask = q.title;
      assignee.state.status = 'working';
    }
    emit('claim_quest', `${assignee.name}이(가) 퀘스트 '${q.title}' 수락`, { questId: q.id, assigneeId: assignee.id });
  },

  update_quest({ next, action, nowIso, violations, emit }) {
    next.quests = Array.isArray(next.quests) ? [...next.quests] : [];
    const q = next.quests.find((item) => item.id === String(action.questId || ''));
    if (!q) {
      violations.push(`Quest '${action.questId}' not found`);
      return;
    }
    if (typeof action.progress === 'number') {
      q.progress = Math.round(clamp(action.progress, 0, 100));
    }
    if (action.status && VALID_QUEST_STATUSES.has(action.status)) {
      q.status = action.status;
      if (q.status === 'done') q.progress = 100;
    }
    if (action.note !== undefined) {
      q.note = action.note ? sanitizePublicText(action.note, 160) : null;
    }
    if (action.assigneeId && getEntity(next, action.assigneeId)) {
      q.assigneeId = action.assigneeId;
    }
    q.updatedAt = nowIso;
    emit('update_quest', `퀘스트 '${q.title}' 갱신 (${q.status}, ${q.progress}%)`, {
      questId: q.id,
      status: q.status,
      progress: q.progress,
    });
  },

  complete_quest({ next, action, actorId, nowIso, nextSeq, violations, emit }) {
    next.quests = Array.isArray(next.quests) ? [...next.quests] : [];
    const q = next.quests.find((item) => item.id === String(action.questId || ''));
    if (!q) {
      violations.push(`Quest '${action.questId}' not found`);
      return;
    }
    q.status = 'done';
    q.progress = 100;
    if (action.note) q.note = sanitizePublicText(action.note, 160);
    q.updatedAt = nowIso;

    const finisher = (q.assigneeId && getEntity(next, q.assigneeId)) || getEntity(next, 'aria');
    if (finisher) {
      finisher.state.mood = '뿌듯함';
      finisher.state.expression = 'success';
      finisher.state.lastEmote = 'celebrate';
      finisher.state.lastEmoteAt = nowIso;
      if (finisher.kind === 'agent_bot') finisher.state.status = 'idle';
    }
    const aria = getEntity(next, 'aria');
    if (aria && aria !== finisher) {
      aria.state.expression = 'success';
      aria.state.mood = '뿌듯함';
    }

    if (q.rewardRelic) {
      const relicId = `relic_${nextSeq}`;
      next.objects.push({
        id: relicId,
        zoneId: 'craft',
        kind: 'relic',
        title: sanitizePublicText(q.rewardRelic, 60),
        affordances: ['inspect'],
        state: { summary: `퀘스트 '${q.title}' 완료 보상`, craftedSeq: nextSeq },
        provenance: { origin: finisher?.id || actorId, createdAt: nowIso },
      });
      const relics = next.objects.filter((o) => o.kind === 'relic' && o.id.startsWith('relic_'));
      if (relics.length > 18) {
        next.objects = next.objects.filter((o) => o.id !== relics[0].id);
      }
    }

    next.collabLog = Array.isArray(next.collabLog) ? [...next.collabLog] : [];
    next.collabLog = [
      {
        id: `quest_done_${q.id}_${nextSeq}`,
        kind: 'result_reported',
        fromId: finisher?.id || actorId,
        toId: 'aria',
        zoneId: q.zoneId,
        summary: `퀘스트 완료: ${q.title}${q.rewardRelic ? ` (보상: ${q.rewardRelic})` : ''}`,
        taskRef: q.id,
        correlationId: null,
        worldLocal: q.worldLocal !== false,
        at: nowIso,
      },
      ...next.collabLog,
    ].slice(0, 40);

    emit('complete_quest', `퀘스트 '${q.title}' 완료!`, { questId: q.id, rewardRelic: q.rewardRelic });
  },

  start_orb_hunt({ next, nowIso, emit }) {
    const orbZones = ['pond', 'nest', 'archive', 'craft', 'observatory'];
    const orbs = orbZones.map((zoneId, idx) => ({
      id: `orb_${idx + 1}`,
      zoneId,
      label: `여의주 조각 #${idx + 1}`,
      collected: false,
    }));
    next.miniGame = {
      kind: 'orb_hunt',
      active: true,
      startedAt: nowIso,
      completedAt: null,
      score: 0,
      total: orbs.length,
      orbs,
    };
    emit('start_orb_hunt', '여의주 빛 모으기 미니게임 시작! (5개 구역 탐색)', { total: orbs.length });
  },

  collect_orb({ next, action, actorId, nowIso, nextSeq, violations, emit }) {
    if (!next.miniGame || next.miniGame.kind !== 'orb_hunt' || !next.miniGame.active) {
      violations.push('No active orb_hunt mini-game');
      return;
    }
    const orbId = String(action.orbId || '');
    const orb = next.miniGame.orbs.find((o) => o.id === orbId);
    if (!orb) {
      violations.push(`Orb '${orbId}' not found`);
      return;
    }
    if (orb.collected) {
      violations.push(`Orb '${orbId}' already collected`);
      return;
    }
    orb.collected = true;
    next.miniGame.score = next.miniGame.orbs.filter((o) => o.collected).length;

    const aria = getEntity(next, 'aria');
    if (next.miniGame.score >= next.miniGame.total) {
      next.miniGame.active = false;
      next.miniGame.completedAt = nowIso;
      if (aria) {
        aria.state.energy = round2(clamp((aria.state.energy ?? 70) + 10, 0, 100));
        aria.state.expression = 'success';
        aria.state.mood = '찬란함';
        aria.state.lastEmote = 'sparkle';
        aria.state.lastEmoteAt = nowIso;
      }
      next.objects.push({
        id: `relic_${nextSeq}`,
        zoneId: 'craft',
        kind: 'relic',
        title: '여의주 빛의 결정',
        affordances: ['inspect'],
        state: { summary: '여의주 빛 모으기(5/5) 완주 기념 유물', craftedSeq: nextSeq },
        provenance: { origin: actorId, createdAt: nowIso },
      });
      const relics = next.objects.filter((o) => o.kind === 'relic' && o.id.startsWith('relic_'));
      if (relics.length > 18) next.objects = next.objects.filter((o) => o.id !== relics[0].id);
      next.collabLog = Array.isArray(next.collabLog) ? [...next.collabLog] : [];
      next.collabLog = [
        {
          id: `orb_hunt_win_${nextSeq}`,
          kind: 'result_reported',
          fromId: actorId,
          toId: 'all',
          zoneId: orb.zoneId,
          summary: '여의주 빛 모으기 5/5 완주! 에너지 +10 & 결정 유물 제작',
          taskRef: null,
          correlationId: null,
          worldLocal: true,
          at: nowIso,
        },
        ...next.collabLog,
      ].slice(0, 40);
      emit('collect_orb', '여의주 빛 5/5 모두 모았어요! 결정 유물 획득', { orbId, score: next.miniGame.score, completed: true });
    } else {
      if (aria) {
        aria.state.expression = 'success';
        aria.state.lastEmote = 'sparkle';
        aria.state.lastEmoteAt = nowIso;
      }
      emit('collect_orb', `${orb.label} 획득 (${next.miniGame.score}/${next.miniGame.total})`, { orbId, score: next.miniGame.score, completed: false });
    }
  },
};
