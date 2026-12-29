// apps/yongyeon/src/mods/resolver.js
// [Zone B] Declarative content validator, core-ID override guard, Quest FSM verifier, and dependency resolver (RFC v0.3 §3.3).

import { ZONES_SEED } from '../kernel/seed.js';
import { MOD_ERROR_CODES, createModError } from './errors.js';
import { normalizeModPath, validateLocalizedText } from './manifest.js';

export const CORE_RESERVED_ZONE_IDS = Object.freeze(new Set(ZONES_SEED.map((z) => z.id)));
export const CORE_RESERVED_ACTORS = Object.freeze(new Set(['aria', 'doll', 'owner', 'system', 'brain']));

export const ALLOWED_AFFORDANCES = Object.freeze(new Set(['inspect', 'interact', 'rest', 'collect', 'talk']));
export const ALLOWED_QUEST_TRIGGERS = Object.freeze(new Set(['interact', 'visit_zone', 'collect_item', 'dialogue_choice']));
export const ALLOWED_TRUST_TIERS = Object.freeze(new Set(['private', 'commons', 'public']));
export const ALLOWED_MOD_GAME_TEMPLATES = Object.freeze(new Set(['dice_fortune', 'memory_chime', 'quiz_scroll']));

// Cross-platform portability guard: reject Web/Three.js-specific fields in declarative mod JSON.
const FORBIDDEN_PLATFORM_KEYS = new Set([
  'html', 'innerhtml', 'css', 'style', 'dom', 'script', 'eval',
  'shader', 'vertexshader', 'fragmentshader', 'threematerial', 'onclick',
]);

const LOCAL_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;

function assertNoForbiddenKeys(node, pathLabel = '$') {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      assertNoForbiddenKeys(node[i], `${pathLabel}[${i}]`);
    }
    return;
  }
  for (const [k, v] of Object.entries(node)) {
    if (FORBIDDEN_PLATFORM_KEYS.has(k.toLowerCase())) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_SCHEMA,
        `Platform-specific or unsafe key '${k}' is forbidden in declarative mod content (${pathLabel}.${k})`
      );
    }
    assertNoForbiddenKeys(v, `${pathLabel}.${k}`);
  }
}

export function assertNamespacedId(modId, rawId, fieldName = 'id') {
  if (typeof rawId !== 'string' || !rawId.trim()) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `${fieldName} must be a non-empty string`);
  }
  const id = rawId.trim();
  if (CORE_RESERVED_ZONE_IDS.has(id) || CORE_RESERVED_ACTORS.has(id.toLowerCase())) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_CORE_OVERRIDE,
      `Mod '${modId}' cannot override reserved core ID '${id}' (${fieldName})`,
      { modId, id, fieldName }
    );
  }
  const prefix = `${modId}:`;
  if (!id.startsWith(prefix)) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_CORE_OVERRIDE,
      `${fieldName} '${id}' must be namespaced with '${prefix}'`,
      { modId, id, fieldName }
    );
  }
  const local = id.slice(prefix.length);
  if (!LOCAL_ID_RE.test(local)) {
    throw createModError(
      MOD_ERROR_CODES.ERR_MOD_SCHEMA,
      `Invalid local identifier '${local}' in ${fieldName} '${id}'`
    );
  }
  return id;
}

