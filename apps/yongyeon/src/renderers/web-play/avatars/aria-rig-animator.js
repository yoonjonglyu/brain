// apps/yongyeon/src/renderers/web-play/avatars/aria-rig-animator.js
// Runtime animation controller for the built-in cel-shaded chibi Aria avatar.

import * as THREE from 'three';
import { drawAnimeFace } from './aria-face-geometry.js';

function smoothFactor(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

function smoothstep01(e0, e1, x) {
  const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0 || 1), 0, 1);
  return t * t * (3 - 2 * t);
}

function clampAngle(a, max) {
  return Math.max(-max, Math.min(max, a));
}

function shortestAngleDiff(current, target) {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function createAriaRigAnimator(refs) {
  const {
    group,
    hips,
    spine,
    chest,
    neck,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    teacup,
    ahogePivot,
    hairLocks,
    bowTailPivots,
    tailRoot,
    orbGroup,
    cloudSash,
    orbRing,
    orbRing2,
    stars,
    faceCtx,
    faceTex,
    faceState,
  } = refs;

  let facingYaw = 0;
  let lastEmoteAt = null;
  let lastSpeechAt = null;
  let activeEmote = null;
  let emoteTimer = 0;
  let speechTimer = 0;
  let blinkCooldown = 2.8;
  let blinkProgress = -1;
  let lastFaceDrawTime = 0;
  let walkCycle = 0;
  let externalSpeechLevel = 0;
  let externalVisemes = null;

  function setSpeechLevel(level) {
    externalSpeechLevel = Math.max(0, Math.min(1, Number(level) || 0));
  }

  function setVisemeWeights(weights) {
    if (!weights || typeof weights !== 'object') {
      externalVisemes = null;
      return;
    }
    const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
    const aa = clamp01(weights.aa);
    const ih = clamp01(weights.ih);
    const ou = clamp01(weights.ou);
    const ee = clamp01(weights.ee);
    const oh = clamp01(weights.oh);
    externalVisemes = { aa, ih, ou, ee, oh, volume: clamp01(weights.volume ?? Math.max(aa, ih, ou, ee, oh)) };
  }

  function update(dt, elapsed, opts = {}) {
    const {
      targetPos,
      playerPos,
      expression = 'idle',
      lastEmote = null,
      lastEmoteAt: incomingEmoteAt = null,
      lastSpeechAt: incomingSpeechAt = null,
      reducedMotion = false,
    } = opts;

    if (incomingEmoteAt && incomingEmoteAt !== lastEmoteAt) {
      lastEmoteAt = incomingEmoteAt;
      activeEmote = lastEmote || 'wave';
      emoteTimer = 1.85;
    }
    if (incomingSpeechAt && incomingSpeechAt !== lastSpeechAt) {
      lastSpeechAt = incomingSpeechAt;
      speechTimer = 3.4;
    }

    let moveSpeed = 0;
    if (targetPos) {
      const dx = targetPos.x - group.position.x;
      const dz = targetPos.z - group.position.z;
      const dist = Math.hypot(dx, dz);
      const alpha = smoothFactor(3.4, dt);
      const prevX = group.position.x;
      const prevZ = group.position.z;
      group.position.x = THREE.MathUtils.lerp(group.position.x, targetPos.x, alpha);
      group.position.y = THREE.MathUtils.lerp(group.position.y, targetPos.y, smoothFactor(5, dt));
      group.position.z = THREE.MathUtils.lerp(group.position.z, targetPos.z, alpha);
      moveSpeed = dt > 0 ? Math.hypot(group.position.x - prevX, group.position.z - prevZ) / dt : 0;

      if (dist > 0.25 && moveSpeed > 0.25) {
        const travelYaw = Math.atan2(dx, dz);
        facingYaw += shortestAngleDiff(facingYaw, travelYaw) * smoothFactor(5.5, dt);
      } else if (playerPos) {
        const pdx = playerPos.x - group.position.x;
        const pdz = playerPos.z - group.position.z;
        if (Math.hypot(pdx, pdz) < 10.5) {
          const toPlayer = Math.atan2(pdx, pdz);
          facingYaw += shortestAngleDiff(facingYaw, toPlayer) * smoothFactor(3.5, dt);
        }
      }
      group.rotation.y = facingYaw;
    }

    let lookYaw = 0;
    let lookPitch = 0;
    if (playerPos) {
      const pdx = playerPos.x - group.position.x;
      const pdy = playerPos.y - (group.position.y + 1.24);
      const pdz = playerPos.z - group.position.z;
      const distXZ = Math.max(0.001, Math.hypot(pdx, pdz));
      if (distXZ < 12) {
        lookYaw = clampAngle(shortestAngleDiff(facingYaw, Math.atan2(pdx, pdz)), 0.85);
        lookPitch = clampAngle(-Math.atan2(pdy, distXZ), 0.42);
      }
    }

    let emotePhase = 0;
    if (emoteTimer > 0) {
      emoteTimer = Math.max(0, emoteTimer - dt);
      emotePhase = 1 - emoteTimer / 1.85;
      if (emoteTimer === 0) activeEmote = null;
    }
    if (speechTimer > 0) speechTimer = Math.max(0, speechTimer - dt);

    let blink = 0;
    if (!reducedMotion) {
      if (blinkProgress >= 0) {
        blinkProgress += dt / 0.16;
        if (blinkProgress >= 1) {
          blinkProgress = -1;
          blinkCooldown = 2.4 + Math.random() * 2.6;
        } else {
          blink = Math.sin(blinkProgress * Math.PI);
        }
      } else {
        blinkCooldown -= dt;
        if (blinkCooldown <= 0) blinkProgress = 0;
      }
    }

    const liveMouth = externalVisemes?.volume > 0.015 ? externalVisemes.volume : externalSpeechLevel;
    const mouthOpen = !reducedMotion
      ? Math.max(
          liveMouth,
          speechTimer > 0
            ? Math.max(0, Math.sin(elapsed * 16) * 0.5 + 0.5) * Math.min(1, speechTimer * 1.5)
            : 0
        )
      : 0;

    const effectiveExpr =
      activeEmote === 'wave' || activeEmote === 'celebrate' || activeEmote === 'sparkle' ? 'success' :
      activeEmote === 'rest' ? 'resting' :
      activeEmote === 'focus' ? 'working' :
      expression;

    if (faceCtx && faceTex) {
      const faceDirty =
        faceState.expression !== effectiveExpr ||
        Math.abs(faceState.blink - blink) > 0.08 ||
        Math.abs(faceState.mouthOpen - mouthOpen) > 0.12 ||
        Math.abs(faceState.lookX - lookYaw / 0.85) > 0.12 ||
        Math.abs(faceState.lookY - lookPitch / 0.42) > 0.12;

      if (faceDirty && elapsed - lastFaceDrawTime >= 0.03) {
        faceState.expression = effectiveExpr;
        faceState.blink = blink;
        faceState.mouthOpen = mouthOpen;
        faceState.lookX = clampAngle(lookYaw / 0.85, 1);
        faceState.lookY = clampAngle(lookPitch / 0.42, 1);
        drawAnimeFace(faceCtx, faceState);
        faceTex.needsUpdate = true;
        lastFaceDrawTime = elapsed;
      }
    }

    const isWalking = moveSpeed > 0.18;
    const motion = reducedMotion ? 0 : 1;
    if (isWalking && motion) walkCycle += dt * Math.min(8.5, 3.2 + moveSpeed * 2.2);
    const breath = motion ? Math.sin(elapsed * 2.15) : 0;
    const sway = motion ? Math.sin(elapsed * 0.85) : 0;

    // Periodic adorable `orb_cradle` idle gesture (mirrors VRM Aria's signature pose!)
    const cycleT = elapsed % 16;
    const wCradle = motion ? smoothstep01(4.5, 6.0, cycleT) * (1 - smoothstep01(10.5, 12.0, cycleT)) : 0;

    let hipY = 0.7 + breath * 0.012;
    let spineX = 0;
    let chestX = breath * 0.028;
    let headZ = motion ? Math.sin(elapsed * 0.9) * 0.055 : 0;
    let lArmX = THREE.MathUtils.lerp(0.06 + sway * 0.08, 0.08, wCradle);
    let lArmZ = 0.22 + breath * 0.03;
    let lElbowX = -0.26 - breath * 0.06;
    let rArmX = THREE.MathUtils.lerp(0.06 - sway * 0.08, -0.82, wCradle);
    let rArmZ = THREE.MathUtils.lerp(-0.22 - breath * 0.03, -0.34, wCradle);
    let rElbowX = THREE.MathUtils.lerp(-0.26 - breath * 0.06, -0.78, wCradle);
    let lLegX = 0, lKneeX = 0, rLegX = 0, rKneeX = 0;
    let orbTargetX = THREE.MathUtils.lerp(-0.38 + sway * 0.04, -0.3, wCradle);
    let orbTargetY = THREE.MathUtils.lerp(1.02 + breath * 0.05, 1.18 + breath * 0.02, wCradle);
    let orbTargetZ = THREE.MathUtils.lerp(0.28, 0.34, wCradle);
    teacup.visible = false;

    if (isWalking && motion) {
      const sw = Math.sin(walkCycle);
      hipY = 0.7 + Math.abs(Math.cos(walkCycle)) * 0.042;
      lLegX = sw * 0.44;
      lKneeX = Math.max(0, -sw) * 0.38;
      rLegX = -sw * 0.44;
      rKneeX = Math.max(0, sw) * 0.38;
      lArmX = -sw * 0.32;
      rArmX = sw * 0.32;
      lElbowX = -0.3;
      rElbowX = -0.3;
      spineX = 0.06;
    } else if (activeEmote) {
      if (activeEmote === 'wave') {
        rArmX = -2.28;
        rArmZ = -0.52;
        rElbowX = -0.32 + (motion ? Math.sin(emotePhase * Math.PI * 5) * 0.32 : 0);
        headZ = 0.14;
        hipY += motion ? Math.abs(Math.sin(emotePhase * Math.PI * 2)) * 0.045 : 0;
      } else if (activeEmote === 'celebrate' || activeEmote === 'sparkle') {
        lArmX = -2.35; lArmZ = 0.42; lElbowX = -0.22;
        rArmX = -2.35; rArmZ = -0.42; rElbowX = -0.22;
        hipY += motion ? Math.abs(Math.sin(emotePhase * Math.PI * 3)) * 0.15 * (1 - emotePhase * 0.4) : 0;
        orbTargetX = 0; orbTargetY = 1.66; orbTargetZ = 0.14;
      } else if (activeEmote === 'focus') {
        lArmX = -1.0; lArmZ = -0.2; lElbowX = -0.62;
        rArmX = -1.0; rArmZ = 0.2; rElbowX = -0.62;
        orbTargetX = 0; orbTargetY = 0.96; orbTargetZ = 0.36;
        chestX = 0.08;
      } else if (activeEmote === 'tea') {
        teacup.visible = true;
        rArmX = -1.08; rArmZ = 0.14; rElbowX = -0.5;
        spineX = 0.16;
      } else if (activeEmote === 'rest') {
        hipY = 0.65 + breath * 0.015;
        chestX = 0.09;
        headZ = -0.14;
        lArmX = -0.2; rArmX = -0.2;
      } else if (activeEmote === 'observe') {
        rArmX = -1.36; rArmZ = 0.3; rElbowX = -1.1;
        headZ = 0.16;
      }
    } else if (expression === 'working') {
      lArmX = -0.65; rArmX = -0.65; lElbowX = -0.65; rElbowX = -0.65;
      orbTargetX = 0; orbTargetY = 1.0; orbTargetZ = 0.4;
    } else if (expression === 'resting') {
      headZ = -0.1;
      chestX = 0.06;
    }

    const poseAlpha = smoothFactor(8, dt);
    hips.position.y = THREE.MathUtils.lerp(hips.position.y, hipY, poseAlpha);
    hips.rotation.z = THREE.MathUtils.lerp(hips.rotation.z, sway * 0.032, poseAlpha);
    spine.rotation.x = THREE.MathUtils.lerp(spine.rotation.x, spineX, poseAlpha);
    chest.rotation.x = THREE.MathUtils.lerp(chest.rotation.x, chestX, poseAlpha);

    neck.rotation.y = THREE.MathUtils.lerp(neck.rotation.y, lookYaw * 0.35, poseAlpha);
    neck.rotation.x = THREE.MathUtils.lerp(neck.rotation.x, lookPitch * 0.35, poseAlpha);
    head.rotation.y = THREE.MathUtils.lerp(head.rotation.y, lookYaw * 0.65, poseAlpha);
    head.rotation.x = THREE.MathUtils.lerp(head.rotation.x, lookPitch * 0.65, poseAlpha);
    head.rotation.z = THREE.MathUtils.lerp(head.rotation.z, headZ, poseAlpha);

    leftArm.upperPivot.rotation.x = THREE.MathUtils.lerp(leftArm.upperPivot.rotation.x, lArmX, poseAlpha);
    leftArm.upperPivot.rotation.z = THREE.MathUtils.lerp(leftArm.upperPivot.rotation.z, lArmZ, poseAlpha);
    leftArm.elbowPivot.rotation.x = THREE.MathUtils.lerp(leftArm.elbowPivot.rotation.x, lElbowX, poseAlpha);
    rightArm.upperPivot.rotation.x = THREE.MathUtils.lerp(rightArm.upperPivot.rotation.x, rArmX, poseAlpha);
    rightArm.upperPivot.rotation.z = THREE.MathUtils.lerp(rightArm.upperPivot.rotation.z, rArmZ, poseAlpha);
    rightArm.elbowPivot.rotation.x = THREE.MathUtils.lerp(rightArm.elbowPivot.rotation.x, rElbowX, poseAlpha);

    leftLeg.thighPivot.rotation.x = THREE.MathUtils.lerp(leftLeg.thighPivot.rotation.x, lLegX, poseAlpha);
    leftLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(leftLeg.kneePivot.rotation.x, lKneeX, poseAlpha);
    rightLeg.thighPivot.rotation.x = THREE.MathUtils.lerp(rightLeg.thighPivot.rotation.x, rLegX, poseAlpha);
    rightLeg.kneePivot.rotation.x = THREE.MathUtils.lerp(rightLeg.kneePivot.rotation.x, rKneeX, poseAlpha);

    if (motion) {
      ahogePivot.rotation.z = Math.sin(elapsed * 2.8) * 0.14 + Math.min(0.25, moveSpeed * 0.08);
      for (const hl of hairLocks) {
        hl.pivot.rotation.z = hl.side * (0.04 + Math.sin(elapsed * 1.9 + hl.side) * 0.04) + moveSpeed * 0.05 * hl.side;
        hl.pivot.rotation.x = Math.cos(elapsed * 1.5) * 0.025 + Math.min(0.18, moveSpeed * 0.08);
      }
      for (const bt of bowTailPivots) {
        bt.pivot.rotation.z = bt.s * 0.08 + Math.sin(elapsed * 2.6 + bt.s) * 0.08;
        bt.pivot.rotation.x = Math.sin(elapsed * 1.7) * 0.06 + Math.min(0.25, moveSpeed * 0.12);
      }
      tailRoot.rotation.y = Math.sin(elapsed * (isWalking ? 3.8 : 1.7)) * (isWalking ? 0.12 : 0.075);
      tailRoot.rotation.z = Math.cos(elapsed * 1.15) * 0.035;
    }

    orbGroup.position.x = THREE.MathUtils.lerp(orbGroup.position.x, orbTargetX, poseAlpha);
    orbGroup.position.y = THREE.MathUtils.lerp(orbGroup.position.y, orbTargetY, poseAlpha);
    orbGroup.position.z = THREE.MathUtils.lerp(orbGroup.position.z, orbTargetZ, poseAlpha);
    if (motion) {
      cloudSash.position.y = Math.sin(elapsed * 1.65) * 0.028;
      cloudSash.rotation.z = Math.sin(elapsed * 1.1) * 0.04;
      orbRing.rotation.z += dt * (activeEmote === 'focus' || activeEmote === 'celebrate' ? 2.4 : 0.8 + wCradle * 0.8);
      orbRing2.rotation.z -= dt * (activeEmote === 'focus' || activeEmote === 'celebrate' ? 1.9 : 0.65 + wCradle * 0.5);
      for (const s of stars) {
        const a = elapsed * 1.45 + s.phase;
        s.mesh.position.set(Math.cos(a) * 0.175, Math.sin(a * 1.7) * 0.08, Math.sin(a) * 0.175);
        s.mesh.rotation.z = a;
      }
    }
  }

  return { update, setSpeechLevel, setVisemeWeights };
}
