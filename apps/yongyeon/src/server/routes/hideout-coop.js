// apps/yongyeon/src/server/routes/hideout-coop.js
// Hideout crew rituals, Jade Orb Hunt mini-game, Co-op Sanctuary Games, and atmosphere routes.

import { buildHideoutCrewActions, generateBotCollabStep } from '../../embodiment/hideout-crew.js';
import { readJsonBody, sendJson } from '../http-utils.js';

export function createHideoutCoopRouter(ctx) {
  const { kernel, bridge, peerGateway, coopGames, broadcast } = ctx;

  return async function handleHideoutCoopRoute(req, res, { pathname, method }) {
    if (pathname === '/api/world/hideout' && method === 'GET') {
      const st = kernel.getState();
      const bots = st.entities.filter((e) => e.kind === 'agent_bot');
      const provenanceSummary = {
        brainSession: bots.filter((b) => b.provenance === 'brain-session').length,
        brainProfile: bots.filter((b) => b.provenance === 'brain-profile').length,
        worldLocal: bots.filter((b) => b.provenance !== 'brain-session' && b.provenance !== 'brain-profile').length,
      };
      sendJson(res, 200, {
        ok: true,
        bots,
        collabLog: st.collabLog || [],
        provenanceSummary,
      });
      return true;
    }

    if (pathname === '/api/world/hideout/seed' && method === 'POST') {
      ctx.touchUserActivity();
      const actions = buildHideoutCrewActions(kernel.getState(), bridge.getSetupSnapshot());
      for (const act of actions) kernel.act(act);
      const bots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
      sendJson(res, 200, { ok: true, bots, world: kernel.getViewModel() });
      return true;
    }

    if (pathname === '/api/world/hideout/huddle' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const actRes = kernel.act({
        type: 'huddle',
        actorId: 'user',
        zoneId: body?.zoneId || 'pond',
        topic: body?.topic || '용연 광장 스탠드업 모임',
      });
      if (!actRes.ok) {
        sendJson(res, 400, { ok: false, violations: actRes.violations, world: kernel.getViewModel() });
        return true;
      }
      broadcast('choreography', {
        motionClip: 'emote_greeting_bow',
        expression: 'success',
        emote: 'wave',
        zoneId: body?.zoneId || 'pond',
      });
      broadcast('collab', {
        fromId: 'aria',
        toId: 'all',
        kind: 'task_proposed',
        summary: body?.topic || '용연 광장 스탠드업 모임',
        worldLocal: true,
      });
      sendJson(res, 200, { ok: true, world: kernel.getViewModel() });
      return true;
    }

    if (pathname === '/api/world/hideout/tea-round' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const zoneId = body?.zoneId || 'pond';
      const topic = body?.topic || '용연 청옥 차 나누기';
      const actRes = kernel.act({
        type: 'tea_round',
        actorId: 'user',
        zoneId,
        topic,
      });
      if (!actRes.ok) {
        sendJson(res, 400, { ok: false, violations: actRes.violations, world: kernel.getViewModel() });
        return true;
      }
      broadcast('choreography', {
        motionClip: 'emote_tea_serve',
        expression: 'success',
        emote: 'tea',
        zoneId,
      });
      broadcast('collab', {
        fromId: 'aria',
        toId: 'all',
        kind: 'message',
        summary: topic,
        worldLocal: true,
      });
      sendJson(res, 200, { ok: true, world: kernel.getViewModel() });
      return true;
    }

    // ── Jade Orb Hunt Mini-Game & Atmosphere Controls ──
    if (pathname === '/api/world/minigame/orb-hunt/start' && method === 'POST') {
      ctx.touchUserActivity();
      const actRes = kernel.act({ type: 'start_orb_hunt', actorId: 'user' });
      if (!actRes.ok) {
        sendJson(res, 400, { ok: false, error: actRes.violations.join('; ') });
        return true;
      }
      sendJson(res, 200, { ok: true, miniGame: actRes.nextState.miniGame, world: kernel.getViewModel() });
      return true;
    }

    if (pathname === '/api/world/minigame/orb-hunt/collect' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const actRes = kernel.act({ type: 'collect_orb', actorId: 'user', orbId: body?.orbId });
      if (!actRes.ok) {
        sendJson(res, 400, { ok: false, error: actRes.violations.join('; '), world: kernel.getViewModel() });
        return true;
      }
      const completed = !actRes.nextState.miniGame.active;
      if (completed) {
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'sparkle', zoneId: null });
      }
      sendJson(res, 200, { ok: true, completed, miniGame: actRes.nextState.miniGame, world: kernel.getViewModel() });
      return true;
    }

    // ── Co-Op Sanctuary Games (User x Agent: Lantern Relay, Jade Gomoku & Fishing) ──
    if (pathname === '/api/world/coop' && method === 'GET') {
      sendJson(res, 200, coopGames.getState());
      return true;
    }

    if (pathname === '/api/world/coop/relay/start' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = coopGames.startRelay({ partnerId: body?.partnerId || 'aria' });
      broadcast('coop_game', { event: 'relay_start', state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/world/coop/relay/step' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = coopGames.stepRelay({ beaconId: body?.beaconId });
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }
      if (result.completed) {
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
      }
      broadcast('coop_game', { event: 'relay_step', beaconId: body?.beaconId, state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/world/coop/relay/assist' && method === 'POST') {
      ctx.touchUserActivity();
      const result = coopGames.assistRelay();
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }
      if (result.completed) {
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
      }
      broadcast('coop_game', { event: 'relay_assist', beaconId: result.assistedBeaconId, state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/world/coop/gomoku/start' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = coopGames.startGomoku({ opponentId: body?.opponentId || 'aria' });
      broadcast('coop_game', { event: 'gomoku_start', state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/world/coop/gomoku/move' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = coopGames.playGomoku({ row: body?.row, col: body?.col });
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }
      if (result.state?.gomoku?.status === 'user_win') {
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
      }
      broadcast('coop_game', { event: 'gomoku_move', state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/world/coop/gomoku/hint' && method === 'POST') {
      ctx.touchUserActivity();
      const result = coopGames.hintGomoku();
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }
      broadcast('coop_game', { event: 'gomoku_hint', state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/world/coop/fishing/cast' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = coopGames.startFishing({ partnerId: body?.partnerId || 'aria' });
      broadcast('coop_game', { event: 'fishing_cast', beaconId: 'jade', state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/world/coop/fishing/reel' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = coopGames.reelFishing({ action: body?.action || 'pull' });
      if (!result.ok) {
        sendJson(res, 400, result);
        return true;
      }
      if (result.caught) {
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
      }
      broadcast('coop_game', { event: 'fishing_reel', beaconId: result.caught ? 'gold' : 'ink', state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/world/atmosphere' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const actRes = kernel.act({
        type: 'set_atmosphere',
        actorId: 'user',
        weather: body?.weather,
        lightingOverride: body?.lightingOverride,
      });
      if (!actRes.ok) {
        sendJson(res, 400, { ok: false, error: actRes.violations.join('; '), world: kernel.getViewModel() });
        return true;
      }
      sendJson(res, 200, { ok: true, atmosphere: actRes.nextState.atmosphere, world: kernel.getViewModel() });
      return true;
    }

    if (pathname === '/api/world/hideout/collab' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const step = body?.fromId && body?.toId && body?.summary
        ? {
            type: 'collab_event',
            actorId: body.fromId,
            envelopeId: body.envelopeId || `collab_${Date.now()}`,
            kind: body.kind || 'message',
            fromId: body.fromId,
            toId: body.toId,
            summary: body.summary,
            worldLocal: body.worldLocal !== false,
            gather: Boolean(body.gather),
          }
        : generateBotCollabStep(kernel.getState(), { stepIndex: ctx.nextAmbientStepIndex() });
      if (!step) {
        sendJson(res, 400, { ok: false, error: '소환된 아지트 봇이 없어요. 먼저 봇을 소환해 주세요.' });
        return true;
      }
      const actRes = kernel.act(step);
      if (!actRes.ok) {
        sendJson(res, 400, { ok: false, violations: actRes.violations, world: kernel.getViewModel() });
        return true;
      }
      let deliveredToPeerInbox = false;
      if (step.toId && step.toId !== step.fromId && peerGateway.hasPeer(step.toId)) {
        const senderEntity = kernel.getState().entities.find((e) => e.id === step.fromId);
        deliveredToPeerInbox = peerGateway.enqueueInbox(step.toId, {
          fromId: step.fromId,
          fromName: senderEntity?.name || (step.fromId === 'user' ? '주인님' : step.fromId),
          kind: step.kind || 'message',
          summary: step.summary,
          hopCount: 0,
        });
      }
      broadcast('collab', {
        fromId: step.fromId,
        toId: step.toId,
        kind: step.kind,
        summary: step.summary,
        worldLocal: deliveredToPeerInbox ? false : step.worldLocal !== false,
      });
      sendJson(res, 200, {
        ok: true,
        collab: step,
        deliveredToPeerInbox,
        world: kernel.getViewModel(),
      });
      return true;
    }

    return false;
  };
}
