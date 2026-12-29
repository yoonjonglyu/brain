// apps/yongyeon/src/domains/play/index.js
// Play Domain facade: sanctuary world/atmosphere, mini-games, co-op games, progression economy, mods, and avatars.
// Architectural invariant: MUST NOT import domains/work, peers, or company.

import { createPlayProgressionService } from './progression/progression-service.js';
import { createGamePluginRegistry, registerBuiltinSanctuaryGames, syncDeclarativeModGames } from './games/game-registry.js';
import { createPhotoGalleryService } from './social/photo-gallery.js';
import { createSanctuaryLifeService } from './world/sanctuary-life.js';

export function createPlayDomain({
  core,
  dbPath = ':memory:',
  progression = null,
  gameRegistry = null,
  modStore,
  modRegistry,
  modRuntime,
  modCatalog,
  coopGames,
  avatarStore,
  agentAvatarStore,
  liveStudio,
  agentVrmCacheDir,
}) {
  const { kernel, eventBus, broadcastScoped } = core;

  const progressionService = progression || createPlayProgressionService({
    db: core.store.db,
    eventBus,
    broadcastScoped,
  });

  const registry = gameRegistry || createGamePluginRegistry();
  const photoGallery = createPhotoGalleryService({
    db: core.store.db,
    dbPath,
    progression: progressionService,
    eventBus,
  });
  const sanctuaryLife = createSanctuaryLifeService({
    kernel,
    progression: progressionService,
    eventBus,
    modRuntime,
  });
  const syncModGames = () => {
    try {
      const overlay = modRegistry.getResolvedActiveOverlay();
      return syncDeclarativeModGames({
        registry,
        modGames: overlay?.games || [],
        progression: progressionService,
      });
    } catch {
      return [];
    }
  };

  const playDomain = {
    getViewModel({ projectionEnabled = true } = {}) {
      const st = kernel.getState();
      return {
        schemaVersion: st.schemaVersion,
        worldId: st.worldId,
        clock: st.clock,
        atmosphere: st.atmosphere,
        zones: st.zones,
        entities: st.entities,
        objects: st.objects,
        miniGame: st.miniGame || null,
        dollProfile: st.dollProfile || null,
        modOverlay: modRuntime.getGameplayProjection(),
        coopGames: coopGames.getState(),
        progression: progressionService.getSnapshot(),
        gamesRegistry: registry.list(),
        gimmicks: sanctuaryLife.listGimmicks(),
        npcSchedule: sanctuaryLife.getNpcSchedule(),
        photoCount: photoGallery.listPhotos({ limit: 50 }).length,
        avatars: {
          aria: avatarStore.getInfo(),
          agents: agentAvatarStore.list(),
        },
        projectionEnabled: Boolean(projectionEnabled),
      };
    },

    setAtmosphere({ weather, lightingOverride, actorId = 'user' } = {}) {
      const actRes = kernel.act({
        type: 'set_atmosphere',
        actorId,
        weather,
        lightingOverride,
      });
      if (actRes.ok) {
        eventBus.publish('play.atmosphere.changed', {
          atmosphere: actRes.nextState.atmosphere,
          actorId,
        });
      }
      return actRes;
    },

    startOrbHunt({ actorId = 'user' } = {}) {
      const actRes = kernel.act({ type: 'start_orb_hunt', actorId });
      if (actRes.ok) {
        eventBus.publish('play.game.started', {
          game: 'orb_hunt',
          total: actRes.nextState.miniGame?.total || 0,
          actorId,
        });
      }
      return actRes;
    },

    collectOrb({ orbId, actorId = 'user' } = {}) {
      const actRes = kernel.act({ type: 'collect_orb', actorId, orbId });
      if (actRes.ok) {
        const completed = !actRes.nextState.miniGame?.active;
        if (completed) {
          const startedAt = actRes.nextState.miniGame?.startedAt || Date.now();
          progressionService.creditReward({
            sourceRef: `game:orb_hunt:${startedAt}`,
            sourceKind: 'minigame',
            jadeDelta: 20,
            item: {
              itemId: 'relic:orb_crystal',
              kind: 'relic',
              title: { ko: '여의주 빛의 결정', en: 'Jade Orb Crystal' },
              stackable: true,
            },
            codexEntry: {
              entryId: 'game:orb_hunt',
              category: 'game_record',
              title: { ko: '여의주 빛 모으기', en: 'Jade Orb Hunt' },
              rarity: 'rare',
              score: actRes.nextState.miniGame?.total || 5,
            },
          });
        }
        eventBus.publish(completed ? 'play.game.completed' : 'play.game.progress', {
          game: 'orb_hunt',
          orbId,
          score: actRes.nextState.miniGame?.score || 0,
          total: actRes.nextState.miniGame?.total || 0,
          completed,
          actorId,
        });
      }
      return actRes;
    },

    // Narrow entrypoint called ONLY by adapters/work-to-play-projector.js
    applyWorkProjection(command = {}) {
      const type = String(command.type || '');
      if (type === 'move_working') {
        const st = kernel.getState();
        const targetZone = String(command.zoneId || 'craft');
        const zoneExists = Array.isArray(st.zones) && st.zones.some((z) => z.id === targetZone);
        const ent = command.botId
          ? (st.entities || []).find((e) => e.id === command.botId && e.kind === 'agent_bot')
          : null;
        if (ent && ent.zoneId !== 'courtyard' && zoneExists && ent.zoneId !== targetZone) {
          kernel.act({ type: 'move', actorId: ent.id, toZoneId: targetZone, direct: true });
        }
        eventBus.publish('play.choreography', {
          motionClip: 'idle_breathe_sway',
          expression: 'working',
          emote: 'focus',
          botId: command.botId || null,
          zoneId: zoneExists ? targetZone : null,
          source: command.source || 'work',
        });
        broadcastScoped('play', 'choreography', {
          motionClip: 'idle_breathe_sway',
          expression: 'working',
          emote: 'focus',
          zoneId: zoneExists ? targetZone : null,
        });
        return { ok: true, type };
      }

      if (type === 'celebrate_completion') {
        const sourceRef = `work:${command.source || 'task'}:${command.taskId || 'unknown'}`;
        progressionService.creditReward({
          sourceRef,
          sourceKind: 'work_projection',
          jadeDelta: 5,
          detail: {
            botId: command.botId || null,
            title: command.title || '',
            source: command.source || 'task',
          },
        });
        eventBus.publish('play.reward.granted', {
          sourceRef,
          botId: command.botId || null,
          title: command.title || '',
          jadeDelta: 5,
        });
        eventBus.publish('play.choreography', {
          motionClip: 'emote_celebrate_twirl',
          expression: 'success',
          emote: 'celebrate',
          botId: command.botId || null,
          zoneId: null,
          source: command.source || 'work',
        });
        broadcastScoped('play', 'choreography', {
          motionClip: 'emote_celebrate_twirl',
          expression: 'success',
          emote: 'celebrate',
          zoneId: null,
        });
        return { ok: true, type, sourceRef };
      }

      if (type === 'collab_beam') {
        eventBus.publish('play.collab.beam', {
          fromId: command.fromId || null,
          toId: command.toId || command.nextSpeakerId || command.assigneeId || null,
          roomId: command.roomId || null,
          taskId: command.nextTaskId || command.taskId || null,
          summary: command.summary || command.body || command.title || '',
        });
        broadcastScoped('play', 'choreography', {
          motionClip: null,
          expression: 'idle',
          emote: 'wave',
          zoneId: null,
        });
        return { ok: true, type };
      }

      if (type === 'handover_alert') {
        eventBus.publish('play.handover.alert', {
          handoverId: command.handoverId || null,
          botId: command.botId || null,
          reason: command.reason || 'login',
          summary: command.summary || '',
        });
        broadcastScoped('play', 'choreography', {
          motionClip: 'idle_sanctuary_look',
          expression: 'awaiting',
          emote: 'observe',
          zoneId: 'pond',
        });
        return { ok: true, type };
      }

      return { ok: false, error: `Unsupported projection command '${type}'` };
    },

    progression: progressionService,
    photos: photoGallery,
    life: sanctuaryLife,
    syncModGames,
    mods: {
      store: modStore,
      registry: modRegistry,
      runtime: modRuntime,
      catalog: modCatalog,
    },
    games: {
      coop: coopGames,
      registry,
    },
    avatars: {
      aria: avatarStore,
      agents: agentAvatarStore,
      vrmCacheDir: agentVrmCacheDir,
    },
    liveStudio,
  };

  registerBuiltinSanctuaryGames({ registry, playDomain, coopGames });
  syncModGames();

  return playDomain;
}
