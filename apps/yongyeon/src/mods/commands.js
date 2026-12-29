// apps/yongyeon/src/mods/commands.js
// [Zone B] Deterministic Mod Gameplay Runtime (P2 · RFC v0.3 §3.3, §4.3, §8):
// Executes declarative mod zone visits, NPC/object interactions, static dialogue trees, Quest FSM transitions,
// idempotent rewards, and safe disabled-mod placeholders while persisting progress in SQLite `mod_state`.

import { sanitizePublicText } from '../kernel/rules.js';
import { MOD_ERROR_CODES, createModError } from './errors.js';

function pickText(val, maxLen = 200) {
  if (typeof val === 'string') {
    const clean = sanitizePublicText(val, maxLen);
    return { ko: clean, en: clean };
  }
  if (val && typeof val === 'object') {
    const ko = sanitizePublicText(val.ko || val.en || '', maxLen);
    const en = sanitizePublicText(val.en || val.ko || '', maxLen);
    return { ko, en };
  }
  return { ko: '', en: '' };
}

function normalize2dLayout(layout, index = 0) {
  const rawX = Number(layout?.x);
  const rawY = Number(layout?.y);
  const x = Number.isFinite(rawX)
    ? rawX >= 0 && rawX <= 1
      ? Math.round(rawX * 1000)
      : Math.round(rawX)
    : 780 + (index % 2) * 90;
  const y = Number.isFinite(rawY)
    ? rawY >= 0 && rawY <= 1
      ? Math.round(rawY * 640)
      : Math.round(rawY)
    : 120 + Math.floor(index / 2) * 110;
  const radius = Number.isFinite(Number(layout?.radius)) ? Number(layout.radius) : 64;
  return {
    x: Math.max(84, Math.min(916, x)),
    y: Math.max(94, Math.min(540, y)),
    radius: Math.max(44, Math.min(96, radius)),
    color: typeof layout?.color === 'string' ? layout.color : '#174857',
    accent: typeof layout?.accent === 'string' ? layout.accent : '#62d8b4',
  };
}

function createEmptyModState() {
  return {
    visitedZones: [],
    interactedObjects: {},
    quests: {},
    inventory: [],
    activeDialogue: null,
  };
}

function extractModIdFromNamespaced(id) {
  if (typeof id !== 'string') return null;
  const idx = id.indexOf(':');
  return idx > 0 ? id.slice(0, idx) : null;
}

export class ModGameplayRuntime {
  constructor({ modRegistry, modStore, getWorldContext, onRewardGranted = null }) {
    this.modRegistry = modRegistry;
    this.modStore = modStore;
    this.getWorldContext = getWorldContext || (() => ({ worldId: 'default', worldSeq: 0 }));
    this.onRewardGranted = typeof onRewardGranted === 'function' ? onRewardGranted : null;
  }

  _ctx() {
    const c = this.getWorldContext() || {};
    return {
      worldId: String(c.worldId || 'default'),
      worldSeq: Number(c.worldSeq || 0),
    };
  }

  _readModState(worldId, modId) {
    const row = this.modStore.getModState(worldId, modId);
    const base = createEmptyModState();
    if (!row?.data || typeof row.data !== 'object') return base;
    return {
      visitedZones: Array.isArray(row.data.visitedZones) ? [...row.data.visitedZones] : [],
      interactedObjects:
        row.data.interactedObjects && typeof row.data.interactedObjects === 'object'
          ? { ...row.data.interactedObjects }
          : {},
      quests: row.data.quests && typeof row.data.quests === 'object' ? { ...row.data.quests } : {},
      inventory: Array.isArray(row.data.inventory) ? [...row.data.inventory] : [],
      activeDialogue: row.data.activeDialogue || null,
    };
  }

  _writeModState(worldId, modId, state, worldSeq) {
    this.modStore.setModState({
      worldId,
      modId,
      schemaVersion: 1,
      data: state,
      updatedSeq: worldSeq,
    });
  }

