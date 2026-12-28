// apps/yongyeon/src/renderers/web-play/vrm-avatar.js
// VRChat-grade VRM 0.x/1.0 & standard GLB avatar loader/animator for Yongyeon 3D Sanctuary.
// Powered by @pixiv/three-vrm (MToon cel-shading, VRMSpringBone physics, LookAt, Expressions)
// and Three.js r187 GLTFLoader (with optional DRACO/Meshopt decoders).

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { createFaceTrackingSmoother, mapOpenXrToVrm } from './openxr-vrm-mapper.js';
import { createMotionPlayer, fetchMotionLibrary } from './motion-player.js';
import { attachAgentArchetypeKit, getAgentPersonality, getAgentVrmProportion } from './agent-vrm-kit.js';

const EMOTE_CLIP_MAP = {
  wave: 'emote_greeting_bow',
  tea: 'emote_tea_ceremony',
  celebrate: 'emote_celebrate_twirl',
  sparkle: 'emote_celebrate_twirl',
};

const TARGET_HEIGHT = 1.62;

function smoothFactor(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

function shortestAngleDiff(current, target) {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function setBoneRot(vrm, name, x, y, z, alpha) {
  const node = vrm?.humanoid?.getNormalizedBoneNode?.(name);
  if (!node) return;
  node.rotation.x = THREE.MathUtils.lerp(node.rotation.x, x, alpha);
  node.rotation.y = THREE.MathUtils.lerp(node.rotation.y, y, alpha);
  node.rotation.z = THREE.MathUtils.lerp(node.rotation.z, z, alpha);
}

function smoothstep01(e0, e1, x) {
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
function applyFingerCurl(vrm, side, curl, armSign, alpha) {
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

function createArmPose(shZ, uaX, uaY, uaZ, laX, laY, laZ, hX, hY, hZ, curl) {
  return { shZ, uaX, uaY, uaZ, laX, laY, laZ, hX, hY, hZ, curl };
}

function blendArmPose(a, b, w) {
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
function computeDynamicIdlePose(elapsed, motion, armSign, fwdZ, speechFactor = 0, archetypePersonality = null) {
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

function setExpr(mgr, names, weight) {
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

function groundAndScale(root) {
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

function createDragonScaleTexture() {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Base turquoise-jade dorsal gradient across circumference (u=0..1)
  const bg = ctx.createLinearGradient(0, 0, size, 0);
  bg.addColorStop(0.0, '#1f9188');
  bg.addColorStop(0.24, '#38c8b8');
  bg.addColorStop(0.5, '#68ece0');
  bg.addColorStop(0.76, '#38c8b8');
  bg.addColorStop(1.0, '#1f9188');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Overlapping diamond-scallop dragon scales
  const rows = 20;
  const cols = 14;
  const cw = size / cols;
  const rh = size / rows;
  for (let r = -1; r <= rows; r++) {
    const offsetX = r % 2 === 0 ? 0 : cw * 0.5;
    for (let c = -1; c <= cols; c++) {
      const cx = c * cw + offsetX + cw * 0.5;
      const cy = r * rh + rh * 0.5;
      const grad = ctx.createRadialGradient(cx, cy - rh * 0.16, 2, cx, cy, cw * 0.62);
      grad.addColorStop(0, 'rgba(176, 255, 246, 0.34)');
      grad.addColorStop(0.6, 'rgba(34, 152, 142, 0.16)');
      grad.addColorStop(1, 'rgba(10, 62, 62, 0.42)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(cx, cy - rh * 0.6);
      ctx.quadraticCurveTo(cx + cw * 0.56, cy - rh * 0.08, cx, cy + rh * 0.64);
      ctx.quadraticCurveTo(cx - cw * 0.56, cy - rh * 0.08, cx, cy - rh * 0.6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(14, 78, 76, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  // Subtle pale cyan-cream ventral belly plates along one seam zone (matching aria-2d.png)
  const bellyCenter = size * 0.5;
  const bellyHalf = size * 0.14;
  const bellyGrad = ctx.createLinearGradient(bellyCenter - bellyHalf, 0, bellyCenter + bellyHalf, 0);
  bellyGrad.addColorStop(0, 'rgba(210, 252, 246, 0)');
  bellyGrad.addColorStop(0.2, 'rgba(214, 252, 246, 0.84)');
  bellyGrad.addColorStop(0.5, 'rgba(236, 255, 252, 0.96)');
  bellyGrad.addColorStop(0.8, 'rgba(214, 252, 246, 0.84)');
  bellyGrad.addColorStop(1, 'rgba(210, 252, 246, 0)');
  ctx.fillStyle = bellyGrad;
  ctx.fillRect(bellyCenter - bellyHalf, 0, bellyHalf * 2, size);

  ctx.strokeStyle = 'rgba(62, 168, 158, 0.42)';
  ctx.lineWidth = 2;
  for (let y = 0; y < size; y += 22) {
    ctx.beginPath();
    ctx.moveTo(bellyCenter - bellyHalf * 0.85, y);
    ctx.quadraticCurveTo(bellyCenter, y + 6, bellyCenter + bellyHalf * 0.85, y);
    ctx.stroke();
  }

  // Soft bioluminescent aqua flank speckles
  for (let i = 0; i < 65; i++) {
    const sx = ((i * 97) % size);
    const sy = ((i * 173) % size);
    if (Math.abs(sx - bellyCenter) < bellyHalf * 0.7) continue;
    ctx.fillStyle = 'rgba(182, 255, 248, 0.42)';
    ctx.beginPath();
    ctx.arc(sx, sy, 2 + (i % 3), 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 2.6);
  tex.needsUpdate = true;
  return tex;
}

function makeSculptedTube(curve, rStart, rEnd, tubularSegs, radialSegs, colStartHex, colEndHex, opts = {}) {
  const {
    power = 1.0,
    scaleX = 1.0,
    scaleY = 1.0,
    fluteAmp = 0.0,
    fluteFreq = 5,
    emissiveRatio = 0.0,
    tipCap = true,
  } = opts;
  const geo = new THREE.TubeGeometry(curve, tubularSegs, 1, radialSegs, false);
  const pos = geo.attributes.position;
  const ringStride = radialSegs + 1;
  const c0 = new THREE.Color(colStartHex);
  const c1 = new THREE.Color(colEndHex);
  const colors = new Float32Array(pos.count * 3);
  const center = new THREE.Vector3();
  const v = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, center);
    // Smooth organic taper with gently rounded tip
    const baseR = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, power));
    const tipRound = tipCap && t > 0.9 ? Math.cos(((t - 0.9) / 0.1) * Math.PI * 0.48) : 1.0;
    const c = c0.clone().lerp(c1, t);
    if (emissiveRatio > 0) c.multiplyScalar(1 + emissiveRatio * t);
    for (let j = 0; j < ringStride; j++) {
      const idx = i * ringStride + j;
      const theta = (j / radialSegs) * Math.PI * 2;
      const flute = fluteAmp > 0 ? 1 + Math.sin(theta * fluteFreq + t * 2.2) * fluteAmp * (1 - t * 0.55) : 1.0;
      const rad = baseR * tipRound * flute;
      v.fromBufferAttribute(pos, idx).sub(center);
      v.x *= rad * scaleX;
      v.y *= rad * scaleY;
      v.z *= rad;
      v.add(center);
      pos.setXYZ(idx, v.x, v.y, v.z);
      colors[idx * 3] = Math.min(1, c.r);
      colors[idx * 3 + 1] = Math.min(1, c.g);
      colors[idx * 3 + 2] = Math.min(1, c.b);
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeScallopedFinRibbon(curve, rStart, rEnd, steps = 56, peakCount = 10) {
  const positions = [];
  const colors = [];
  const indices = [];
  const rootColor = new THREE.Color(0x2fd0be);
  const edgeColor = new THREE.Color(0xbafff6);
  const p = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const ridgeDir = new THREE.Vector3();
  const tip = new THREE.Vector3();

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    curve.getPointAt(t, p);
    curve.getTangentAt(t, tangent).normalize();
    // Blend upward crest with slight backward sweep so silhouette reads clearly from front & side
    ridgeDir.copy(up).addScaledVector(tangent, -0.32).normalize();
    const bodyR = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.85));
    const wave = Math.pow(Math.abs(Math.sin(t * Math.PI * peakCount)), 0.72);
    const envelope = Math.sin(Math.min(1, t * 1.05) * Math.PI);
    const finHeight = (0.012 + 0.042 * wave) * (0.28 + 0.92 * envelope);

    // Base vertex nestled slightly inside tail spine
    const bx = p.x + ridgeDir.x * bodyR * 0.72;
    const by = p.y + ridgeDir.y * bodyR * 0.72;
    const bz = p.z + ridgeDir.z * bodyR * 0.72;
    tip.copy(p).addScaledVector(ridgeDir, bodyR * 0.72 + finHeight);

    positions.push(bx, by, bz, tip.x, tip.y, tip.z);
    colors.push(
      rootColor.r, rootColor.g, rootColor.b,
      edgeColor.r, edgeColor.g, edgeColor.b
    );

    if (i < steps) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function makeOmbreTube(curve, rStart, rEnd, tubularSegs, radialSegs, colStartHex, colEndHex, emissiveRatio = 0.0) {
  return makeSculptedTube(curve, rStart, rEnd, tubularSegs, radialSegs, colStartHex, colEndHex, {
    emissiveRatio,
    tipCap: false,
  });
}

function attachAriaDragonAccessories(vrm, group, avatarHeight, basis) {
  const { isVrm0, fwdZ, leftX } = basis;
  const disposables = [];
  const track = (obj) => {
    if (obj?.isBufferGeometry || obj?.isMaterial || obj?.isTexture) disposables.push(obj);
    return obj;
  };

  const hornMat = track(
    new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.16,
      metalness: 0.05,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
      transparent: true,
      opacity: 0.9,
      emissive: new THREE.Color(0x2fd4c0),
      emissiveIntensity: 0.56,
    })
  );
  const hornCoreMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xc8fff8,
      transparent: true,
      opacity: 0.65,
    })
  );
  const hornCollarMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xdbb974,
      roughness: 0.3,
      metalness: 0.72,
      emissive: new THREE.Color(0x725928),
      emissiveIntensity: 0.18,
    })
  );
  const jadeMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x52dccb,
      roughness: 0.28,
      metalness: 0.1,
      emissive: new THREE.Color(0x28b8a6),
      emissiveIntensity: 0.34,
    })
  );
  const bunHairMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xeef3f6,
      roughness: 0.62,
      metalness: 0.02,
      emissive: new THREE.Color(0x9fb8c2),
      emissiveIntensity: 0.14,
    })
  );
  const bowNavyMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1e273c,
      roughness: 0.55,
      metalness: 0.08,
    })
  );
  const scaleTex = track(createDragonScaleTexture());
  const tailMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      ...(scaleTex ? { map: scaleTex } : { vertexColors: true }),
      roughness: 0.3,
      metalness: 0.06,
      clearcoat: 0.42,
      clearcoatRoughness: 0.28,
      emissive: new THREE.Color(0x1b8e84),
      emissiveIntensity: 0.28,
    })
  );
  const crestMat = track(
    new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.2,
      metalness: 0.04,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      emissive: new THREE.Color(0x4be6d4),
      emissiveIntensity: 0.5,
      depthWrite: false,
    })
  );
  const orbCoreMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xa6fff4,
      emissive: new THREE.Color(0x42e8d4),
      emissiveIntensity: 1.45,
      roughness: 0.1,
      metalness: 0.04,
    })
  );
  const orbShellMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x62e8d8,
      emissive: new THREE.Color(0x3ad8c4),
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.34,
      roughness: 0.08,
      depthWrite: false,
    })
  );
  const orbRingMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xb6fff6,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    })
  );
  const sparkleMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xfff3b8,
      transparent: true,
      opacity: 0.92,
    })
  );

  // ── Head accessories (cyan-jade coral horns, jade cloud hairpin, left side bun + navy bow) ──
  const headNode = vrm?.humanoid?.getNormalizedBoneNode?.('head');
  const headAcc = new THREE.Group();
  headAcc.name = 'aria-dragon-head-accessories';
  let hornTipRef = null;
  let hairpinRef = null;
  let bunRef = null;

  if (headNode) {
    headNode.add(headAcc);

    for (const side of [-1, 1]) {
      const hGroup = new THREE.Group();
      hGroup.name = side < 0 ? 'aria-horn-a' : 'aria-horn-b';
      hGroup.position.set(side * 0.066, 0.152, 0.026 * fwdZ);
      hGroup.rotation.set(-0.2 * fwdZ, 0, side * -0.24);
      headAcc.add(hGroup);

      // Delicate antique-gold root collar nestled cleanly into silver hair crown
      const collar = new THREE.Mesh(track(new THREE.TorusGeometry(0.023, 0.0042, 8, 20)), hornCollarMat);
      collar.rotation.x = Math.PI * 0.5;
      collar.position.y = 0.006;
      hGroup.add(collar);

      // Sculpted fluted translucent crystal-jade main antler + inner glowing filament core
      const mainCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(side * 0.014, 0.052, -0.008 * fwdZ),
        new THREE.Vector3(side * 0.036, 0.108, -0.002 * fwdZ),
        new THREE.Vector3(side * 0.04, 0.145, 0.01 * fwdZ),
        new THREE.Vector3(side * 0.022, 0.172, 0.02 * fwdZ),
      ]);
      hGroup.add(
        new THREE.Mesh(
          track(
            makeSculptedTube(mainCurve, 0.023, 0.0045, 22, 14, 0x22ab9b, 0xbafff4, {
              power: 0.85,
              fluteAmp: 0.075,
              fluteFreq: 5,
              tipCap: true,
            })
          ),
          hornMat
        )
      );
      hGroup.add(
        new THREE.Mesh(
          track(makeSculptedTube(mainCurve, 0.0075, 0.0018, 16, 8, 0xa8fff4, 0xeafffc, { tipCap: true })),
          hornCoreMat
        )
      );

      // Forward-outer coral fork
      const tine1 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.013, 0.046, -0.006 * fwdZ),
        new THREE.Vector3(side * 0.05, 0.078, 0.014 * fwdZ),
        new THREE.Vector3(side * 0.068, 0.114, 0.024 * fwdZ),
      ]);
      hGroup.add(
        new THREE.Mesh(
          track(
            makeSculptedTube(tine1, 0.0135, 0.0032, 14, 10, 0x3ad0bf, 0xc2fff6, {
              power: 0.9,
              fluteAmp: 0.05,
              fluteFreq: 4,
              tipCap: true,
            })
          ),
          hornMat
        )
      );

      // Upper-back crest tine
      const tine2 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.03, 0.092, -0.004 * fwdZ),
        new THREE.Vector3(side * 0.008, 0.125, -0.026 * fwdZ),
        new THREE.Vector3(side * 0.001, 0.148, -0.032 * fwdZ),
      ]);
      hGroup.add(
        new THREE.Mesh(
          track(
            makeSculptedTube(tine2, 0.011, 0.0028, 12, 10, 0x52e0cf, 0xd0fff8, {
              power: 0.9,
              fluteAmp: 0.045,
              fluteFreq: 4,
              tipCap: true,
            })
          ),
          hornMat
        )
      );

      if (!hornTipRef) {
        hornTipRef = new THREE.Object3D();
        hornTipRef.position.set(side * 0.022, 0.172, 0.02 * fwdZ);
        hGroup.add(hornTipRef);
      }
    }

    // Jade cloud hairpin on Aria's FRONT-LEFT temple fringe (matching aria-2d.png)
    const hairpin = new THREE.Group();
    hairpin.name = 'aria-jade-hairpin';
    hairpin.position.set(0.086 * leftX, 0.104, 0.104 * fwdZ);
    hairpin.rotation.set(0.08 * fwdZ, isVrm0 ? Math.PI - 0.56 : 0.56, -0.18 * leftX);
    headAcc.add(hairpin);
    for (const [cx, cy, cr] of [[-0.018, -0.004, 0.016], [0, 0.008, 0.021], [0.019, -0.004, 0.015]]) {
      const puff = new THREE.Mesh(track(new THREE.SphereGeometry(cr, 12, 10)), jadeMat);
      puff.scale.set(1.12, 0.86, 0.42);
      puff.position.set(cx, cy, 0);
      hairpin.add(puff);
    }
    hairpinRef = hairpin;

    // Canonical left side hair bun + dark navy ribbon bow (matching aria-2d.png)
    const bunGroup = new THREE.Group();
    bunGroup.name = 'aria-side-bun';
    bunGroup.position.set(0.138 * leftX, 0.112, -0.048 * fwdZ);
    headAcc.add(bunGroup);
    const bunMain = new THREE.Mesh(track(new THREE.SphereGeometry(0.068, 16, 14)), bunHairMat);
    bunMain.scale.set(0.92, 0.94, 0.96);
    bunMain.castShadow = true;
    bunGroup.add(bunMain);
    const bunSwirl = new THREE.Mesh(track(new THREE.TorusGeometry(0.052, 0.016, 8, 18)), bunHairMat);
    bunSwirl.rotation.y = Math.PI * 0.45;
    bunGroup.add(bunSwirl);

    const bowGroup = new THREE.Group();
    bowGroup.position.set(0.022 * leftX, -0.048, 0.02 * fwdZ);
    bowGroup.rotation.y = isVrm0 ? Math.PI - 0.65 : 0.65;
    bunGroup.add(bowGroup);
    for (const s of [-1, 1]) {
      const loop = new THREE.Mesh(track(new THREE.SphereGeometry(0.028, 10, 8)), bowNavyMat);
      loop.scale.set(1.25, 0.62, 0.36);
      loop.position.set(s * 0.028, 0.004, 0);
      loop.rotation.z = s * 0.3;
      bowGroup.add(loop);

      const tail = new THREE.Mesh(track(new THREE.BoxGeometry(0.02, 0.105, 0.008)), bowNavyMat);
      tail.position.set(s * 0.018, -0.055, -0.004);
      tail.rotation.z = s * 0.24;
      bowGroup.add(tail);
    }
    bunRef = bunGroup;
  }

  // ── Hips accessory: graceful S-curved turquoise-jade dragon tail behind back ──
  // Always sweeps strictly BEHIND (-fwdZ), gracefully out to Aria's LEFT (+leftX), and UP
  // so it peeks elegantly beside her left waist/hip just like aria-2d.png!
  const hipsNode = vrm?.humanoid?.getNormalizedBoneNode?.('hips');
  const tailRoot = new THREE.Group();
  tailRoot.name = 'aria-dragon-tail';
  let tailTipRef = null;
  if (hipsNode) {
    tailRoot.position.set(0, -0.03, -0.095 * fwdZ);
    hipsNode.add(tailRoot);

    const backZ = -fwdZ; // strictly BEHIND Aria's back
    const tailPts = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.08 * leftX, -0.11, 0.16 * backZ),
      new THREE.Vector3(0.24 * leftX, -0.16, 0.27 * backZ),
      new THREE.Vector3(0.39 * leftX, -0.05, 0.24 * backZ),
      new THREE.Vector3(0.45 * leftX, 0.16, 0.19 * backZ),
      new THREE.Vector3(0.39 * leftX, 0.34, 0.15 * backZ),
      new THREE.Vector3(0.48 * leftX, 0.45, 0.12 * backZ),
    ];
    const tailCurve = new THREE.CatmullRomCurve3(tailPts);
    const tailMesh = new THREE.Mesh(
      track(
        makeSculptedTube(tailCurve, 0.056, 0.0075, 48, 16, 0x22998e, 0x7af5e4, {
          power: 0.92,
          scaleX: 0.94,
          scaleY: 1.08,
          tipCap: true,
        })
      ),
      tailMat
    );
    tailMesh.castShadow = true;
    tailRoot.add(tailMesh);

    // Continuous translucent scalloped dorsal fin ribbon (matching aria-2d.png!)
    const finRibbon = new THREE.Mesh(
      track(makeScallopedFinRibbon(tailCurve, 0.056, 0.0075, 56, 10)),
      crestMat
    );
    tailRoot.add(finRibbon);

    // Sleek pointed aqua fin-spade at tail tip
    const tipPos = tailPts[tailPts.length - 1];
    const tipPrev = tailPts[tailPts.length - 2];
    const tipDir = new THREE.Vector3().subVectors(tipPos, tipPrev).normalize();
    const tipSpade = new THREE.Mesh(track(new THREE.ConeGeometry(0.02, 0.088, 6)), crestMat);
    tipSpade.position.copy(tipPos).addScaledVector(tipDir, 0.025);
    tipSpade.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tipDir);
    tipSpade.scale.set(0.55, 1.0, 1.25);
    tailRoot.add(tipSpade);

    tailTipRef = new THREE.Object3D();
    tailTipRef.position.copy(tipPos);
    tailRoot.add(tailTipRef);
  }

  // ── Hovering Jade Spirit Orb (여의주) on Aria's front-right side (world -X, viewer's left) ──
  const orbGroup = new THREE.Group();
  orbGroup.name = 'aria-spirit-orb';
  const orbBaseY = avatarHeight * 0.65;
  orbGroup.position.set(-0.44, orbBaseY, 0.28);
  group.add(orbGroup);

  orbGroup.add(new THREE.Mesh(track(new THREE.SphereGeometry(0.055, 18, 16)), orbCoreMat));
  orbGroup.add(new THREE.Mesh(track(new THREE.SphereGeometry(0.082, 18, 16)), orbShellMat));
  const orbRing1 = new THREE.Mesh(track(new THREE.TorusGeometry(0.125, 0.0055, 8, 36)), orbRingMat);
  orbRing1.rotation.set(Math.PI * 0.36, 0.38, 0);
  orbGroup.add(orbRing1);
  const orbRing2 = new THREE.Mesh(track(new THREE.TorusGeometry(0.155, 0.0035, 6, 36)), orbRingMat);
  orbRing2.rotation.set(Math.PI * 0.62, -0.45, 0.25);
  orbGroup.add(orbRing2);

  // Two delicate floating 4-point sparkle stars around the orb (matching aria-2d.png)
  const stars = [];
  for (const [sx, sy, sz, sr] of [[-0.14, 0.09, 0.03, 0.022], [0.12, -0.09, 0.05, 0.016]]) {
    const sGeo = track(new THREE.OctahedronGeometry(sr, 0));
    const star = new THREE.Mesh(sGeo, sparkleMat);
    star.position.set(sx, sy, sz);
    star.scale.set(0.65, 1.45, 0.65);
    orbGroup.add(star);
    stars.push(star);
  }

  // Soft jade point light radiating from the Spirit Orb onto Aria's face, hair & outfit
  const orbLight = new THREE.PointLight(0x62f5e0, 0.48, 2.6, 1.8);
  orbGroup.add(orbLight);

  // Track GLB emissive materials so setTheme(isNight) also updates Blender-crafted kit parts
  const kitEmissiveMats = [];
  let lastIsNight = false;
  const registerKitEmissive = (rootObj) => {
    if (!rootObj) return;
    rootObj.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && m.emissive && m.emissive.getHex() > 0 && typeof m.emissiveIntensity === 'number') {
          const base = Math.max(0.28, m.emissiveIntensity);
          kitEmissiveMats.push({ mat: m, dayI: base, nightI: Math.min(2.2, base * 1.75) });
          m.emissiveIntensity = lastIsNight ? Math.min(2.2, base * 1.75) : base;
        }
      }
    });
  };

  // Upgrade sculpted dragon accessories asynchronously from Blender-crafted /models/aria_dragon_kit.glb
  // (keeps procedural meshes as instant zero-latency fallback).
  const kitLoader = new GLTFLoader();
  kitLoader
    .loadAsync('/models/aria_dragon_kit.glb')
    .then((kitGltf) => {
      if (!headAcc.parent && !tailRoot.parent && !orbGroup.parent) return;
      const sceneRoot = kitGltf?.scene;
      if (!sceneRoot) return;
      const pick = (name) => sceneRoot.getObjectByName(name)?.clone(true) || null;
      const kitHornL = pick('HornL');
      const kitHornR = pick('HornR');
      const kitHairpin = pick('Hairpin');
      const kitTail = pick('Tail');
      const kitOrb = pick('SpiritOrb');
      if (headNode && kitHornL && kitHornR) {
        const oldHornA = headAcc.getObjectByName('aria-horn-a');
        const oldHornB = headAcc.getObjectByName('aria-horn-b');
        if (oldHornA && oldHornB) {
          kitHornL.position.copy(oldHornA.position);
          kitHornL.rotation.copy(oldHornA.rotation);
          kitHornR.position.copy(oldHornB.position);
          kitHornR.rotation.copy(oldHornB.rotation);
          headAcc.remove(oldHornA, oldHornB);
          headAcc.add(kitHornL, kitHornR);
          registerKitEmissive(kitHornL);
          registerKitEmissive(kitHornR);
        }
      }
      if (headNode && kitHairpin && hairpinRef) {
        kitHairpin.position.set(0.118 * leftX, 0.118, -0.025 * fwdZ);
        kitHairpin.rotation.set(0.12 * fwdZ, isVrm0 ? Math.PI * 0.35 : -Math.PI * 0.65, -0.22 * leftX);
        headAcc.remove(hairpinRef);
        headAcc.add(kitHairpin);
        hairpinRef = kitHairpin;
        registerKitEmissive(kitHairpin);
      }
      if (hipsNode && kitTail) {
        for (const ch of [...tailRoot.children]) tailRoot.remove(ch);
        // Flip Z relative to VRM normalized bone forward so the dragon tail sweeps strictly BEHIND Aria's back
        kitTail.scale.set(leftX, 1, fwdZ);
        tailRoot.add(kitTail);
        registerKitEmissive(kitTail);
      }
      if (kitOrb) {
        for (const ch of [...orbGroup.children]) {
          if (!stars.includes(ch) && ch !== orbLight) orbGroup.remove(ch);
        }
        orbGroup.add(kitOrb);
        registerKitEmissive(kitOrb);
      }
    })
    .catch(() => {
      // Keep procedural dragon accessories silently on offline/test failure
    });

  return {
    refs: { hornTipRef, hairpinRef, bunRef, tailRoot, tailTipRef, orbGroup },
    setTheme(isNight) {
      lastIsNight = Boolean(isNight);
      hornMat.emissiveIntensity = isNight ? 0.92 : 0.52;
      jadeMat.emissiveIntensity = isNight ? 0.65 : 0.34;
      tailMat.emissiveIntensity = isNight ? 0.5 : 0.26;
      orbCoreMat.emissiveIntensity = isNight ? 2.1 : 1.45;
      orbLight.intensity = isNight ? 1.15 : 0.48;
      for (const entry of kitEmissiveMats) {
        entry.mat.emissiveIntensity = isNight ? entry.nightI : entry.dayI;
      }
    },
    update(dt, elapsed, { isWalking, activeEmote, reducedMotion, orbFocus = 0 }) {
      const motion = reducedMotion ? 0 : 1;
      const swayRate = activeEmote === 'celebrate' ? 4.2 : isWalking ? 3.8 : 1.55;
      const swayAmp = activeEmote === 'celebrate' ? 0.14 : isWalking ? 0.1 : 0.068;
      tailRoot.rotation.y = motion ? Math.sin(elapsed * swayRate) * swayAmp : 0;
      tailRoot.rotation.z = motion ? Math.cos(elapsed * swayRate * 0.65) * 0.038 : 0;

      const excited = activeEmote === 'focus' || activeEmote === 'celebrate' || activeEmote === 'sparkle';
      const scaleY = avatarHeight / 1.62;
      const restX = -0.44 + (motion ? Math.sin(elapsed * 0.9) * 0.045 : 0);
      const restY = orbBaseY + (motion ? Math.sin(elapsed * (excited ? 3.2 : 1.5)) * (excited ? 0.075 : 0.042) : 0);
      const restZ = 0.28 + (motion ? Math.cos(elapsed * 0.7) * 0.035 : 0);
      // When Aria performs `orb_cradle`, glide the orb right above her raised right palm (-0.32, 1.38, 0.30)
      const palmX = -0.32 + (motion ? Math.sin(elapsed * 1.4) * 0.015 : 0);
      const palmY = 1.38 * scaleY + (motion ? Math.sin(elapsed * 2.2) * 0.018 : 0);
      const palmZ = 0.30;
      const targetX = THREE.MathUtils.lerp(restX, palmX, orbFocus);
      const targetY = THREE.MathUtils.lerp(restY, palmY, orbFocus);
      const targetZ = THREE.MathUtils.lerp(restZ, palmZ, orbFocus);
      const orbAlpha = smoothFactor(4.5, dt);
      orbGroup.position.set(
        THREE.MathUtils.lerp(orbGroup.position.x, targetX, orbAlpha),
        THREE.MathUtils.lerp(orbGroup.position.y, targetY, orbAlpha),
        THREE.MathUtils.lerp(orbGroup.position.z, targetZ, orbAlpha)
      );
      if (motion) {
        orbRing1.rotation.z += dt * (excited ? 2.1 : 0.85 + orbFocus * 0.9);
        orbRing2.rotation.y -= dt * (excited ? 1.8 : 0.62 + orbFocus * 0.7);
        stars[0].rotation.y += dt * (1.4 + orbFocus * 1.1);
        stars[1].rotation.y -= dt * (1.8 + orbFocus * 1.0);
      }
    },
    dispose() {
      headAcc.parent?.remove(headAcc);
      tailRoot.parent?.remove(tailRoot);
      orbGroup.parent?.remove(orbGroup);
      for (const d of disposables) d.dispose?.();
    },
  };
}

