// apps/yongyeon/src/server/routes/live-voice.js
// Voice TTS synthesis and Aria Live Studio broadcast session routes.

import { getTtsStatus, synthesizeSpeech } from '../../voice/tts-engine.js';
import { readJsonBody, sendJson } from '../http-utils.js';

export function createLiveVoiceRouter(ctx) {
  const { kernel, bridge, liveStudio, avatarStore, broadcast } = ctx;

  return async function handleLiveVoiceRoute(req, res, { pathname, method }) {
    if (!pathname.startsWith('/api/voice') && !pathname.startsWith('/api/live')) return false;

    if (pathname === '/api/voice/status' && method === 'GET') {
      if (bridge?.enableApi && bridge?.mode === 'brain-api' && typeof bridge.getVoiceStatus === 'function') {
        const brainRes = await bridge.getVoiceStatus();
        if (brainRes?.ok) {
          sendJson(res, 200, {
            ok: true,
            providerSource: 'brain-api',
            ...brainRes.status,
            localFallback: getTtsStatus(),
          });
          return true;
        }
      }
      sendJson(res, 200, { ok: true, providerSource: 'yongyeon-local', ...getTtsStatus() });
      return true;
    }

    if (pathname === '/api/voice/tts' && method === 'POST') {
      const body = await readJsonBody(req, 64 * 1024);
      const text = String(body?.text || '').trim();
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'text is required' });
        return true;
      }
      if (text.length > 500) {
        sendJson(res, 400, { ok: false, error: 'text exceeds 500 characters' });
        return true;
      }
      const controller = new AbortController();
      const cancel = () => controller.abort();
      res.once('close', cancel);
      let result;
      try {
        if (res.destroyed || req.aborted) return true;
        if (body?.preferLocal !== true && bridge?.enableApi && bridge?.mode === 'brain-api' && typeof bridge.synthesizeVoice === 'function') {
          const brainTts = await bridge.synthesizeVoice({
            text,
            language: body?.lang === 'en' || body?.lang === 'ko' ? body.lang : undefined,
            signal: controller.signal,
          });
          if (controller.signal.aborted || res.destroyed) return true;
          if (brainTts?.ok && brainTts.buffer?.length) {
            res.writeHead(200, {
              'Content-Type': brainTts.contentType || 'audio/wav',
              'X-TTS-Provider': brainTts.provider || 'brain',
              'X-TTS-Source': 'brain-api',
              'Cache-Control': 'no-store',
            });
            res.end(brainTts.buffer);
            return true;
          }
        }
        result = await synthesizeSpeech({
          signal: controller.signal,
          text,
          voice: body?.voice ? String(body.voice).slice(0, 80) : undefined,
          emotion: body?.emotion ? String(body.emotion).slice(0, 32) : 'idle',
          rate: body?.rate,
          pitch: body?.pitch,
          lang: body?.lang === 'en' || body?.lang === 'ko' ? body.lang : undefined,
        });
      } catch (error) {
        if (!controller.signal.aborted) throw error;
        return true;
      } finally {
        res.off('close', cancel);
      }
      if (controller.signal.aborted || res.destroyed) return true;
      if (!result.ok) {
        sendJson(res, 200, { ok: false, fallback: result.fallback === 'browser-local' ? 'browser-local' : 'silent', reason: result.reason || 'unavailable' });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': result.contentType || 'audio/wav',
        'X-TTS-Provider': result.provider || 'local',
        'X-TTS-Source': 'yongyeon-local',
        'X-TTS-Voice': encodeURIComponent(result.voice || 'default'),
        'Cache-Control': 'no-store',
      });
      res.end(result.buffer);
      return true;
    }

    if (pathname === '/api/live/state' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        live: liveStudio.getState(),
        bridge: bridge.getStatus(),
        tts: getTtsStatus(),
        avatar: avatarStore.getInfo(),
      });
      return true;
    }

    if (pathname === '/api/live/config' && method === 'POST') {
      const body = await readJsonBody(req, 32 * 1024);
      const updated = liveStudio.updateConfig(body || {});
      broadcast('live_update', { config: updated.config, sessionId: updated.sessionId });
      sendJson(res, 200, { ok: true, live: updated });
      return true;
    }

    if (pathname === '/api/live/chat' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req, 64 * 1024);
      const isIdleMonologue = Boolean(body?.isIdleMonologue);
      const message = isIdleMonologue ? '' : String(body?.message || '').trim();
      if (!isIdleMonologue && !message) {
        sendJson(res, 400, { ok: false, error: 'message is required' });
        return true;
      }
      if (message.length > 500) {
        sendJson(res, 400, { ok: false, error: 'message exceeds 500 characters' });
        return true;
      }
      const curLive = liveStudio.getState();
      if (isIdleMonologue && !curLive.config.idleMonologue) {
        sendJson(res, 409, { ok: false, error: 'Idle monologue disabled' });
        return true;
      }
      const token = liveStudio.beginTurn(body?.sessionId || curLive.sessionId);
      if (!token) {
        sendJson(res, 409, { ok: false, error: 'Studio session changed or turn already pending', live: curLive });
        return true;
      }
      try {
        const replyInfo = await bridge.chatInLiveStudio(message, {
          sessionId: token.sessionId,
          signal: token.controller.signal,
          studioState: curLive.config ? { ...curLive.config, affinity: curLive.affinity } : curLive,
          worldState: kernel.getState(),
          isIdleMonologue,
        });
        if (!liveStudio.isCurrentTurn(token)) {
          sendJson(res, 409, { ok: false, error: 'Stale studio turn', live: liveStudio.getState() });
          return true;
        }
        const turn = liveStudio.appendTurn({
          userText: isIdleMonologue ? null : message,
          reply: replyInfo.reply,
          emotion: replyInfo.emotion,
          expression: replyInfo.expression,
          motionClip: replyInfo.motionClip,
          choices: replyInfo.choices,
          source: replyInfo.source,
          moodDelta: replyInfo.moodDelta || 0,
        });
        const nextLive = liveStudio.getState();
        broadcast('live_turn', { turn, affinity: nextLive.affinity, sessionId: nextLive.sessionId });
        sendJson(res, 200, {
          ok: true,
          source: replyInfo.source,
          turn,
          live: nextLive,
        });
      } finally {
        liveStudio.endTurn(token);
      }
      return true;
    }

    if (pathname === '/api/live/reset' && method === 'POST') {
      const nextLive = liveStudio.resetSession();
      broadcast('live_update', { reset: true, sessionId: nextLive.sessionId });
      sendJson(res, 200, { ok: true, live: nextLive });
      return true;
    }

    return false;
  };
}
