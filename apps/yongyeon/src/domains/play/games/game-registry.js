// apps/yongyeon/src/domains/play/games/game-registry.js
// Declarative GamePlugin registry unifying solo, co-op, and custom sanctuary mini-games.
// Architectural invariant: MUST NOT import domains/work, peers, or company.

const GAME_ID_RE = /^[a-z0-9_.:-]{2,80}$/;
const VALID_KINDS = new Set(['solo', 'coop', 'custom']);

function validatePlugin(plugin) {
  if (!plugin || typeof plugin !== 'object') {
    throw new Error('GamePlugin must be an object');
  }
  const id = String(plugin.id || '').trim();
  if (!GAME_ID_RE.test(id)) {
    throw new Error(`Invalid GamePlugin id '${id}'. Expected /^[a-z0-9_-]{2,48}$/`);
  }
  if (!VALID_KINDS.has(plugin.kind)) {
    throw new Error(`Invalid GamePlugin kind '${String(plugin.kind)}' for '${id}'`);
  }
  if (!plugin.title || typeof plugin.title !== 'object' || (!plugin.title.ko && !plugin.title.en)) {
    throw new Error(`GamePlugin '${id}' requires localized title { ko, en }`);
  }
  if (!Array.isArray(plugin.actions) || plugin.actions.length === 0 || plugin.actions.some((a) => typeof a !== 'string' || !a.trim())) {
    throw new Error(`GamePlugin '${id}' requires a non-empty actions array`);
  }
  if (typeof plugin.getState !== 'function') {
    throw new Error(`GamePlugin '${id}' requires getState() function`);
  }
  if (typeof plugin.dispatch !== 'function') {
    throw new Error(`GamePlugin '${id}' requires dispatch(action, payload, ctx) function`);
  }
  return {
    id,
    kind: plugin.kind,
    title: Object.freeze({
      ko: String(plugin.title.ko || plugin.title.en),
      en: String(plugin.title.en || plugin.title.ko),
    }),
    description: plugin.description && typeof plugin.description === 'object'
      ? Object.freeze({
          ko: String(plugin.description.ko || plugin.description.en || ''),
          en: String(plugin.description.en || plugin.description.ko || ''),
        })
      : Object.freeze({ ko: '', en: '' }),
    actions: Object.freeze(Array.from(new Set(plugin.actions.map((a) => a.trim())))),
    isActive: typeof plugin.isActive === 'function' ? plugin.isActive : () => false,
    getState: plugin.getState,
    dispatch: plugin.dispatch,
  };
}

export function createGamePluginRegistry() {
  const plugins = new Map();

  return {
    register(plugin, { overwrite = false } = {}) {
      const normalized = validatePlugin(plugin);
      if (plugins.has(normalized.id) && !overwrite) {
        throw new Error(`GamePlugin '${normalized.id}' is already registered`);
      }
      plugins.set(normalized.id, normalized);
      return normalized;
    },

    unregister(id) {
      return plugins.delete(String(id || '').trim());
    },

    has(id) {
      return plugins.has(String(id || '').trim());
    },

    get(id) {
      return plugins.get(String(id || '').trim()) || null;
    },

    list() {
      return Array.from(plugins.values()).map((p) => {
        let active = false;
        try { active = Boolean(p.isActive()); } catch {}
        return {
          id: p.id,
          kind: p.kind,
          title: p.title,
          description: p.description,
          actions: [...p.actions],
          active,
        };
      });
    },

    getState(id) {
      const plugin = plugins.get(String(id || '').trim());
      if (!plugin) return null;
      return plugin.getState();
    },

    dispatch(id, action, payload = {}, ctx = {}) {
      const pluginId = String(id || '').trim();
      const plugin = plugins.get(pluginId);
      if (!plugin) {
        return { ok: false, statusCode: 404, code: 'GAME_NOT_FOUND', error: `Unknown game plugin '${pluginId}'` };
      }
      const actionName = String(action || '').trim();
      if (!plugin.actions.includes(actionName)) {
        return {
          ok: false,
          statusCode: 400,
          code: 'GAME_ACTION_UNSUPPORTED',
          error: `Unsupported action '${actionName}' for game '${pluginId}'`,
        };
      }
      return plugin.dispatch(actionName, payload, ctx);
    },
  };
}