export async function loadExternalAvatar(url, { format = 'vrm', renderer, theme = 'light', showDragonAccessories = true, archetypeId = null } = {}) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  // Optional compressed glTF decoders (never fail if unavailable)
  try {
    const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
    loader.setMeshoptDecoder(MeshoptDecoder);
  } catch {}
  try {
    const { DRACOLoader, DRACO_GLTF_CONFIG } = await import('three/addons/loaders/DRACOLoader.js');
    if (DRACO_GLTF_CONFIG) {
      loader.setDRACOLoader(new DRACOLoader().setDecoderPath(DRACO_GLTF_CONFIG));
    }
  } catch {}

  const gltf = await loader.loadAsync(url);
  const vrm = gltf.userData?.vrm || null;
  const group = new THREE.Group();
  group.name = vrm ? (archetypeId ? `agent-avatar-vrm-${archetypeId}` : 'aria-avatar-vrm') : 'aria-avatar-glb';

  const modelRoot = vrm ? vrm.scene : gltf.scene;
  if (vrm) {
    try {
      VRMUtils.removeUnnecessaryVertices?.(vrm.scene);
      VRMUtils.combineSkeletons?.(vrm.scene);
      VRMUtils.rotateVRM0?.(vrm);
    } catch {}
  }

  modelRoot.traverse((obj) => {
    if (obj.isMesh) {
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
      const matNames = matList.map((m) => m?.name || '').join(' ');
      const isFaceOrEye = /face|skin|eye|brow|lash/i.test(`${obj.name} ${matNames}`);
      obj.castShadow = true;
      obj.receiveShadow = !isFaceOrEye;
      if (obj.isSkinnedMesh) obj.frustumCulled = false;
    }
  });

  group.add(modelRoot);
  groundAndScale(modelRoot);

  // Differentiate companion VRM proportions by LLM archetype (re-grounded cleanly at y=0)
  const agentProp = !showDragonAccessories && archetypeId ? getAgentVrmProportion(archetypeId) : null;
  if (agentProp) {
    modelRoot.scale.set(
      modelRoot.scale.x * agentProp.widthScale,
      modelRoot.scale.y * agentProp.heightScale,
      modelRoot.scale.z * agentProp.widthScale
    );
    const scaledBox = new THREE.Box3().setFromObject(modelRoot);
    if (Number.isFinite(scaledBox.min.y)) {
      modelRoot.position.y -= scaledBox.min.y;
    }
  }

  // Measure final height for head/nameplate fallback
  const finalBox = new THREE.Box3().setFromObject(modelRoot);
  const avatarHeight = Math.max(1.2, finalBox.max.y - finalBox.min.y || TARGET_HEIGHT);

  // Explicit VRM 0.x vs VRM 1.0 local bone basis:
  // After VRMUtils.rotateVRM0(vrm), vrm.scene rotates 180 deg around Y, while normalized bones
  // on VRM 0.x remain in VRM 0.x local space (-Z forward, -X left arm -> +Z rotates down).
  const isVrm0 = vrm?.meta?.metaVersion === '0';
  const basis = {
    isVrm0,
    armSign: isVrm0 ? 1 : -1,
    fwdZ: isVrm0 ? -1 : 1,
    leftX: isVrm0 ? -1 : 1,
  };
  const hipsNodeForBase = vrm?.humanoid?.getNormalizedBoneNode?.('hips');
  const baseHipsPos = hipsNodeForBase ? hipsNodeForBase.position.clone() : null;

  // Canonical Aria Azure Dragon bone-mounted accessories (horns, hairpin, side bun, S-curve tail, orb)
  const dragonAcc = vrm && showDragonAccessories
    ? attachAriaDragonAccessories(vrm, group, avatarHeight, basis)
    : null;

  // LLM-gijinka bone-mounted 3D signature kit & personality profile for companion agent VRMs
  const agentKit = vrm && !showDragonAccessories && archetypeId
    ? attachAgentArchetypeKit(vrm, group, avatarHeight, basis, archetypeId, theme)
    : null;
  const agentPersonality = !showDragonAccessories && archetypeId ? getAgentPersonality(archetypeId) : null;

  // Optional LookAt target for VRM eyes & head
  const lookTargetObj = new THREE.Object3D();
  lookTargetObj.position.set(0, avatarHeight * 0.9, 2.5);
  if (vrm?.lookAt) {
    vrm.lookAt.target = lookTargetObj;
  }

  // Standard GLB AnimationMixer (when embedded clips exist)
  let mixer = null;
  let activeClipAction = null;
  if (!vrm && Array.isArray(gltf.animations) && gltf.animations.length > 0) {
    mixer = new THREE.AnimationMixer(modelRoot);
    const preferred =
      gltf.animations.find((c) => /idle|stand|breath/i.test(c.name)) ||
      gltf.animations[0];
    activeClipAction = mixer.clipAction(preferred);
    activeClipAction.play();
  }

  // Runtime state
  let facingYaw = 0;
  let lastEmoteAt = null;
  let lastSpeechAt = null;
  let activeEmote = null;
  let emoteTimer = 0;
  let speechTimer = 0;
  let blinkCooldown = 3.0;
  let blinkProgress = -1;
  let walkCycle = 0;
  const faceSmoother = createFaceTrackingSmoother(14);
  const headWorldTmp = new THREE.Vector3();
  const motionPlayer = createMotionPlayer({ crossfadeSec: 0.45 });
  if (vrm) {
    fetchMotionLibrary('/motions')
      .then(({ clips }) => {
        if (clips.length > 0) motionPlayer.loadClips(clips);
      })
      .catch(() => {});
  }

  // Sanctuary ink-wash MToon shadow tone & parametric rim-light adaptation on night/light toggle
  const inkShadeDay = new THREE.Color(0x6e8588);
  const inkShadeNight = new THREE.Color(0x284752);
  const rimAccentHex = agentProp?.rimColor ?? 0x62e8d4;
  const rimDayColor = new THREE.Color(rimAccentHex).lerp(new THREE.Color(0xffffff), 0.35);
  const rimNightColor = new THREE.Color(rimAccentHex);

  function setTheme(nextTheme) {
    const isNight = nextTheme === 'night';
    dragonAcc?.setTheme(isNight);
    agentKit?.setTheme(isNight);
    if (!vrm) return;
    vrm.scene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m.isMToonMaterial) {
          if (!m.userData) m.userData = {};
          const matName = `${obj.name || ''} ${m.name || ''}`;
          const isFaceOrEye = /face|skin|eye|brow|lash/i.test(matName);
          if (m.shadeColorFactor?.isColor) {
            if (!m.userData.__yyBaseShade) {
              m.userData.__yyBaseShade = m.shadeColorFactor.clone();
            }
            m.shadeColorFactor
              .copy(m.userData.__yyBaseShade)
              .lerp(isNight ? inkShadeNight : inkShadeDay, isNight ? (isFaceOrEye ? 0.18 : 0.34) : (isFaceOrEye ? 0.06 : 0.14));
          }
          // Subtle anime rim-light (stronger on hair/outfit, gentle on face)
          if (m.parametricRimColorFactor?.isColor) {
            if (!m.userData.__yyBaseRim) {
              m.userData.__yyBaseRim = m.parametricRimColorFactor.clone();
            }
            const rimStrength = isFaceOrEye ? (isNight ? 0.22 : 0.12) : (isNight ? 0.52 : 0.28);
            m.parametricRimColorFactor
              .copy(m.userData.__yyBaseRim)
              .lerp(isNight ? rimNightColor : rimDayColor, rimStrength);
          }
          if (typeof m.parametricRimFresnelPowerFactor === 'number') {
            m.parametricRimFresnelPowerFactor = isFaceOrEye ? 5.6 : 3.8;
          }
          if (typeof m.parametricRimLiftFactor === 'number') {
            m.parametricRimLiftFactor = isFaceOrEye ? 0.06 : (isNight ? 0.22 : 0.12);
          }
          m.needsUpdate = true;
        }
        if (m.emissiveIntensity !== undefined && isNight && m.emissive?.getHex?.() > 0) {
          m.emissiveIntensity = Math.max(0.25, m.emissiveIntensity);
        }
      }
    });
  }
  setTheme(theme);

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
    const breath = motion ? Math.sin(elapsed * 2.0) : 0;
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

  function getHeadWorldPosition(target = headWorldTmp) {
    const headNode = vrm?.humanoid?.getNormalizedBoneNode?.('head');
    if (headNode) {
      headNode.getWorldPosition(target);
      return target;
    }
    return target.set(group.position.x, group.position.y + avatarHeight * 0.88, group.position.z);
  }

  function getStats() {
    let meshes = 0;
    let triangles = 0;
    modelRoot.traverse((o) => {
      if (o.isMesh && o.geometry) {
        meshes++;
        const idx = o.geometry.index;
        const pos = o.geometry.attributes?.position;
        if (idx) triangles += idx.count / 3;
        else if (pos) triangles += pos.count / 3;
      }
    });
    const meta = vrm?.meta || null;
    return {
      kind: vrm ? 'vrm' : 'glb',
      format,
      meshes,
      triangles: Math.round(triangles),
      height: Number(avatarHeight.toFixed(2)),
      hasSpringBones: Boolean(vrm?.springBoneManager),
      hasExpressions: Boolean(vrm?.expressionManager),
      motionClipCount: motionPlayer.listClips().length,
      activeMotionClip: motionPlayer.getState().activeClipId,
      vrmMeta: meta
        ? {
            specVersion: meta.metaVersion === '0' ? '0.x' : '1.0',
            title: meta.name || meta.title || null,
            license: meta.licenseUrl || meta.licenseName || null,
          }
        : null,
    };
  }

  let externalSpeechLevel = 0;
  let externalVisemes = null;
  let lookAtOffset = null;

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

  function playMotionClip(clipId, opts = {}) {
    if (!vrm) return false;
    return motionPlayer.play(clipId, opts);
  }

  function getMotionState() {
    return motionPlayer.getState();
  }

  function dispose() {
    dragonAcc?.dispose();
    agentKit?.dispose();
    if (mixer) mixer.stopAllAction();
    if (vrm) {
      try {
        VRMUtils.deepDispose?.(vrm.scene);
        return;
      } catch {}
    }
    group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }

  return {
    group,
    kind: vrm ? 'vrm' : 'glb',
    getHeadWorldPosition,
    setTheme,
    update,
    dispose,
    getStats,
    playMotionClip,
    getMotionState,
    setSpeechLevel,
    setVisemeWeights,
    setLookAtOffset,
    _debugRefs: dragonAcc?.refs || null,
    _basis: basis,
  };
}
