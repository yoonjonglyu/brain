// apps/yongyeon/src/renderers/web-play/stage3d/walk-controller.js
// First-person grounded walking controller, camera presets, proximity prompts, and pointer raycasting.

import * as THREE from 'three';
import { t } from '../i18n.js';
import { REDUCED_MOTION, ZONE_POS_3D, CAMERA_PRESETS, WALK_CONSTANTS, smoothFactor } from './constants.js';

export function createWalkController({
  camera,
  controls,
  canvas,
  pathsSlabs,
  hitMeshes,
  waterMesh,
  getPalette,
  getCurrentWorld,
  agentsLayer,
  modLayer,
  callbacks,
}) {
  const {
    onZoneClick,
    onZoneHover,
    onWalkZoneChange,
    onProximityPrompt,
    onAriaApproach,
    onFootstep,
  } = callbacks;

  let hoveredZoneId = null;
  let selectedZoneId = 'pond';
  let activePreset = 'walk';
  let cameraGoal = null;

  function getWalkGroundHeight(x, z) {
    let bestH = 0.08;
    for (const [id, zp] of Object.entries(ZONE_POS_3D)) {
      const d = Math.hypot(x - zp.x, z - zp.z);
      const rad = id === 'pond' ? 2.6 : zp.r + 0.35;
      if (d < rad) {
        bestH = Math.max(bestH, id === 'pond' ? 0.16 : zp.y + 0.09);
      }
    }
    for (const s of pathsSlabs) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d < s.r + 0.55) {
        const w = THREE.MathUtils.clamp(1 - Math.max(0, d - s.r * 0.7) / 0.85, 0, 1);
        bestH = Math.max(bestH, THREE.MathUtils.lerp(0.08, s.y, w));
      }
    }
    for (const s of modLayer.getModWalkSlabs()) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d < s.r + 0.55) {
        const w = THREE.MathUtils.clamp(1 - Math.max(0, d - s.r * 0.7) / 0.85, 0, 1);
        bestH = Math.max(bestH, THREE.MathUtils.lerp(0.08, s.y, w));
      }
    }
    return bestH;
  }

  const walkPos = new THREE.Vector3(
    WALK_CONSTANTS.startPos.x,
    getWalkGroundHeight(WALK_CONSTANTS.startPos.x, WALK_CONSTANTS.startPos.z) + WALK_CONSTANTS.eyeHeight,
    WALK_CONSTANTS.startPos.z
  );
  const walkVel = new THREE.Vector3();
  let yaw = WALK_CONSTANTS.startYaw;
  let pitch = WALK_CONSTANTS.startPitch;
  let targetYaw = yaw;
  let targetPitch = pitch;
  let bobPhase = 0;
  let lastStepHalfCycle = 0;
  let wasNearAria = false;
  let lastApproachAtMs = 0;
  let lastWalkZoneId = 'courtyard';
  let lastProximityKey = '';
  let walkGlide = null;
  const virtualMove = { x: 0, z: 0 };
  const keysPressed = new Set();

  function setVirtualMove(rightVal = 0, forwardVal = 0) {
    virtualMove.x = THREE.MathUtils.clamp(Number(rightVal) || 0, -1, 1);
    virtualMove.z = THREE.MathUtils.clamp(Number(forwardVal) || 0, -1, 1);
  }

  camera.position.copy(walkPos);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(pitch, yaw, 0);

  const isTypingTarget = (el) => {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  };

  const onKeyDown = (ev) => {
    if (isTypingTarget(document.activeElement)) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(ev.code)) {
      keysPressed.add(ev.code);
      if (activePreset === 'walk' && ev.code.startsWith('Arrow')) ev.preventDefault();
    }
  };
  const onKeyUp = (ev) => keysPressed.delete(ev.code);
  const onWindowBlur = () => {
    keysPressed.clear();
    setVirtualMove(0, 0);
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);

  function detectNearestZone(x, z) {
    let bestId = 'pond';
    let bestDist = Infinity;
    for (const [id, zp] of Object.entries(ZONE_POS_3D)) {
      const d = Math.hypot(x - zp.x, z - zp.z);
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    return bestId;
  }

  function computeLookYaw(fromX, fromZ, toX, toZ) {
    return Math.atan2(-(toX - fromX), -(toZ - fromZ));
  }

  function setCameraPreset(preset) {
    activePreset = preset;
    if (preset === 'walk') {
      controls.enabled = false;
      cameraGoal = null;
      if (Math.hypot(walkPos.x, walkPos.z) > WALK_CONSTANTS.maxRadius) {
        walkPos.set(WALK_CONSTANTS.startPos.x, WALK_CONSTANTS.eyeHeight + 0.24, WALK_CONSTANTS.startPos.z);
      }
      camera.rotation.order = 'YXZ';
      return;
    }

    setVirtualMove(0, 0);
    walkGlide = null;
    controls.enabled = true;
    const ariaTarget = agentsLayer.getAriaTarget();
    if (preset === 'follow') {
      cameraGoal = {
        pos: new THREE.Vector3(ariaTarget.x + 2.4, ariaTarget.y + 1.95, ariaTarget.z + 3.4),
        target: new THREE.Vector3(ariaTarget.x, ariaTarget.y + 1.15, ariaTarget.z),
      };
    } else if (CAMERA_PRESETS[preset]) {
      cameraGoal = {
        pos: CAMERA_PRESETS[preset].pos.clone(),
        target: CAMERA_PRESETS[preset].target.clone(),
      };
    }
  }

  function walkToZone(zoneId) {
    const zp = ZONE_POS_3D[zoneId] || ZONE_POS_3D.pond;
    const len = Math.hypot(zp.x, zp.z);
    const offsetDist = zoneId === 'pond' ? 3.5 : 3.2;
    const dirX = len > 0.1 ? -zp.x / len : 0;
    const dirZ = len > 0.1 ? -zp.z / len : 1;
    let gx = zp.x + dirX * offsetDist;
    let gz = zp.z + dirZ * offsetDist;
    const gRad = Math.hypot(gx, gz);
    if (gRad > WALK_CONSTANTS.maxRadius - 0.5) {
      gx *= (WALK_CONSTANTS.maxRadius - 0.5) / gRad;
      gz *= (WALK_CONSTANTS.maxRadius - 0.5) / gRad;
    }
    setCameraPreset('walk');
    walkGlide = { x: gx, z: gz, lookX: zp.x, lookZ: zp.z };
    targetYaw = computeLookYaw(gx, gz, zp.x, zp.z);
    targetPitch = -0.06;
  }

  function walkToAria() {
    const ariaTarget = agentsLayer.getAriaTarget();
    const ax = ariaTarget.x;
    const az = ariaTarget.z;
    const len = Math.hypot(walkPos.x - ax, walkPos.z - az);
    const dirX = len > 0.2 ? (walkPos.x - ax) / len : 0;
    const dirZ = len > 0.2 ? (walkPos.z - az) / len : 1;
    let gx = ax + dirX * 2.35;
    let gz = az + dirZ * 2.35;
    const gRad = Math.hypot(gx, gz);
    if (gRad > WALK_CONSTANTS.maxRadius - 0.5) {
      gx *= (WALK_CONSTANTS.maxRadius - 0.5) / gRad;
      gz *= (WALK_CONSTANTS.maxRadius - 0.5) / gRad;
    }
    setCameraPreset('walk');
    walkGlide = { x: gx, z: gz, lookX: ax, lookZ: az };
    targetYaw = computeLookYaw(gx, gz, ax, az);
    targetPitch = -0.02;
  }

  function walkToEntity(entityId) {
    if (!entityId || entityId === 'aria') return walkToAria();
    const m = agentsLayer.getEntityMeshes().get(entityId);
    if (!m) {
      const ent = getCurrentWorld()?.entities?.find((e) => e.id === entityId);
      if (ent) return walkToZone(ent.zoneId);
      return walkToAria();
    }
    const tx = m.position.x;
    const tz = m.position.z;
    const len = Math.hypot(walkPos.x - tx, walkPos.z - tz);
    const dirX = len > 0.2 ? (walkPos.x - tx) / len : 0;
    const dirZ = len > 0.2 ? (walkPos.z - tz) / len : 1;
    let gx = tx + dirX * 2.1;
    let gz = tz + dirZ * 2.1;
    const gRad = Math.hypot(gx, gz);
    if (gRad > WALK_CONSTANTS.maxRadius - 0.5) {
      gx *= (WALK_CONSTANTS.maxRadius - 0.5) / gRad;
      gz *= (WALK_CONSTANTS.maxRadius - 0.5) / gRad;
    }
    setCameraPreset('walk');
    walkGlide = { x: gx, z: gz, lookX: tx, lookZ: tz };
    targetYaw = computeLookYaw(gx, gz, tx, tz);
    targetPitch = -0.02;
  }

  function computeProximityPrompt() {
    if (activePreset !== 'walk') return null;
    for (const [orbId, mesh] of agentsLayer.getOrbMeshes().entries()) {
      if (Math.hypot(walkPos.x - mesh.position.x, walkPos.z - mesh.position.z) < 3.4) {
        return { kind: 'orb', orbId, label: t('stage3d.walk.orb') };
      }
    }
    for (const anchor of modLayer.getModInteractAnchors()) {
      if (Math.hypot(walkPos.x - anchor.x, walkPos.z - anchor.z) < 3.6) {
        return {
          kind: 'mod',
          targetId: anchor.targetId,
          zoneId: anchor.zoneId,
          label: anchor.label,
        };
      }
    }
    const ariaPos = agentsLayer.getAriaPosition();
    const dAria = Math.hypot(walkPos.x - ariaPos.x, walkPos.z - ariaPos.z);
    if (dAria < 3.6) {
      return { kind: 'aria', label: t('stage3d.walk.greetAria'), emote: 'wave' };
    }
    for (const [id, mesh] of agentsLayer.getEntityMeshes().entries()) {
      const ent = mesh.userData?.entity;
      if (ent?.kind !== 'agent_bot') continue;
      if (Math.hypot(walkPos.x - mesh.position.x, walkPos.z - mesh.position.z) < 3.5) {
        return {
          kind: 'bot',
          botId: id,
          botName: ent.name,
          label: t('stage3d.walk.talkBot', { name: ent.name }),
        };
      }
    }
    const currentWorld = getCurrentWorld();
    if (currentWorld?.zones) {
      for (const z of currentWorld.zones) {
        const zp = ZONE_POS_3D[z.id];
        if (!zp) continue;
        if (Math.hypot(walkPos.x - zp.x, walkPos.z - zp.z) < 4.2) {
          const obj = currentWorld.objects?.find((o) => o.zoneId === z.id && Array.isArray(o.affordances) && o.affordances.length > 0);
          if (obj) {
            const verb = obj.affordances[0];
            return {
              kind: 'object',
              zoneId: z.id,
              objectId: obj.id,
              verb,
              label: `[E] ${obj.title} (${verb})`,
            };
          }
        }
      }
    }
    return null;
  }

  // Pointer drag-to-look (multi-touch safe in walk mode) + raycast click/hover
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let activeLookPointerId = null;
  let pointerDownPos = { x: 0, y: 0 };
  let lastPointerPos = { x: 0, y: 0 };

  const getPointerNDC = (ev) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    pointer.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
  };

  const onPointerDown = (ev) => {
    if (activeLookPointerId !== null) return;
    activeLookPointerId = ev.pointerId;
    pointerDownPos = { x: ev.clientX, y: ev.clientY };
    lastPointerPos = { x: ev.clientX, y: ev.clientY };
    cameraGoal = null;
    if (activePreset === 'walk') canvas.style.cursor = 'grabbing';
  };

  const onPointerMove = (ev) => {
    if (activePreset === 'walk' && activeLookPointerId === ev.pointerId) {
      walkGlide = null;
      const dx = ev.clientX - lastPointerPos.x;
      const dy = ev.clientY - lastPointerPos.y;
      lastPointerPos = { x: ev.clientX, y: ev.clientY };
      targetYaw -= dx * 0.0046;
      targetPitch = THREE.MathUtils.clamp(
        targetPitch - dy * 0.0038,
        WALK_CONSTANTS.minPitch,
        WALK_CONSTANTS.maxPitch
      );
      return;
    }
    if (activeLookPointerId !== null && activeLookPointerId !== ev.pointerId) return;

    getPointerNDC(ev);
    raycaster.setFromCamera(pointer, camera);
    const modHoverHits = raycaster.intersectObjects(modLayer.getModHitMeshes(), false);
    const hits = raycaster.intersectObjects(hitMeshes, false);
    const nextHover = hits[0]?.object?.userData?.zoneId || null;
    if (nextHover !== hoveredZoneId || modHoverHits.length > 0) {
      hoveredZoneId = nextHover;
      canvas.style.cursor = hoveredZoneId || modHoverHits.length > 0 ? 'pointer' : 'grab';
      onZoneHover?.(hoveredZoneId, ev);
    }
  };

  const onPointerUp = (ev) => {
    if (activeLookPointerId !== ev.pointerId) return;
    const moved = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
    activeLookPointerId = null;
    if (activePreset === 'walk') canvas.style.cursor = hoveredZoneId ? 'pointer' : 'grab';
    if (moved > 6) return;
    getPointerNDC(ev);
    raycaster.setFromCamera(pointer, camera);
    const modHits = raycaster.intersectObjects(modLayer.getModHitMeshes(), false);
    if (modHits.length > 0) {
      const ud = modHits[0].object.userData || {};
      const pt = modHits[0].point;
      if (pt) modLayer.spawnWaterRipple(pt.x, pt.z, 0x62d8b4, 2.2);
      if (ud.modTargetId || ud.modZoneId) {
        window.dispatchEvent(new CustomEvent('yongyeon:mod-interact', {
          detail: { zoneId: ud.modZoneId || null, targetId: ud.modTargetId || null, verb: ud.modVerb || 'interact' },
        }));
        return;
      }
    }
    const hits = raycaster.intersectObjects(hitMeshes, false);
    const zoneId = hits[0]?.object?.userData?.zoneId;
    if (zoneId) {
      onZoneClick?.(zoneId);
      return;
    }
    const waterHits = raycaster.intersectObject(waterMesh, false);
    if (waterHits.length > 0) {
      const wp = waterHits[0].point;
      modLayer.spawnWaterRipple(wp.x, wp.z, getPalette().waterJadeGlow, 2.8);
    }
  };

  const onPointerCancel = (ev) => {
    if (!ev || activeLookPointerId === ev.pointerId) activeLookPointerId = null;
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', onPointerCancel);

  const forwardVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();
  const moveInput = new THREE.Vector3();

  function tick(dt) {
    if (activePreset === 'walk') {
      const lookAlpha = smoothFactor(12, dt);
      yaw = THREE.MathUtils.lerp(yaw, targetYaw, lookAlpha);
      pitch = THREE.MathUtils.lerp(pitch, targetPitch, lookAlpha);

      const keyF = (keysPressed.has('KeyW') || keysPressed.has('ArrowUp') ? 1 : 0) -
                   (keysPressed.has('KeyS') || keysPressed.has('ArrowDown') ? 1 : 0);
      const keyR = (keysPressed.has('KeyD') || keysPressed.has('ArrowRight') ? 1 : 0) -
                   (keysPressed.has('KeyA') || keysPressed.has('ArrowLeft') ? 1 : 0);
      const f = THREE.MathUtils.clamp(keyF + virtualMove.z, -1, 1);
      const r = THREE.MathUtils.clamp(keyR + virtualMove.x, -1, 1);

      forwardVec.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      rightVec.set(Math.cos(yaw), 0, -Math.sin(yaw));
      moveInput.set(0, 0, 0);
      if (Math.abs(f) > 0.02 || Math.abs(r) > 0.02) {
        walkGlide = null;
        moveInput.addScaledVector(forwardVec, f).addScaledVector(rightVec, r);
        if (moveInput.lengthSq() > 1) moveInput.normalize();
      }

      if (walkGlide) {
        const gAlpha = smoothFactor(4.5, dt);
        walkPos.x = THREE.MathUtils.lerp(walkPos.x, walkGlide.x, gAlpha);
        walkPos.z = THREE.MathUtils.lerp(walkPos.z, walkGlide.z, gAlpha);
        if (Math.hypot(walkPos.x - walkGlide.x, walkPos.z - walkGlide.z) < 0.14) {
          walkGlide = null;
        }
      }

      const speed = keysPressed.has('ShiftLeft') || keysPressed.has('ShiftRight')
        ? WALK_CONSTANTS.sprintSpeed
        : WALK_CONSTANTS.walkSpeed;
      const moveAlpha = smoothFactor(8, dt);
      walkVel.x = THREE.MathUtils.lerp(walkVel.x, moveInput.x * speed, moveAlpha);
      walkVel.z = THREE.MathUtils.lerp(walkVel.z, moveInput.z * speed, moveAlpha);

      walkPos.x += walkVel.x * dt;
      walkPos.z += walkVel.z * dt;

      const distFromCenter = Math.hypot(walkPos.x, walkPos.z);
      if (distFromCenter > WALK_CONSTANTS.maxRadius) {
        const s = WALK_CONSTANTS.maxRadius / distFromCenter;
        walkPos.x *= s;
        walkPos.z *= s;
      }

      const targetEyeY = getWalkGroundHeight(walkPos.x, walkPos.z) + WALK_CONSTANTS.eyeHeight;
      walkPos.y = THREE.MathUtils.lerp(walkPos.y, targetEyeY, smoothFactor(9, dt));

      const horizSpeed = Math.hypot(walkVel.x, walkVel.z);
      let bobY = 0;
      let bobLat = 0;
      if (!REDUCED_MOTION && horizSpeed > 0.12) {
        const ratio = Math.min(1, horizSpeed / WALK_CONSTANTS.walkSpeed);
        bobPhase += dt * WALK_CONSTANTS.bobFreq * (0.65 + 0.35 * ratio);
        bobY = Math.sin(bobPhase * 2) * WALK_CONSTANTS.bobVertAmp * ratio;
        bobLat = Math.cos(bobPhase) * WALK_CONSTANTS.bobLatAmp * ratio;
        const stepHalf = Math.floor(bobPhase / Math.PI);
        if (stepHalf !== lastStepHalfCycle) {
          lastStepHalfCycle = stepHalf;
          onFootstep?.();
        }
      }

      camera.position.set(
        walkPos.x + rightVec.x * bobLat,
        walkPos.y + bobY,
        walkPos.z + rightVec.z * bobLat
      );
      camera.rotation.order = 'YXZ';
      camera.rotation.set(pitch, yaw, 0);

      const nearest = detectNearestZone(walkPos.x, walkPos.z);
      if (nearest !== lastWalkZoneId) {
        lastWalkZoneId = nearest;
        onWalkZoneChange?.(nearest);
      }

      const prox = computeProximityPrompt();
      const proxKey = prox ? `${prox.kind}:${prox.targetId || prox.objectId || prox.botId || prox.orbId || prox.emote}` : '';
      if (proxKey !== lastProximityKey) {
        lastProximityKey = proxKey;
        onProximityPrompt?.(prox);
      }

      const ariaPos = agentsLayer.getAriaPosition();
      const distAria = Math.hypot(walkPos.x - ariaPos.x, walkPos.z - ariaPos.z);
      if (distAria < 3.4 && !wasNearAria) {
        wasNearAria = true;
        const nowMs = Date.now();
        if (nowMs - lastApproachAtMs >= 45_000) {
          lastApproachAtMs = nowMs;
          onAriaApproach?.({ zoneId: lastWalkZoneId, dist: Number(distAria.toFixed(2)) });
        }
      } else if (distAria > 4.2 && wasNearAria) {
        wasNearAria = false;
      }
    } else {
      if (lastProximityKey !== '') {
        lastProximityKey = '';
        onProximityPrompt?.(null);
      }
      const activeAvatar = agentsLayer.getActiveAvatar();
      if (cameraGoal) {
        const camAlpha = smoothFactor(5, dt);
        camera.position.lerp(cameraGoal.pos, camAlpha);
        controls.target.lerp(cameraGoal.target, camAlpha);
        if (camera.position.distanceTo(cameraGoal.pos) < 0.08) cameraGoal = null;
      } else if (activePreset === 'follow' && activeAvatar?.group) {
        const followAlpha = smoothFactor(3.5, dt);
        const ap = activeAvatar.group.position;
        controls.target.x = THREE.MathUtils.lerp(controls.target.x, ap.x, followAlpha);
        controls.target.y = THREE.MathUtils.lerp(controls.target.y, ap.y + 1.15, followAlpha);
        controls.target.z = THREE.MathUtils.lerp(controls.target.z, ap.z, followAlpha);
      }
      controls.update();
    }
  }

  function getWalkState() {
    return {
      preset: activePreset,
      x: Number(walkPos.x.toFixed(2)),
      y: Number(walkPos.y.toFixed(2)),
      z: Number(walkPos.z.toFixed(2)),
      yaw: Number(yaw.toFixed(3)),
      pitch: Number(pitch.toFixed(3)),
      zoneId: lastWalkZoneId,
    };
  }

  function dispose() {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerCancel);
    canvas.removeEventListener('pointerleave', onPointerCancel);
  }

  return {
    name: 'walk',
    tick,
    dispose,
    getWalkPos: () => walkPos,
    getWalkState,
    setCameraPreset,
    walkToZone,
    walkToAria,
    walkToEntity,
    setVirtualMove,
    getHoveredZoneId: () => hoveredZoneId,
    getSelectedZoneId: () => selectedZoneId,
    setSelectedZoneId: (id) => { selectedZoneId = id; },
  };
}