export function validateWorldContent(modId, worldJson, filePathSet) {
  if (!worldJson || typeof worldJson !== 'object' || Array.isArray(worldJson)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'world content must be a JSON object');
  }
  assertNoForbiddenKeys(worldJson, 'world');

  const zones = Array.isArray(worldJson.zones) ? worldJson.zones : [];
  const objects = Array.isArray(worldJson.objects) ? worldJson.objects : [];
  const npcs = Array.isArray(worldJson.npcs) ? worldJson.npcs : [];

  if (zones.length > 8) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `Too many zones (${zones.length} > 8)`);
  }
  if (objects.length > 64) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `Too many objects (${objects.length} > 64)`);
  }
  if (npcs.length > 16) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `Too many NPCs (${npcs.length} > 16)`);
  }

  const declaredZoneIds = new Set();
  const normalizedZones = [];
  for (const z of zones) {
    const id = assertNamespacedId(modId, z?.id, 'world.zones[].id');
    if (declaredZoneIds.has(id)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Duplicate zone id '${id}'`);
    }
    declaredZoneIds.add(id);
    const name = validateLocalizedText(z.name, `zone(${id}).name`);
    const trustTier = z.trustTier || 'commons';
    if (!ALLOWED_TRUST_TIERS.has(trustTier)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Invalid trustTier '${trustTier}' on zone '${id}'`);
    }
    if (!z.pos3d || typeof z.pos3d.x !== 'number' || typeof z.pos3d.y !== 'number' || typeof z.pos3d.z !== 'number') {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `zone(${id}).pos3d must have numeric x, y, z`);
    }
    const radius = typeof z.radius === 'number' && Number.isFinite(z.radius) ? Math.max(2.2, Math.min(6.5, z.radius)) : null;
    const adjacent = Array.isArray(z.adjacent) ? z.adjacent.map(String) : [];
    normalizedZones.push({
      id,
      name,
      trustTier,
      adjacent,
      layout: z.layout && typeof z.layout === 'object' ? z.layout : null,
      pos3d: { x: z.pos3d.x, y: z.pos3d.y, z: z.pos3d.z },
      radius,
      ambient: z.ambient && typeof z.ambient === 'object' ? z.ambient : null,
    });
  }

  // Validate zone adjacency references
  for (const z of normalizedZones) {
    for (const adj of z.adjacent) {
      if (!CORE_RESERVED_ZONE_IDS.has(adj) && !declaredZoneIds.has(adj)) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_SCHEMA,
          `zone(${z.id}).adjacent references unknown zone '${adj}'`
        );
      }
    }
  }

  const knownTargets = new Set([...CORE_RESERVED_ZONE_IDS, ...declaredZoneIds]);

  const normalizedObjects = [];
  const seenObjects = new Set();
  for (const obj of objects) {
    const id = assertNamespacedId(modId, obj?.id, 'world.objects[].id');
    if (seenObjects.has(id)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Duplicate object id '${id}'`);
    }
    seenObjects.add(id);
    if (!CORE_RESERVED_ZONE_IDS.has(obj.zoneId) && !declaredZoneIds.has(obj.zoneId)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `object(${id}).zoneId '${obj.zoneId}' does not exist`);
    }
    const title = validateLocalizedText(obj.title, `object(${id}).title`);
    const affordances = Array.isArray(obj.affordances) ? obj.affordances : ['inspect'];
    for (const aff of affordances) {
      if (!ALLOWED_AFFORDANCES.has(aff)) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Unsupported affordance '${aff}' on object '${id}'`);
      }
    }
    let meshRef = null;
    if (obj.meshRef !== undefined && obj.meshRef !== null) {
      meshRef = normalizeModPath(obj.meshRef);
      if (!filePathSet.has(meshRef)) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `object(${id}).meshRef '${meshRef}' not found in manifest.files`);
      }
    }
    knownTargets.add(id);
    normalizedObjects.push({
      id,
      zoneId: obj.zoneId,
      kind: typeof obj.kind === 'string' ? obj.kind : 'prop',
      title,
      affordances,
      pos3d: obj.pos3d || null,
      meshRef,
    });
  }

  const normalizedNpcs = [];
  const seenNpcs = new Set();
  for (const npc of npcs) {
    const id = assertNamespacedId(modId, npc?.id, 'world.npcs[].id');
    if (seenNpcs.has(id)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Duplicate NPC id '${id}'`);
    }
    seenNpcs.add(id);
    if (!CORE_RESERVED_ZONE_IDS.has(npc.zoneId) && !declaredZoneIds.has(npc.zoneId)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `npc(${id}).zoneId '${npc.zoneId}' does not exist`);
    }
    const name = validateLocalizedText(npc.name, `npc(${id}).name`);
    let vrmRef = null;
    if (npc.vrmRef !== undefined && npc.vrmRef !== null) {
      vrmRef = normalizeModPath(npc.vrmRef);
      if (!filePathSet.has(vrmRef)) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `npc(${id}).vrmRef '${vrmRef}' not found in manifest.files`);
      }
    }
    knownTargets.add(id);
    const npcPos3d =
      npc.pos3d && typeof npc.pos3d.x === 'number' && typeof npc.pos3d.y === 'number' && typeof npc.pos3d.z === 'number'
        ? { x: npc.pos3d.x, y: npc.pos3d.y, z: npc.pos3d.z }
        : null;
    normalizedNpcs.push({
      id,
      zoneId: npc.zoneId,
      name,
      avatarArchetype: typeof npc.avatarArchetype === 'string' ? npc.avatarArchetype : 'gemini',
      vrmRef,
      pos3d: npcPos3d,
      dialogueId: npc.dialogueId ? assertNamespacedId(modId, npc.dialogueId, `npc(${id}).dialogueId`) : null,
    });
  }

  return {
    zones: normalizedZones,
    objects: normalizedObjects,
    npcs: normalizedNpcs,
    knownTargets,
  };
}

export function validateQuestsContent(modId, questsJson, knownTargets = new Set()) {
  if (!questsJson || typeof questsJson !== 'object' || Array.isArray(questsJson)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_QUEST_FSM, 'quests content must be a JSON object');
  }
  assertNoForbiddenKeys(questsJson, 'quests');
  const quests = Array.isArray(questsJson.quests) ? questsJson.quests : [];
  const normalized = [];
  const seenQuestIds = new Set();

  for (const q of quests) {
    const id = assertNamespacedId(modId, q?.id, 'quests[].id');
    if (seenQuestIds.has(id)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_QUEST_FSM, `Duplicate quest id '${id}'`);
    }
    seenQuestIds.add(id);
    const title = validateLocalizedText(q.title, `quest(${id}).title`);

    if (!Array.isArray(q.steps) || q.steps.length === 0 || q.steps.length > 32) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_QUEST_FSM, `quest(${id}).steps must have 1..32 steps`);
    }

    const stepMap = new Map();
    for (const s of q.steps) {
      if (!s || typeof s.id !== 'string' || !LOCAL_ID_RE.test(s.id)) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_QUEST_FSM, `Invalid step id in quest '${id}'`);
      }
      if (stepMap.has(s.id)) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_QUEST_FSM, `Duplicate step id '${s.id}' in quest '${id}'`);
      }
      if (!ALLOWED_QUEST_TRIGGERS.has(s.trigger)) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_QUEST_FSM,
          `Unsupported quest trigger '${s.trigger}' in quest '${id}' step '${s.id}'`
        );
      }
      if (typeof s.target !== 'string' || !s.target.trim()) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_QUEST_FSM, `Missing target in quest '${id}' step '${s.id}'`);
      }
      if (knownTargets.size > 0 && s.trigger !== 'dialogue_choice' && !knownTargets.has(s.target)) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_QUEST_FSM,
          `Unknown quest target '${s.target}' in quest '${id}' step '${s.id}'`
        );
      }
      if (s.reward?.itemId) {
        assertNamespacedId(modId, s.reward.itemId, `quest(${id}).step(${s.id}).reward.itemId`);
      }
      stepMap.set(s.id, {
        id: s.id,
        prompt: validateLocalizedText(s.prompt || s.id, `quest(${id}).step(${s.id}).prompt`),
        trigger: s.trigger,
        target: s.target,
        next: typeof s.next === 'string' ? s.next : null,
        complete: Boolean(s.complete),
        reward: s.reward || null,
      });
    }

    if (typeof q.start !== 'string' || !stepMap.has(q.start)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_QUEST_FSM, `quest(${id}).start '${q.start}' does not exist in steps`);
    }

    // Validate all `next` links and BFS reachability to at least one `complete: true` state
    for (const step of stepMap.values()) {
      if (step.next && !stepMap.has(step.next)) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_QUEST_FSM,
          `quest(${id}) step '${step.id}' points to unknown next step '${step.next}'`
        );
      }
      if (!step.complete && !step.next) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_QUEST_FSM,
          `quest(${id}) non-terminal step '${step.id}' must define 'next' or 'complete: true'`
        );
      }
    }

    const visited = new Set();
    const queue = [q.start];
    let canComplete = false;
    while (queue.length > 0) {
      const curId = queue.shift();
      if (visited.has(curId)) continue;
      visited.add(curId);
      const cur = stepMap.get(curId);
      if (cur.complete) canComplete = true;
      if (cur.next && !visited.has(cur.next)) queue.push(cur.next);
    }

    if (!canComplete) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_QUEST_FSM,
        `quest(${id}) has no reachable completion state from start '${q.start}'`
      );
    }
    if (visited.size !== stepMap.size) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_QUEST_FSM,
        `quest(${id}) contains unreachable step(s)`
      );
    }

    normalized.push({
      id,
      title,
      start: q.start,
      steps: [...stepMap.values()],
    });
  }

  return normalized;
}

export function validateDialoguesContent(modId, dialoguesJson) {
  if (!dialoguesJson || typeof dialoguesJson !== 'object' || Array.isArray(dialoguesJson)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'dialogues content must be a JSON object');
  }
  assertNoForbiddenKeys(dialoguesJson, 'dialogues');
  const dialogues = Array.isArray(dialoguesJson.dialogues) ? dialoguesJson.dialogues : [];
  const normalized = [];
  const seen = new Set();

  for (const d of dialogues) {
    const id = assertNamespacedId(modId, d?.id, 'dialogues[].id');
    if (seen.has(id)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Duplicate dialogue id '${id}'`);
    }
    seen.add(id);
    if (!Array.isArray(d.nodes) || d.nodes.length === 0 || d.nodes.length > 64) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `dialogue(${id}).nodes must have 1..64 nodes`);
    }
    const nodeIds = new Set();
    const nodes = [];
    for (const n of d.nodes) {
      if (!n || typeof n.id !== 'string' || !LOCAL_ID_RE.test(n.id)) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Invalid node id in dialogue '${id}'`);
      }
      if (nodeIds.has(n.id)) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Duplicate node id '${n.id}' in dialogue '${id}'`);
      }
      nodeIds.add(n.id);
      const text = validateLocalizedText(n.text, `dialogue(${id}).node(${n.id}).text`);
      const choices = Array.isArray(n.choices) ? n.choices : [];
      if (choices.length > 4) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `dialogue(${id}).node(${n.id}) exceeds 4 choices`);
      }
      nodes.push({
        id: n.id,
        text,
        choices: choices.map((c, idx) => ({
          label: validateLocalizedText(c?.label, `dialogue(${id}).node(${n.id}).choices[${idx}].label`),
          next: typeof c?.next === 'string' ? c.next : null,
          emitChoice: typeof c?.emitChoice === 'string' ? c.emitChoice : null,
        })),
      });
    }
    if (typeof d.start !== 'string' || !nodeIds.has(d.start)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `dialogue(${id}).start '${d.start}' does not exist`);
    }
    for (const n of nodes) {
      for (const c of n.choices) {
        if (c.next && !nodeIds.has(c.next)) {
          throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `dialogue(${id}) choice points to unknown node '${c.next}'`);
        }
      }
    }
    normalized.push({ id, start: d.start, nodes });
  }
  return normalized;
}

