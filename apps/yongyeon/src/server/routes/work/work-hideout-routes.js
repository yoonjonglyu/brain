// apps/yongyeon/src/server/routes/work/work-hideout-routes.js
// Work domain routes: Work ViewModel, unified agent roster, and hideout crew rituals/collab.
// Architectural invariant: MUST NOT import Play, mods, or games modules.

import { buildHideoutCrewActions, generateBotCollabStep } from '../../../embodiment/hideout-crew.js';
import { readJsonBody, sendJson } from '../../http-utils.js';

export function createWorkHideoutRouter(ctx) {
  const { kernel, bridge, work, peerGateway, broadcast } = ctx;

  return async function handleWorkHideoutRoute(req, res, { pathname, method }) {
    if (pathname === '/api/work/state' && method === 'GET') {
      sendJson(res, 200, { ok: true, work: work.getViewModel() });
      return true;
    }

    if (pathname === '/api/work/agents' && method === 'GET') {
      sendJson(res, 200, { ok: true, agents: work.listUnifiedAgents() });
      return true;
    }

    if ((pathname === '/api/work/hideout' || pathname === '/api/world/hideout') && method === 'GET') {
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

    if ((pathname === '/api/work/hideout/seed' || pathname === '/api/world/hideout/seed') && method === 'POST') {
      ctx.touchUserActivity();
      const actions = buildHideoutCrewActions(kernel.getState(), bridge.getSetupSnapshot());
      for (const act of actions) kernel.act(act);
      const bots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
      sendJson(res, 200, { ok: true, bots, world: kernel.getViewModel() });
      return true;
    }

    if ((pathname === '/api/work/hideout/huddle' || pathname === '/api/world/hideout/huddle') && method === 'POST') {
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

    if ((pathname === '/api/work/hideout/tea-round' || pathname === '/api/world/hideout/tea-round') && method === 'POST') {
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

    if ((pathname === '/api/work/hideout/collab' || pathname === '/api/world/hideout/collab') && method === 'POST') {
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
