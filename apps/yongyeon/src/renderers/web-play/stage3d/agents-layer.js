// apps/yongyeon/src/renderers/web-play/stage3d/agents-layer.js
// Aria avatar, custom VRM/GLB avatar slots, agent bots, spirits, visitors, Orb Hunt orbs,
// bot reactions/speech bubbles, and 3D collaboration beams.

import * as THREE from 'three';
import { createAriaAvatar } from '../aria-avatar.js';
import { createAgentChibiAvatar, resolveAgentArchetype } from '../agent-avatars.js';
import { updateAgentAvatarFrame } from '../agent-avatar-frame.js';
import { loadExternalAvatar } from '../vrm-avatar.js';
import { REDUCED_MOTION, ZONE_POS_3D, shortestAngleDiff, smoothFactor } from './constants.js';
import { upgradeGroupWithGlb } from './glb-loader.js';

const REACTION_COLORS = {
  thinking: 0x38bdf8,
  working: 0xfbbf24,
  speak: 0x62d8b4,
  wave: 0x5eead4,
  celebrate: 0xf3c96b,
  error: 0xfb7185,
};

export function createAgentsLayer({
  scene,
  camera,
  renderer,
  glowTex,
  nameplateHelper,
  getTheme,
  onAriaZoneChange,
}) {
  const { createNameplateSprite, updateNameplateSprite, disposeObjectTree } = nameplateHelper;

  // Aria articulated cel-shaded 3D anime avatar (VRChat-style) + floating nameplate
  let activeAvatar = createAriaAvatar({ theme: getTheme() });
  activeAvatar.group.position.set(0, 0.24, 0);
  scene.add(activeAvatar.group);
  let activeAvatarKind = 'builtin';

  async function loadCustomAvatar(url, format = 'vrm') {
    const next = await loadExternalAvatar(url, { format, renderer, theme: getTheme() });
    next.group.position.copy(activeAvatar.group.position);
    next.group.rotation.copy(activeAvatar.group.rotation);
    scene.remove(activeAvatar.group);
    activeAvatar.dispose();
    activeAvatar = next;
    activeAvatarKind = next.kind || format;
    scene.add(activeAvatar.group);
    if (window.__yongyeon3d) window.__yongyeon3d.ariaAvatar = activeAvatar;
    return activeAvatar.getStats();
  }

  function resetDefaultAvatar() {
    if (activeAvatarKind === 'builtin') return activeAvatar.getStats();
    const next = createAriaAvatar({ theme: getTheme() });
    next.group.position.copy(activeAvatar.group.position);
    next.group.rotation.copy(activeAvatar.group.rotation);
    scene.remove(activeAvatar.group);
    activeAvatar.dispose();
    activeAvatar = next;
    activeAvatarKind = 'builtin';
    scene.add(activeAvatar.group);
    if (window.__yongyeon3d) window.__yongyeon3d.ariaAvatar = activeAvatar;
    return activeAvatar.getStats();
  }

  const ariaNameplate = createNameplateSprite('Aria (청룡)', '평온함 · idle', '#62d8b4', 2.35, 0.62);
  ariaNameplate.position.set(0, 2.25, 0);
  scene.add(ariaNameplate);

  // Expanding sparkle ring for VRChat-style emote feedback around Aria
  const emoteRingMat = new THREE.MeshBasicMaterial({
    color: 0xf3c96b,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const emoteRing = new THREE.Mesh(new THREE.RingGeometry(0.65, 0.82, 32), emoteRingMat);
  emoteRing.rotation.x = -Math.PI / 2;
  scene.add(emoteRing);

  let activeEmote = null;
  let emoteTimer = 0;
  let lastEmoteAt = null;
  let lastAriaState = { expression: 'idle', lastEmote: null, lastEmoteAt: null, lastSpeechAt: null };
  let liveFaceTracking = null;

  const ariaTarget = new THREE.Vector3(0, 0.24, 0);
  const ariaHalo = new THREE.Mesh(
    new THREE.RingGeometry(0.58, 0.76, 28),
    new THREE.MeshBasicMaterial({ color: 0x62d8b4, side: THREE.DoubleSide, transparent: true, opacity: 0.48 })
  );
  ariaHalo.rotation.x = -Math.PI / 2;
  scene.add(ariaHalo);

  // Dynamic spirits, hideout agent bots & visitors
  const entityMeshes = new Map();
  const entityGroup = new THREE.Group();
  scene.add(entityGroup);

  const agentCustomAvatars = new Map();
  const agentPresetOverrides = new Map();

  function createAgentBotMesh(ent) {
    const g = new THREE.Group();
    const archetype = resolveAgentArchetype(ent, agentPresetOverrides.get(ent.id));
    const colorStr = archetype?.color || ent.state?.accentColor || '#7dd3fc';
    const chibi = createAgentChibiAvatar(archetype, { theme: getTheme() });
    g.add(chibi.group);
    g.userData.chibiAvatar = chibi;
    g.userData.archetypeId = archetype.id;

    const tag = ent.provenance === 'brain-profile' ? 'brain' : ent.provenance === 'brain-session' ? 'live' : ent.provenance === 'external-peer' ? 'peer' : 'local';
    const plate = createNameplateSprite(ent.name, `${ent.state?.role || 'bot'} · ${tag}`, colorStr, 2.15, 0.56);
    plate.position.y = 1.92;
    g.add(plate);

    const zp = ZONE_POS_3D[ent.zoneId] || ZONE_POS_3D.pond;
    g.position.set(zp.x + 1.4, (ent.zoneId === 'pond' ? 0.24 : zp.y + 0.08), zp.z + 0.8);
    return g;
  }

  async function applyCustomAvatarToBotMesh(botId, mesh) {
    const entry = agentCustomAvatars.get(botId);
    if (!entry || !mesh) return null;
    if (entry.appliedMesh === mesh && entry.avatar) return entry.avatar.getStats?.() || null;
    if (entry.loading || entry.failed) return null;
    entry.loading = true;
    try {
      const botArchetypeId = mesh.userData?.archetypeId
        || resolveAgentArchetype(mesh.userData?.entity, agentPresetOverrides.get(botId))?.id
        || 'claude';
      const next = await loadExternalAvatar(entry.url, {
        format: entry.format || 'vrm',
        renderer,
        theme: getTheme(),
        showDragonAccessories: false,
        archetypeId: botArchetypeId,
      });
      if (agentCustomAvatars.get(botId) !== entry) {
        next.dispose?.();
        return null;
      }
      const curMesh = entityMeshes.get(botId);
      if (!curMesh) {
        next.dispose?.();
        return null;
      }
      const plate = curMesh.children.find((c) => c.isSprite && c.userData?.canvas) || null;
      for (const child of [...curMesh.children]) {
        if (child === plate) continue;
        curMesh.remove(child);
      }
      if (entry.avatar) {
        try { entry.avatar.dispose?.(); } catch {}
      }
      next.group.position.set(0, 0, 0);
      next.group.rotation.set(0, 0, 0);
      next.group.scale.setScalar(1.0);
      curMesh.add(next.group);
      const vrmHeight = next.getStats?.()?.height || 1.56;
      if (plate) plate.position.y = Math.max(1.85, vrmHeight + 0.45);
      curMesh.userData.customAvatar = next;
      entry.avatar = next;
      entry.appliedMesh = curMesh;
      return next.getStats?.() || null;
    } catch (err) {
      entry.failed = true;
      console.warn('[yongyeon] Failed to load agent VRM/GLB:', botId, err);
      return null;
    } finally {
      entry.loading = false;
    }
  }

  async function loadAgentAvatar(botId, url, format = 'vrm') {
    if (!botId || !url) return null;
    const prev = agentCustomAvatars.get(botId);
    if (prev?.url === url && prev?.format === format) {
      const mesh = entityMeshes.get(botId);
      return mesh ? applyCustomAvatarToBotMesh(botId, mesh) : null;
    }
    const entry = { url, format, avatar: prev?.avatar || null, appliedMesh: null, loading: false };
    agentCustomAvatars.set(botId, entry);
    const mesh = entityMeshes.get(botId);
    if (mesh) {
      return applyCustomAvatarToBotMesh(botId, mesh);
    }
    return null;
  }

  function resetAgentAvatar(botId) {
    if (!botId) return;
    const prev = agentCustomAvatars.get(botId);
    if (!prev) return;
    if (prev.avatar) {
      try { prev.avatar.dispose?.(); } catch {}
    }
    agentCustomAvatars.delete(botId);
    const oldMesh = entityMeshes.get(botId);
    const ent = oldMesh?.userData?.entity;
    if (oldMesh && ent?.kind === 'agent_bot') {
      const pos = oldMesh.position.clone();
      const rotY = oldMesh.rotation.y;
      try { oldMesh.userData?.chibiAvatar?.dispose?.(); } catch {}
      entityGroup.remove(oldMesh);
      const fresh = createAgentBotMesh(ent);
      fresh.position.copy(pos);
      fresh.rotation.y = rotY;
      fresh.userData = { ...fresh.userData, entity: ent, zoneId: ent.zoneId };
      entityMeshes.set(botId, fresh);
      entityGroup.add(fresh);
    }
  }

  function setAgentPreset(botId, presetId) {
    if (!botId || (agentPresetOverrides.get(botId) || null) === (presetId || null)) return;
    if (presetId) agentPresetOverrides.set(botId, presetId);
    else agentPresetOverrides.delete(botId);
    if (agentCustomAvatars.has(botId)) return;
    const oldMesh = entityMeshes.get(botId);
    const ent = oldMesh?.userData?.entity;
    if (oldMesh && ent?.kind === 'agent_bot') {
      const pos = oldMesh.position.clone();
      const rotY = oldMesh.rotation.y;
      try { oldMesh.userData?.chibiAvatar?.dispose?.(); } catch {}
      entityGroup.remove(oldMesh);
      const fresh = createAgentBotMesh(ent);
      fresh.position.copy(pos);
      fresh.rotation.y = rotY;
      fresh.userData = { ...fresh.userData, entity: ent, zoneId: ent.zoneId };
      entityMeshes.set(botId, fresh);
      entityGroup.add(fresh);
    }
  }

  // Collectible Jade Orbs for the Orb Hunt mini-game
  const orbMeshes = new Map();
  const orbGroup = new THREE.Group();
  scene.add(orbGroup);

  // Luminous 3D collaboration arcs & per-bot reactions / speech bubbles
  const collabBeams = [];
  const beamGroup = new THREE.Group();
  scene.add(beamGroup);
  const botReactions = new Map();

  function createBotSpeechBubble(text, accentHex = 0x62d8b4) {
    const clean = String(text || '').trim().slice(0, 96);
    if (!clean) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    const accent = '#' + (accentHex & 0xffffff).toString(16).padStart(6, '0');

    const lines = [];
    let cur = '';
    for (const ch of clean) {
      cur += ch;
      if (ctx.measureText(cur).width > 140 && cur.length >= 16) {
        lines.push(cur);
        cur = '';
        if (lines.length === 1) break;
      }
    }
    const rest = lines.length ? clean.slice(lines[0].length) : clean;
    if (rest) lines.push(rest.length > 26 ? rest.slice(0, 25) + '…' : rest);

    ctx.fillStyle = 'rgba(11, 22, 32, 0.9)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    const bw = 480;
    const bh = lines.length > 1 ? 116 : 82;
    const bx = 16;
    const by = 18;
    const r = 20;
    ctx.beginPath();
    ctx.moveTo(bx + r, by);
    ctx.lineTo(bx + bw - r, by);
    ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
    ctx.lineTo(bx + bw, by + bh - r);
    ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
    ctx.lineTo(276, by + bh);
    ctx.lineTo(256, by + bh + 20);
    ctx.lineTo(236, by + bh);
    ctx.lineTo(bx + r, by + bh);
    ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
    ctx.lineTo(bx, by + r);
    ctx.quadraticCurveTo(bx, by, bx + r, by);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 28px "Pretendard", "Noto Sans KR", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (lines.length === 1) {
      ctx.fillText(lines[0], 256, by + bh / 2);
    } else {
      ctx.fillText(lines[0], 256, by + bh * 0.34);
      ctx.fillText(lines[1], 256, by + bh * 0.69);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.85, 0.9, 1);
    sprite.position.set(0, 2.75, 0);
    sprite.renderOrder = 12;
    return sprite;
  }

  function clearBotReaction(botId) {
    const prev = botReactions.get(botId);
    if (!prev) return;
    if (prev.bubbleSprite) {
      prev.bubbleSprite.parent?.remove(prev.bubbleSprite);
      prev.bubbleSprite.material?.map?.dispose?.();
      prev.bubbleSprite.material?.dispose?.();
    }
    if (prev.ringMesh) {
      prev.ringMesh.parent?.remove(prev.ringMesh);
      prev.ringMesh.geometry?.dispose?.();
      prev.ringMesh.material?.dispose?.();
    }
    botReactions.delete(botId);
  }

  function reactBot(botId, { reaction = 'speak', bubbleText = '', lookAtId = 'user', durationMs = 5500 } = {}) {
    const mesh = entityMeshes.get(botId);
    if (!mesh) return false;
    clearBotReaction(botId);
    const colorHex = REACTION_COLORS[reaction] || REACTION_COLORS.speak;
    const now = performance.now();
    const bubbleSprite = bubbleText ? createBotSpeechBubble(bubbleText, colorHex) : null;
    if (bubbleSprite) mesh.add(bubbleSprite);
    let ringMesh = null;
    if (!REDUCED_MOTION) {
      const rGeo = new THREE.RingGeometry(0.55, 0.72, 24);
      const rMat = new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.75 });
      ringMesh = new THREE.Mesh(rGeo, rMat);
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.y = 0.04;
      mesh.add(ringMesh);
    }
    botReactions.set(botId, {
      reaction,
      lookAtId: lookAtId || 'user',
      startedAt: now,
      expiresAt: now + Math.max(1500, Math.min(12000, Number(durationMs) || 5500)),
      bubbleSprite,
      ringMesh,
    });
    return true;
  }

  function getEntityWorldPos(id) {
    if (!id || id === 'aria') {
      return activeAvatar.group.position.clone().add(new THREE.Vector3(0, 1.15, 0));
    }
    const m = entityMeshes.get(id);
    if (m) return m.position.clone().add(new THREE.Vector3(0, 0.85, 0));
    return activeAvatar.group.position.clone().add(new THREE.Vector3(0, 1.15, 0));
  }

  function triggerCollabBeam(fromId, toId, colorHex = 0x62d8b4) {
    if (REDUCED_MOTION) return;
    const targets = toId === 'all'
      ? Array.from(entityMeshes.keys()).filter((id) => entityMeshes.get(id)?.userData?.entity?.kind === 'agent_bot')
      : [toId];
    for (const targetId of targets.slice(0, 4)) {
      const start = getEntityWorldPos(fromId);
      const end = getEntityWorldPos(targetId);
      if (start.distanceTo(end) < 0.25) continue;
      const mid = start.clone().lerp(end, 0.5);
      mid.y += Math.max(1.2, Math.min(3.4, start.distanceTo(end) * 0.28));
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const pts = curve.getPoints(28);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9 });
      const line = new THREE.Line(geo, mat);
      const orbGeo = new THREE.SphereGeometry(0.14, 10, 10);
      const orbMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 });
      const orb = new THREE.Mesh(orbGeo, orbMat);
      beamGroup.add(line);
      beamGroup.add(orb);
      collabBeams.push({ line, orb, curve, geo, mat, orbGeo, orbMat, age: 0, duration: 3.2 });
    }
  }

  function onThemeChange(curTheme) {
    activeAvatar.setTheme(curTheme);
    for (const entry of agentCustomAvatars.values()) {
      entry?.avatar?.setTheme?.(curTheme);
    }
    for (const mesh of entityMeshes.values()) {
      mesh?.userData?.chibiAvatar?.setTheme?.(curTheme);
    }
  }

  function update(world) {
    if (!world) return;

    const aria = world.entities.find((e) => e.id === 'aria');
    if (aria) {
      onAriaZoneChange?.(aria.zoneId);
      const zp = ZONE_POS_3D[aria.zoneId] || ZONE_POS_3D.pond;
      const isPavilionZone = aria.zoneId === 'nest' || aria.zoneId === 'archive' || aria.zoneId === 'craft';
      const baseH = aria.zoneId === 'pond' ? 0.34 : isPavilionZone ? zp.y + 0.36 : zp.y + 0.08;
      const ariaOffsetZ = isPavilionZone ? 0.92 : 0;
      ariaTarget.set(zp.x, baseH, zp.z + ariaOffsetZ);
      lastAriaState = {
        expression: aria.state?.expression || 'idle',
        lastEmote: aria.state?.lastEmote || null,
        lastEmoteAt: aria.state?.lastEmoteAt || null,
        lastSpeechAt: aria.state?.lastSpeechAt || null,
      };
      const focusShort = aria.state?.currentFocus ? aria.state.currentFocus.slice(0, 18) : aria.state?.expression || 'idle';
      updateNameplateSprite(
        ariaNameplate,
        aria.name || 'Aria (청룡)',
        `${aria.state?.mood || '평온함'} · ${focusShort}`,
        aria.state?.expression === 'awaiting' ? '#f3c96b' : '#62d8b4'
      );
      if (aria.state?.lastEmoteAt && aria.state.lastEmoteAt !== lastEmoteAt) {
        lastEmoteAt = aria.state.lastEmoteAt;
        activeEmote = aria.state.lastEmote || 'wave';
        emoteTimer = 1.85;
      }
    }

    const aliveIds = new Set();
    for (const e of world.entities) {
      if (e.id === 'aria') continue;
      aliveIds.add(e.id);
      let mesh = entityMeshes.get(e.id);
      if (!mesh) {
        if (e.kind === 'spirit') {
          mesh = new THREE.Group();
          const fallbackOrb = new THREE.Mesh(
            new THREE.SphereGeometry(0.36, 12, 12),
            new THREE.MeshBasicMaterial({ color: 0xf6cf74 })
          );
          mesh.add(fallbackOrb);
          const halo = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: glowTex,
              transparent: true,
              opacity: 0.72,
              depthWrite: false,
              blending: THREE.AdditiveBlending,
            })
          );
          halo.scale.set(1.85, 1.85, 1);
          mesh.add(halo);
          const spPlate = createNameplateSprite(e.name, e.state?.role || 'spirit', '#f3c96b', 2.0, 0.54);
          spPlate.position.y = 0.95;
          mesh.add(spPlate);
          upgradeGroupWithGlb(mesh, '/models/spirit_wisp.glb', { scale: 0.95, keepChildren: [halo, spPlate] });
        } else if (e.kind === 'agent_bot') {
          mesh = createAgentBotMesh(e);
        } else {
          const isPending = Boolean(e.state?.pendingApproval);
          const colorHex = isPending ? '#e5a13b' : '#3ea67d';
          mesh = new THREE.Group();
          const fallbackCap = new THREE.Mesh(
            new THREE.CapsuleGeometry(0.28, 0.56, 6, 12),
            new THREE.MeshStandardMaterial({
              color: isPending ? 0xe5a13b : 0x3ea67d,
              emissive: isPending ? 0x6b4300 : 0x0d3b29,
              emissiveIntensity: 0.45,
            })
          );
          fallbackCap.position.y = 0.62;
          mesh.add(fallbackCap);
          const vPlate = createNameplateSprite(
            e.name,
            isPending ? '승인 대기' : '방문 중',
            colorHex,
            2.1,
            0.56
          );
          vPlate.position.y = 1.92;
          mesh.add(vPlate);
          upgradeGroupWithGlb(mesh, '/models/hideout_bot.glb', {
            scale: 0.96,
            tintColor: colorHex,
            tintNames: ['BotVisor', 'BotHalo'],
            keepChildren: [vPlate],
          });
        }
        entityMeshes.set(e.id, mesh);
        entityGroup.add(mesh);
        if (e.kind === 'agent_bot' && agentCustomAvatars.has(e.id)) {
          applyCustomAvatarToBotMesh(e.id, mesh).catch(() => {});
        }
      } else if (e.kind === 'agent_bot') {
        const tag = e.provenance === 'brain-profile' ? 'brain' : e.provenance === 'brain-session' ? 'live' : e.provenance === 'external-peer' ? 'peer' : 'local';
        const plate = mesh.children.find((c) => c.isSprite && c.userData?.canvas);
        if (plate) updateNameplateSprite(plate, e.name, `${e.state?.role || 'bot'} · ${tag}`, e.state?.accentColor || '#7dd3fc');
      } else if (e.kind === 'visitor') {
        const isPending = Boolean(e.state?.pendingApproval);
        const colorHex = isPending ? '#e5a13b' : '#3ea67d';
        const col = new THREE.Color(colorHex);
        mesh.traverse?.((obj) => {
          if (obj.isMesh && (obj.name.includes('BotVisor') || obj.name.includes('BotHalo'))) {
            if (obj.material?.color) obj.material.color.copy(col);
            if (obj.material?.emissive) obj.material.emissive.copy(col);
          }
        });
        const plate = mesh.children.find((c) => c.isSprite && c.userData?.canvas);
        if (plate) updateNameplateSprite(plate, e.name, isPending ? '승인 대기' : '방문 중', colorHex);
      }
      mesh.userData = { ...mesh.userData, entity: e, zoneId: e.zoneId };
    }

    for (const [id, mesh] of Array.from(entityMeshes.entries())) {
      if (!aliveIds.has(id)) {
        entityGroup.remove(mesh);
        disposeObjectTree(mesh);
        entityMeshes.delete(id);
      }
    }

    // Sync collectible Jade Orbs (Orb Hunt mini-game)
    const activeOrbs = world.miniGame?.kind === 'orb_hunt' && world.miniGame.active
      ? (world.miniGame.orbs || []).filter((o) => !o.collected)
      : [];
    const aliveOrbIds = new Set();
    for (const orb of activeOrbs) {
      aliveOrbIds.add(orb.id);
      if (!orbMeshes.has(orb.id)) {
        const zp = ZONE_POS_3D[orb.zoneId] || ZONE_POS_3D.pond;
        const m = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.42, 1),
          new THREE.MeshBasicMaterial({ color: 0xa6ffe8, transparent: true, opacity: 0.92 })
        );
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowTex,
            color: 0x62f2d2,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })
        );
        halo.scale.set(2.2, 2.2, 1);
        m.add(halo);
        m.position.set(zp.x + 1.8, (orb.zoneId === 'pond' ? 0.24 : zp.y + 0.08) + 1.3, zp.z + 1.6);
        m.userData = { orbId: orb.id, zoneId: orb.zoneId, baseY: m.position.y };
        orbMeshes.set(orb.id, m);
        orbGroup.add(m);
      }
    }
    for (const [id, mesh] of Array.from(orbMeshes.entries())) {
      if (!aliveOrbIds.has(id)) {
        orbGroup.remove(mesh);
        disposeObjectTree(mesh);
        orbMeshes.delete(id);
      }
    }
  }

  function tick(dt, elapsed, walkPos) {
    // Active Aria avatar update
    activeAvatar.update(dt, elapsed, {
      targetPos: ariaTarget,
      playerPos: camera.position,
      expression: lastAriaState.expression,
      lastEmote: lastAriaState.lastEmote,
      lastEmoteAt: lastAriaState.lastEmoteAt,
      lastSpeechAt: lastAriaState.lastSpeechAt,
      reducedMotion: REDUCED_MOTION,
      faceTracking: liveFaceTracking,
    });

    if (emoteTimer > 0) {
      emoteTimer = Math.max(0, emoteTimer - dt);
      const p = 1 - emoteTimer / 1.85;
      if (!REDUCED_MOTION) {
        emoteRing.position.set(activeAvatar.group.position.x, activeAvatar.group.position.y + 0.05, activeAvatar.group.position.z);
        emoteRing.scale.setScalar(1 + p * 2.5);
        emoteRingMat.opacity = (1 - p) * 0.72;
        emoteRingMat.color.setHex(
          activeEmote === 'focus' ? 0x62d8b4 : activeEmote === 'rest' ? 0x9ab8f5 : 0xf3c96b
        );
      } else {
        emoteRingMat.opacity = 0;
      }
    } else {
      emoteRingMat.opacity = 0;
    }

    const headWorld = activeAvatar.getHeadWorldPosition();
    ariaNameplate.position.set(headWorld.x, headWorld.y + 0.62, headWorld.z);

    const dToPlayer = Math.hypot(walkPos.x - activeAvatar.group.position.x, walkPos.z - activeAvatar.group.position.z);
    ariaHalo.position.set(activeAvatar.group.position.x, activeAvatar.group.position.y + 0.03, activeAvatar.group.position.z);
    ariaHalo.material.opacity = THREE.MathUtils.lerp(
      ariaHalo.material.opacity,
      dToPlayer < 4.5 ? 0.85 : 0.42,
      smoothFactor(6, dt)
    );

    // Spirits, hideout agent bots & visitors animation
    let idx = 0;
    const alphaEnt = smoothFactor(4.5, dt);
    for (const mesh of entityMeshes.values()) {
      idx++;
      const ent = mesh.userData.entity;
      const zp = ZONE_POS_3D[ent?.zoneId] || ZONE_POS_3D.pond;
      const baseH = ent?.zoneId === 'pond' ? 0.24 : zp.y + 0.08;
      if (ent?.kind === 'spirit') {
        const orbitAng = elapsed * 0.72 + idx * 1.9;
        mesh.position.set(
          zp.x + Math.cos(orbitAng) * (ent.zoneId === 'pond' ? 3.2 : 2.3),
          baseH + 2.1 + Math.sin(elapsed * 2.2 + idx) * 0.3,
          zp.z + Math.sin(orbitAng) * (ent.zoneId === 'pond' ? 3.2 : 2.3)
        );
      } else if (ent?.kind === 'agent_bot') {
        const nowMs = performance.now();
        let activeRx = botReactions.get(ent.id);
        if (activeRx && nowMs >= activeRx.expiresAt) {
          clearBotReaction(ent.id);
          activeRx = null;
        }
        const rxType = activeRx?.reaction || null;
        const isWorkingReal = ent.state?.status === 'working';
        const angle = idx * 2.094;
        const spread = ent.zoneId === 'pond' ? 2.45 : 1.75;
        const tx = zp.x + Math.cos(angle) * spread;
        const tz = zp.z + Math.sin(angle) * spread;
        const bounce = !REDUCED_MOTION ? Math.sin(elapsed * (isWorkingReal ? 3.2 : 2.2) + idx) * (isWorkingReal ? 0.055 : 0.032) : 0;
        const emoteAge = ent.state?.lastEmoteAt ? (Date.now() - Date.parse(ent.state.lastEmoteAt)) / 1000 : 999;
        const rxAge = activeRx ? (nowMs - activeRx.startedAt) / 1000 : 999;
        const rxJump = !REDUCED_MOTION && rxType === 'celebrate' && rxAge < 1.4
          ? Math.abs(Math.sin(rxAge * Math.PI * 3.0)) * 0.34 * (1 - rxAge / 1.4)
          : !REDUCED_MOTION && rxType === 'speak' && rxAge < 0.65
          ? Math.sin(rxAge * Math.PI / 0.65) * 0.12
          : 0;
        const jump = (!REDUCED_MOTION && emoteAge >= 0 && emoteAge < 1.6
          ? Math.abs(Math.sin(emoteAge * Math.PI * 2.5)) * 0.32 * (1 - emoteAge / 1.6)
          : 0) + rxJump;
        mesh.position.x = THREE.MathUtils.lerp(mesh.position.x, tx, alphaEnt);
        mesh.position.z = THREE.MathUtils.lerp(mesh.position.z, tz, alphaEnt);
        mesh.position.y = THREE.MathUtils.lerp(mesh.position.y, baseH + bounce + jump, alphaEnt);

        let lookTargetPos = camera.position;
        if (activeRx?.lookAtId && activeRx.lookAtId !== 'user') {
          if (activeRx.lookAtId === 'aria') lookTargetPos = activeAvatar.group.position;
          else if (entityMeshes.has(activeRx.lookAtId)) lookTargetPos = entityMeshes.get(activeRx.lookAtId).position;
        }
        const lookToX = lookTargetPos.x - mesh.position.x;
        const lookToZ = lookTargetPos.z - mesh.position.z;
        const swayOffset = !REDUCED_MOTION && rxType === 'thinking'
          ? Math.sin(elapsed * 2.4) * 0.16
          : !REDUCED_MOTION && rxType === 'wave' && rxAge < 2.2
          ? Math.sin(elapsed * 8.0) * 0.2
          : !REDUCED_MOTION && rxType === 'error' && rxAge < 1.2
          ? Math.sin(elapsed * 18.0) * 0.22
          : 0;
        const targetYawBot = Math.atan2(lookToX, lookToZ) + swayOffset;
        mesh.rotation.y += shortestAngleDiff(mesh.rotation.y, targetYawBot) * smoothFactor(5.0, dt);

        if (activeRx?.ringMesh) {
          const pulse = 1 + Math.sin(elapsed * 4.5) * 0.12;
          activeRx.ringMesh.scale.setScalar(pulse);
        }
        if (activeRx?.bubbleSprite) {
          const remain = (activeRx.expiresAt - nowMs) / 1000;
          activeRx.bubbleSprite.material.opacity = remain < 0.8 ? Math.max(0, remain / 0.8) : 1;
        }

        const realExpr = rxType === 'thinking'
          ? 'observing'
          : rxType === 'celebrate'
          ? 'success'
          : rxType === 'error'
          ? 'sweating'
          : rxType === 'working' || isWorkingReal
          ? 'working'
          : 'idle';
        if (mesh.userData?.customAvatar?.update) {
          try {
            updateAgentAvatarFrame(mesh.userData.customAvatar, dt, elapsed, { expression: realExpr, reducedMotion: REDUCED_MOTION });
          } catch {}
        } else if (mesh.userData?.chibiAvatar?.update) {
          try {
            mesh.userData.chibiAvatar.update(dt, { elapsed });
          } catch {}
        }
      } else {
        const ang = idx * 1.65 + 0.9;
        const rad = ent?.zoneId === 'courtyard' ? 2.15 : 1.55;
        mesh.position.set(
          zp.x + Math.cos(ang) * rad,
          baseH,
          zp.z + Math.sin(ang) * rad
        );
        const targetYawVis = Math.atan2(camera.position.x - mesh.position.x, camera.position.z - mesh.position.z);
        mesh.rotation.y += shortestAngleDiff(mesh.rotation.y, targetYawVis) * smoothFactor(3.5, dt);
      }
    }

    // Update 3D collaboration beams
    for (let i = collabBeams.length - 1; i >= 0; i--) {
      const b = collabBeams[i];
      b.age += dt;
      const t = b.age / b.duration;
      if (t >= 1) {
        beamGroup.remove(b.line);
        beamGroup.remove(b.orb);
        b.geo.dispose();
        b.mat.dispose();
        b.orbGeo.dispose();
        b.orbMat.dispose();
        collabBeams.splice(i, 1);
      } else {
        b.mat.opacity = (1 - t) * 0.92;
        b.orbMat.opacity = (1 - t * 0.7);
        b.orb.position.copy(b.curve.getPoint(t));
      }
    }

    // Animate collectible Jade Orbs
    if (!REDUCED_MOTION) {
      for (const mesh of orbMeshes.values()) {
        mesh.rotation.y += dt * 1.8;
        mesh.position.y = mesh.userData.baseY + Math.sin(elapsed * 2.8 + mesh.position.x) * 0.22;
      }
    }
  }

  function setFaceTrackingFrame(frame) {
    liveFaceTracking = frame || null;
  }

  function playMotionClip(clipId, opts = {}) {
    return Boolean(activeAvatar?.playMotionClip?.(clipId, opts));
  }

  function getMotionState() {
    return activeAvatar?.getMotionState?.() || null;
  }

  function setSpeechLevel(level) {
    activeAvatar?.setSpeechLevel?.(level);
  }

  function setAriaVisemes(weights) {
    activeAvatar?.setVisemeWeights?.(weights);
  }

  function dispose() {
    activeAvatar.dispose();
    for (const entry of agentCustomAvatars.values()) {
      if (entry?.avatar) {
        try { entry.avatar.dispose?.(); } catch {}
      }
    }
    agentCustomAvatars.clear();
    for (const mesh of entityMeshes.values()) {
      if (mesh?.userData?.chibiAvatar) {
        try { mesh.userData.chibiAvatar.dispose?.(); } catch {}
      }
    }
    for (const botId of Array.from(botReactions.keys())) {
      clearBotReaction(botId);
    }
  }

  return {
    name: 'agents',
    update,
    tick,
    onThemeChange,
    dispose,
    getActiveAvatar: () => activeAvatar,
    getAriaPosition: () => activeAvatar.group.position,
    getAriaTarget: () => ariaTarget,
    getEntityMeshes: () => entityMeshes,
    getOrbMeshes: () => orbMeshes,
    loadCustomAvatar,
    resetDefaultAvatar,
    loadAgentAvatar,
    resetAgentAvatar,
    setAgentPreset,
    reactBot,
    triggerCollabBeam,
    setFaceTrackingFrame,
    playMotionClip,
    getMotionState,
    setSpeechLevel,
    setAriaVisemes,
  };
}
