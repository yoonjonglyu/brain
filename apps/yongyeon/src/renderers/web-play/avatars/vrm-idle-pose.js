// apps/yongyeon/src/renderers/web-play/avatars/vrm-idle-pose.js
// VRM bone smoothing, finger curl, multi-phase anime idle choreography, expression & grounding helpers.

import * as THREE from 'three';

export const EMOTE_CLIP_MAP = {
  wave: 'emote_greeting_bow',
  tea: 'emote_tea_ceremony',
  celebrate: 'emote_celebrate_twirl',
  sparkle: 'emote_celebrate_twirl',
};

export const TARGET_HEIGHT = 1.62;

export function smoothFactor(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

export function shortestAngleDiff(current, target) {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function setBoneRot(vrm, name, x, y, z, alpha) {
  const node = vrm?.humanoid?.getNormalizedBoneNode?.(name);
  if (!node) return;
  node.rotation.x = THREE.MathUtils.lerp(node.rotation.x, x, alpha);
  node.rotation.y = THREE.MathUtils.lerp(node.rotation.y, y, alpha);
  node.rotation.z = THREE.MathUtils.lerp(node.rotation.z, z, alpha);
}

export function smoothstep01(e0, e1, x) {
  const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0 || 1), 0, 1);
  return t * t * (3 - 2 * t);
}

const FINGER_SPECS = [
  ['Index', 0.78, 0.72, 0.55],
  ['Middle', 0.96, 0.88, 0.68],
  ['Ring', 1.1, 1.0, 0.76],
  ['Little', 1.24, 1.12, 0.84],
];

// Applies natural graduated anime finger curl (never hyperextends backward).
// Verified via Three.js: on VRM 0.x (armSign=+1), left (-X) curls downward with +Z, right (+X) with -Z.
export function applyFingerCurl(vrm, side, curl, armSign, alpha) {
  const prefix = side === 'left' ? 'left' : 'right';
  const zSign = (side === 'left' ? 1 : -1) * armSign;
  const c = THREE.MathUtils.clamp(curl, 0.04, 1.05);

  for (const [fName, m0, m1, m2] of FINGER_SPECS) {
    setBoneRot(vrm, `${prefix}${fName}Proximal`, 0, 0, c * m0 * zSign, alpha);
    setBoneRot(vrm, `${prefix}${fName}Intermediate`, 0, 0, c * m1 * zSign, alpha);
    setBoneRot(vrm, `${prefix}${fName}Distal`, 0, 0, c * m2 * zSign, alpha);
  }
  // Soft thumb opposition inward toward palm
  const ySign = (side === 'left' ? -1 : 1) * armSign;
  setBoneRot(vrm, `${prefix}ThumbProximal`, 0, c * 0.28 * ySign, c * 0.22 * zSign, alpha);
  setBoneRot(vrm, `${prefix}ThumbIntermediate`, 0, 0, c * 0.26 * zSign, alpha);
  setBoneRot(vrm, `${prefix}ThumbDistal`, 0, 0, c * 0.2 * zSign, alpha);
}

export function createArmPose(shZ, uaX, uaY, uaZ, laX, laY, laZ, hX, hY, hZ, curl) {
  return { shZ, uaX, uaY, uaZ, laX, laY, laZ, hX, hY, hZ, curl };
}

export function blendArmPose(a, b, w) {
  const l = THREE.MathUtils.lerp;
  return {
    shZ: l(a.shZ, b.shZ, w),
    uaX: l(a.uaX, b.uaX, w),
    uaY: l(a.uaY, b.uaY, w),
    uaZ: l(a.uaZ, b.uaZ, w),
    laX: l(a.laX, b.laX, w),
    laY: l(a.laY, b.laY, w),
    laZ: l(a.laZ, b.laZ, w),
    hX: l(a.hX, b.hX, w),
    hY: l(a.hY, b.hY, w),
    hZ: l(a.hZ, b.hZ, w),
    curl: l(a.curl, b.curl, w),
  };
}