  _advanceQuestsForTrigger(modQuests, modState, trigger, target) {
    const updates = [];
    const rewardsGranted = [];
    const nowIso = new Date().toISOString();

    for (const q of modQuests) {
      let qs = modState.quests[q.id];
      if (!qs) {
        qs = {
          currentStepId: q.start,
          status: 'active',
          completedSteps: [],
        };
        modState.quests[q.id] = qs;
      }
      if (qs.status === 'completed') continue;

      const curStep = q.steps.find((s) => s.id === qs.currentStepId);
      if (!curStep) continue;
      if (curStep.trigger !== trigger || curStep.target !== target) continue;

      if (!qs.completedSteps.includes(curStep.id)) {
        qs.completedSteps.push(curStep.id);
      }

      if (curStep.complete) {
        qs.status = 'completed';
        qs.completedAt = nowIso;
        if (curStep.reward?.itemId) {
          const alreadyHas = modState.inventory.some((item) => item.itemId === curStep.reward.itemId);
          if (!alreadyHas) {
            const rewardEntry = {
              itemId: curStep.reward.itemId,
              title: pickText(curStep.reward.title || curStep.reward.itemId, 120),
              jadePoints: Number(curStep.reward.jadePoints || 0),
              acquiredAt: nowIso,
            };
            modState.inventory.push(rewardEntry);
            rewardsGranted.push(rewardEntry);
          }
        }
        updates.push({
          questId: q.id,
          stepId: curStep.id,
          nextStepId: null,
          status: 'completed',
          reward: curStep.reward || null,
        });
      } else if (curStep.next) {
        qs.currentStepId = curStep.next;
        updates.push({
          questId: q.id,
          stepId: curStep.id,
          nextStepId: curStep.next,
          status: 'active',
          reward: null,
        });
      }
    }

    return { updates, rewardsGranted };
  }

  getDisabledPlaceholders() {
    const { worldId } = this._ctx();
    const pins = this.modStore.listPins(worldId);
    const placeholders = [];

    for (const pin of pins) {
      if (pin.enabled) continue;
      const saved = this.modStore.getModState(worldId, pin.modId);
      const inst = this.modStore.getInstall(pin.modId, pin.version, pin.digest);
      const title = inst?.manifest?.title ? pickText(inst.manifest.title, 100) : { ko: pin.modId, en: pin.modId };
      placeholders.push({
        modId: pin.modId,
        version: pin.version,
        title,
        reason: 'disabled',
        preservedState: Boolean(saved),
        completedQuests: saved?.data?.quests
          ? Object.values(saved.data.quests).filter((q) => q?.status === 'completed').length
          : 0,
        inventoryCount: Array.isArray(saved?.data?.inventory) ? saved.data.inventory.length : 0,
        updatedSeq: saved?.updatedSeq ?? pin.pinnedSeq,
      });
    }
    return placeholders;
  }

