// apps/yongyeon/src/renderers/web-play/avatars/vrm-animator.js
// Per-frame VRM/GLB locomotion, blink, expressions, visemes, OpenXR face tracking, motion clips & procedural poses.

import * as THREE from 'three';
import { createFaceTrackingSmoother, mapOpenXrToVrm } from '../openxr-vrm-mapper.js';
import {
  EMOTE_CLIP_MAP,
  smoothFactor,
  shortestAngleDiff,
  setBoneRot,
  applyFingerCurl,
  createArmPose,
  computeDynamicIdlePose,
  setExpr,
} from './vrm-idle-pose.js';

export function createVrmAnimator({
  vrm,
  group,
  modelRoot,
  finalBox,
  avatarHeight,
  basis,
  hipsNodeForBase,
  baseHipsPos,
  dragonAcc,
  agentKit,
  agentPersonality,
  lookTargetObj,
  mixer,
  motionPlayer,
}) {
  let facingYaw = 0;
  let lastEmoteAt = null;
  let lastSpeechAt = null;
  let activeEmote = null;
  let emoteTimer = 0;
  let speechTimer = 0;
  let blinkCooldown = 3.0;
  let blinkProgress = -1;
  let walkCycle = 0;
  let externalSpeechLevel = 0;
  let externalVisemes = null;
  let lookAtOffset = null;
  const faceSmoother = createFaceTrackingSmoother(14);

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
    const volume = clamp01(weights.volume ?? Math.max(aa, ih, ou, ee, oh));
    externalVisemes = { aa, ih, ou, ee, oh, volume };
  }

  function setLookAtOffset(nx, ny) {
    if (!Number.isFinite(Number(nx)) || !Number.isFinite(Number(ny))) {
      lookAtOffset = null;
      return;
    }
    lookAtOffset = {
      x: Math.max(-1, Math.min(1, Number(nx))),
      y: Math.max(-1, Math.min(1, Number(ny))),
    };
  }

  function update(dt, elapsed, opts = {}) {
    // Invalid clocks must never poison animated transforms with NaN.
    if (!Number.isFinite(dt) || !Number.isFinite(elapsed)) return;
    const {
      targetPos,
      playerPos,
      expression = 'idle',
      lastEmote = null,
      lastEmoteAt: incomingEmoteAt = null,
      lastSpeechAt: incomingSpeechAt = null,
      reducedMotion = false,
      faceTracking = null,
    } = opts;

    if (incomingEmoteAt && incomingEmoteAt !== lastEmoteAt) {
      lastEmoteAt = incomingEmoteAt;
      activeEmote = lastEmote || 'wave';
      emoteTimer = 1.9;
      const mappedClipId = vrm ? EMOTE_CLIP_MAP[activeEmote] : null;
      if (mappedClipId && motionPlayer.hasClip(mappedClipId)) {
        const meta = motionPlayer.listClips().find((c) => c.id === mappedClipId);
        motionPlayer.play(mappedClipId, { once: true });
        if (meta?.durationSec > 0) emoteTimer = meta.durationSec;
      }
    }
    if (incomingSpeechAt && incomingSpeechAt !== lastSpeechAt) {
      lastSpeechAt = incomingSpeechAt;
      speechTimer = 3.4;
    }

    // Smooth locomotion along ground toward targetPos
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

    // Update lookAt world target
    if (playerPos) {
      const d = Math.hypot(playerPos.x - group.position.x, playerPos.z - group.position.z);
      if (d < 12) {
        lookTargetObj.position.lerp(playerPos, smoothFactor(8, dt));
      } else {
        lookTargetObj.position.set(
          group.position.x + Math.sin(facingYaw) * 2.5,
          group.position.y + avatarHeight * 0.9,
          group.position.z + Math.cos(facingYaw) * 2.5
        );
      }
    }

    let emotePhase = 0;
    if (emoteTimer > 0) {
      emoteTimer = Math.max(0, emoteTimer - dt);
      emotePhase = 1 - emoteTimer / 1.9;
      if (emoteTimer === 0) activeEmote = null;
    }
    if (speechTimer > 0) speechTimer = Math.max(0, speechTimer - dt);

    const motion = reducedMotion ? 0 : 1;
    const isWalking = moveSpeed > 0.18;
    if (isWalking && motion) walkCycle += dt * Math.min(8.5, 3.2 + moveSpeed * 2.2);

    if (vrm) {
      // ── 1) Blink & Expression Manager ──
      let blink = 0;
      if (!reducedMotion) {
        if (blinkProgress >= 0) {
          blinkProgress += dt / 0.16;
          if (blinkProgress >= 1) {
            blinkProgress = -1;
            blinkCooldown = 2.6 + Math.random() * 2.8;
          } else {
            blink = Math.sin(blinkProgress * Math.PI);
          }
        } else {
          blinkCooldown -= dt;
          if (blinkCooldown <= 0) blinkProgress = 0;
        }
      }

      const mappedFace = !reducedMotion && faceTracking
        ? faceSmoother.step(mapOpenXrToVrm(faceTracking), dt)
        : (faceSmoother.reset(), null);

      const mgr = vrm.expressionManager;
      if (mgr) {
        // Clear primary emotion channels gently
        for (const key of ['happy', 'joy', 'relaxed', 'fun', 'sad', 'sorrow', 'surprised', 'angry', 'blink', 'blinkLeft', 'blinkRight', 'aa', 'a', 'ih', 'i', 'ou', 'u', 'ee', 'e', 'oh', 'o']) {
          setExpr(mgr, [key], 0);
        }

        if (mappedFace) {
          const ex = mappedFace.expressions;
          setExpr(mgr, ['happy', 'joy'], ex.happy);
          setExpr(mgr, ['sad', 'sorrow'], ex.sad);
          setExpr(mgr, ['angry'], ex.angry);
          setExpr(mgr, ['surprised'], ex.surprised);
          setExpr(mgr, ['relaxed', 'fun'], ex.relaxed);
          const hasSplitBlink =
            setExpr(mgr, ['blinkLeft'], ex.blinkLeft) |
            setExpr(mgr, ['blinkRight'], ex.blinkRight);
          if (!hasSplitBlink) setExpr(mgr, ['blink'], ex.blink);
          setExpr(mgr, ['aa', 'a'], ex.aa);
          setExpr(mgr, ['ih', 'i'], ex.ih);
          setExpr(mgr, ['ou', 'u'], ex.ou);
          setExpr(mgr, ['ee', 'e'], ex.ee);
          setExpr(mgr, ['oh', 'o'], ex.oh);
        } else {
          const effectiveExpr =
            activeEmote === 'wave' || activeEmote === 'celebrate' || activeEmote === 'sparkle' ? 'success' :
            activeEmote === 'rest' ? 'resting' :
            activeEmote === 'focus' ? 'working' :
            expression;

          if (effectiveExpr === 'success') {
            setExpr(mgr, ['happy', 'joy'], 0.85);
            blink *= 0.2;
          } else if (effectiveExpr === 'resting') {
            setExpr(mgr, ['relaxed', 'fun'], 0.72);
            blink = Math.max(blink, 0.92);
          } else if (effectiveExpr === 'sweating') {
            setExpr(mgr, ['sad', 'sorrow'], 0.45);
            setExpr(mgr, ['surprised'], 0.35);
          } else if (effectiveExpr === 'awaiting') {
            setExpr(mgr, ['surprised'], 0.25);
            setExpr(mgr, ['relaxed', 'fun'], 0.35);
          } else if (effectiveExpr === 'shy') {
            setExpr(mgr, ['happy', 'joy'], 0.48);
            setExpr(mgr, ['relaxed', 'fun'], 0.36);
            setExpr(mgr, ['surprised'], 0.14);
          } else if (effectiveExpr === 'teasing') {
            setExpr(mgr, ['fun'], 0.68);
            setExpr(mgr, ['happy', 'joy'], 0.42);
          } else if (effectiveExpr === 'observing') {
            setExpr(mgr, ['relaxed', 'fun'], 0.32);
          } else if (agentPersonality) {
            // Distinct baseline VRM expression per LLM archetype
            const ex = agentPersonality.expr || {};
            if (ex.fun) setExpr(mgr, ['fun'], ex.fun);
            if (ex.happy) setExpr(mgr, ['happy', 'joy'], ex.happy);
            if (ex.relaxed) setExpr(mgr, ['relaxed'], ex.relaxed);
          } else {
            // Warm soft idle smile matching aria-2d.png
            setExpr(mgr, ['fun'], 0.25);
            setExpr(mgr, ['happy', 'joy'], 0.18);
          }

          setExpr(mgr, ['blink'], blink);

          const hasLiveVisemes = Boolean(externalVisemes && externalVisemes.volume > 0.015);
          if (!reducedMotion && hasLiveVisemes) {
            setExpr(mgr, ['aa', 'a'], Math.min(1, externalVisemes.aa || 0));
            setExpr(mgr, ['ih', 'i'], Math.min(1, externalVisemes.ih || 0));
            setExpr(mgr, ['ou', 'u'], Math.min(1, externalVisemes.ou || 0));
            setExpr(mgr, ['ee', 'e'], Math.min(1, externalVisemes.ee || 0));
            setExpr(mgr, ['oh', 'o'], Math.min(1, externalVisemes.oh || 0));
          } else if (!reducedMotion && (speechTimer > 0 || externalSpeechLevel > 0.02)) {
            const env = Math.max(
              speechTimer > 0 ? Math.min(1, speechTimer * 1.4) : 0,
              externalSpeechLevel
            );
            const vCycle = (elapsed * 6.2) % 5;
            const gauss = (center) => {
              const d = Math.min(Math.abs(vCycle - center), 5 - Math.abs(vCycle - center));
              return Math.exp(-(d * d) / 0.65);
            };
            const pulse = 0.68 + 0.32 * Math.sin(elapsed * 14);
            setExpr(mgr, ['aa', 'a'], gauss(0) * 0.85 * pulse * env);
            setExpr(mgr, ['ih', 'i'], gauss(1) * 0.62 * pulse * env);
            setExpr(mgr, ['ou', 'u'], gauss(2) * 0.72 * pulse * env);
            setExpr(mgr, ['ee', 'e'], gauss(3) * 0.58 * pulse * env);
            setExpr(mgr, ['oh', 'o'], gauss(4) * 0.74 * pulse * env);
          }
        }
      }

      // ── 2) 54-Bone Dynamic Living Idle, Motion Clips, Walk & Emotes (verified via Three.js matrixWorld check) ──
      const { armSign, fwdZ } = basis;
      const speechFactor = Math.max(
        speechTimer > 0 ? Math.min(1, speechTimer * 1.4) : 0,
        externalVisemes?.volume || 0,
        externalSpeechLevel
      );
      const lookYawOff = lookAtOffset ? THREE.MathUtils.clamp(lookAtOffset.x, -1, 1) * 0.24 * armSign : 0;
      const lookPitchOff = lookAtOffset ? THREE.MathUtils.clamp(lookAtOffset.y, -1, 1) * 0.14 * fwdZ : 0;
      const useProceduralEmote = Boolean(activeEmote && !EMOTE_CLIP_MAP[activeEmote]);
      const useMotionClip = !isWalking && !useProceduralEmote && motionPlayer.hasAnyClips();
      const clipSample = useMotionClip
        ? motionPlayer.sample(dt, basis, { paused: reducedMotion })
        : null;

      if (clipSample) {
        const poseAlpha = smoothFactor(clipSample.activeCategory === 'emote' ? 11.0 : 8.5, dt);
        const br = motion ? Math.sin(elapsed * 1.95) : 0;
        const b = clipSample.bones;

        if (hipsNodeForBase && baseHipsPos) {
          hipsNodeForBase.position.x = THREE.MathUtils.lerp(hipsNodeForBase.position.x, baseHipsPos.x + clipSample.hipsPos[0], poseAlpha);
          hipsNodeForBase.position.y = THREE.MathUtils.lerp(hipsNodeForBase.position.y, baseHipsPos.y + clipSample.hipsPos[1] + br * 0.004, poseAlpha);
          hipsNodeForBase.position.z = THREE.MathUtils.lerp(hipsNodeForBase.position.z, baseHipsPos.z + clipSample.hipsPos[2], poseAlpha);
        }

        const rotOrZero = (name) => b[name] || [0, 0, 0];
        const spineR = rotOrZero('spine');
        const chestR = rotOrZero('chest');
        const upperChestR = rotOrZero('upperChest');
        const neckR = rotOrZero('neck');
        const headR = rotOrZero('head');

        setBoneRot(vrm, 'hips', ...rotOrZero('hips'), poseAlpha);
        setBoneRot(vrm, 'spine', spineR[0] + br * 0.012 * fwdZ, spineR[1], spineR[2], poseAlpha);
        setBoneRot(vrm, 'chest', chestR[0] - br * 0.012 * fwdZ, chestR[1], chestR[2], poseAlpha);
        setBoneRot(vrm, 'upperChest', upperChestR[0] - br * 0.008 * fwdZ, upperChestR[1], upperChestR[2], poseAlpha);

        if (mappedFace && clipSample.activeCategory !== 'emote') {
          const hx = mappedFace.headPose.pitch * fwdZ;
          const hy = mappedFace.headPose.yaw * armSign;
          const hz = mappedFace.headPose.roll * armSign;
          setBoneRot(vrm, 'neck', 0, hy * 0.35, 0, poseAlpha);
          setBoneRot(vrm, 'head', hx, hy, hz, poseAlpha);
        } else {
          const speechHeadX = motion && speechFactor > 0.01 ? Math.sin(elapsed * 3.2) * 0.03 * speechFactor * fwdZ : 0;
          setBoneRot(vrm, 'neck', neckR[0] + lookPitchOff * 0.35, neckR[1] + lookYawOff * 0.35, neckR[2], poseAlpha);
          setBoneRot(vrm, 'head', headR[0] + speechHeadX + lookPitchOff * 0.65, headR[1] + lookYawOff * 0.65, headR[2], poseAlpha);
        }

        const sp = motion && speechFactor > 0.01 ? Math.sin(elapsed * 4.4) : 0;
        const sp2 = motion && speechFactor > 0.01 ? Math.cos(elapsed * 3.1) : 0;
        const lUA = rotOrZero('leftUpperArm');
        const lLA = rotOrZero('leftLowerArm');
        const rUA = rotOrZero('rightUpperArm');
        const rLA = rotOrZero('rightLowerArm');

        setBoneRot(vrm, 'leftShoulder', ...rotOrZero('leftShoulder'), poseAlpha);
        setBoneRot(vrm, 'leftUpperArm', lUA[0], lUA[1], lUA[2], poseAlpha);
        setBoneRot(vrm, 'leftLowerArm', lLA[0], lLA[1] - (0.12 - sp2 * 0.08) * speechFactor * armSign, lLA[2], poseAlpha);
        setBoneRot(vrm, 'leftHand', ...rotOrZero('leftHand'), poseAlpha);

        setBoneRot(vrm, 'rightShoulder', ...rotOrZero('rightShoulder'), poseAlpha);
        setBoneRot(vrm, 'rightUpperArm', rUA[0] + (0.1 + sp2 * 0.06) * speechFactor * armSign, rUA[1], rUA[2], poseAlpha);
        setBoneRot(vrm, 'rightLowerArm', rLA[0], rLA[1] + (0.22 + sp * 0.14) * speechFactor * armSign, rLA[2], poseAlpha);
        setBoneRot(vrm, 'rightHand', ...rotOrZero('rightHand'), poseAlpha);

        const rightCurl = speechFactor > 0.01
          ? THREE.MathUtils.lerp(clipSample.fingerCurl.right, 0.18 + Math.abs(sp) * 0.1, speechFactor)
          : clipSample.fingerCurl.right;
        applyFingerCurl(vrm, 'left', clipSample.fingerCurl.left, armSign, poseAlpha);
        applyFingerCurl(vrm, 'right', rightCurl, armSign, poseAlpha);

        setBoneRot(vrm, 'leftUpperLeg', ...rotOrZero('leftUpperLeg'), poseAlpha);
        setBoneRot(vrm, 'leftLowerLeg', ...rotOrZero('leftLowerLeg'), poseAlpha);
        setBoneRot(vrm, 'rightUpperLeg', ...rotOrZero('rightUpperLeg'), poseAlpha);
        setBoneRot(vrm, 'rightLowerLeg', ...rotOrZero('rightLowerLeg'), poseAlpha);

        modelRoot.position.y = THREE.MathUtils.lerp(
          modelRoot.position.y,
          finalBox.min.y !== undefined ? -finalBox.min.y : 0,
          poseAlpha
        );

        // Update VRM SpringBone physics, LookAt, ExpressionManager & Humanoid
        vrm.update(dt);
        dragonAcc?.update(dt, elapsed, {
          isWalking: false,
          activeEmote: clipSample.activeCategory === 'emote' ? (activeEmote || clipSample.activeClipId) : activeEmote,
          reducedMotion,
          orbFocus: clipSample.orbFocus,
        });
        agentKit?.update(dt, elapsed, { isWalking: false, reducedMotion });
      } else {
        const idle = computeDynamicIdlePose(elapsed, motion, armSign, fwdZ, speechFactor, agentPersonality);
        const poseAlpha = smoothFactor(activeEmote || isWalking ? 9.5 : 6.2, dt);

        let L = idle.L;
        let R = idle.R;
        let orbFocus = idle.orbFocus;
        let hipsOffX = idle.hipsOffsetX;
        let hipsOffY = idle.hipsOffsetY;
        let hipsZ = idle.hipsZ;
        let hipsY = idle.hipsY;
        let spineX = idle.spineX;
        let spineZ = idle.spineZ;
        let chestX = idle.chestX;
        let chestY = idle.chestY;
        let upperChestX = idle.upperChestX;
        let neckY = idle.neckY;
        let headX = idle.headX;
        let headY = idle.headY;
        let headZ = idle.headZ;
        let lLegX = 0, lLegZ = idle.lLegZ, lKneeX = idle.lKneeX;
        let rLegX = 0, rLegZ = idle.rLegZ, rKneeX = idle.rKneeX;
        let bounceY = 0;

        if (isWalking && motion) {
          orbFocus = 0;
          const sw = Math.sin(walkCycle);
          L = createArmPose(
            0.06 * armSign,
            0.06 * armSign,
            (-0.08 - sw * 0.22) * armSign,
            1.26 * armSign,
            0,
            (-0.34 - Math.max(0, sw) * 0.22) * armSign,
            0,
            0,
            0,
            0.08 * armSign,
            0.42
          );
          R = createArmPose(
            -0.06 * armSign,
            0.06 * armSign,
            (0.08 - sw * 0.22) * armSign,
            -1.26 * armSign,
            0,
            (0.34 + Math.max(0, -sw) * 0.22) * armSign,
            0,
            0,
            0,
            -0.08 * armSign,
            0.42
          );
          lLegX = sw * 0.34 * armSign;
          lKneeX = Math.max(0, -sw) * -0.3 * armSign;
          rLegX = -sw * 0.34 * armSign;
          rKneeX = Math.max(0, sw) * -0.3 * armSign;
          lLegZ = 0;
          rLegZ = 0;
          hipsOffX = 0;
          hipsOffY = 0;
          hipsZ = -sw * 0.025 * armSign;
          hipsY = sw * 0.05;
          spineX = 0.04 * fwdZ;
          spineZ = 0;
          chestY = -sw * 0.04;
          bounceY = Math.abs(Math.cos(walkCycle)) * 0.024;
        } else if (activeEmote) {
          orbFocus = activeEmote === 'focus' ? 0.55 : 0;
          hipsOffX = 0;
          hipsOffY = 0;
          hipsZ = 0;
          hipsY = 0;
          spineZ = 0;
          chestY = 0;
          lLegZ = 0;
          rLegZ = 0;
          lKneeX = 0;
          rKneeX = 0;

          if (activeEmote === 'wave') {
            const waveSwing = motion ? Math.sin(emotePhase * Math.PI * 5) * 0.28 : 0;
            L = createArmPose(0.06 * armSign, 0.06 * armSign, -0.08 * armSign, 1.24 * armSign, 0, -0.34 * armSign, 0, 0, 0, 0.08 * armSign, 0.38);
            R = createArmPose(
              0.04 * armSign,
              0.1 * armSign,
              0.22 * armSign,
              0.38 * armSign,
              0,
              (1.12 + waveSwing * 0.5) * armSign,
              (0.22 + waveSwing) * armSign,
              0,
              0,
              (0.12 + waveSwing * 0.4) * armSign,
              0.14
            );
            headZ = 0.09 * armSign;
            headY = 0;
            bounceY = motion ? Math.abs(Math.sin(emotePhase * Math.PI * 2)) * 0.028 : 0;
          } else if (activeEmote === 'celebrate' || activeEmote === 'sparkle') {
            L = createArmPose(-0.04 * armSign, -0.1 * armSign, -0.25 * armSign, -0.42 * armSign, 0, -0.55 * armSign, -0.18 * armSign, 0, 0, -0.1 * armSign, 0.14);
            R = createArmPose(0.04 * armSign, -0.1 * armSign, 0.25 * armSign, 0.42 * armSign, 0, 0.55 * armSign, 0.18 * armSign, 0, 0, 0.1 * armSign, 0.14);
            bounceY = motion ? Math.abs(Math.sin(emotePhase * Math.PI * 3)) * 0.12 * (1 - emotePhase * 0.4) : 0;
          } else if (activeEmote === 'focus') {
            L = createArmPose(0.04 * armSign, 0.2 * armSign, -0.55 * armSign, 1.05 * armSign, 0, -1.25 * armSign, 0, -0.2 * armSign, 0, 0.1 * armSign, 0.24);
            R = createArmPose(-0.04 * armSign, 0.2 * armSign, 0.55 * armSign, -1.05 * armSign, 0, 1.25 * armSign, 0, -0.2 * armSign, 0, -0.1 * armSign, 0.24);
            spineX = 0.08 * fwdZ;
          } else if (activeEmote === 'tea') {
            L = createArmPose(0.06 * armSign, 0.12 * armSign, -0.35 * armSign, 1.2 * armSign, 0, -0.78 * armSign, 0, 0, 0, 0.08 * armSign, 0.46);
            R = createArmPose(-0.03 * armSign, 0.22 * armSign, 0.62 * armSign, -1.02 * armSign, 0, 1.56 * armSign, 0, 0.1 * armSign, 0.15 * armSign, -0.1 * armSign, 0.48);
            spineX = 0.1 * fwdZ;
          } else if (activeEmote === 'rest') {
            spineX = 0.05 * fwdZ;
            headZ = -0.1 * armSign;
          } else if (activeEmote === 'observe') {
            R = createArmPose(-0.04 * armSign, 0.26 * armSign, 0.72 * armSign, -0.96 * armSign, 0, 1.72 * armSign, 0, 0.18 * armSign, 0.15 * armSign, -0.1 * armSign, 0.3);
            headZ = 0.11 * armSign;
          }
        }

        if (mappedFace && !activeEmote) {
          headX = mappedFace.headPose.pitch * fwdZ;
          headY = mappedFace.headPose.yaw * armSign;
          headZ = mappedFace.headPose.roll * armSign;
          neckY = headY * 0.35;
        } else {
          headX += lookPitchOff * 0.65;
          headY += lookYawOff * 0.65;
          neckY += lookYawOff * 0.35;
        }

        if (hipsNodeForBase && baseHipsPos) {
          hipsNodeForBase.position.x = THREE.MathUtils.lerp(hipsNodeForBase.position.x, baseHipsPos.x + hipsOffX, poseAlpha);
          hipsNodeForBase.position.y = THREE.MathUtils.lerp(hipsNodeForBase.position.y, baseHipsPos.y + hipsOffY, poseAlpha);
        }
        setBoneRot(vrm, 'hips', 0, hipsY, hipsZ, poseAlpha);
        setBoneRot(vrm, 'spine', spineX, 0, spineZ, poseAlpha);
        setBoneRot(vrm, 'chest', chestX, chestY, 0, poseAlpha);
        setBoneRot(vrm, 'upperChest', upperChestX, 0, 0, poseAlpha);
        setBoneRot(vrm, 'neck', 0, neckY, 0, poseAlpha);
        setBoneRot(vrm, 'head', headX, headY, headZ, poseAlpha);

        setBoneRot(vrm, 'leftShoulder', 0, 0, L.shZ, poseAlpha);
        setBoneRot(vrm, 'leftUpperArm', L.uaX, L.uaY, L.uaZ, poseAlpha);
        setBoneRot(vrm, 'leftLowerArm', L.laX, L.laY, L.laZ, poseAlpha);
        setBoneRot(vrm, 'leftHand', L.hX, L.hY, L.hZ, poseAlpha);

        setBoneRot(vrm, 'rightShoulder', 0, 0, R.shZ, poseAlpha);
        setBoneRot(vrm, 'rightUpperArm', R.uaX, R.uaY, R.uaZ, poseAlpha);
        setBoneRot(vrm, 'rightLowerArm', R.laX, R.laY, R.laZ, poseAlpha);
        setBoneRot(vrm, 'rightHand', R.hX, R.hY, R.hZ, poseAlpha);

        applyFingerCurl(vrm, 'left', L.curl, armSign, poseAlpha);
        applyFingerCurl(vrm, 'right', R.curl, armSign, poseAlpha);

        setBoneRot(vrm, 'leftUpperLeg', lLegX, 0, lLegZ, poseAlpha);
        setBoneRot(vrm, 'leftLowerLeg', lKneeX, 0, 0, poseAlpha);
        setBoneRot(vrm, 'rightUpperLeg', rLegX, 0, rLegZ, poseAlpha);
        setBoneRot(vrm, 'rightLowerLeg', rKneeX, 0, 0, poseAlpha);

        modelRoot.position.y = THREE.MathUtils.lerp(
          modelRoot.position.y,
          (finalBox.min.y !== undefined ? -finalBox.min.y : 0) + bounceY,
          poseAlpha
        );

        // Update VRM SpringBone physics, LookAt, ExpressionManager & Humanoid
        vrm.update(dt);
        dragonAcc?.update(dt, elapsed, { isWalking, activeEmote, reducedMotion, orbFocus });
        agentKit?.update(dt, elapsed, { isWalking, reducedMotion });
      }
    } else {
      // Standard GLB fallback animation
      if (mixer) mixer.update(reducedMotion ? 0 : dt);
      const bounceY = activeEmote && motion
        ? Math.abs(Math.sin(emotePhase * Math.PI * 3)) * 0.12 * (1 - emotePhase * 0.4)
        : motion ? Math.sin(elapsed * 2.0) * 0.015 : 0;
      modelRoot.position.y = (Number.isFinite(finalBox.min.y) ? -finalBox.min.y : 0) + bounceY;
    }
  }

  return {
    update,
    setSpeechLevel,
    setVisemeWeights,
    setLookAtOffset,
  };
}