// Computes a continuously living, multi-phase anime idle choreography:
//   Phase 0 (0..7s):    relaxed_sway    — soft breathing sway, curved elbows, curled fingers
//   Phase 1 (7..14s):   orb_cradle      — raises right palm to cradle hovering jade spirit orb (aria-2d.png!)
//   Phase 2 (14..20.5s): hands_front    — gently clasps both hands in front of waist
//   Phase 3 (20.5..27s): sanctuary_gaze — poises right hand near collarbone while gazing around
export function computeDynamicIdlePose(elapsed, motion, armSign, fwdZ, speechFactor = 0, archetypePersonality = null) {
  const s = armSign;
  const breath = motion ? Math.sin(elapsed * 1.95) : 0;
  const sway = motion ? Math.sin(elapsed * 0.72) : 0;
  const sway2 = motion ? Math.cos(elapsed * 0.48) : 0;
  const micro = motion ? Math.sin(elapsed * 1.35) : 0;

  // Base continuous breathing & relaxed arms (verified Three.js world coordinates)
  const relaxedL = createArmPose(
    (0.06 + breath * 0.022) * s,
    (0.06 + sway * 0.035) * s,
    (-0.08 + micro * 0.025) * s,
    (1.26 - breath * 0.025 + sway * 0.02) * s,
    0,
    (-0.32 - breath * 0.04) * s,
    0,
    sway * 0.05 * s,
    micro * 0.04 * s,
    (0.08 + breath * 0.03) * s,
    0.38 + breath * 0.04
  );
  const relaxedR = createArmPose(
    (-0.06 - breath * 0.022) * s,
    (0.06 - sway * 0.035) * s,
    (0.08 - micro * 0.025) * s,
    (-1.26 + breath * 0.025 + sway * 0.02) * s,
    0,
    (0.32 + breath * 0.04) * s,
    0,
    -sway * 0.05 * s,
    -micro * 0.04 * s,
    (-0.08 - breath * 0.03) * s,
    0.38 + breath * 0.04
  );

  // Gesture 1: orb_cradle (right palm lifted under jade spirit orb, matching aria-2d.png!)
  const cradleL = createArmPose(
    0.06 * s,
    0.08 * s,
    -0.12 * s,
    (1.24 - breath * 0.02) * s,
    0,
    -0.38 * s,
    0,
    0.02 * s,
    0,
    0.08 * s,
    0.42
  );
  const cradleR = createArmPose(
    (-0.02 - breath * 0.015) * s,
    (0.28 + micro * 0.03) * s,
    (0.05 + sway2 * 0.03) * s,
    (-0.82 + breath * 0.03) * s,
    0.1 * s,
    (1.62 + micro * 0.04) * s,
    0.15 * s,
    (-0.9 + breath * 0.06) * s,
    0.06 * s,
    0.12 * s,
    0.16
  );

  // Gesture 2: hands_front (cute gentle hands brought together in front of waist)
  const frontL = createArmPose(
    (0.06 + breath * 0.018) * s,
    (0.18 + sway * 0.02) * s,
    -0.62 * s,
    (1.16 - breath * 0.015) * s,
    0,
    (-0.92 + sway * 0.04) * s,
    0,
    0.03 * s,
    -0.15 * s,
    0.12 * s,
    0.46
  );
  const frontR = createArmPose(
    (-0.06 - breath * 0.018) * s,
    (0.18 - sway * 0.02) * s,
    0.62 * s,
    (-1.16 + breath * 0.015) * s,
    0,
    (0.92 + sway * 0.04) * s,
    0,
    -0.03 * s,
    0.15 * s,
    -0.12 * s,
    0.46
  );

  // Gesture 3: sanctuary_gaze (right hand softly near collarbone, gazing thoughtfully)
  const gazeL = createArmPose(
    0.06 * s,
    0.07 * s,
    -0.1 * s,
    1.25 * s,
    0,
    -0.36 * s,
    0,
    0,
    0,
    0.08 * s,
    0.4
  );
  const gazeR = createArmPose(
    (-0.04 - breath * 0.016) * s,
    (0.22 + micro * 0.02) * s,
    0.58 * s,
    (-1.06 + breath * 0.02) * s,
    0,
    (1.62 + micro * 0.04) * s,
    0,
    0.15 * s,
    0.18 * s,
    -0.1 * s,
    0.26
  );

  let L = relaxedL;
  let R = relaxedR;
  let orbFocus = 0;
  let headX = breath * 0.025 * fwdZ;
  let headY = motion ? Math.sin(elapsed * 0.42) * 0.12 : 0;
  let headZ = motion ? Math.sin(elapsed * 0.65) * 0.045 + 0.025 * s : 0.025 * s;

  if (motion && !archetypePersonality) {
    const cycleLen = 27.0;
    const t = elapsed % cycleLen;
    const wCradle = smoothstep01(6.0, 7.6, t) * (1 - smoothstep01(12.6, 14.2, t));
    const wFront = smoothstep01(13.2, 14.8, t) * (1 - smoothstep01(19.2, 20.8, t));
    const wGaze = smoothstep01(19.8, 21.4, t) * (1 - smoothstep01(25.4, 27.0, t));

    if (wCradle > 0.001) {
      L = blendArmPose(L, cradleL, wCradle);
      R = blendArmPose(R, cradleR, wCradle);
      orbFocus = wCradle;
      headY = THREE.MathUtils.lerp(headY, -0.22 * s, wCradle);
      headZ = THREE.MathUtils.lerp(headZ, -0.07 * s, wCradle);
    }
    if (wFront > 0.001) {
      L = blendArmPose(L, frontL, wFront);
      R = blendArmPose(R, frontR, wFront);
      headZ = THREE.MathUtils.lerp(headZ, 0.07 * s, wFront);
    }
    if (wGaze > 0.001) {
      L = blendArmPose(L, gazeL, wGaze);
      R = blendArmPose(R, gazeR, wGaze);
      headY = THREE.MathUtils.lerp(headY, Math.sin(elapsed * 0.55) * 0.24, wGaze);
      headX = THREE.MathUtils.lerp(headX, -0.04 * fwdZ, wGaze);
    }
  } else if (motion && archetypePersonality) {
    // Distinct per-LLM-archetype idle stance so companions never look like synchronized clones
    const st = archetypePersonality.stance;
    const phaseW = 0.55 + 0.35 * Math.sin(elapsed * 0.45);
    headZ += (archetypePersonality.headTilt || 0) * s;
    if (st === 'scribe_read' || st === 'abyssal_calm') {
      L = blendArmPose(L, frontL, phaseW * 0.85);
      R = blendArmPose(R, frontR, phaseW * 0.85);
    } else if (st === 'cyber_focus' || st === 'astral_poise') {
      L = blendArmPose(L, gazeL, phaseW * 0.72);
      R = blendArmPose(R, gazeR, phaseW * 0.78);
      headY = THREE.MathUtils.lerp(headY, Math.sin(elapsed * 0.35) * 0.16, 0.6);
    } else if (st === 'gemini_cheeky') {
      // Safe playful pose using full createArmPose (never partial object -> avoids NaN bone rotations)
      // Right hand softly lifted near cheek/collarbone (same verified sign convention as gazeR), left hand relaxed
      const cheekyR = createArmPose(
        (-0.04 - breath * 0.015) * s,
        (0.26 + micro * 0.02) * s,
        0.54 * s,
        (-1.02 + breath * 0.02) * s,
        0,
        (1.66 + micro * 0.03) * s,
        0,
        0.14 * s,
        0.16 * s,
        -0.1 * s,
        0.22
      );
      L = blendArmPose(L, gazeL, 0.55);
      R = blendArmPose(R, cheekyR, 0.78 + 0.12 * Math.sin(elapsed * 0.7));
      headY = THREE.MathUtils.lerp(headY, 0.14 * s * Math.sin(elapsed * 0.65), 0.5);
      headX = THREE.MathUtils.lerp(headX, -0.04 * fwdZ, 0.4);
    } else if (st === 'starlight_gaze' || st === 'crystal_cheer') {
      L = blendArmPose(L, cradleL, phaseW * 0.65);
      R = blendArmPose(R, cradleR, phaseW * 0.75);
      headY = THREE.MathUtils.lerp(headY, 0.14 * s * Math.sin(elapsed * 0.5), 0.5);
    } else if (st === 'zephyr_ready') {
      L.uaZ += -0.14 * s;
      L.laY -= 0.45 * s;
      R.uaZ += 0.14 * s;
      R.laY += 0.45 * s;
    } else {
      // wanderer_ease
      L.uaZ += -0.06 * s;
      R = blendArmPose(R, gazeR, phaseW * 0.45);
    }
  }

  // Conversational hand gesture overlay when Aria is actively speaking
  if (motion && speechFactor > 0.01) {
    const sp = Math.sin(elapsed * 4.4);
    const sp2 = Math.cos(elapsed * 3.1);
    R.laY += (0.22 + sp * 0.14) * speechFactor * s;
    R.uaX += (0.1 + sp2 * 0.06) * speechFactor * s;
    R.curl = THREE.MathUtils.lerp(R.curl, 0.18 + Math.abs(sp) * 0.1, speechFactor);
    L.laY -= (0.12 - sp2 * 0.08) * speechFactor * s;
    headX += Math.sin(elapsed * 3.2) * 0.03 * speechFactor * fwdZ;
  }

  // Contrapposto hip weight shift & upper body counter-rotation
  const hipTilt = sway * 0.026;
  return {
    L,
    R,
    orbFocus,
    hipsOffsetX: sway * 0.016,
    hipsOffsetY: Math.abs(sway) * -0.008 + breath * 0.005,
    hipsZ: hipTilt * s,
    hipsY: sway2 * 0.045,
    spineX: (breath * 0.018 + 0.015) * fwdZ,
    spineZ: -hipTilt * 0.55 * s,
    chestX: breath * 0.022 * fwdZ,
    chestY: -sway2 * 0.03,
    upperChestX: breath * 0.018 * fwdZ,
    neckY: headY * 0.32,
    headX,
    headY: headY * 0.68,
    headZ,
    lLegZ: -hipTilt * 0.45 * s,
    rLegZ: -hipTilt * 0.45 * s,
    lKneeX: Math.max(0, sway) * -0.07 * s,
    rKneeX: Math.max(0, -sway) * -0.07 * s,
  };
}

export function setExpr(mgr, names, weight) {
  if (!mgr) return false;
  for (const name of names) {
    try {
      const expr = mgr.getExpression?.(name);
      if (expr) {
        mgr.setValue(name, weight);
        return true;
      }
    } catch {}
  }
  return false;
}

export function groundAndScale(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return 1;
  const size = box.getSize(new THREE.Vector3());
  let scale = 1;
  if (size.y > 0.05 && (size.y < 1.15 || size.y > 2.0)) {
    scale = TARGET_HEIGHT / size.y;
    root.scale.multiplyScalar(scale);
    root.updateMatrixWorld(true);
  }
  const scaledBox = new THREE.Box3().setFromObject(root);
  if (Number.isFinite(scaledBox.min.y)) {
    root.position.y -= scaledBox.min.y;
  }
  root.updateMatrixWorld(true);
  return scale;
}