  getGameplayProjection() {
    const { worldId, worldSeq } = this._ctx();
    const overlay = this.modRegistry.getResolvedActiveOverlay();
    const stateByMod = new Map();
    for (const modId of overlay.order) {
      stateByMod.set(modId, this._readModState(worldId, modId));
    }

    const zones = overlay.zones.map((z, idx) => {
      const modId = extractModIdFromNamespaced(z.id);
      const st = stateByMod.get(modId);
      return {
        id: z.id,
        modId,
        name: pickText(z.name, 80),
        trustTier: z.trustTier || 'commons',
        adjacent: z.adjacent || [],
        layout: normalize2dLayout(z.layout, idx),
        pos3d: z.pos3d,
        radius: z.radius || 2.9,
        ambient: z.ambient || null,
        visited: Boolean(st?.visitedZones?.includes(z.id)),
      };
    });

    const assetShaByMod = new Map();
    const activePins = this.modStore.listPins(worldId).filter((p) => p.enabled);
    for (const pin of activePins) {
      const inst = this.modStore.getInstall(pin.modId, pin.version, pin.digest);
      const fileMap = new Map();
      for (const f of inst?.manifest?.files || []) {
        if (f?.path && f?.sha256) fileMap.set(f.path, f.sha256);
      }
      assetShaByMod.set(pin.modId, fileMap);
    }

    const objects = overlay.objects.map((o) => {
      const modId = extractModIdFromNamespaced(o.id);
      const st = stateByMod.get(modId);
      const objState = st?.interactedObjects?.[o.id] || { count: 0, lit: false };
      const meshSha = o.meshRef ? assetShaByMod.get(modId)?.get(o.meshRef) || null : null;
      return {
        id: o.id,
        modId,
        zoneId: o.zoneId,
        kind: o.kind || 'prop',
        title: pickText(o.title, 80),
        affordances: o.affordances || ['inspect'],
        pos3d: o.pos3d || null,
        meshRef: o.meshRef || null,
        meshAssetUrl: meshSha ? `/api/mods/assets/${meshSha}` : null,
        state: objState,
      };
    });

    const npcs = overlay.npcs.map((n) => {
      const modId = extractModIdFromNamespaced(n.id);
      const st = stateByMod.get(modId);
      const npcState = st?.interactedObjects?.[n.id] || { count: 0 };
      return {
        id: n.id,
        modId,
        zoneId: n.zoneId,
        name: pickText(n.name, 80),
        avatarArchetype: n.avatarArchetype || 'gemini',
        vrmRef: n.vrmRef || null,
        pos3d: n.pos3d || null,
        dialogueId: n.dialogueId || null,
        state: npcState,
      };
    });

    const quests = overlay.quests.map((q) => {
      const modId = extractModIdFromNamespaced(q.id);
      const st = stateByMod.get(modId);
      const qs = st?.quests?.[q.id] || { currentStepId: q.start, status: 'active', completedSteps: [] };
      const currentStep = q.steps.find((s) => s.id === qs.currentStepId) || q.steps[0];
      return {
        id: q.id,
        modId,
        title: pickText(q.title, 120),
        status: qs.status,
        currentStepId: qs.currentStepId,
        completedSteps: qs.completedSteps || [],
        totalSteps: q.steps.length,
        currentPrompt: currentStep ? pickText(currentStep.prompt, 180) : null,
        currentTarget: currentStep?.target || null,
        currentTrigger: currentStep?.trigger || null,
      };
    });

    const inventory = [];
    for (const [modId, st] of stateByMod.entries()) {
      for (const item of st.inventory || []) {
        inventory.push({ modId, ...item });
      }
    }

    const rawEquippedAvatarId = this._getEquippedAvatarId();
    const avatars = (overlay.avatars || []).map((av) => {
      const modId = extractModIdFromNamespaced(av.id);
      const sha = av.vrmRef ? assetShaByMod.get(modId)?.get(av.vrmRef) || null : null;
      const format = av.vrmRef && av.vrmRef.toLowerCase().endsWith('.vrm') ? 'vrm' : 'glb';
      return {
        id: av.id,
        modId,
        name: pickText(av.name, 80),
        vrmRef: av.vrmRef || null,
        assetUrl: sha ? `/api/mods/assets/${sha}` : null,
        format,
        archetype: av.archetype || null,
        chibiPalette: av.chibiPalette || null,
        equipped: av.id === rawEquippedAvatarId,
      };
    });
    const equippedAvatarId = avatars.some((a) => a.equipped) ? rawEquippedAvatarId : null;

    return {
      worldId,
      worldSeq,
      activeMods: overlay.order,
      zones,
      objects,
      npcs,
      quests,
      avatars,
      equippedAvatarId,
      inventory,
      disabledPlaceholders: this.getDisabledPlaceholders(),
    };
  }