export function validateAvatarsContent(modId, avatarsJson, filePathSet) {
  if (!avatarsJson || typeof avatarsJson !== 'object' || Array.isArray(avatarsJson)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'avatars content must be a JSON object');
  }
  assertNoForbiddenKeys(avatarsJson, 'avatars');
  const avatars = Array.isArray(avatarsJson.avatars) ? avatarsJson.avatars : [];
  const normalized = [];
  for (const av of avatars) {
    const id = assertNamespacedId(modId, av?.id, 'avatars[].id');
    const name = validateLocalizedText(av.name, `avatar(${id}).name`);
    let vrmRef = null;
    if (av.vrmRef) {
      vrmRef = normalizeModPath(av.vrmRef);
      if (!filePathSet.has(vrmRef)) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `avatar(${id}).vrmRef '${vrmRef}' not in manifest.files`);
      }
    }
    let archetype = null;
    if (av.archetype !== undefined && av.archetype !== null && av.archetype !== '') {
      if (typeof av.archetype !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(av.archetype.trim())) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `avatar(${id}).archetype must be a simple identifier`);
      }
      archetype = av.archetype.trim().toLowerCase();
    }
    normalized.push({ id, name, vrmRef, archetype, chibiPalette: av.chibiPalette || null });
  }
  return normalized;
}