export function registerBuiltinSanctuaryGames({ registry, playDomain, coopGames }) {
  registry.register({
    id: 'orb_hunt',
    kind: 'solo',
    title: { ko: '여의주 빛 모으기', en: 'Jade Orb Hunt' },
    description: { ko: '5개 구역을 탐색해 여의주 조각을 모두 모으는 미니게임', en: 'Explore 5 sanctuary zones to gather all Jade Orb shards.' },
    actions: ['start', 'collect'],
    isActive: () => Boolean(playDomain.getViewModel?.()?.miniGame?.active),
    getState: () => playDomain.getViewModel?.()?.miniGame || null,
    dispatch(action, payload = {}) {
      if (action === 'start') {
        const res = playDomain.startOrbHunt({ actorId: payload.actorId || 'user' });
        if (!res.ok) return { ok: false, statusCode: 400, error: (res.violations || []).join('; ') };
        return { ok: true, miniGame: res.nextState.miniGame };
      }
      if (action === 'collect') {
        const res = playDomain.collectOrb({ actorId: payload.actorId || 'user', orbId: payload.orbId });
        if (!res.ok) return { ok: false, statusCode: 400, error: (res.violations || []).join('; ') };
        const completed = !res.nextState.miniGame?.active;
        return { ok: true, completed, miniGame: res.nextState.miniGame };
      }
      return { ok: false, statusCode: 400, error: `Unsupported action '${action}'` };
    },
  }, { overwrite: true });

  registry.register({
    id: 'lantern_relay',
    kind: 'coop',
    title: { ko: '등불 공명 릴레이', en: 'Lantern Resonance Relay' },
    description: { ko: '에이전트 파트너와 박자를 맞추는 3라운드 리듬 협동 게임', en: '3-round elemental signal relay with an agent partner.' },
    actions: ['start', 'step', 'assist'],
    isActive: () => coopGames.getState()?.relay?.status === 'active',
    getState: () => coopGames.getState()?.relay || null,
    dispatch(action, payload = {}) {
      if (action === 'start') return coopGames.startRelay({ partnerId: payload.partnerId || 'aria' });
      if (action === 'step') return coopGames.stepRelay({ beaconId: payload.beaconId });
      if (action === 'assist') return coopGames.assistRelay();
      return { ok: false, statusCode: 400, error: `Unsupported action '${action}'` };
    },
  }, { overwrite: true });

  registry.register({
    id: 'jade_gomoku',
    kind: 'coop',
    title: { ko: '청옥 오목', en: 'Jade Gomoku' },
    description: { ko: '에이전트와 9x9 판에서 대결하며 힌트를 받을 수 있는 오목', en: '9x9 five-in-a-row match against sanctuary agents with ally hints.' },
    actions: ['start', 'move', 'hint'],
    isActive: () => coopGames.getState()?.gomoku?.status === 'active',
    getState: () => coopGames.getState()?.gomoku || null,
    dispatch(action, payload = {}) {
      if (action === 'start') return coopGames.startGomoku({ opponentId: payload.opponentId || 'aria' });
      if (action === 'move') return coopGames.playGomoku({ row: payload.row, col: payload.col });
      if (action === 'hint') return coopGames.hintGomoku();
      return { ok: false, statusCode: 400, error: `Unsupported action '${action}'` };
    },
  }, { overwrite: true });

  registry.register({
    id: 'jade_fishing',
    kind: 'coop',
    title: { ko: '연못 청옥 낚시', en: 'Jade Pond Fishing' },
    description: { ko: '에이전트와 뜰채를 협력해 희귀 물고기와 비늘을 낚는 게임', en: 'Co-op pond fishing with partner spirit nets and codex catches.' },
    actions: ['cast', 'reel'],
    isActive: () => coopGames.getState()?.fishing?.status === 'biting',
    getState: () => coopGames.getState()?.fishing || null,
    dispatch(action, payload = {}) {
      if (action === 'cast') return coopGames.startFishing({ partnerId: payload.partnerId || 'aria' });
      if (action === 'reel') return coopGames.reelFishing({ action: payload.action || 'pull' });
      return { ok: false, statusCode: 400, error: `Unsupported action '${action}'` };
    },
  }, { overwrite: true });

  return registry;
}

const syncedModGameIdsByRegistry = new WeakMap();

export function syncDeclarativeModGames({ registry, modGames = [], progression = null } = {}) {
  let managed = syncedModGameIdsByRegistry.get(registry);
  if (!managed) {
    managed = new Set();
    syncedModGameIdsByRegistry.set(registry, managed);
  }
  const activeIds = new Set();
  for (const g of modGames || []) {
    if (!g?.id) continue;
    activeIds.add(g.id);
    if (managed.has(g.id) && registry.has(g.id)) continue;

    let playCount = 0;
    let lastOutcome = null;
    registry.register({
      id: g.id,
      kind: 'custom',
      title: g.title,
      description: g.description || { ko: '', en: '' },
      actions: ['play', 'reset'],
      isActive: () => playCount > 0,
      getState: () => ({ id: g.id, template: g.template, playCount, lastOutcome }),
      dispatch(action, payload = {}) {
        if (action === 'reset') {
          playCount = 0;
          lastOutcome = null;
          return { ok: true, gameId: g.id, state: { playCount, lastOutcome } };
        }
        if (action === 'play') {
          playCount += 1;
          let outcome = null;
          let won = true;
          if (g.template === 'quiz_scroll' && Array.isArray(g.prompts) && g.prompts.length > 0) {
            const pIdx = Number.isInteger(payload.promptIndex) ? payload.promptIndex % g.prompts.length : (playCount - 1) % g.prompts.length;
            const p = g.prompts[pIdx];
            won = Number(payload.choiceIndex) === p.answerIndex;
            outcome = { prompt: p.prompt, correct: won, answerIndex: p.answerIndex };
          } else if (Array.isArray(g.outcomes) && g.outcomes.length > 0) {
            const idx = (Number.isInteger(payload.roll) ? Math.abs(payload.roll) : playCount - 1) % g.outcomes.length;
            outcome = g.outcomes[idx];
          }
          lastOutcome = outcome;
          const jadeReward = won && g.rewardJade > 0 ? g.rewardJade : 0;
          if (jadeReward > 0 && progression?.creditReward) {
            progression.creditReward({
              sourceRef: `mod_game:${g.id}:${playCount}`,
              sourceKind: 'mod_game',
              jadeDelta: jadeReward,
              codexEntry: {
                entryId: `mod_game:${g.id}`,
                category: 'mod_game',
                title: g.title,
                rarity: 'rare',
                score: playCount,
              },
            });
          }
          return { ok: true, gameId: g.id, template: g.template, outcome, jadeReward, state: { playCount, lastOutcome } };
        }
        return { ok: false, statusCode: 400, error: `Unsupported action '${action}'` };
      },
    }, { overwrite: true });
    managed.add(g.id);
  }

  for (const prevId of Array.from(managed)) {
    if (!activeIds.has(prevId)) {
      registry.unregister(prevId);
      managed.delete(prevId);
    }
  }
  return Array.from(managed);
}
