// apps/yongyeon/src/server/routes/world.js
// Core World Kernel, SSE stream, What-if rollouts, chat, DOLL, routines, and approvals routes.

import { buildWorldObservationDigest, estimateApproxTokens } from '../../embodiment/mapper.js';
import { sanitizePublicText } from '../../kernel/rules.js';
import { buildSanctuaryBrief, executeRoutine, SANCTUARY_ROUTINES } from '../../embodiment/brief-and-routines.js';
import { defaultPresetCandidatePlans } from '../../world-model/rollout.js';
import { readJsonBody, sendJson } from '../http-utils.js';

export function createWorldRouter(ctx) {
  const { kernel, bridge, modRuntime, core, play, work, adapters, broadcast } = ctx;

  return async function handleWorldRoute(req, res, { pathname, method, parsedUrl }) {
    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        service: 'yongyeon',
        tickSeq: kernel.getState().clock.tickSeq,
        bridge: bridge.getStatus(),
      });
      return true;
    }

    if (pathname === '/api/world/state' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        world: {
          ...kernel.getViewModel(),
          modOverlay: modRuntime.getGameplayProjection(),
        },
        bridge: bridge.getStatus(),
        presetPlans: defaultPresetCandidatePlans('aria'),
      });
      return true;
    }

    if (pathname === '/api/world/observation' && method === 'GET') {
      const actorId = parsedUrl.searchParams.get('actorId') || 'aria';
      const digest = buildWorldObservationDigest(kernel.getState(), { actorId });
      sendJson(res, 200, {
        ok: true,
        digest,
        approxTokens: estimateApproxTokens(digest),
        tickSeq: kernel.getState().clock.tickSeq,
      });
      return true;
    }

    if (pathname === '/api/world/events' && method === 'GET') {
      const limit = Number(parsedUrl.searchParams.get('limit') || 40);
      sendJson(res, 200, {
        ok: true,
        events: kernel.listEvents(limit),
      });
      return true;
    }

    if (pathname === '/api/world/replay' && method === 'GET') {
      const maxSeq = kernel.getState().clock.tickSeq;
      const rawSeq = parsedUrl.searchParams.get('seq');
      const targetSeq = rawSeq === null ? maxSeq : Math.max(0, Math.min(maxSeq, Number(rawSeq) || 0));
      const replayed = kernel.replay(targetSeq);
      if (!replayed) {
        sendJson(res, 404, { ok: false, error: 'No snapshot available for replay' });
        return true;
      }
      const aria = replayed.entities.find((e) => e.id === 'aria');
      sendJson(res, 200, {
        ok: true,
        seq: targetSeq,
        maxSeq,
        snapshot: {
          tickSeq: replayed.clock.tickSeq,
          nowIso: replayed.clock.nowIso,
          lighting: replayed.atmosphere.lighting,
          weather: replayed.atmosphere.weather,
          pondClarity: replayed.atmosphere.pondClarity,
          ariaZoneId: aria?.zoneId || 'pond',
          ariaEnergy: aria?.state?.energy ?? null,
          entitiesCount: replayed.entities.length,
          relicsCount: replayed.objects.filter((o) => o.kind === 'relic').length,
          questsCount: Array.isArray(replayed.quests) ? replayed.quests.length : 0,
        },
      });
      return true;
    }

    if (pathname === '/api/world/rollouts/analytics' && method === 'GET') {
      const traces = kernel.listRolloutTraces(50);
      const committed = traces.filter((t) => t.actualOutcome !== null);
      const errors = committed
        .map((t) => Number(t.predictionError))
        .filter((n) => Number.isFinite(n));
      const avgPredictionError = errors.length
        ? Number((errors.reduce((a, b) => a + b, 0) / errors.length).toFixed(4))
        : null;
      const bestPredictedScore = traces.length
        ? Number(Math.max(...traces.map((t) => Number(t.predictedScore || 0))).toFixed(2))
        : null;
      const trend = committed
        .slice(0, 20)
        .reverse()
        .map((t) => ({
          id: t.id,
          baseSeq: t.baseSeq,
          predictedScore: Number(t.predictedScore || 0),
          predictionError: Number(t.predictionError || 0),
          createdAt: t.createdAt,
        }));
      sendJson(res, 200, {
        ok: true,
        totalTraces: traces.length,
        committedCount: committed.length,
        avgPredictionError,
        bestPredictedScore,
        trend,
      });
      return true;
    }

    if (pathname === '/api/world/backup' && method === 'GET') {
      const st = kernel.getState();
      // Strictly sanitized portable backup: NO Ed25519 private keys, NO peer token hashes, NO env secrets
      const backup = {
        schema: 'yongyeon.backup.v1',
        exportedAt: new Date().toISOString(),
        worldId: st.worldId,
        tickSeq: st.clock.tickSeq,
        atmosphere: st.atmosphere,
        entities: st.entities.map((e) => ({
          id: e.id,
          kind: e.kind,
          name: e.name,
          zoneId: e.zoneId,
          provenance: e.provenance || null,
        })),
        relics: st.objects.filter((o) => o.kind === 'relic'),
        quests: st.quests || [],
        collabLog: st.collabLog || [],
        rolloutTraces: kernel.listRolloutTraces(50),
      };
      sendJson(res, 200, { ok: true, backup });
      return true;
    }

    if (pathname === '/api/events' && method === 'GET') {
      const rawScope = parsedUrl.searchParams.get('scope');
      const scope = rawScope === null || rawScope === '' ? 'all' : rawScope;
      if (!['all', 'play', 'work', 'mobile'].includes(scope)) {
        sendJson(res, 400, { ok: false, error: `Invalid SSE scope '${scope}'. Expected all, play, work, or mobile` });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      const initialPayload = scope === 'play'
        ? { scope, play: play.getViewModel({ projectionEnabled: adapters.workToPlayProjector.isEnabled() }) }
        : scope === 'work'
        ? { scope, work: work.getViewModel() }
        : scope === 'mobile'
        ? {
            scope,
            bridge: bridge.getStatus(),
            briefingCount: ctx.listMobileBriefingEvents ? ctx.listMobileBriefingEvents({ limit: 100 }).length : 0,
          }
        : {
            scope,
            world: kernel.getViewModel(),
            play: play.getViewModel({ projectionEnabled: adapters.workToPlayProjector.isEnabled() }),
            work: work.getViewModel(),
            bridge: bridge.getStatus(),
          };
      res.write(`event: state\ndata: ${JSON.stringify(initialPayload)}\n\n`);
      core.registerSseClient(res, scope);
      const keepalive = setInterval(() => {
        if (res.writableEnded || res.destroyed) {
          clearInterval(keepalive);
          core.unregisterSseClient(res);
          return;
        }
        try {
          res.write(': keepalive\n\n');
        } catch {
          clearInterval(keepalive);
          core.unregisterSseClient(res);
        }
      }, 25_000);
      if (typeof keepalive.unref === 'function') keepalive.unref();
      const cleanupStream = () => {
        clearInterval(keepalive);
        core.unregisterSseClient(res);
      };
      req.on('close', cleanupStream);
      res.on('close', cleanupStream);
      return true;
    }

    if (pathname === '/api/world/stream' && method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(
        `event: state\ndata: ${JSON.stringify({
          world: kernel.getViewModel(),
          bridge: bridge.getStatus(),
        })}\n\n`
      );
      core.registerSseClient(res, 'all');
      const keepalive = setInterval(() => {
        if (res.writableEnded || res.destroyed) {
          clearInterval(keepalive);
          core.unregisterSseClient(res);
          return;
        }
        try {
          res.write(': keepalive\n\n');
        } catch {
          clearInterval(keepalive);
          core.unregisterSseClient(res);
        }
      }, 25_000);
      if (typeof keepalive.unref === 'function') keepalive.unref();
      const cleanupStream = () => {
        clearInterval(keepalive);
        core.unregisterSseClient(res);
      };
      req.on('close', cleanupStream);
      res.on('close', cleanupStream);
      return true;
    }

    if (pathname === '/api/world/act' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const action = body?.action || body;
      const result = kernel.act(action);
      if (!result.ok) {
        sendJson(res, 400, { ok: false, violations: result.violations, world: kernel.getViewModel() });
        return true;
      }
      if (action?.type === 'interact') {
        const verbMap = { rest: 'rest', tend: 'tend_pond', craft: 'craft_relic' };
        const mappedEvent = verbMap[action.verb];
        if (mappedEvent) {
          bridge.reportSanctuaryInteraction({
            event: mappedEvent,
            sourceId: `yy-${mappedEvent}-${kernel.getState().clock.tickSeq}`,
            summary: mappedEvent === 'craft_relic' ? sanitizePublicText(action.title || '성역 유물 제작', 140) : undefined,
            metadata: { objectId: action.objectId || null, verb: action.verb },
          }).catch(() => {});
        }
      }
      sendJson(res, 200, {
        ok: true,
        delta: result.delta,
        events: result.events,
        world: kernel.getViewModel(),
      });
      return true;
    }

    if (pathname === '/api/world/simulate' && method === 'POST') {
      const body = await readJsonBody(req);
      const sim = kernel.simulate({
        goal: body?.goal || '다음 최적 행동 비교',
        actorId: body?.actorId || 'aria',
        candidatePlans: body?.candidatePlans,
        maxSteps: body?.maxSteps,
        driveWeights: body?.driveWeights,
        saveTrace: body?.saveTrace !== false,
      });
      sendJson(res, 200, { ok: true, simulation: sim });
      return true;
    }

    if (pathname === '/api/world/commit-plan' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const outcome = kernel.commitRolloutPlan(body?.traceId, body?.evaluation, body?.actions);
      if (outcome.ok) {
        bridge.reportSanctuaryInteraction({
          event: 'rollout_feedback',
          sourceId: `yy-rollout-${outcome.traceId || kernel.getState().clock.tickSeq}`,
          summary: `롤아웃 커밋 완료 (예측 오차 ${outcome.predictionError ?? 0})`,
          metadata: { traceId: outcome.traceId || null, predictionError: outcome.predictionError ?? null },
        }).catch(() => {});
      }
      sendJson(res, outcome.ok ? 200 : 400, {
        ...outcome,
        world: kernel.getViewModel(),
      });
      return true;
    }

    if (pathname === '/api/world/chat' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const message = String(body?.message || '').trim();
      if (!message) {
        sendJson(res, 400, { ok: false, error: 'message is required' });
        return true;
      }
      kernel.act({ type: 'speak', actorId: 'user', text: message });
      const observation = buildWorldObservationDigest(kernel.getState(), {
        actorId: 'aria',
        recentEvents: kernel.listEvents(6),
      });
      const replyInfo = await bridge.chatWithAria(message, {
        sessionId: body?.sessionId || 'yongyeon-sanctuary',
        worldObservation: observation,
        worldState: kernel.getState(),
      });
      const replyActions = Array.isArray(replyInfo.actions) && replyInfo.actions.length > 0
        ? replyInfo.actions.slice(0, 3)
        : replyInfo.suggestedAction
        ? [replyInfo.suggestedAction]
        : [];
      for (const act of replyActions) {
        kernel.act(act);
      }
      kernel.act({
        type: 'speak',
        actorId: 'aria',
        text: replyInfo.reply,
        expression: replyInfo.expression || 'idle',
      });
      if (replyInfo.motionClip || replyInfo.choreography?.emote) {
        broadcast('choreography', {
          motionClip: replyInfo.motionClip || null,
          expression: replyInfo.expression || 'idle',
          emote: replyInfo.choreography?.emote || null,
          zoneId: replyInfo.choreography?.zoneId || null,
        });
      }
      bridge.reportSanctuaryInteraction({
        event: 'sanctuary_chat',
        sourceId: `yy-chat-${kernel.getState().clock.tickSeq}`,
        summary: sanitizePublicText(message, 140),
      }).catch(() => {});
      sendJson(res, 200, {
        ok: true,
        source: replyInfo.source,
        brainUnavailable: Boolean(replyInfo.brainUnavailable),
        reply: replyInfo.reply,
        suggestedAction: replyInfo.suggestedAction || null,
        choreography: replyInfo.choreography || null,
        world: kernel.getViewModel(),
        bridge: bridge.getStatus(),
      });
      return true;
    }

    if (pathname === '/api/world/sync' && method === 'POST') {
      const syncRes = await bridge.syncIntoKernel(kernel);
      sendJson(res, 200, {
        ok: true,
        sync: syncRes,
        world: kernel.getViewModel(),
        bridge: bridge.getStatus(),
      });
      return true;
    }

    if (pathname === '/api/world/doll' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        mode: bridge.getStatus().mode,
        doll: kernel.getState().dollProfile || bridge.getDollProfile(),
      });
      return true;
    }

    if (pathname === '/api/world/emote' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const emote = String(body?.emote || 'wave').toLowerCase();
      const actRes = kernel.act({
        type: 'emote',
        actorId: 'aria',
        emote,
        text: body?.text || undefined,
      });
      if (actRes.ok) {
        bridge.reportSanctuaryInteraction({
          event: 'emote',
          sourceId: `yy-emote-${kernel.getState().clock.tickSeq}`,
          metadata: { emote },
        }).catch(() => {});
      }
      sendJson(res, actRes.ok ? 200 : 400, {
        ok: actRes.ok,
        emote,
        delta: actRes.delta,
        world: kernel.getViewModel(),
      });
      return true;
    }

    if (pathname === '/api/world/doll/heartbeat' && method === 'POST') {
      const body = await readJsonBody(req);
      const hb = await bridge.triggerDollHeartbeat({ dryRun: Boolean(body?.dryRun) });
      if (hb.ok) {
        await bridge.syncIntoKernel(kernel).catch(() => {});
        sendJson(res, 200, {
          ok: true,
          source: 'brain-api',
          result: hb.result,
          world: kernel.getViewModel(),
        });
        return true;
      }
      if (body?.dryRun) {
        sendJson(res, 200, { ok: false, source: 'sanctuary-fallback', reason: hb.reason, dryRun: true });
        return true;
      }
      // Read-only mirror fallback: re-sync local dolls.db + run sanctuary_care
      const syncRes = await bridge.syncIntoKernel(kernel).catch(() => ({ mode: 'standalone', applied: 0 }));
      const care = await executeRoutine(kernel, bridge, 'sanctuary_care');
      sendJson(res, 200, {
        ok: true,
        source: 'sanctuary-fallback',
        reason: hb.reason,
        sync: syncRes,
        result: care.card || null,
        world: kernel.getViewModel(),
      });
      return true;
    }

    if (pathname === '/api/world/brief' && method === 'GET') {
      const setup = bridge.getSetupSnapshot();
      const brief = buildSanctuaryBrief(kernel.getState(), bridge.getStatus(), setup);
      sendJson(res, 200, { ok: true, brief, setup });
      return true;
    }

    if (pathname === '/api/world/routines' && method === 'GET') {
      sendJson(res, 200, { ok: true, routines: SANCTUARY_ROUTINES });
      return true;
    }

    const routineRunMatch = pathname.match(/^\/api\/world\/routines\/([^/]+)\/run$/);
    if (routineRunMatch && method === 'POST') {
      ctx.touchUserActivity();
      const routineId = decodeURIComponent(routineRunMatch[1]);
      const result = await executeRoutine(kernel, bridge, routineId);
      sendJson(res, result.ok ? 200 : 404, result);
      return true;
    }

    const approvalMatch = pathname.match(/^\/api\/world\/approvals\/([^/]+)$/);
    if (approvalMatch && method === 'POST') {
      const gateId = decodeURIComponent(approvalMatch[1]);
      const body = await readJsonBody(req);
      if (!['approve', 'reject'].includes(body?.decision)) {
        sendJson(res, 400, { ok: false, error: 'Explicit approval decision required' });
        return true;
      }
      const decision = body.decision;
      const resAct = kernel.act({
        type: 'resolve_approval',
        actorId: 'user',
        gateId,
        decision,
        note: body?.note || undefined,
      });
      if (!resAct.ok) {
        sendJson(res, 400, { ok: false, violations: resAct.violations, world: kernel.getViewModel() });
        return true;
      }
      const gate = (resAct.nextState.pendingApprovals || []).find((g) => g.id === gateId) || null;
      sendJson(res, 200, { ok: true, gate, world: kernel.getViewModel() });
      return true;
    }

    return false;
  };
}