export function resolveModDependencies(modManifests) {
  const byId = new Map();
  for (const m of modManifests) {
    byId.set(m.id, m);
  }
  // Check exact version & optional digest
  for (const m of modManifests) {
    for (const dep of m.requires || []) {
      const target = byId.get(dep.id);
      if (!target) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_DEP_INVALID,
          `Mod '${m.id}' requires missing dependency '${dep.id}@${dep.version}'`
        );
      }
      if (target.version !== dep.version) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_DEP_INVALID,
          `Mod '${m.id}' requires '${dep.id}@${dep.version}', found '${target.version}'`
        );
      }
      if (dep.digest && target.packDigest && target.packDigest !== dep.digest) {
        throw createModError(
          MOD_ERROR_CODES.ERR_MOD_DIGEST_MISMATCH,
          `Dependency '${dep.id}' digest mismatch`
        );
      }
    }
  }
  // Cycle detection via 3-color DFS
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const order = [];
  const visit = (id, stack = []) => {
    const s = state.get(id) || 0;
    if (s === 1) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_DEP_INVALID,
        `Cyclic mod dependency detected: ${[...stack, id].join(' -> ')}`
      );
    }
    if (s === 2) return;
    state.set(id, 1);
    const mod = byId.get(id);
    for (const dep of mod?.requires || []) {
      visit(dep.id, [...stack, id]);
    }
    state.set(id, 2);
    order.push(id);
  };
  for (const m of modManifests) {
    visit(m.id, []);
  }
  return order;
}

