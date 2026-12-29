// apps/yongyeon/src/server/routes/collab.js
// Spatial gathering, shared artifact blackboard, task DAG, collab rooms, and peer runner control routes.

import { sanitizePublicText } from '../../kernel/rules.js';
import { readJsonBody, sendJson } from '../http-utils.js';

export function createCollabRouter(ctx) {
  const { kernel, work, peerGateway, peerRunner, collabRooms, collabDag, broadcast } = ctx;

  return async function handleCollabRoute(req, res, { pathname, method, parsedUrl }) {
    if (
      pathname !== '/api/world/hideout/gather' &&
      !pathname.startsWith('/api/world/artifacts') &&
      !pathname.startsWith('/api/world/dag/') &&
      !pathname.startsWith('/api/world/rooms') &&
      !pathname.startsWith('/api/world/peers/runner/')
    ) {
      return false;
    }

    if (pathname === '/api/world/hideout/gather' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const zoneId = String(body?.zoneId || 'pond').trim();
      const validZones = new Set(['pond', 'nest', 'archive', 'craft', 'observatory', 'courtyard']);
      if (!validZones.has(zoneId)) {
        sendJson(res, 400, { ok: false, error: `Invalid zoneId '${zoneId}'` });
        return true;
      }
      const callerBotId = body?.callerBotId ? String(body.callerBotId).trim() : null;
      if (req.headers.authorization && callerBotId) {
        const auth = peerGateway.authenticate(callerBotId, req.headers.authorization);
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error });
          return true;
        }
        if (!peerGateway.isZoneAllowed(auth.peer, zoneId)) {
          sendJson(res, 403, { ok: false, error: `Peer scope '${auth.peer.trustScope}' cannot gather in '${zoneId}'` });
          return true;
        }
      }
      const topic = sanitizePublicText(body?.topic || '함께 모여 협업 논의', 140);
      const requestedIds = Array.isArray(body?.botIds) && body.botIds.length > 0
        ? body.botIds.map((s) => String(s).trim()).filter(Boolean)
        : null;
      const allBots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
      const targetBots = requestedIds ? allBots.filter((b) => requestedIds.includes(b.id)) : allBots;
      const gathered = [];
      const skipped = [];
      for (const bot of targetBots) {
        if (peerGateway.hasPeer(bot.id)) {
          const meta = peerGateway.getPeer(bot.id);
          if (!peerGateway.isZoneAllowed(meta, zoneId)) {
            skipped.push({ botId: bot.id, name: bot.name, reason: `scope_${meta?.trustScope || 'courtyard'}_locked` });
            continue;
          }
        }
        const moved = kernel.act({ type: 'move', actorId: bot.id, toZoneId: zoneId, direct: true });
        if (moved.ok) {
          gathered.push({ botId: bot.id, name: bot.name, zoneId });
          if (peerGateway.hasPeer(bot.id)) {
            peerGateway.emitEvent(bot.id, 'yongyeon.gather', {
              botId: bot.id,
              zoneId,
              topic,
              participants: targetBots.map((b) => b.id),
              at: new Date().toISOString(),
            });
          }
          const lookPartner = gathered.length > 1 ? gathered[0].botId : 'aria';
          broadcast('character_react', {
            botId: bot.id,
            lookAtId: lookPartner,
            reaction: 'wave',
            bubbleText: sanitizePublicText(`${topic} 모임에 합류해요!`, 80),
            lifecycleState: peerGateway.getPeer(bot.id)?.lifecycleState || 'idle',
          });
        } else {
          skipped.push({ botId: bot.id, name: bot.name, reason: moved.violations?.join('; ') || 'move_failed' });
        }
      }
      if (gathered.length > 0) {
        kernel.act({
          type: 'collab_event',
          actorId: 'user',
          envelopeId: `gather_${Date.now()}`,
          kind: 'message',
          fromId: 'user',
          toId: 'all',
          summary: `[집결:${zoneId}] ${topic} (${gathered.map((g) => g.name).join(', ')})`,
          worldLocal: true,
        });
        broadcast('collab', {
          fromId: 'user',
          toId: gathered[0].botId,
          kind: 'task_assigned',
          summary: sanitizePublicText(`[집결:${zoneId}] ${topic}`, 180),
          worldLocal: true,
        });
      }
      sendJson(res, 200, {
        ok: true,
        zoneId,
        topic,
        gathered,
        skipped,
        world: kernel.getViewModel(),
      });
      return true;
    }

    if (pathname === '/api/world/artifacts' && method === 'GET') {
      const roomId = parsedUrl.searchParams.get('roomId') || null;
      const questId = parsedUrl.searchParams.get('questId') || null;
      sendJson(res, 200, { ok: true, artifacts: collabDag.listArtifacts({ roomId, questId }) });
      return true;
    }

    if (pathname === '/api/world/artifacts' && method === 'POST') {
      const body = await readJsonBody(req, 128 * 1024);
      try {
        const artifact = collabDag.publishArtifact(body || {});
        broadcast('artifact', { artifact });
        sendJson(res, 201, { ok: true, artifact });
      } catch (err) {
        sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
      return true;
    }

    const artifactDetailMatch = pathname.match(/^\/api\/world\/artifacts\/([^/]+)$/);
    if (artifactDetailMatch && method === 'GET') {
      const id = decodeURIComponent(artifactDetailMatch[1]);
      const artifact = collabDag.getArtifact(id);
      if (!artifact) {
        sendJson(res, 404, { ok: false, error: `Artifact '${id}' not found` });
        return true;
      }
      sendJson(res, 200, { ok: true, artifact });
      return true;
    }

    if (pathname === '/api/world/dag/tasks' && method === 'GET') {
      const roomId = parsedUrl.searchParams.get('roomId') || null;
      const status = parsedUrl.searchParams.get('status') || null;
      sendJson(res, 200, { ok: true, tasks: collabDag.listTasks({ roomId, status }) });
      return true;
    }

    if (pathname === '/api/world/dag/tasks' && method === 'POST') {
      const body = await readJsonBody(req);
      try {
        const task = collabDag.createTask(body || {});
        if (task.status === 'ready' && task.assigneeId && peerGateway.hasPeer(task.assigneeId)) {
          peerGateway.emitEvent(task.assigneeId, 'yongyeon.task_ready', { botId: task.assigneeId, task });
          peerRunner.dispatch(task.assigneeId, { type: 'task_ready', botId: task.assigneeId, task });
        }
        broadcast('dag_task', { task });
        sendJson(res, 201, { ok: true, task });
      } catch (err) {
        sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
      return true;
    }

    const dagActionMatch = pathname.match(/^\/api\/world\/dag\/tasks\/([^/]+)\/(start|complete|approve|fail|retry)$/);
    if (dagActionMatch && method === 'POST') {
      const taskId = decodeURIComponent(dagActionMatch[1]);
      const op = dagActionMatch[2];
      const body = await readJsonBody(req);
      try {
        if (op === 'start') {
          const task = collabDag.startTask(taskId, { actorId: body?.actorId || null });
          if (task.assigneeId) {
            peerGateway.setPeerState(task.assigneeId, 'working');
            broadcast('character_react', {
              botId: task.assigneeId,
              lookAtId: 'user',
              reaction: 'working',
              bubbleText: sanitizePublicText(`작업 시작: ${task.title}`, 80),
              lifecycleState: 'working',
            });
          }
          work.publishTaskStarted({
            taskId: task.id,
            botId: task.assigneeId || null,
            title: task.title || '',
            zoneId: 'craft',
            source: 'dag',
          });
          broadcast('dag_task', { task });
          sendJson(res, 200, { ok: true, task });
          return true;
        }
        if (op === 'complete' || op === 'approve') {
          const resDag = op === 'approve'
            ? collabDag.approveTask(taskId)
            : collabDag.completeTask(taskId, { outputArtifactId: body?.outputArtifactId || null });
          const { task, unblockedTasks } = resDag;
          if (task.assigneeId) {
            peerGateway.setPeerState(task.assigneeId, 'idle');
            broadcast('character_react', {
              botId: task.assigneeId,
              lookAtId: task.reviewerId || 'user',
              reaction: task.status === 'done' ? 'celebrate' : 'speak',
              bubbleText: sanitizePublicText(
                task.status === 'review' ? `검토 요청: ${task.title}` : `완료: ${task.title}`,
                80
              ),
              lifecycleState: 'idle',
            });
          }
          work.publishTaskCompleted({
            taskId: task.id,
            botId: task.assigneeId || null,
            reviewerId: task.reviewerId || null,
            title: task.title || '',
            source: 'dag',
          });
          for (const nextTask of unblockedTasks) {
            work.publishDagHandoff({
              fromTaskId: task.id,
              nextTaskId: nextTask.id,
              assigneeId: nextTask.assigneeId || null,
              title: nextTask.title || '',
            });
            if (nextTask.assigneeId && peerGateway.hasPeer(nextTask.assigneeId)) {
              peerGateway.emitEvent(nextTask.assigneeId, 'yongyeon.task_ready', {
                botId: nextTask.assigneeId,
                task: nextTask,
              });
              peerRunner.dispatch(nextTask.assigneeId, {
                type: 'task_ready',
                botId: nextTask.assigneeId,
                task: nextTask,
              });
            }
            broadcast('dag_task', { task: nextTask, unblockedBy: task.id });
          }
          broadcast('dag_task', { task });
          sendJson(res, 200, { ok: true, task, unblockedTasks });
          return true;
        }
        if (op === 'fail') {
          const task = collabDag.failTask(taskId, { reason: body?.reason || 'task_failed' });
          if (task.assigneeId) {
            peerGateway.setPeerState(task.assigneeId, 'idle');
            broadcast('character_react', {
              botId: task.assigneeId,
              lookAtId: 'user',
              reaction: 'error',
              bubbleText: sanitizePublicText(`실패: ${task.failureReason}`, 80),
              lifecycleState: 'idle',
            });
          }
          work.publishTaskFailed({
            taskId: task.id,
            botId: task.assigneeId || null,
            title: task.title || '',
            reason: task.failureReason || '',
            source: 'dag',
          });
          broadcast('dag_task', { task });
          sendJson(res, 200, { ok: true, task });
          return true;
        }
        if (op === 'retry') {
          const task = collabDag.retryTask(taskId);
          if (task.status === 'ready' && task.assigneeId && peerGateway.hasPeer(task.assigneeId)) {
            peerGateway.emitEvent(task.assigneeId, 'yongyeon.task_ready', { botId: task.assigneeId, task });
            peerRunner.dispatch(task.assigneeId, { type: 'task_ready', botId: task.assigneeId, task });
          }
          broadcast('dag_task', { task });
          sendJson(res, 200, { ok: true, task });
          return true;
        }
      } catch (err) {
        sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
      return true;
    }

    if (pathname === '/api/world/rooms' && method === 'GET') {
      sendJson(res, 200, { ok: true, rooms: collabRooms.listRooms(30) });
      return true;
    }

    if (pathname === '/api/world/rooms' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const zoneId = String(body?.zoneId || 'pond').trim();
      const requested = Array.isArray(body?.participants) && body.participants.length > 0
        ? body.participants.map((s) => String(s).trim()).filter(Boolean)
        : kernel.getState().entities.filter((e) => e.kind === 'agent_bot').map((b) => b.id);
      const allowedParticipants = [];
      const skipped = [];
      for (const pid of requested) {
        if (peerGateway.hasPeer(pid)) {
          const meta = peerGateway.getPeer(pid);
          if (!peerGateway.isZoneAllowed(meta, zoneId)) {
            skipped.push({ botId: pid, reason: `scope_${meta?.trustScope || 'courtyard'}_locked` });
            continue;
          }
        }
        allowedParticipants.push(pid);
      }
      const room = collabRooms.createRoom({
        id: body?.id,
        topic: body?.topic,
        zoneId,
        participants: allowedParticipants,
        maxTurns: body?.maxTurns,
        questId: body?.questId,
      });
      // Automatically gather permitted bots into the room's zone
      for (const pid of allowedParticipants) {
        const ent = kernel.getState().entities.find((e) => e.id === pid && e.kind === 'agent_bot');
        if (ent) {
          kernel.act({ type: 'move', actorId: pid, toZoneId: room.zoneId, direct: true });
          broadcast('character_react', {
            botId: pid,
            lookAtId: allowedParticipants[0] === pid ? 'aria' : allowedParticipants[0],
            reaction: 'wave',
            bubbleText: sanitizePublicText(`회의실 입장: ${room.topic}`, 80),
            lifecycleState: peerGateway.getPeer(pid)?.lifecycleState || 'idle',
          });
        }
        if (peerGateway.hasPeer(pid)) {
          peerGateway.emitEvent(pid, 'yongyeon.room_open', { botId: pid, room });
        }
      }
      broadcast('room_state', { room });
      sendJson(res, 201, { ok: true, room, skipped, world: kernel.getViewModel() });
      return true;
    }

    const roomControlMatch = pathname.match(/^\/api\/world\/rooms\/([^/]+)\/control$/);
    if (roomControlMatch && method === 'POST') {
      const roomId = decodeURIComponent(roomControlMatch[1]);
      const body = await readJsonBody(req);
      try {
        const room = collabRooms.controlRoom(roomId, body?.action, { summary: body?.summary });
        for (const pid of room.participants || []) {
          if (peerGateway.hasPeer(pid)) {
            peerGateway.emitEvent(pid, 'yongyeon.room_state', { botId: pid, room });
          }
        }
        broadcast('room_state', { room });
        sendJson(res, 200, { ok: true, room });
      } catch (err) {
        sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
      return true;
    }

    const roomMessagesMatch = pathname.match(/^\/api\/world\/rooms\/([^/]+)\/messages$/);
    if (roomMessagesMatch && method === 'POST') {
      ctx.touchUserActivity();
      const roomId = decodeURIComponent(roomMessagesMatch[1]);
      const body = await readJsonBody(req);
      const fromId = String(body?.fromId || 'user').trim();
      let fromName = body?.fromName ? String(body.fromName) : (fromId === 'user' ? '주인님' : fromId);
      if (fromId !== 'user' && fromId !== 'aria') {
        if (peerGateway.hasPeer(fromId) || req.headers.authorization) {
          const auth = peerGateway.authenticate(fromId, req.headers.authorization);
          if (!auth.ok) {
            sendJson(res, auth.status, { ok: false, error: auth.error });
            return true;
          }
          const rate = peerGateway.checkRateLimit(fromId);
          if (!rate.ok) {
            sendJson(res, 429, { ok: false, error: rate.error });
            return true;
          }
          fromName = auth.peer.name;
          const curRoom = collabRooms.getRoom(roomId, { includeMessages: false });
          if (curRoom && !curRoom.participants.includes(fromId)) {
            sendJson(res, 403, { ok: false, error: `Peer '${fromId}' is not a participant of room '${roomId}'` });
            return true;
          }
        }
      }
      try {
        const posted = collabRooms.postMessage(roomId, {
          fromId,
          fromName,
          body: body?.body || body?.summary || '',
          nextSpeakerId: body?.nextSpeakerId || null,
          clientMessageId: body?.clientMessageId || null,
        });
        if (!posted.duplicate) {
          const { room, message } = posted;
          broadcast('room_message', { room, message });
          work.publishRoomMessage({
            roomId,
            fromId,
            nextSpeakerId: message.nextSpeakerId || null,
            body: message.body || '',
            autoClosed: Boolean(posted.autoClosed),
          });
          if (fromId !== 'user' && fromId !== 'aria') {
            broadcast('character_react', {
              botId: fromId,
              lookAtId: message.nextSpeakerId || 'user',
              reaction: posted.autoClosed ? 'celebrate' : 'speak',
              bubbleText: sanitizePublicText(message.body, 96),
              lifecycleState: peerGateway.getPeer(fromId)?.lifecycleState || 'idle',
            });
          }
          if (message.nextSpeakerId && peerGateway.hasPeer(message.nextSpeakerId) && !posted.autoClosed) {
            peerGateway.emitEvent(message.nextSpeakerId, 'yongyeon.room_message', {
              botId: message.nextSpeakerId,
              room,
              message,
            });
            peerRunner.dispatch(message.nextSpeakerId, {
              type: 'room_message',
              botId: message.nextSpeakerId,
              room,
              message,
            });
          }
          for (const pid of room.participants || []) {
            if (pid !== fromId && pid !== message.nextSpeakerId && peerGateway.hasPeer(pid)) {
              peerGateway.emitEvent(pid, 'yongyeon.room_message', { botId: pid, room, message });
            }
          }
        }
        sendJson(res, 200, posted);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
      return true;
    }

    const roomDetailMatch = pathname.match(/^\/api\/world\/rooms\/([^/]+)$/);
    if (roomDetailMatch && method === 'GET') {
      const roomId = decodeURIComponent(roomDetailMatch[1]);
      const room = collabRooms.getRoom(roomId);
      if (!room) {
        sendJson(res, 404, { ok: false, error: `Room '${roomId}' not found` });
        return true;
      }
      sendJson(res, 200, { ok: true, room });
      return true;
    }

    if (pathname === '/api/world/peers/runner/status' && method === 'GET') {
      sendJson(res, 200, { ok: true, runner: peerRunner.getStatus() });
      return true;
    }

    if (pathname === '/api/world/peers/runner/kill' && method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body?.action || 'pause').toLowerCase();
      const status = action === 'resume'
        ? peerRunner.resumeAll()
        : peerRunner.pauseAll(sanitizePublicText(body?.reason || 'manual_kill_switch', 64));
      broadcast('peer_state', { runnerPaused: status.paused });
      sendJson(res, 200, { ok: true, runner: status });
      return true;
    }

    return false;
  };
}