  visitZone({ zoneId } = {}) {
    if (typeof zoneId !== 'string' || !zoneId.trim()) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'zoneId is required');
    }
    const { worldId, worldSeq } = this._ctx();
    const overlay = this.modRegistry.getResolvedActiveOverlay();
    const zone = overlay.zones.find((z) => z.id === zoneId);
    if (!zone) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Active mod zone '${zoneId}' not found`);
    }
    const modId = extractModIdFromNamespaced(zone.id);
    const modState = this._readModState(worldId, modId);
    if (!modState.visitedZones.includes(zone.id)) {
      modState.visitedZones.push(zone.id);
    }
    const modQuests = overlay.quests.filter((q) => extractModIdFromNamespaced(q.id) === modId);
    const { updates, rewardsGranted } = this._advanceQuestsForTrigger(modQuests, modState, 'visit_zone', zone.id);
    this._writeModState(worldId, modId, modState, worldSeq);
    if (this.onRewardGranted && rewardsGranted.length > 0) {
      for (const reward of rewardsGranted) {
        try { this.onRewardGranted({ worldId, modId, reward }); } catch {}
      }
    }

    return {
      ok: true,
      modId,
      zone: { id: zone.id, name: pickText(zone.name, 80), pos3d: zone.pos3d },
      questUpdates: updates,
      rewardsGranted,
      modOverlay: this.getGameplayProjection(),
    };
  }

  interactTarget({ targetId, verb = 'interact' } = {}) {
    if (typeof targetId !== 'string' || !targetId.trim()) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'targetId is required');
    }
    const { worldId, worldSeq } = this._ctx();
    const overlay = this.modRegistry.getResolvedActiveOverlay();

    const obj = overlay.objects.find((o) => o.id === targetId);
    const npc = overlay.npcs.find((n) => n.id === targetId);
    if (!obj && !npc) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Active mod target '${targetId}' not found`);
    }

    const modId = extractModIdFromNamespaced(targetId);
    const modState = this._readModState(worldId, modId);
    const prev = modState.interactedObjects[targetId] || { count: 0 };
    const activatableKinds = new Set([
      'lantern', 'lamp', 'incense', 'brazier', 'astrolabe', 'shrine_bell',
      'wind_chime', 'tea_table', 'telescope', 'altar', 'stele', 'lectern', 'seal_chest', 'collectible',
    ]);
    modState.interactedObjects[targetId] = {
      ...prev,
      count: (prev.count || 0) + 1,
      lastVerb: sanitizePublicText(verb, 32),
      lastAt: new Date().toISOString(),
      ...(obj && activatableKinds.has(obj.kind) ? { lit: true } : {}),
    };

    let dialoguePayload = null;
    if (npc?.dialogueId) {
      const dlg = overlay.dialogues.find((d) => d.id === npc.dialogueId);
      if (dlg) {
        const startNode = dlg.nodes.find((n) => n.id === dlg.start) || dlg.nodes[0];
        if (startNode) {
          modState.activeDialogue = {
            modId,
            npcId: npc.id,
            dialogueId: dlg.id,
            nodeId: startNode.id,
          };
          dialoguePayload = {
            modId,
            npcId: npc.id,
            npcName: pickText(npc.name, 80),
            dialogueId: dlg.id,
            node: {
              id: startNode.id,
              text: pickText(startNode.text, 240),
              choices: (startNode.choices || []).map((c, idx) => ({
                index: idx,
                label: pickText(c.label, 120),
                next: c.next || null,
              })),
            },
          };
        }
      }
    }

    const modQuests = overlay.quests.filter((q) => extractModIdFromNamespaced(q.id) === modId);
    const trigger = verb === 'collect' ? 'collect_item' : 'interact';
    const { updates, rewardsGranted } = this._advanceQuestsForTrigger(modQuests, modState, trigger, targetId);
    this._writeModState(worldId, modId, modState, worldSeq);
    if (this.onRewardGranted && rewardsGranted.length > 0) {
      for (const reward of rewardsGranted) {
        try { this.onRewardGranted({ worldId, modId, reward }); } catch {}
      }
    }

    return {
      ok: true,
      modId,
      targetId,
      targetKind: npc ? 'npc' : 'object',
      dialogue: dialoguePayload,
      questUpdates: updates,
      rewardsGranted,
      modOverlay: this.getGameplayProjection(),
    };
  }

  chooseDialogue({ modId, dialogueId, nodeId, choiceIndex } = {}) {
    if (typeof dialogueId !== 'string' || typeof nodeId !== 'string') {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, 'dialogueId and nodeId are required');
    }
    const { worldId, worldSeq } = this._ctx();
    const overlay = this.modRegistry.getResolvedActiveOverlay();
    const dlg = overlay.dialogues.find((d) => d.id === dialogueId);
    if (!dlg) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Active mod dialogue '${dialogueId}' not found`);
    }
    const resolvedModId = modId || extractModIdFromNamespaced(dialogueId);
    const node = dlg.nodes.find((n) => n.id === nodeId);
    if (!node) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Dialogue node '${nodeId}' not found`);
    }
    const idx = Number(choiceIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= (node.choices || []).length) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Invalid dialogue choiceIndex '${choiceIndex}'`);
    }

    const choice = node.choices[idx];
    const modState = this._readModState(worldId, resolvedModId);
    const modQuests = overlay.quests.filter((q) => extractModIdFromNamespaced(q.id) === resolvedModId);

    let updates = [];
    let rewardsGranted = [];
    if (choice.emitChoice) {
      const res = this._advanceQuestsForTrigger(modQuests, modState, 'dialogue_choice', choice.emitChoice);
      updates = res.updates;
      rewardsGranted = res.rewardsGranted;
    }

    let nextNodePayload = null;
    if (choice.next) {
      const nextNode = dlg.nodes.find((n) => n.id === choice.next);
      if (nextNode) {
        modState.activeDialogue = {
          modId: resolvedModId,
          dialogueId: dlg.id,
          nodeId: nextNode.id,
        };
        nextNodePayload = {
          id: nextNode.id,
          text: pickText(nextNode.text, 240),
          choices: (nextNode.choices || []).map((c, i) => ({
            index: i,
            label: pickText(c.label, 120),
            next: c.next || null,
          })),
        };
      } else {
        modState.activeDialogue = null;
      }
    } else {
      modState.activeDialogue = null;
    }

    this._writeModState(worldId, resolvedModId, modState, worldSeq);
    if (this.onRewardGranted && rewardsGranted.length > 0) {
      for (const reward of rewardsGranted) {
        try { this.onRewardGranted({ worldId, modId: resolvedModId, reward }); } catch {}
      }
    }

    return {
      ok: true,
      modId: resolvedModId,
      dialogueId: dlg.id,
      done: nextNodePayload === null,
      nextNode: nextNodePayload,
      questUpdates: updates,
      rewardsGranted,
      modOverlay: this.getGameplayProjection(),
    };
  }

  _getEquippedAvatarId() {
    try {
      const row = this.modStore.db.prepare('SELECT value FROM world_meta WHERE key = ?').get('equipped_mod_avatar');
      return row?.value ? String(row.value) : null;
    } catch {
      return null;
    }
  }

  _setEquippedAvatarId(presetId) {
    const val = presetId ? String(presetId) : '';
    this.modStore.db
      .prepare('INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run('equipped_mod_avatar', val);
  }

  equipAvatarPreset({ presetId = null } = {}) {
    if (!presetId) {
      this._setEquippedAvatarId(null);
      return {
        ok: true,
        equippedAvatarId: null,
        preset: null,
        modOverlay: this.getGameplayProjection(),
      };
    }
    const overlay = this.modRegistry.getResolvedActiveOverlay();
    const found = (overlay.avatars || []).find((a) => a.id === presetId);
    if (!found) {
      throw createModError(MOD_ERROR_CODES.ERR_MOD_SCHEMA, `Active mod avatar preset '${presetId}' not found`);
    }
    this._setEquippedAvatarId(found.id);
    const proj = this.getGameplayProjection();
    const projected = proj.avatars.find((a) => a.id === found.id) || null;
    return {
      ok: true,
      equippedAvatarId: found.id,
      preset: projected,
      modOverlay: proj,
    };
  }
}