export function validateGamesContent(modId, gamesJson) {
  if (!gamesJson || typeof gamesJson !== 'object' || Array.isArray(gamesJson)) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'games content must be a JSON object');
  }
  assertNoForbiddenKeys(gamesJson, 'games');
  const games = Array.isArray(gamesJson.games) ? gamesJson.games : [];
  if (games.length > 8) {
    throw createModError(MOD_ERROR_CODES.ERR_MOD_BUDGET_EXCEEDED, `Too many games (${games.length} > 8)`);
  }
  const seen = new Set();
  const normalized = [];
  for (const g of games) {
    const id = assertNamespacedId(modId, g?.id, 'games.games[].id');
    if (seen.has(id)) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Duplicate game id '${id}'`);
    }
    seen.add(id);
    const title = validateLocalizedText(g.title, `game(${id}).title`);
    const description = g.description ? validateLocalizedText(g.description, `game(${id}).description`) : { ko: '', en: '' };
    const template = String(g.template || '').trim();
    if (!ALLOWED_MOD_GAME_TEMPLATES.has(template)) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_SCHEMA,
        `Unsupported game template '${template}' on '${id}' (allowed: ${[...ALLOWED_MOD_GAME_TEMPLATES].join(', ')})`
      );
    }
    const rewardJade = Number.isInteger(g.rewardJade) ? g.rewardJade : 0;
    if (rewardJade < 0 || rewardJade > 30) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `game(${id}).rewardJade must be an integer between 0 and 30`);
    }
    let outcomes = [];
    if (g.outcomes !== undefined) {
      if (!Array.isArray(g.outcomes) || g.outcomes.length === 0 || g.outcomes.length > 16) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `game(${id}).outcomes must be an array of 1..16 items`);
      }
      outcomes = g.outcomes.map((o, idx) => validateLocalizedText(o, `game(${id}).outcomes[${idx}]`));
    }
    let prompts = [];
    if (g.prompts !== undefined) {
      if (!Array.isArray(g.prompts) || g.prompts.length > 16) {
        throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `game(${id}).prompts must be an array of <= 16 items`);
      }
      prompts = g.prompts.map((p, idx) => {
        const prompt = validateLocalizedText(p?.prompt, `game(${id}).prompts[${idx}].prompt`);
        if (!Array.isArray(p?.choices) || p.choices.length < 2 || p.choices.length > 6) {
          throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `game(${id}).prompts[${idx}].choices must have 2..6 items`);
        }
        const choices = p.choices.map((c, ci) => validateLocalizedText(c, `game(${id}).prompts[${idx}].choices[${ci}]`));
        const answerIndex = Number(p?.answerIndex);
        if (!Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= choices.length) {
          throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `game(${id}).prompts[${idx}].answerIndex out of range`);
        }
        return { prompt, choices, answerIndex };
      });
    }
    if (template !== 'quiz_scroll' && outcomes.length === 0) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `game(${id}) requires at least one outcome`);
    }
    if (template === 'quiz_scroll' && prompts.length === 0) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `quiz_scroll game(${id}) requires at least one prompt`);
    }
    normalized.push({ id, title, description, template, rewardJade, outcomes, prompts });
  }
  return normalized;
}

export function resolveSingleModContent(manifest, filesMap) {
  const filePathSet = new Set(manifest.files.map((f) => f.path));
  const caps = new Set(manifest.capabilities);
  const readJson = (relPath) => {
    const buf = filesMap.get(relPath);
    if (!buf) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Missing entry file '${relPath}'`);
    }
    return JSON.parse(buf.toString('utf8'));
  };

  let world = { zones: [], objects: [], npcs: [], knownTargets: new Set(CORE_RESERVED_ZONE_IDS) };
  if (manifest.entries.world) {
    if (!caps.has('world.zone.add')) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED,
        `Mod declares entries.world without 'world.zone.add' capability`
      );
    }
    world = validateWorldContent(manifest.id, readJson(manifest.entries.world), filePathSet);
  }

  let dialogues = [];
  if (manifest.entries.dialogues) {
    if (!caps.has('dialogue.define')) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED,
        `Mod declares entries.dialogues without 'dialogue.define' capability`
      );
    }
    dialogues = validateDialoguesContent(manifest.id, readJson(manifest.entries.dialogues));
  }

  let quests = [];
  if (manifest.entries.quests) {
    if (!caps.has('quest.define')) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED,
        `Mod declares entries.quests without 'quest.define' capability`
      );
    }
    quests = validateQuestsContent(manifest.id, readJson(manifest.entries.quests), world.knownTargets);
  }

  let avatars = [];
  if (manifest.entries.avatars) {
    if (!caps.has('avatar.preset')) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED,
        `Mod declares entries.avatars without 'avatar.preset' capability`
      );
    }
    avatars = validateAvatarsContent(manifest.id, readJson(manifest.entries.avatars), filePathSet);
  }

  let games = [];
  if (manifest.entries.games) {
    if (!caps.has('game.define')) {
      throw createModError(
        MOD_ERROR_CODES.ERR_MOD_CAPABILITY_DENIED,
        `Mod declares entries.games without 'game.define' capability`
      );
    }
    games = validateGamesContent(manifest.id, readJson(manifest.entries.games));
  }

  return {
    zones: world.zones,
    objects: world.objects,
    npcs: world.npcs,
    quests,
    dialogues,
    avatars,
    games,
    summary: {
      zones: world.zones.length,
      objects: world.objects.length,
      npcs: world.npcs.length,
      quests: quests.length,
      dialogues: dialogues.length,
      avatars: avatars.length,
      ...(games.length > 0 ? { games: games.length } : {}),
    },
  };
}
