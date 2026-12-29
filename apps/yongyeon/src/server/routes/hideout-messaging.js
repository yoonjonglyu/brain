// apps/yongyeon/src/server/routes/hideout-messaging.js
// Hideout broadcast/1:1 chat, Ed25519 passports, unified agent roster, whiteboard, local bots, and quest board routes.

import { replyAsHideoutBot } from '../../embodiment/hideout-crew.js';
import { sanitizePublicText } from '../../kernel/rules.js';
import { readJsonBody, sendJson } from '../http-utils.js';

export function createHideoutMessagingRouter(ctx) {
  const { kernel, peerGateway, peerRunner, passportAuthority, broadcast } = ctx;

  return async function handleHideoutMessagingRoute(req, res, { pathname, method, parsedUrl }) {
    if (pathname === '/api/world/hideout/broadcast' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const message = String(body?.message || '').trim();
      if (!message) {
        sendJson(res, 400, { ok: false, error: 'message is required' });
        return true;
      }
      const baseClientId = body?.clientMessageId ? String(body.clientMessageId).trim().slice(0, 56) : null;
      const bots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
      kernel.act({ type: 'speak', actorId: 'user', text: `@전체 ${message}` });
      kernel.act({
        type: 'collab_event',
        actorId: 'user',
        envelopeId: baseClientId ? `bcast_${baseClientId}` : `bcast_${Date.now()}`,
        kind: 'message',
        fromId: 'user',
        toId: 'all',
        summary: message,
        worldLocal: true,
      });
      const results = [];
      let realtimeCount = 0;
      let queuedOfflineCount = 0;
      for (const bot of bots) {
        if (peerGateway.hasPeer(bot.id)) {
          const enq = peerGateway.enqueueInbox(bot.id, {
            fromId: 'user',
            fromName: '주인님',
            kind: 'message',
            summary: message,
            clientMessageId: baseClientId ? `${baseClientId}:${bot.id}` : null,
            hopCount: 0,
          });
          const meta = peerGateway.getPeer(bot.id);
          if (meta?.canReceiveRealtime) realtimeCount += 1;
          else queuedOfflineCount += 1;
          results.push({
            botId: bot.id,
            name: bot.name,
            external: true,
            duplicate: Boolean(enq.duplicate),
            status: enq.message?.status || 'sent',
            connectionMode: meta?.connectionMode || 'on_demand',
            lifecycleState: meta?.lifecycleState || 'registered',
          });
          broadcast('character_react', {
            botId: bot.id,
            lookAtId: 'user',
            reaction: meta?.canReceiveRealtime ? 'thinking' : 'wave',
            bubbleText: meta?.canReceiveRealtime ? '전체 메시지 확인 중...' : '수신함에 보관됨',
            correlationId: enq.message?.correlationId || enq.message?.id || null,
            lifecycleState: meta?.lifecycleState || 'registered',
          });
        } else {
          realtimeCount += 1;
          results.push({
            botId: bot.id,
            name: bot.name,
            external: false,
            duplicate: false,
            status: 'delivered',
            connectionMode: 'builtin',
            lifecycleState: bot.state?.status === 'working' ? 'working' : 'idle',
          });
          broadcast('character_react', {
            botId: bot.id,
            lookAtId: 'user',
            reaction: 'wave',
            bubbleText: '네, 들었어요!',
            lifecycleState: bot.state?.status === 'working' ? 'working' : 'idle',
          });
        }
      }
      broadcast('collab', {
        fromId: 'user',
        toId: 'all',
        kind: 'message',
        summary: sanitizePublicText(message, 200),
        worldLocal: true,
      });
      sendJson(res, 200, {
        ok: true,
        deliveredCount: results.length,
        realtimeCount,
        queuedOfflineCount,
        bots: results,
        reply: `전체 메시지 전달 완료 (${results.length}명: 실시간 ${realtimeCount} · 수신함 보관 ${queuedOfflineCount})`,
        world: kernel.getViewModel(),
      });
      return true;
    }

    if (pathname === '/api/world/hideout/chat' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const botId = String(body?.botId || '').trim();
      const message = String(body?.message || '').trim() || '지금 어떤 작업 중이야?';
      const bot = kernel.getState().entities.find((e) => e.id === botId && e.kind === 'agent_bot');
      if (!bot) {
        sendJson(res, 404, { ok: false, error: `Unknown agent_bot '${botId}'` });
        return true;
      }
      kernel.act({ type: 'speak', actorId: 'user', text: `@${bot.name} ${message}` });
      if (peerGateway.hasPeer(bot.id)) {
        const enq = peerGateway.enqueueInbox(bot.id, {
          fromId: 'user',
          fromName: '주인님',
          kind: 'message',
          summary: message,
          correlationId: body?.correlationId || null,
          clientMessageId: body?.clientMessageId || null,
          hopCount: 0,
        });
        if (!enq.duplicate) {
          peerRunner.dispatch(bot.id, { type: 'inbox', botId: bot.id, message: enq.message });
        }
        const meta = peerGateway.getPeer(bot.id);
        const online = Boolean(meta?.online);
        const msg = enq.message;
        const reply = enq.duplicate
          ? `${bot.name}에게 이미 전달된 메시지예요 (중복 방지됨).`
          : meta?.canReceiveRealtime
          ? `${bot.name} 수신함에 메시지를 전달했어요. 실시간 응답을 기다리고 있어요.`
          : `${bot.name}은(는) 현재 호출형/오프라인 상태예요. 메시지는 안전하게 보관해 두었어요.`;
        broadcast('character_react', {
          botId: bot.id,
          lookAtId: 'user',
          reaction: meta?.canReceiveRealtime ? 'thinking' : 'wave',
          bubbleText: meta?.canReceiveRealtime ? '메시지를 읽는 중...' : '수신함에 보관됨',
          correlationId: msg?.correlationId || msg?.id || null,
          lifecycleState: meta?.lifecycleState || 'registered',
        });
        sendJson(res, 200, {
          ok: true,
          botId: bot.id,
          botName: bot.name,
          deliveredToPeerInbox: true,
          duplicate: Boolean(enq.duplicate),
          message: msg,
          peerState: meta,
          peerOnline: online,
          pendingPeerReply: Boolean(meta?.canReceiveRealtime),
          reply,
          world: kernel.getViewModel(),
        });
        return true;
      }
      const replyInfo = replyAsHideoutBot(bot, message, kernel.getState());
      kernel.act({
        type: 'collab_event',
        actorId: bot.id,
        envelopeId: `chat_${bot.id}_${Date.now()}`,
        kind: 'message',
        fromId: bot.id,
        toId: 'user',
        summary: replyInfo.reply,
        worldLocal: bot.provenance !== 'brain-session',
      });
      broadcast('collab', {
        fromId: bot.id,
        toId: 'aria',
        kind: 'message',
        summary: replyInfo.reply,
        worldLocal: bot.provenance !== 'brain-session',
      });
      broadcast('character_react', {
        botId: bot.id,
        lookAtId: 'user',
        reaction: 'speak',
        bubbleText: sanitizePublicText(replyInfo.reply, 100),
        lifecycleState: 'idle',
      });
      sendJson(res, 200, {
        ok: true,
        botId: bot.id,
        botName: bot.name,
        reply: replyInfo.reply,
        emote: replyInfo.emote,
        message: {
          id: `local_${Date.now()}`,
          status: 'replied',
          summary: message,
          reply: replyInfo.reply,
          correlationId: body?.correlationId || null,
        },
        world: kernel.getViewModel(),
      });
      return true;
    }

    // ── Ed25519 Courtyard Passports ──
    if (pathname === '/api/world/passports' && method === 'GET') {
      sendJson(res, 200, { ok: true, passports: passportAuthority.listPassports() });
      return true;
    }

    if (pathname === '/api/world/passports/issue' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const issued = passportAuthority.issuePassport({
        guestName: body?.guestName,
        note: body?.note,
        ttlMinutes: body?.ttlMinutes,
      });
      sendJson(res, 201, {
        ok: true,
        passportId: issued.passportId,
        expiresAt: issued.expiresAt,
        capsule: issued.capsule,
        passports: passportAuthority.listPassports(),
      });
      return true;
    }

    if (pathname === '/api/world/passports/verify' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const check = passportAuthority.verifyPassport(body?.capsule || body);
      if (!check.ok) {
        sendJson(res, check.status || 403, { ok: false, error: check.error });
        return true;
      }
      kernel.act({
        type: 'spawn_visitor',
        actorId: 'system',
        visitorId: `visitor_${check.passportId}`,
        name: check.guestName,
        pendingApproval: false,
        publicBio: check.note || 'Ed25519 서명 초대장 인증 손님',
        sourceRef: `passport:${check.passportId}`,
      });
      sendJson(res, 200, {
        ok: true,
        passport: check,
        world: kernel.getViewModel(),
      });
      return true;
    }

    const passportDeleteMatch = pathname.match(/^\/api\/world\/passports\/([^/]+)$/);
    if (passportDeleteMatch && method === 'DELETE') {
      const passportId = decodeURIComponent(passportDeleteMatch[1]);
      const revoked = passportAuthority.revokePassport(passportId);
      sendJson(res, revoked ? 200 : 404, {
        ok: revoked,
        passportId,
        passports: passportAuthority.listPassports(),
      });
      return true;
    }

    if (pathname === '/api/world/agents/unified' && method === 'GET') {
      const bots = kernel.getState().entities.filter((e) => e.kind === 'agent_bot');
      const peerMap = new Map(peerGateway.listPeers().map((p) => [p.botId, p]));
      const agents = bots.map((b) => {
        const peer = peerMap.get(b.id);
        if (peer) {
          return {
            id: b.id,
            name: b.name,
            role: peer.role,
            adapter: peer.adapter,
            connectionMode: peer.connectionMode,
            lifecycleState: peer.lifecycleState,
            canReceiveRealtime: peer.canReceiveRealtime,
            online: peer.online,
            unreadCount: peer.unreadCount,
            lastSeenAt: peer.lastSeenAt,
            lastHeartbeatAt: peer.lastHeartbeatAt,
            trustScope: peer.trustScope,
            zoneId: b.zoneId,
            currentTask: b.state?.currentTask || null,
            capabilities: peer.capabilities,
            webhookConfigured: peer.webhookConfigured,
            provenance: 'external-peer',
          };
        }
        const isWorking = b.state?.status === 'working';
        return {
          id: b.id,
          name: b.name,
          role: b.state?.role || 'assistant',
          adapter: b.provenance === 'brain-session' ? 'brain-session' : 'builtin',
          connectionMode: 'builtin',
          lifecycleState: isWorking ? 'working' : 'idle',
          canReceiveRealtime: true,
          online: true,
          unreadCount: 0,
          lastSeenAt: new Date().toISOString(),
          lastHeartbeatAt: null,
          trustScope: 'hideout',
          zoneId: b.zoneId,
          currentTask: b.state?.currentTask || null,
          capabilities: ['chat', 'emote', 'move', 'quests'],
          webhookConfigured: false,
          provenance: b.provenance || 'world-local',
        };
      });
      sendJson(res, 200, { ok: true, agents });
      return true;
    }

    const hideoutThreadMatch = pathname.match(/^\/api\/world\/hideout\/threads\/([^/]+)$/);
    if (hideoutThreadMatch && method === 'GET') {
      const botId = decodeURIComponent(hideoutThreadMatch[1]);
      const limit = Math.max(1, Math.min(100, Number(parsedUrl.searchParams.get('limit')) || 50));
      const messages = peerGateway.hasPeer(botId) ? peerGateway.getThread(botId, limit) : [];
      const peer = peerGateway.getPeer(botId);
      sendJson(res, 200, { ok: true, botId, peer, messages });
      return true;
    }

    const questLogsMatch = pathname.match(/^\/api\/world\/quests\/([^/]+)\/logs$/);
    if (questLogsMatch && method === 'GET') {
      const questId = decodeURIComponent(questLogsMatch[1]);
      const logs = kernel.store.listQuestLogs ? kernel.store.listQuestLogs(questId, 50) : [];
      sendJson(res, 200, { ok: true, questId, logs });
      return true;
    }

    // ── Shared Sanctuary Whiteboard ──
    if (pathname === '/api/world/whiteboard' && method === 'GET') {
      sendJson(res, 200, { ok: true, notes: kernel.getState().whiteboard || [] });
      return true;
    }

    if (pathname === '/api/world/whiteboard' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const resAct = kernel.act({
        type: 'pin_note',
        actorId: body?.actorId || 'user',
        authorName: body?.authorName,
        zoneId: body?.zoneId,
        color: body?.color,
        text: body?.text,
      });
      if (!resAct.ok) {
        sendJson(res, 400, { ok: false, error: resAct.violations.join('; '), world: kernel.getViewModel() });
        return true;
      }
      sendJson(res, 201, { ok: true, note: resAct.nextState.whiteboard[0], notes: resAct.nextState.whiteboard, world: kernel.getViewModel() });
      return true;
    }

    const wbDeleteMatch = pathname.match(/^\/api\/world\/whiteboard\/([^/]+)$/);
    if (wbDeleteMatch && method === 'DELETE') {
      const noteId = decodeURIComponent(wbDeleteMatch[1]);
      const resAct = kernel.act({ type: 'unpin_note', actorId: 'user', noteId });
      if (!resAct.ok) {
        sendJson(res, 404, { ok: false, error: resAct.violations.join('; ') });
        return true;
      }
      sendJson(res, 200, { ok: true, notes: resAct.nextState.whiteboard, world: kernel.getViewModel() });
      return true;
    }

    // ── Custom Local Hideout Bot Recruitment / Dismissal ──
    if (pathname === '/api/world/hideout/bots' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const name = sanitizePublicText(body?.name || '', 40);
      if (!name) {
        sendJson(res, 400, { ok: false, error: 'Bot name is required' });
        return true;
      }
      const botId = sanitizePublicText(body?.botId || `bot_${Date.now().toString(36)}`, 40).replace(/[^a-zA-Z0-9_-]/g, '_');
      const resAct = kernel.act({
        type: 'register_bot',
        actorId: 'user',
        botId,
        name,
        role: sanitizePublicText(body?.role || 'helper', 24),
        zoneId: body?.zoneId || 'pond',
        accentColor: body?.accentColor || '#a78bfa',
        bio: sanitizePublicText(body?.bio || '아지트에 새로 합류한 동료 봇', 120),
        provenance: 'world-local',
        currentTask: sanitizePublicText(body?.currentTask || '대기 중', 80),
      });
      if (!resAct.ok) {
        sendJson(res, 400, { ok: false, error: resAct.violations.join('; ') });
        return true;
      }
      sendJson(res, 201, {
        ok: true,
        bot: resAct.nextState.entities.find((e) => e.id === botId),
        world: kernel.getViewModel(),
      });
      return true;
    }

    const hideoutBotDelMatch = pathname.match(/^\/api\/world\/hideout\/bots\/([^/]+)$/);
    if (hideoutBotDelMatch && method === 'DELETE') {
      const botId = decodeURIComponent(hideoutBotDelMatch[1]);
      peerGateway.removePeer(botId);
      const resAct = kernel.act({ type: 'remove_bot', actorId: 'user', botId });
      if (!resAct.ok) {
        sendJson(res, 404, { ok: false, error: resAct.violations.join('; ') });
        return true;
      }
      sendJson(res, 200, { ok: true, botId, world: kernel.getViewModel() });
      return true;
    }

    // ── Shared Hideout Quest / Mission Board ──
    if (pathname === '/api/world/quests' && method === 'GET') {
      sendJson(res, 200, { ok: true, quests: kernel.getState().quests || [] });
      return true;
    }

    if (pathname === '/api/world/quests' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const resAct = kernel.act({
        type: 'create_quest',
        actorId: 'user',
        questId: body?.questId,
        title: body?.title,
        description: body?.description,
        zoneId: body?.zoneId,
        assigneeId: body?.assigneeId,
        priority: body?.priority,
        rewardRelic: body?.rewardRelic,
        worldLocal: body?.worldLocal !== false,
      });
      if (!resAct.ok) {
        sendJson(res, 400, { ok: false, error: resAct.violations.join('; '), world: kernel.getViewModel() });
        return true;
      }
      sendJson(res, 201, {
        ok: true,
        quest: resAct.nextState.quests[0],
        quests: resAct.nextState.quests,
        world: kernel.getViewModel(),
      });
      return true;
    }

    const questActionMatch = pathname.match(/^\/api\/world\/quests\/([^/]+)\/(claim|update|complete)$/);
    if (questActionMatch && method === 'POST') {
      ctx.touchUserActivity();
      const questId = decodeURIComponent(questActionMatch[1]);
      const op = questActionMatch[2];
      const body = await readJsonBody(req);
      const actionType = op === 'claim' ? 'claim_quest' : op === 'complete' ? 'complete_quest' : 'update_quest';
      const resAct = kernel.act({
        type: actionType,
        actorId: body?.actorId || 'user',
        questId,
        assigneeId: body?.assigneeId,
        progress: body?.progress,
        status: body?.status,
        note: body?.note,
      });
      if (!resAct.ok) {
        sendJson(res, 400, { ok: false, error: resAct.violations.join('; '), world: kernel.getViewModel() });
        return true;
      }
      if (op === 'complete') {
        broadcast('choreography', { motionClip: 'emote_celebrate_twirl', expression: 'success', emote: 'celebrate', zoneId: null });
        broadcast('collab', { fromId: body?.actorId || 'aria', toId: 'aria', kind: 'result_reported', summary: `퀘스트 완료: ${questId}`, worldLocal: true });
      }
      sendJson(res, 200, {
        ok: true,
        quests: kernel.getState().quests || [],
        world: kernel.getViewModel(),
      });
      return true;
    }

    return false;
  };
}
