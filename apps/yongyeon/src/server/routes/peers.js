// apps/yongyeon/src/server/routes/peers.js
// External bot Peer Gateway routes: registration, whiteboard/quests, SSE events, inbox/thread, heartbeat, act, and feedback/reply.

import { buildWorldObservationDigest } from '../../embodiment/mapper.js';
import { sanitizePublicText } from '../../kernel/rules.js';
import { readJsonBody, sendJson } from '../http-utils.js';

const RESERVED_PEER_SEGMENTS = new Set(['register', 'runner']);

export function createPeersRouter(ctx) {
  const { kernel, work, peerGateway, sseClients, broadcast } = ctx;

  return async function handlePeersRoute(req, res, { pathname, method, parsedUrl }) {
    if (!pathname.startsWith('/api/world/peers')) return false;

    if (pathname === '/api/world/peers' && method === 'GET') {
      sendJson(res, 200, { ok: true, peers: peerGateway.listPeers() });
      return true;
    }

    if (pathname === '/api/world/peers/register' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      try {
        const { peer, token } = peerGateway.registerPeer(body || {});
        const initialZone = peer.trustScope === 'courtyard' ? 'courtyard' : (body?.zoneId || 'pond');
        const actRes = kernel.act({
          type: 'register_bot',
          actorId: 'system',
          botId: peer.botId,
          name: peer.name,
          zoneId: initialZone,
          role: peer.role,
          accentColor: peer.accentColor,
          bio: peer.bio,
          provenance: 'external-peer',
          currentTask: `외부 피어 연결됨 (${peer.adapter})`,
        });
        if (!actRes.ok) {
          peerGateway.removePeer(peer.botId);
          sendJson(res, 400, { ok: false, error: actRes.violations.join('; ') });
          return true;
        }
        sendJson(res, 201, { ok: true, peer, token, world: kernel.getViewModel() });
      } catch (err) {
        sendJson(res, err?.statusCode || 400, { ok: false, error: err?.message || 'Peer registration failed' });
      }
      return true;
    }

    const peerDeleteMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)$/);
    if (peerDeleteMatch && method === 'DELETE') {
      const botId = decodeURIComponent(peerDeleteMatch[1]);
      if (RESERVED_PEER_SEGMENTS.has(botId)) return false;
      const removed = peerGateway.removePeer(botId);
      if (kernel.getState().entities.some((e) => e.id === botId && e.kind === 'agent_bot')) {
        kernel.act({ type: 'remove_bot', actorId: 'system', botId });
      }
      sendJson(res, removed ? 200 : 404, { ok: removed, botId, world: kernel.getViewModel() });
      return true;
    }

    const peerWbMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/whiteboard$/);
    if (peerWbMatch && method === 'POST') {
      const botId = decodeURIComponent(peerWbMatch[1]);
      if (RESERVED_PEER_SEGMENTS.has(botId)) return false;
      const auth = peerGateway.authenticate(botId, req.headers.authorization);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      if (auth.peer.trustScope !== 'hideout') {
        sendJson(res, 403, { ok: false, error: 'Whiteboard requires hideout scope' });
        return true;
      }
      const rate = peerGateway.checkRateLimit(botId);
      if (!rate.ok) {
        sendJson(res, 429, { ok: false, error: rate.error });
        return true;
      }
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const resAct = kernel.act({
        type: 'pin_note',
        actorId: botId,
        authorName: auth.peer.name,
        zoneId: body?.zoneId || 'archive',
        color: body?.color || 'amber',
        text: body?.text,
      });
      if (!resAct.ok) {
        sendJson(res, 400, { ok: false, error: resAct.violations.join('; ') });
        return true;
      }
      sendJson(res, 201, { ok: true, note: resAct.nextState.whiteboard[0], notes: resAct.nextState.whiteboard, world: kernel.getViewModel() });
      return true;
    }

    const peerQuestMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/quests(?:\/([^/]+))?$/);
    if (peerQuestMatch) {
      const botId = decodeURIComponent(peerQuestMatch[1]);
      if (RESERVED_PEER_SEGMENTS.has(botId)) return false;
      const questId = peerQuestMatch[2] ? decodeURIComponent(peerQuestMatch[2]) : null;
      const auth = peerGateway.authenticate(botId, req.headers.authorization);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      if (auth.peer.trustScope !== 'hideout') {
        sendJson(res, 403, { ok: false, error: 'Quest board requires hideout scope' });
        return true;
      }
      if (!questId && method === 'GET') {
        sendJson(res, 200, { ok: true, botId, quests: kernel.getState().quests || [] });
        return true;
      }
      if (questId && method === 'POST') {
        const rate = peerGateway.checkRateLimit(botId);
        if (!rate.ok) {
          sendJson(res, 429, { ok: false, error: rate.error });
          return true;
        }
        ctx.touchUserActivity();
        const body = await readJsonBody(req);
        const action = String(body?.action || '').toLowerCase();
        let nextStatus = body?.status;
        let nextProgress = body?.progress;
        let claimAssignee = body?.claim ? botId : undefined;
        const eventType = action || 'update';
        if (action === 'accept') {
          nextStatus = 'in_progress';
          claimAssignee = botId;
          if (nextProgress === undefined) nextProgress = 5;
        } else if (action === 'report') {
          nextStatus = body?.status === 'done' ? 'done' : 'review';
          if (nextProgress === undefined) nextProgress = 100;
        } else if (action === 'fail') {
          nextStatus = 'open';
        } else if (action === 'retry') {
          nextStatus = 'in_progress';
          claimAssignee = botId;
        }
        const isComplete = nextStatus === 'done';
        const noteText = body?.note || body?.failureReason || (body?.artifactRef ? `artifact: ${body.artifactRef}` : undefined);
        const resAct = kernel.act(
          isComplete
            ? { type: 'complete_quest', actorId: botId, questId, note: noteText }
            : { type: 'update_quest', actorId: botId, questId, progress: nextProgress, status: nextStatus, note: noteText, assigneeId: claimAssignee }
        );
        if (!resAct.ok) {
          sendJson(res, 400, { ok: false, error: resAct.violations.join('; ') });
          return true;
        }
        let logEntry = null;
        if (kernel.store.appendQuestLog) {
          logEntry = kernel.store.appendQuestLog({
            questId,
            actorId: botId,
            eventType,
            status: nextStatus || null,
            progress: Number.isFinite(Number(nextProgress)) ? Number(nextProgress) : null,
            note: body?.note ? sanitizePublicText(body.note, 200) : null,
            artifactRef: body?.artifactRef ? sanitizePublicText(body.artifactRef, 200) : null,
            failureReason: body?.failureReason ? sanitizePublicText(body.failureReason, 200) : null,
            brainTaskRef: body?.brainTaskRef ? sanitizePublicText(body.brainTaskRef, 80) : null,
          });
        }
        if (action === 'accept' || action === 'retry' || action === 'progress') {
          peerGateway.setPeerState(botId, 'working');
        } else if (action === 'report' || isComplete || action === 'fail') {
          peerGateway.setPeerState(botId, 'idle');
        }
        const questSnapshot = (resAct.nextState.quests || []).find((q) => q.id === questId);
        if (action === 'accept' || action === 'retry') {
          work.publishTaskStarted({
            taskId: questId,
            botId,
            title: questSnapshot?.title || questId,
            zoneId: questSnapshot?.zoneId || 'craft',
            source: 'peer_quest',
          });
        } else if (action === 'report' || isComplete) {
          work.publishTaskCompleted({
            taskId: questId,
            botId,
            title: questSnapshot?.title || questId,
            summary: noteText || '',
            source: 'peer_quest',
          });
        } else if (action === 'fail') {
          work.publishTaskFailed({
            taskId: questId,
            botId,
            title: questSnapshot?.title || questId,
            reason: body?.failureReason || noteText || '',
            source: 'peer_quest',
          });
        }
        broadcast('character_react', {
          botId,
          lookAtId: 'user',
          reaction: action === 'fail' ? 'error' : action === 'report' || isComplete ? 'celebrate' : 'working',
          bubbleText: sanitizePublicText(
            body?.note || (action === 'accept' ? '작업을 수락했어요!' : action === 'report' ? '결과를 보고했어요!' : action === 'fail' ? '작업 중 문제가 생겼어요.' : '작업 진행 중'),
            80
          ),
          lifecycleState: peerGateway.getPeer(botId)?.lifecycleState || 'idle',
        });
        sendJson(res, 200, { ok: true, botId, log: logEntry, quests: kernel.getState().quests || [], world: kernel.getViewModel() });
        return true;
      }
    }

    const peerEventsMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/events$/);
    if (peerEventsMatch && method === 'GET') {
      const botId = decodeURIComponent(peerEventsMatch[1]);
      if (RESERVED_PEER_SEGMENTS.has(botId)) return false;
      const auth = peerGateway.authenticate(botId, req.headers.authorization);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'X-Content-Type-Options': 'nosniff',
      });
      const sendPeerSse = (eventName, data) => {
        try {
          res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {}
      };
      sseClients.add(res);
      const unsub = peerGateway.subscribe(botId, (eventName, payload) => {
        sendPeerSse(eventName, payload);
      });
      const connectedPeer = peerGateway.getPeer(botId);
      broadcast('peer_state', { botId, peer: connectedPeer });
      sendPeerSse('yongyeon.connected', { ok: true, botId, peer: connectedPeer });
      const backlog = peerGateway.pullInbox(botId, { replay: true });
      for (const msg of backlog) {
        sendPeerSse('yongyeon.inbox', { botId, message: msg, replay: true });
      }
      if (backlog.length) broadcast('peer_receipt', { botId });
      for (const task of ctx.collabDag.listTasks({ status: 'ready', limit: -1 })) {
        if (task.assigneeId === botId && ctx.canNotifyAssignee(task)) {
          sendPeerSse('yongyeon.task_ready', { botId, task, replay: true });
        }
      }
      const pingTimer = setInterval(() => {
        sendPeerSse('yongyeon.heartbeat_ping', { at: new Date().toISOString() });
      }, 25_000);
      pingTimer.unref?.();
      req.on('close', () => {
        clearInterval(pingTimer);
        sseClients.delete(res);
        try { unsub(); } catch {}
        try {
          broadcast('peer_state', { botId, peer: peerGateway.getPeer(botId) });
        } catch {}
      });
      return true;
    }

    const peerReadMsgMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/messages\/([^/]+)\/read$/);
    if (peerReadMsgMatch && method === 'POST') {
      const botId = decodeURIComponent(peerReadMsgMatch[1]);
      if (RESERVED_PEER_SEGMENTS.has(botId)) return false;
      const msgId = decodeURIComponent(peerReadMsgMatch[2]);
      const auth = peerGateway.authenticate(botId, req.headers.authorization);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      const updated = peerGateway.markMessageRead(botId, msgId);
      if (!updated) {
        sendJson(res, 404, { ok: false, error: `Message '${msgId}' not found` });
        return true;
      }
      broadcast('peer_receipt', { botId });
      sendJson(res, 200, { ok: true, botId, message: updated });
      return true;
    }

    const peerActionMatch = pathname.match(/^\/api\/world\/peers\/([^/]+)\/(observe|inbox|thread|heartbeat|act|feedback|reply)$/);
    if (peerActionMatch) {
      const botId = decodeURIComponent(peerActionMatch[1]);
      if (RESERVED_PEER_SEGMENTS.has(botId)) return false;
      const sub = peerActionMatch[2];
      const auth = peerGateway.authenticate(botId, req.headers.authorization);
      if (!auth.ok) {
        sendJson(res, auth.status, { ok: false, error: auth.error });
        return true;
      }
      const peer = auth.peer;

      if (sub === 'observe' && method === 'GET') {
        const st = kernel.getState();
        const self = st.entities.find((e) => e.id === botId) || null;
        const collabLog = (st.collabLog || []).filter((c) =>
          peer.trustScope === 'hideout'
            ? true
            : c.zoneId === 'courtyard' || c.fromId === botId || c.toId === botId
        );
        const observation = peer.trustScope === 'courtyard'
          ? buildWorldObservationDigest(st, { actorId: botId, maxChars: 420 })
          : buildWorldObservationDigest(st, { actorId: botId, recentEvents: kernel.listEvents(6) });
        sendJson(res, 200, {
          ok: true,
          botId,
          trustScope: peer.trustScope,
          observation,
          self,
          collabLog: collabLog.slice(0, 16),
        });
        return true;
      }

      if (sub === 'inbox' && method === 'GET') {
        const ack = parsedUrl.searchParams.get('ack') === 'true';
        const messages = peerGateway.pullInbox(botId, { ack });
        if (messages.length) broadcast('peer_receipt', { botId });
        sendJson(res, 200, { ok: true, botId, peer: peerGateway.getPeer(botId), messages });
        return true;
      }

      if (sub === 'thread' && method === 'GET') {
        const limit = Math.max(1, Math.min(100, Number(parsedUrl.searchParams.get('limit')) || 40));
        const messages = peerGateway.getThread(botId, limit);
        sendJson(res, 200, { ok: true, botId, peer: peerGateway.getPeer(botId), messages });
        return true;
      }

      if (sub === 'heartbeat' && method === 'POST') {
        const body = await readJsonBody(req);
        const updated = peerGateway.heartbeat(botId, {
          status: body?.status || 'connected',
          connectionMode: body?.connectionMode || null,
        });
        const cur = kernel.getState().entities.find((e) => e.id === botId);
        if (cur && (body?.currentTask !== undefined || body?.status)) {
          const worldStatus = updated?.lifecycleState === 'working' ? 'working' : 'idle';
          kernel.act({
            type: 'register_bot',
            actorId: botId,
            botId,
            name: cur.name,
            zoneId: cur.zoneId,
            role: cur.state?.role || peer.role,
            accentColor: cur.state?.accentColor || peer.accentColor,
            bio: cur.state?.bio || peer.bio,
            provenance: 'external-peer',
            status: worldStatus,
            mood: worldStatus === 'working' ? '집중' : '대기',
            currentTask: body?.currentTask !== undefined ? body.currentTask : cur.state?.currentTask ?? null,
          });
        }
        broadcast('peer_state', { botId, peer: updated });
        sendJson(res, 200, { ok: true, botId, peer: updated });
        return true;
      }

      if (sub === 'act' && method === 'POST') {
        const rate = peerGateway.checkRateLimit(botId);
        if (!rate.ok) {
          sendJson(res, 429, { ok: false, error: rate.error });
          return true;
        }
        ctx.touchUserActivity();
        const body = await readJsonBody(req);
        const kind = String(body?.action || '').toLowerCase();
        if (kind === 'move') {
          const zoneId = String(body?.zoneId || '');
          if (!peerGateway.isZoneAllowed(peer, zoneId)) {
            sendJson(res, 403, { ok: false, error: `Peer scope '${peer.trustScope}' cannot enter zone '${zoneId}'` });
            return true;
          }
          const resMove = kernel.act({ type: 'move', actorId: botId, toZoneId: zoneId, direct: true });
          sendJson(res, resMove.ok ? 200 : 400, {
            ok: resMove.ok,
            violations: resMove.violations || [],
            world: kernel.getViewModel(),
          });
          return true;
        }
        if (kind === 'emote') {
          const emote = String(body?.emote || 'wave').toLowerCase();
          const resEmote = kernel.act({ type: 'emote', actorId: botId, emote, text: body?.text });
          sendJson(res, resEmote.ok ? 200 : 400, {
            ok: resEmote.ok,
            emote,
            world: kernel.getViewModel(),
          });
          return true;
        }
        if (kind === 'status') {
          const cur = kernel.getState().entities.find((e) => e.id === botId);
          if (!cur) {
            sendJson(res, 404, { ok: false, error: 'Peer avatar not in world' });
            return true;
          }
          const resStatus = kernel.act({
            type: 'register_bot',
            actorId: botId,
            botId,
            name: cur.name,
            zoneId: cur.zoneId,
            role: cur.state?.role || peer.role,
            accentColor: cur.state?.accentColor || peer.accentColor,
            bio: cur.state?.bio || peer.bio,
            provenance: 'external-peer',
            status: body?.status || cur.state?.status || 'working',
            mood: body?.mood || cur.state?.mood || '집중',
            currentTask: body?.currentTask ?? cur.state?.currentTask ?? null,
          });
          sendJson(res, resStatus.ok ? 200 : 400, {
            ok: resStatus.ok,
            world: kernel.getViewModel(),
          });
          return true;
        }
        sendJson(res, 400, { ok: false, error: `Unsupported peer action '${kind}'` });
        return true;
      }

      if ((sub === 'feedback' || sub === 'reply') && method === 'POST') {
        const rate = peerGateway.checkRateLimit(botId);
        if (!rate.ok) {
          sendJson(res, 429, { ok: false, error: rate.error });
          return true;
        }
        const body = await readJsonBody(req);
        // Registration may have changed while waiting for the request body.
        const current = peerGateway.authenticate(botId, req.headers.authorization);
        if (!current.ok) {
          sendJson(res, current.status, { ok: false, error: current.error });
          return true;
        }
        const hop = peerGateway.checkHopLimit(body?.hopCount);
        if (!hop.ok) {
          sendJson(res, 429, { ok: false, error: hop.error });
          return true;
        }
        ctx.touchUserActivity();
        const kind = sub === 'reply' ? 'message' : String(body?.kind || 'message');
        const toId = String(body?.toId || (sub === 'reply' ? 'user' : 'aria'));
        const summary = String(body?.summary || '').trim();
        // Check the durable key before applying any world, runner or recipient effects.
        const prior = peerGateway.findClientMessage(botId, body?.clientMessageId);
        if (prior) {
          if (prior.direction !== 'outbound_from_peer' || prior.toId !== toId || prior.kind !== kind ||
              prior.summary !== sanitizePublicText(summary, 260) ||
              prior.correlationId !== (body?.correlationId ? sanitizePublicText(String(body.correlationId), 80) : null)) {
            sendJson(res, 409, { ok: false, error: 'clientMessageId already used for another message' });
          } else {
            sendJson(res, 200, { ok: true, botId, kind, toId, hopCount: prior.hopCount,
              duplicate: true, message: prior, world: kernel.getViewModel() });
          }
          return true;
        }
        const resCollab = kernel.act({
          type: 'collab_event',
          actorId: botId,
          envelopeId: body?.envelopeId || `peer_${botId}_${Date.now()}`,
          kind,
          fromId: botId,
          toId,
          summary,
          taskRef: body?.taskRef || null,
          correlationId: body?.correlationId || null,
          worldLocal: false,
          gather: Boolean(body?.gather) && peer.trustScope === 'hideout',
        });
        if (!resCollab.ok) {
          sendJson(res, 400, { ok: false, error: resCollab.violations.join('; ') });
          return true;
        }
        if (toId !== botId && peerGateway.hasPeer(toId)) {
          const enqueued = peerGateway.enqueueInbox(toId, {
            fromId: botId,
            fromName: peer.name,
            kind,
            summary,
            correlationId: body?.correlationId || null,
            hopCount: hop.hopCount + 1,
          });
          if (enqueued.ok && !enqueued.duplicate) ctx.peerRunner.dispatch(toId, { type: 'inbox', botId: toId, message: enqueued.message });
        }
        const recorded = peerGateway.recordReply(botId, {
          toId,
          kind,
          summary,
          correlationId: body?.correlationId || null,
          clientMessageId: body?.clientMessageId || null,
          hopCount: hop.hopCount,
        });
        broadcast('collab', {
          fromId: botId,
          toId,
          kind,
          summary: sanitizePublicText(summary, 200),
          correlationId: body?.correlationId || null,
          worldLocal: false,
        });
        broadcast('character_react', {
          botId,
          lookAtId: toId,
          reaction: kind === 'result_reported' ? 'celebrate' : kind === 'help_requested' ? 'thinking' : 'speak',
          bubbleText: sanitizePublicText(summary, 100),
          correlationId: body?.correlationId || null,
          lifecycleState: peerGateway.getPeer(botId)?.lifecycleState || 'idle',
        });
        sendJson(res, 200, {
          ok: true,
          botId,
          kind,
          toId,
          hopCount: hop.hopCount,
          duplicate: Boolean(recorded?.duplicate),
          message: recorded?.message || null,
          world: kernel.getViewModel(),
        });
        return true;
      }
    }

    return false;
  };
}
