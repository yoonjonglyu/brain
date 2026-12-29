// apps/yongyeon/src/domains/play/world/orb-hunt-actions.js
// Play domain transition handlers for the orb_hunt sanctuary mini-game.

import {
  clamp,
  round2,
  getEntity,
} from '../../../kernel/rules/helpers.js';

export const PLAY_GAMES_ACTION_HANDLERS = {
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
