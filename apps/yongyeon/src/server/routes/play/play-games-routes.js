// apps/yongyeon/src/server/routes/play/play-games-routes.js
// Play domain routes: Play ViewModel, projection toggle, Jade Orb Hunt, Co-op Games, and atmosphere.
// Architectural invariant: MUST NOT import Work, peers, or company modules.

import { readJsonBody, sendJson } from '../../http-utils.js';

export function createPlayGamesRouter(ctx) {
  const { kernel, play, adapters, broadcast } = ctx;
  const { coop: coopGames, registry: gameRegistry } = play.games;
  const { progression } = play;
  const { workToPlayProjector } = adapters;

  return async function handlePlayGamesRoute(req, res, { pathname, method, parsedUrl }) {
    if (pathname === '/api/play/state' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        play: play.getViewModel({ projectionEnabled: workToPlayProjector.isEnabled() }),
      });
      return true;
    }

    if (pathname === '/api/play/settings/projection' && method === 'GET') {
      sendJson(res, 200, { ok: true, ...workToPlayProjector.getStatus() });
      return true;
    }

    if (pathname === '/api/play/settings/projection' && method === 'PUT') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      if (typeof body?.enabled !== 'boolean') {
        sendJson(res, 400, { ok: false, error: 'enabled must be a boolean' });
        return true;
      }
      const status = workToPlayProjector.setEnabled(body.enabled);
      sendJson(res, 200, { ok: true, ...status });
      return true;
    }

    // ── Unified Play Progression Economy (SQLite SSOT) ──
    if (pathname === '/api/play/progression' && method === 'GET') {
      sendJson(res, 200, { ok: true, progression: progression.getSnapshot() });
      return true;
    }

    if (pathname === '/api/play/progression/unlock' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = progression.unlockShopItem(body?.itemId);
      sendJson(res, result.ok ? 200 : 400, {
        ...result,
        progression: result.snapshot || progression.getSnapshot(),
      });
      return true;
    }

    if (pathname === '/api/play/progression/focus-session' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = progression.recordFocusSession(body || {});
      sendJson(res, result.ok ? 200 : 400, {
        ...result,
        progression: result.snapshot || progression.getSnapshot(),
      });
      return true;
    }

    if (pathname === '/api/play/progression/migrate' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = progression.migrateLegacyProgress(body || {});
      sendJson(res, result.ok ? 200 : 400, {
        ...result,
        progression: result.snapshot || progression.getSnapshot(),
      });
      return true;
    }

    // ── Zone Gimmicks & Autonomous NPC Schedule ──
    if (pathname === '/api/play/world/gimmicks' && method === 'GET') {
      sendJson(res, 200, { ok: true, gimmicks: play.life.listGimmicks() });
      return true;
    }

    if (pathname === '/api/play/world/gimmick' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = play.life.triggerGimmick({ zoneId: body?.zoneId, actorId: 'user' });
      sendJson(res, result.ok ? 200 : (result.statusCode || 400), result);
      return true;
    }

    if (pathname === '/api/play/world/schedule' && method === 'GET') {
      sendJson(res, 200, { ok: true, schedule: play.life.getNpcSchedule() });
      return true;
    }

    // ── Persistent Photo Booth Gallery ──
    if (pathname === '/api/play/photos' && method === 'GET') {
      const limit = Number(parsedUrl?.searchParams?.get('limit') || 30);
      sendJson(res, 200, { ok: true, photos: play.photos.listPhotos({ limit }) });
      return true;
    }

    if (pathname === '/api/play/photos' && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req, 3 * 1024 * 1024);
      const result = play.photos.savePhoto(body || {});
      sendJson(res, result.ok ? 201 : (result.statusCode || 400), result);
      return true;
    }

    const photoImgMatch = pathname.match(/^\/api\/play\/photos\/([^/]+)\/image$/);
    if (photoImgMatch && method === 'GET') {
      const id = decodeURIComponent(photoImgMatch[1]);
      const bin = play.photos.getPhotoBinary(id);
      if (!bin) {
        sendJson(res, 404, { ok: false, error: 'Photo not found' });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': bin.mimeType,
        'Content-Length': String(bin.buffer.length),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(bin.buffer);
      return true;
    }

    const photoDelMatch = pathname.match(/^\/api\/play\/photos\/([^/]+)$/);
    if (photoDelMatch && method === 'DELETE') {
      const id = decodeURIComponent(photoDelMatch[1]);
      const result = play.photos.deletePhoto(id);
      sendJson(res, result.ok ? 200 : (result.statusCode || 404), result);
      return true;
    }

    // ── GamePlugin Registry ──
    if (pathname === '/api/play/games/registry' && method === 'GET') {
      play.syncModGames?.();
      sendJson(res, 200, { ok: true, games: gameRegistry.list() });
      return true;
    }

    const regGameMatch = pathname.match(/^\/api\/play\/games\/registry\/([^/]+)$/);
    if (regGameMatch && method === 'GET') {
      const gameId = decodeURIComponent(regGameMatch[1]);
      const plugin = gameRegistry.get(gameId);
      if (!plugin) {
        sendJson(res, 404, { ok: false, code: 'GAME_NOT_FOUND', error: `Unknown game plugin '${gameId}'` });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        game: {
          id: plugin.id,
          kind: plugin.kind,
          title: plugin.title,
          description: plugin.description,
          actions: [...plugin.actions],
          active: Boolean(plugin.isActive()),
        },
        state: gameRegistry.getState(gameId),
      });
      return true;
    }

    const regDispatchMatch = pathname.match(/^\/api\/play\/games\/registry\/([^/]+)\/([^/]+)$/);
    if (regDispatchMatch && method === 'POST') {
      ctx.touchUserActivity();
      const gameId = decodeURIComponent(regDispatchMatch[1]);
      const action = decodeURIComponent(regDispatchMatch[2]);
      const body = await readJsonBody(req);
      const result = await gameRegistry.dispatch(gameId, action, body || {});
      if (!result?.ok) {
        sendJson(res, result?.statusCode || 400, result || { ok: false, error: 'Game action failed' });
        return true;
      }
      if (result.state && gameRegistry.get(gameId)?.kind === 'coop') {
        broadcast('coop_game', { event: `${gameId}_${action}`, state: result.state });
      }
      sendJson(res, 200, result);
      return true;
    }

    // ── Jade Orb Hunt Mini-Game (new /api/play/* + legacy /api/world/*) ──
    if ((pathname === '/api/play/games/orb-hunt/start' || pathname === '/api/world/minigame/orb-hunt/start') && method === 'POST') {
      ctx.touchUserActivity();
      const actRes = play.startOrbHunt({ actorId: 'user' });
      if (!actRes.ok) {
        sendJson(res, 400, { ok: false, error: actRes.violations.join('; ') });
        return true;
      }
      sendJson(res, 200, { ok: true, miniGame: actRes.nextState.miniGame, world: kernel.getViewModel() });
      return true;
    }

    if ((pathname === '/api/play/games/orb-hunt/collect' || pathname === '/api/world/minigame/orb-hunt/collect') && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const actRes = play.collectOrb({ actorId: 'user', orbId: body?.orbId });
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

    // ── Co-Op Sanctuary Games (new /api/play/games/coop* + legacy /api/world/coop*) ──
    if ((pathname === '/api/play/games/coop' || pathname === '/api/world/coop') && method === 'GET') {
      sendJson(res, 200, coopGames.getState());
      return true;
    }

    if ((pathname === '/api/play/games/coop/relay/start' || pathname === '/api/world/coop/relay/start') && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = coopGames.startRelay({ partnerId: body?.partnerId || 'aria' });
      broadcast('coop_game', { event: 'relay_start', state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if ((pathname === '/api/play/games/coop/relay/step' || pathname === '/api/world/coop/relay/step') && method === 'POST') {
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

    if ((pathname === '/api/play/games/coop/relay/assist' || pathname === '/api/world/coop/relay/assist') && method === 'POST') {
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

    if ((pathname === '/api/play/games/coop/gomoku/start' || pathname === '/api/world/coop/gomoku/start') && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = coopGames.startGomoku({ opponentId: body?.opponentId || 'aria' });
      broadcast('coop_game', { event: 'gomoku_start', state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if ((pathname === '/api/play/games/coop/gomoku/move' || pathname === '/api/world/coop/gomoku/move') && method === 'POST') {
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

    if ((pathname === '/api/play/games/coop/gomoku/hint' || pathname === '/api/world/coop/gomoku/hint') && method === 'POST') {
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

    if ((pathname === '/api/play/games/coop/fishing/cast' || pathname === '/api/world/coop/fishing/cast') && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const result = coopGames.startFishing({ partnerId: body?.partnerId || 'aria' });
      broadcast('coop_game', { event: 'fishing_cast', beaconId: 'jade', state: result.state });
      sendJson(res, 200, result);
      return true;
    }

    if ((pathname === '/api/play/games/coop/fishing/reel' || pathname === '/api/world/coop/fishing/reel') && method === 'POST') {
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

    // ── Atmosphere Controls (new /api/play/atmosphere + legacy /api/world/atmosphere) ──
    if ((pathname === '/api/play/atmosphere' || pathname === '/api/world/atmosphere') && method === 'POST') {
      ctx.touchUserActivity();
      const body = await readJsonBody(req);
      const actRes = play.setAtmosphere({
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

    return false;
  };
}
