// apps/yongyeon/src/renderers/web-play/aria-avatar.js
// Adorable chibi-anime / Nendoroid-proportioned cel-shaded 3D Aria (청룡 / Azure Dragon Guardian).
// Built-in zero-download avatar modeled after harness/brain/assets/dolls/aria-2d.png:
// - Cute ~3.8-head chibi-anime proportions (~1.48m), plump cheeks, soft round silhouette
// - Dynamic 512x512 sparkling anime face CanvasTexture (bigger sapphire->aqua eyes, star catchlights,
//   rosy blush, gentle smiling mouth, blinking, look-at, lip-sync, 7 DOLL expressions)
// - Fluffy 7-strand bangs, bouncy ahoge, layered silver->mint ombre bob, side bun + navy bow, jade cloud hairpin
// - Fluted clearcoat translucent crystal-jade coral horns with inner glow core & antique-gold collars
// - Scaled S-curve turquoise-jade dragon tail (512x512 diamond scale + belly plate texture + scalloped fin ribbon)
// - White collared shirt, turquoise bow + pearl brooch, navy cropped blazer with gold trim,
//   flared pleated skirt with white lace trim, white knee socks, dainty navy ankle boots
// - Hovering glowing jade spirit orb (여의주) coupled with living chibi idle (`orb_cradle`) & emotes

import * as THREE from 'three';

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

function createToonGradientMap() {
  const data = new Uint8Array([
    144, 148, 162, 255, // soft cool shadow band
    214, 216, 224, 255, // gentle midtone band
    255, 255, 255, 255, // bright lit band
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function addAnimeOutline(mesh, thickness = 1.028, mat) {
  const outline = new THREE.Mesh(mesh.geometry, mat);
  outline.scale.setScalar(thickness);
  outline.castShadow = false;
  outline.receiveShadow = false;
  mesh.add(outline);
  return outline;
}

function createDragonScaleTexture() {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const bg = ctx.createLinearGradient(0, 0, size, 0);
  bg.addColorStop(0.0, '#1f9188');
  bg.addColorStop(0.24, '#38c8b8');
  bg.addColorStop(0.5, '#68ece0');
  bg.addColorStop(0.76, '#38c8b8');
  bg.addColorStop(1.0, '#1f9188');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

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

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 2.4);
  tex.needsUpdate = true;
  return tex;
}

// Tapered curved hair tube with smooth vertex-color ombre from rootHex -> tipHex
function makeOmbreTube(curve, radStart, radEnd, tubularSegs, radialSegs, rootHex, tipHex, flatScaleZ = 1) {
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const cRoot = new THREE.Color(rootHex);
  const cTip = new THREE.Color(tipHex);
  const cMid = new THREE.Color();

  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, p);
    const r = THREE.MathUtils.lerp(radStart, radEnd, Math.pow(t, 0.85));
    const gradT = THREE.MathUtils.smoothstep(t, 0.48, 0.94);
    cMid.copy(cRoot).lerp(cTip, gradT);

    const N = frames.normals[i];
    const B = frames.binormals[i];
    for (let j = 0; j <= radialSegs; j++) {
      const v = (j / radialSegs) * Math.PI * 2;
      const sin = Math.sin(v);
      const cos = -Math.cos(v);
      n.x = cos * N.x + sin * B.x * flatScaleZ;
      n.y = cos * N.y + sin * B.y;
      n.z = cos * N.z + sin * B.z * flatScaleZ;
      n.normalize();
      positions.push(
        p.x + r * (cos * N.x + sin * B.x * flatScaleZ),
        p.y + r * (cos * N.y + sin * B.y),
        p.z + r * (cos * N.z + sin * B.z * flatScaleZ)
      );
      normals.push(n.x, n.y, n.z);
      colors.push(cMid.r, cMid.g, cMid.b);
    }
  }

  const row = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * row + j;
      const b = (i + 1) * row + j;
      const c = (i + 1) * row + (j + 1);
      const d = i * row + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

function makeSculptedTube(curve, rStart, rEnd, tubularSegs, radialSegs, colStartHex, colEndHex, opts = {}) {
  const { power = 0.9, scaleX = 1.0, scaleY = 1.0, fluteAmp = 0.0, fluteFreq = 5, tipCap = true } = opts;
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
    const baseR = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, power));
    const tipRound = tipCap && t > 0.9 ? Math.cos(((t - 0.9) / 0.1) * Math.PI * 0.48) : 1.0;
    const c = c0.clone().lerp(c1, t);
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
      colors[idx * 3] = c.r;
      colors[idx * 3 + 1] = c.g;
      colors[idx * 3 + 2] = c.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeScallopedFinRibbon(curve, rStart, rEnd, steps = 48, peakCount = 9) {
  const positions = [];
  const colors = [];
  const indices = [];
  const rootColor = new THREE.Color(0x2fd0be);
  const edgeColor = new THREE.Color(0xc2fff8);
  const p = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const ridgeDir = new THREE.Vector3();
  const tip = new THREE.Vector3();

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    curve.getPointAt(t, p);
    curve.getTangentAt(t, tangent).normalize();
    ridgeDir.copy(up).addScaledVector(tangent, -0.32).normalize();
    const bodyR = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.85));
    const wave = Math.pow(Math.abs(Math.sin(t * Math.PI * peakCount)), 0.72);
    const envelope = Math.sin(Math.min(1, t * 1.05) * Math.PI);
    const finHeight = (0.011 + 0.036 * wave) * (0.28 + 0.9 * envelope);

    const bx = p.x + ridgeDir.x * bodyR * 0.7;
    const by = p.y + ridgeDir.y * bodyR * 0.7;
    const bz = p.z + ridgeDir.z * bodyR * 0.7;
    tip.copy(p).addScaledVector(ridgeDir, bodyR * 0.7 + finHeight);

    positions.push(bx, by, bz, tip.x, tip.y, tip.z);
    colors.push(rootColor.r, rootColor.g, rootColor.b, edgeColor.r, edgeColor.g, edgeColor.b);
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

// Cute plump chibi-anime head with UV seam at -Z and front face squarely on +Z (u = 0.5)
function createAnimeHeadGeometry(radius = 0.215) {
  const geo = new THREE.SphereGeometry(radius, 36, 28);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    if (y < 0) {
      const t = Math.min(1, -y / radius);
      // Fuller adorable cheeks with gentle rounded taper to a cute soft chin
      const cheek = Math.sin(t * Math.PI) * 0.045;
      const taper = 1 - Math.pow(t, 1.95) * 0.2 + cheek;
      x *= taper;
      z *= 1 - Math.pow(t, 1.85) * 0.09 + cheek * 0.5;
      if (t > 0.72) y -= (t - 0.72) * 0.022;
    } else {
      x *= 1.07;
      y *= 0.96;
      z *= 0.98;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function drawAnimeFace(ctx, { expression = 'idle', blink = 0, lookX = 0, lookY = 0, mouthOpen = 0 }) {
  if (!ctx) return;
  const W = 512;
  const H = 512;
  ctx.clearRect(0, 0, W, H);

  // Soft warm porcelain skin
  ctx.fillStyle = '#fff0e8';
  ctx.fillRect(0, 0, W, H);

  const faceShade = ctx.createLinearGradient(0, 175, 0, 425);
  faceShade.addColorStop(0, 'rgba(255, 250, 246, 0)');
  faceShade.addColorStop(1, 'rgba(244, 200, 192, 0.36)');
  ctx.fillStyle = faceShade;
  ctx.fillRect(0, 0, W, H);

  // Cute rosy peach blush ovals + delicate anime blush lines
  for (const bx of [200, 312]) {
    const g = ctx.createRadialGradient(bx, 314, 2, bx, 314, 38);
    g.addColorStop(0, expression === 'sweating' || expression === 'success' ? 'rgba(255, 148, 152, 0.62)' : 'rgba(255, 168, 170, 0.44)');
    g.addColorStop(1, 'rgba(255, 168, 170, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(bx, 314, 34, 18, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(235, 126, 134, 0.42)';
    ctx.lineWidth = 1.9;
    for (let s = -10; s <= 10; s += 10) {
      ctx.beginPath();
      ctx.moveTo(bx + s - 2, 319);
      ctx.lineTo(bx + s + 3, 309);
      ctx.stroke();
    }
  }

  // Bigger sparkling chibi-anime eyes centered on +Z face hemisphere
  const eyeY = 272;
  const eyeXs = [214, 298];
  const isClosedHappy = expression === 'success' && blink < 0.2;
  const isSleepy = expression === 'resting';
  const effectiveBlink = isSleepy ? 0.92 : blink;

  for (let side = 0; side < 2; side++) {
    const ex = eyeXs[side];
    const dir = side === 0 ? -1 : 1;

    if (isClosedHappy) {
      ctx.strokeStyle = '#252130';
      ctx.lineWidth = 6.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(ex, eyeY + 10, 26, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
      continue;
    }

    if (effectiveBlink > 0.78) {
      ctx.strokeStyle = '#282236';
      ctx.lineWidth = 5.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 25, eyeY + 3);
      ctx.quadraticCurveTo(ex, eyeY + 15, ex + 25, eyeY + 3);
      ctx.stroke();
      continue;
    }

    const openScale = Math.max(0.18, 1 - effectiveBlink);
    const rx = 26;
    const ry = 30 * openScale;

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(ex, eyeY, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(ex - 32, eyeY - 36, 64, 72);

    ctx.fillStyle = 'rgba(176, 198, 224, 0.42)';
    ctx.fillRect(ex - 32, eyeY - 36, 64, 18);

    // Rich sapphire -> azure -> cyan -> aqua jewel gradient iris
    const ix = ex + lookX * 5.8;
    const iy = eyeY + 2 + lookY * 4.2;
    const irisGrad = ctx.createLinearGradient(ix, iy - 27, ix, iy + 27);
    irisGrad.addColorStop(0, '#0d255c');
    irisGrad.addColorStop(0.42, '#1d69c2');
    irisGrad.addColorStop(0.78, '#3bd4ee');
    irisGrad.addColorStop(1, '#a6fff6');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.ellipse(ix, iy, 19.5, 24.5 * openScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Glowing aqua lower crescent
    ctx.fillStyle = 'rgba(176, 255, 248, 0.78)';
    ctx.beginPath();
    ctx.ellipse(ix, iy + 11 * openScale, 13, 7 * openScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Deep sapphire pupil
    ctx.fillStyle = '#0c1936';
    ctx.beginPath();
    ctx.ellipse(ix, iy + 1, 7.6, 10.2 * openScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Lush sparkling anime catchlights (main oval + lower orb + micro star glint)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(ix - 7, iy - 9.5 * openScale, 6.8, 5.6 * openScale, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ix + 7.5, iy + 6.5 * openScale, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ix + 8, iy - 9 * openScale, 2.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Thick adorable curved upper eyelash with soft outer wing
    ctx.strokeStyle = '#1f1b2e';
    ctx.lineWidth = 6.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - rx - dir * 1.5, eyeY - 2 * openScale);
    ctx.quadraticCurveTo(ex, eyeY - ry - 6, ex + rx + dir * 5.2, eyeY - 5 * openScale);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(42, 34, 58, 0.48)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(ex - 13, eyeY + ry + 0.5);
    ctx.quadraticCurveTo(ex, eyeY + ry + 3.5, ex + 13, eyeY + ry + 0.5);
    ctx.stroke();
  }

  // Soft expressive eyebrows
  ctx.strokeStyle = '#627082';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  const browTilt =
    expression === 'working' ? 5 :
    expression === 'sweating' ? -6 :
    expression === 'awaiting' ? -3 :
    0;
  const browDrop = expression === 'working' ? 4 : expression === 'resting' ? 6 : 0;
  for (let side = 0; side < 2; side++) {
    const ex = eyeXs[side];
    const sgn = side === 0 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(ex - 18 * sgn, eyeY - 44 + browDrop - browTilt * 0.5);
    ctx.quadraticCurveTo(ex, eyeY - 50 + browDrop, ex + 16 * sgn, eyeY - 42 + browDrop + browTilt);
    ctx.stroke();
  }

  // Tiny cute dot nose
  ctx.fillStyle = 'rgba(218, 160, 148, 0.72)';
  ctx.beginPath();
  ctx.arc(256, 304, 2.3, 0, Math.PI * 2);
  ctx.fill();

  // Dynamic sweet mouth + lip-sync
  const mouthY = 334;
  ctx.lineCap = 'round';
  if (mouthOpen > 0.22) {
    ctx.fillStyle = '#e07a84';
    ctx.strokeStyle = '#8a3d46';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(256, mouthY, 10.5 + mouthOpen * 4.5, 4.5 + mouthOpen * 9.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8aab2';
    ctx.beginPath();
    ctx.ellipse(256, mouthY + 3.5, 7, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === 'sweating') {
    ctx.strokeStyle = '#995358';
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(242, mouthY + 2);
    ctx.quadraticCurveTo(249, mouthY - 3, 256, mouthY + 2);
    ctx.quadraticCurveTo(263, mouthY + 7, 270, mouthY + 2);
    ctx.stroke();
  } else if (expression === 'awaiting' || expression === 'observing') {
    ctx.strokeStyle = '#a25c64';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(256, mouthY - 2, 8.2, Math.PI * 0.12, Math.PI * 0.88);
    ctx.stroke();
  } else {
    // Sweet gentle anime cat-hint smile
    ctx.strokeStyle = '#9f5862';
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(240, mouthY - 2);
    ctx.quadraticCurveTo(248, mouthY + 8, 256, mouthY + 3);
    ctx.quadraticCurveTo(264, mouthY + 8, 272, mouthY - 2);
    ctx.stroke();
  }

  if (expression === 'sweating') {
    ctx.fillStyle = '#80e5ff';
    ctx.strokeStyle = '#2c86b5';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(328, 224);
    ctx.quadraticCurveTo(342, 246, 328, 254);
    ctx.quadraticCurveTo(314, 246, 328, 224);
    ctx.fill();
    ctx.stroke();
  }
}

function makeFourPointStarGeo(outerR = 0.04, innerR = 0.01) {
  const s = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i / 8) * Math.PI * 2;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

export function createAriaAvatar({ theme = 'light' } = {}) {
  const group = new THREE.Group();
  group.name = 'aria-avatar-3d';

  const disposables = [];
  const track = (obj) => {
    if (obj?.isBufferGeometry || obj?.isMaterial || obj?.isTexture) disposables.push(obj);
    return obj;
  };

  const gradMap = track(createToonGradientMap());
  const outlineMat = track(
    new THREE.MeshBasicMaterial({
      color: theme === 'night' ? 0x0e1922 : 0x1a2530,
      side: THREE.BackSide,
    })
  );

  // Dynamic anime face texture (safe in non-DOM Node checks)
  let faceCanvas = null;
  let faceCtx = null;
  let faceTex = null;
  const faceState = { expression: 'idle', blink: 0, lookX: 0, lookY: 0, mouthOpen: 0 };
  if (typeof document !== 'undefined') {
    faceCanvas = document.createElement('canvas');
    faceCanvas.width = 512;
    faceCanvas.height = 512;
    faceCtx = faceCanvas.getContext('2d');
    drawAnimeFace(faceCtx, faceState);
    faceTex = track(new THREE.CanvasTexture(faceCanvas));
    faceTex.colorSpace = THREE.SRGBColorSpace;
    faceTex.anisotropy = 4;
  }

  // Canonical Aria cel-shaded & crystal materials
  const skinMat = track(new THREE.MeshToonMaterial({ color: 0xfff0e8, gradientMap: gradMap }));
  const faceMat = track(
    new THREE.MeshToonMaterial({
      ...(faceTex ? { map: faceTex } : { color: 0xfff0e8 }),
      gradientMap: gradMap,
    })
  );
  const hairMat = track(new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: gradMap }));
  const hairBaseMat = track(new THREE.MeshToonMaterial({ color: 0xf0f5f8, gradientMap: gradMap }));
  const navyMat = track(new THREE.MeshToonMaterial({ color: 0x1f283f, gradientMap: gradMap }));
  const skirtMat = track(new THREE.MeshToonMaterial({ color: 0x242e48, gradientMap: gradMap }));
  const shirtMat = track(new THREE.MeshToonMaterial({ color: 0xf7f9fc, gradientMap: gradMap }));
  const sockMat = track(new THREE.MeshToonMaterial({ color: 0xf2f5fa, gradientMap: gradMap }));
  const laceMat = track(new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: gradMap }));
  const goldMat = track(new THREE.MeshStandardMaterial({ color: 0xdbb974, roughness: 0.3, metalness: 0.72 }));
  const ribbonJadeMat = track(new THREE.MeshToonMaterial({ color: 0x4fdac8, gradientMap: gradMap }));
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
      emissiveIntensity: theme === 'night' ? 0.85 : 0.48,
    })
  );
  const hornCoreMat = track(new THREE.MeshBasicMaterial({ color: 0xccfff8, transparent: true, opacity: 0.65 }));
  const scaleTex = track(createDragonScaleTexture());
  const tailMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      ...(scaleTex ? { map: scaleTex } : { color: 0x44c8ba }),
      roughness: 0.3,
      metalness: 0.06,
      clearcoat: 0.42,
      clearcoatRoughness: 0.28,
      emissive: new THREE.Color(0x1b8e84),
      emissiveIntensity: theme === 'night' ? 0.48 : 0.24,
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
      emissiveIntensity: 0.48,
      depthWrite: false,
    })
  );
  const orbCoreMat = track(new THREE.MeshBasicMaterial({ color: 0xa6fff4, transparent: true, opacity: 0.95 }));
  const orbShellMat = track(new THREE.MeshBasicMaterial({ color: 0x46e0cc, transparent: true, opacity: 0.34, depthWrite: false }));
  const orbRingMat = track(new THREE.MeshBasicMaterial({ color: 0xbafef4, transparent: true, opacity: 0.75, side: THREE.DoubleSide }));
  const starMat = track(new THREE.MeshBasicMaterial({ color: 0xffe89e, side: THREE.DoubleSide }));
  const bootMat = track(new THREE.MeshToonMaterial({ color: 0x1c2336, gradientMap: gradMap }));
  const cupMat = track(new THREE.MeshToonMaterial({ color: 0x62c5b6, gradientMap: gradMap }));

  // ── Cute Chibi-Anime Hierarchy (~3.8-head proportions, grounded at y=0, total ~1.48m) ──
  const hips = new THREE.Group();
  hips.position.set(0, 0.7, 0);
  group.add(hips);

  const spine = new THREE.Group();
  hips.add(spine);

  const chest = new THREE.Group();
  chest.position.set(0, 0.14, 0);
  spine.add(chest);

  const neck = new THREE.Group();
  neck.position.set(0, 0.19, 0);
  chest.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.215, 0.01);
  neck.add(head);

  // Compact pelvis & fuller bell-flared pleated skirt with scalloped white lace trim
  const pelvisMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.128, 0.11, 16), skirtMat);
  pelvisMesh.scale.set(1.08, 1, 0.85);
  pelvisMesh.position.y = -0.01;
  hips.add(pelvisMesh);

  const skirtGroup = new THREE.Group();
  skirtGroup.position.y = 0.03;
  hips.add(skirtGroup);
  const skirtBase = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.292, 0.3, 24, 1, false), skirtMat);
  skirtBase.position.y = -0.15;
  skirtBase.scale.set(1.06, 1, 0.94);
  skirtBase.castShadow = true;
  skirtBase.receiveShadow = true;
  addAnimeOutline(skirtBase, 1.028, outlineMat);
  skirtGroup.add(skirtBase);

  const pleatGeo = new THREE.BoxGeometry(0.058, 0.29, 0.016);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const pleat = new THREE.Mesh(pleatGeo, skirtMat);
    pleat.position.set(Math.sin(a) * 0.205 * 1.06, -0.152, Math.cos(a) * 0.205 * 0.94);
    pleat.rotation.y = a;
    pleat.rotation.x = -0.44;
    pleat.castShadow = true;
    skirtGroup.add(pleat);
  }
  const laceTrim = new THREE.Mesh(new THREE.TorusGeometry(0.282, 0.018, 8, 28), laceMat);
  laceTrim.rotation.x = Math.PI / 2;
  laceTrim.position.y = -0.295;
  laceTrim.scale.set(1.06, 0.94, 0.72);
  skirtGroup.add(laceTrim);

  // Petite torso: crisp white shirt + navy cropped blazer with antique-gold trim
  const waistShirt = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.1, 0.17, 16), shirtMat);
  waistShirt.scale.set(1.08, 1, 0.78);
  waistShirt.position.y = 0.08;
  waistShirt.castShadow = true;
  spine.add(waistShirt);

  const chestShirt = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.112, 0.19, 16), shirtMat);
  chestShirt.scale.set(1.12, 1, 0.78);
  chestShirt.position.y = 0.09;
  chestShirt.castShadow = true;
  chest.add(chestShirt);

  for (const side of [-1, 1]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.27, 0.18), navyMat);
    panel.position.set(side * 0.095, 0.05, -0.005);
    panel.rotation.z = side * -0.07;
    panel.castShadow = true;
    addAnimeOutline(panel, 1.034, outlineMat);
    chest.add(panel);

    const goldEdge = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.22, 0.016), goldMat);
    goldEdge.position.set(side * 0.044, 0.068, 0.088);
    goldEdge.rotation.z = side * -0.14;
    chest.add(goldEdge);

    const goldHem = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.011, 0.19), goldMat);
    goldHem.position.set(side * 0.095, -0.082, -0.004);
    chest.add(goldHem);
  }
  const blazerBack = new THREE.Mesh(new THREE.BoxGeometry(0.258, 0.27, 0.08), navyMat);
  blazerBack.position.set(0, 0.05, -0.068);
  blazerBack.castShadow = true;
  addAnimeOutline(blazerBack, 1.032, outlineMat);
  chest.add(blazerBack);

  for (const side of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.045, 0.018), shirtMat);
    col.position.set(side * 0.044, 0.18, 0.072);
    col.rotation.set(0.32, side * 0.35, side * -0.42);
    chest.add(col);
  }

  // Fluffy turquoise neck ribbon bow + glowing pearl-jade brooch
  const ribbonGroup = new THREE.Group();
  ribbonGroup.position.set(0, 0.155, 0.104);
  chest.add(ribbonGroup);
  for (const side of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), ribbonJadeMat);
    loop.scale.set(1.38, 0.78, 0.44);
    loop.position.set(side * 0.044, 0, 0);
    loop.rotation.z = side * 0.22;
    ribbonGroup.add(loop);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.11, 0.012), ribbonJadeMat);
    tail.position.set(side * 0.026, -0.062, 0);
    tail.rotation.z = side * 0.26;
    ribbonGroup.add(tail);
  }
  const brooch = new THREE.Mesh(new THREE.SphereGeometry(0.023, 14, 12), hornMat);
  brooch.position.set(0, 0, 0.014);
  ribbonGroup.add(brooch);

  // Short dainty neck
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.085, 12), skinMat);
  neckMesh.position.y = 0.025;
  neck.add(neckMesh);

  // ── Adorable Plump Chibi Head, Fluffy Hair, Ahoge & Crystal Horns ──
  const headMesh = new THREE.Mesh(createAnimeHeadGeometry(0.215), faceMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = false; // prevents shadow-map acne stripes on cute anime face
  addAnimeOutline(headMesh, 1.024, outlineMat);
  head.add(headMesh);

  // Rounded hair crown dome
  const crownGeo = new THREE.SphereGeometry(0.232, 30, 22, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const crown = new THREE.Mesh(crownGeo, hairBaseMat);
  crown.position.set(0, 0.02, -0.014);
  crown.scale.set(1.06, 0.99, 1.05);
  crown.castShadow = true;
  addAnimeOutline(crown, 1.024, outlineMat);
  head.add(crown);

  // Cute bouncy silver-mint ahoge (바보털) on top of crown!
  const ahogePivot = new THREE.Group();
  ahogePivot.position.set(0.01, 0.238, 0.025);
  head.add(ahogePivot);
  const ahogeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.022, 0.068, 0.012),
    new THREE.Vector3(-0.028, 0.115, 0.024),
    new THREE.Vector3(-0.056, 0.092, 0.02),
  ]);
  ahogePivot.add(new THREE.Mesh(makeOmbreTube(ahogeCurve, 0.019, 0.004, 12, 8, 0xf2f7fa, 0x62e0cf, 0.8), hairMat));

  // Fluffy 7-strand wispy front bangs framing big sparkling eyes
  const bangDefs = [
    [-0.145, 0.18, 0.12, -0.148, 0.05, 0.23, -0.126, -0.025, 0.215, 0.044, 0.014],
    [-0.095, 0.2, 0.135, -0.092, 0.06, 0.242, -0.075, -0.01, 0.228, 0.042, 0.013],
    [-0.046, 0.21, 0.142, -0.044, 0.068, 0.248, -0.032, 0.002, 0.232, 0.04, 0.012],
    [0.0, 0.212, 0.144, 0.002, 0.072, 0.25, 0.006, 0.008, 0.234, 0.036, 0.012],
    [0.046, 0.21, 0.142, 0.048, 0.068, 0.248, 0.042, 0.002, 0.232, 0.04, 0.012],
    [0.096, 0.2, 0.135, 0.102, 0.058, 0.242, 0.09, -0.015, 0.226, 0.042, 0.013],
    [0.145, 0.18, 0.12, 0.152, 0.045, 0.228, 0.136, -0.03, 0.212, 0.044, 0.014],
  ];
  for (const b of bangDefs) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(b[0], b[1], b[2]),
      new THREE.Vector3(b[3], b[4], b[5]),
      new THREE.Vector3(b[6], b[7], b[8]),
    ]);
    const strand = new THREE.Mesh(makeOmbreTube(curve, b[9], b[10], 10, 7, 0xf3f7fa, 0xcff2f0, 0.68), hairMat);
    strand.castShadow = true;
    head.add(strand);
  }

  // Fuller cheek-framing side locks (mint-cyan ombre tips)
  const hairLocks = [];
  for (const side of [-1, 1]) {
    const lockPivot = new THREE.Group();
    lockPivot.position.set(side * 0.208, 0.08, 0.082);
    head.add(lockPivot);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.04, 0),
      new THREE.Vector3(side * 0.042, -0.1, 0.04),
      new THREE.Vector3(side * 0.028, -0.23, 0.018),
      new THREE.Vector3(side * 0.072, -0.32, 0.03),
    ]);
    const lockMesh = new THREE.Mesh(makeOmbreTube(curve, 0.068, 0.016, 14, 9, 0xf0f5f8, 0x56dac9, 0.72), hairMat);
    lockMesh.castShadow = true;
    addAnimeOutline(lockMesh, 1.028, outlineMat);
    lockPivot.add(lockMesh);
    hairLocks.push({ pivot: lockPivot, side });
  }

  // Fluffy flared shoulder-length bob back curtain
  const backHairGroup = new THREE.Group();
  backHairGroup.position.set(0, 0.06, -0.055);
  head.add(backHairGroup);
  const backAngles = [-0.95, -0.7, -0.45, -0.2, 0.05, 0.3, 0.55, 0.8, 1.02];
  for (const ang of backAngles) {
    const sx = Math.sin(ang) * 0.185;
    const sz = -Math.cos(ang) * 0.155;
    const flare = 0.12 + Math.abs(Math.sin(ang)) * 0.08;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.86, 0.1, sz * 0.82),
      new THREE.Vector3(sx * 1.15, -0.08, sz * 1.12),
      new THREE.Vector3(sx * 1.28, -0.23, sz * 1.2),
      new THREE.Vector3(sx * (1.34 + flare), -0.33, sz * 1.32),
    ]);
    const curtain = new THREE.Mesh(makeOmbreTube(curve, 0.078, 0.02, 14, 8, 0xeef4f7, 0x5cd8c7, 0.78), hairMat);
    curtain.castShadow = true;
    addAnimeOutline(curtain, 1.026, outlineMat);
    backHairGroup.add(curtain);
  }

  // Fluffy side bun on Aria's left (+X) + dark navy ribbon bow
  const bunGroup = new THREE.Group();
  bunGroup.position.set(0.24, 0.08, -0.1);
  head.add(bunGroup);
  const bunMain = new THREE.Mesh(new THREE.SphereGeometry(0.098, 18, 14), hairBaseMat);
  bunMain.scale.set(0.96, 0.94, 0.98);
  bunMain.castShadow = true;
  addAnimeOutline(bunMain, 1.032, outlineMat);
  bunGroup.add(bunMain);
  const bunSwirl = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.022, 8, 18), hairBaseMat);
  bunSwirl.rotation.y = Math.PI * 0.45;
  bunGroup.add(bunSwirl);

  const bowGroup = new THREE.Group();
  bowGroup.position.set(0.045, -0.068, 0.032);
  bunGroup.add(bowGroup);
  for (const s of [-1, 1]) {
    const bowLoop = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), navyMat);
    bowLoop.scale.set(1.22, 0.68, 0.42);
    bowLoop.position.set(s * 0.04, 0.006, 0);
    bowLoop.rotation.z = s * 0.34;
    bowGroup.add(bowLoop);
  }
  const bowTailPivots = [];
  for (const s of [-1, 1]) {
    const tp = new THREE.Group();
    tp.position.set(s * 0.016, -0.014, 0);
    bowGroup.add(tp);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.145, 0.01), navyMat);
    tail.position.set(s * 0.018, -0.072, 0);
    tail.rotation.z = s * 0.24;
    tp.add(tail);
    bowTailPivots.push({ pivot: tp, s });
  }

  // Jade cloud hairpin on left fringe (+X front-temple)
  const hairpin = new THREE.Group();
  hairpin.position.set(0.142, 0.118, 0.198);
  hairpin.rotation.set(0.12, 0.56, -0.18);
  head.add(hairpin);
  for (const [cx, cy, cr] of [[-0.024, -0.006, 0.022], [0, 0.012, 0.028], [0.026, -0.006, 0.021]]) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(cr, 12, 10), ribbonJadeMat);
    puff.scale.set(1.08, 0.86, 0.46);
    puff.position.set(cx, cy, 0);
    hairpin.add(puff);
  }

  // Fluted clearcoat translucent crystal-jade coral dragon horns + gold root collars
  for (const side of [-1, 1]) {
    const hGroup = new THREE.Group();
    hGroup.position.set(side * 0.105, 0.175, 0.032);
    hGroup.rotation.set(-0.2, side * 0.14, side * -0.26);
    head.add(hGroup);

    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0055, 8, 20), goldMat);
    collar.rotation.x = Math.PI * 0.5;
    collar.position.y = 0.008;
    hGroup.add(collar);

    const mainCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(side * 0.022, 0.068, -0.01),
      new THREE.Vector3(side * 0.052, 0.135, -0.002),
      new THREE.Vector3(side * 0.038, 0.198, 0.018),
    ]);
    hGroup.add(new THREE.Mesh(makeSculptedTube(mainCurve, 0.03, 0.006, 20, 12, 0x22ab9b, 0xbafff4, { fluteAmp: 0.07, fluteFreq: 5 }), hornMat));
    hGroup.add(new THREE.Mesh(makeSculptedTube(mainCurve, 0.009, 0.002, 14, 8, 0xa8fff4, 0xeafffc), hornCoreMat));

    const tine1 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.018, 0.058, -0.008),
      new THREE.Vector3(side * 0.066, 0.098, 0.018),
      new THREE.Vector3(side * 0.088, 0.135, 0.03),
    ]);
    hGroup.add(new THREE.Mesh(makeSculptedTube(tine1, 0.017, 0.004, 12, 10, 0x3ad0bf, 0xc2fff6, { fluteAmp: 0.05, fluteFreq: 4 }), hornMat));

    const tine2 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.04, 0.114, -0.004),
      new THREE.Vector3(side * 0.01, 0.15, -0.03),
      new THREE.Vector3(0, 0.178, -0.038),
    ]);
    hGroup.add(new THREE.Mesh(makeSculptedTube(tine2, 0.014, 0.0035, 10, 10, 0x52e0cf, 0xd0fff8, { fluteAmp: 0.04, fluteFreq: 4 }), hornMat));
  }

  // ── Cute Soft Arms (Blazer Sleeves + White Cuffs + Gold Trim + Rounded Hands) ──
  function makeArm(side) {
    const upperPivot = new THREE.Group();
    upperPivot.position.set(side * 0.17, 0.14, 0);
    chest.add(upperPivot);

    const upperMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.042, 0.2, 14), navyMat);
    upperMesh.position.y = -0.1;
    upperMesh.castShadow = true;
    addAnimeOutline(upperMesh, 1.036, outlineMat);
    upperPivot.add(upperMesh);

    const elbowPivot = new THREE.Group();
    elbowPivot.position.set(0, -0.2, 0);
    upperPivot.add(elbowPivot);

    const foreMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.038, 0.18, 14), navyMat);
    foreMesh.position.y = -0.09;
    foreMesh.castShadow = true;
    addAnimeOutline(foreMesh, 1.036, outlineMat);
    elbowPivot.add(foreMesh);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.04, 0.04, 14), shirtMat);
    cuff.position.y = -0.175;
    elbowPivot.add(cuff);
    const cuffGold = new THREE.Mesh(new THREE.TorusGeometry(0.041, 0.005, 6, 16), goldMat);
    cuffGold.rotation.x = Math.PI / 2;
    cuffGold.position.y = -0.158;
    elbowPivot.add(cuffGold);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 12), skinMat);
    hand.scale.set(0.92, 1.05, 0.78);
    hand.position.y = -0.22;
    elbowPivot.add(hand);

    return { upperPivot, elbowPivot, hand };
  }

  const leftArm = makeArm(1);
  const rightArm = makeArm(-1);

  const teacup = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.028, 0.056, 14), cupMat);
  teacup.position.set(0, -0.24, 0.046);
  teacup.rotation.x = 0.25;
  teacup.visible = false;
  rightArm.elbowPivot.add(teacup);

  // ── Cute Chibi Legs, White Knee-High Socks & Rounded Ankle Boots ──
  function makeLeg(side) {
    const thighPivot = new THREE.Group();
    thighPivot.position.set(side * 0.082, -0.02, 0);
    hips.add(thighPivot);

    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.048, 0.28, 14), skinMat);
    thigh.position.y = -0.14;
    thigh.castShadow = true;
    addAnimeOutline(thigh, 1.03, outlineMat);
    thighPivot.add(thigh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -0.28, 0);
    thighPivot.add(kneePivot);

    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.04, 0.24, 14), sockMat);
    sock.position.y = -0.12;
    sock.castShadow = true;
    addAnimeOutline(sock, 1.03, outlineMat);
    kneePivot.add(sock);

    const bootShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.14, 14), bootMat);
    bootShaft.position.y = -0.295;
    bootShaft.castShadow = true;
    addAnimeOutline(bootShaft, 1.036, outlineMat);
    kneePivot.add(bootShaft);

    const bootFoot = new THREE.Mesh(new THREE.SphereGeometry(0.054, 14, 12), bootMat);
    bootFoot.scale.set(0.98, 0.72, 1.55);
    bootFoot.position.set(0, -0.375, 0.032);
    bootFoot.castShadow = true;
    addAnimeOutline(bootFoot, 1.036, outlineMat);
    kneePivot.add(bootFoot);

    return { thighPivot, kneePivot };
  }

  const leftLeg = makeLeg(1);
  const rightLeg = makeLeg(-1);

  // ── Scaled S-Curve Turquoise-Jade Dragon Tail + Scalloped Dorsal Fin Ribbon ──
  const tailRoot = new THREE.Group();
  tailRoot.name = 'aria-chibi-dragon-tail';
  tailRoot.position.set(0, -0.02, -0.11);
  hips.add(tailRoot);

  const tailPts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.1, -0.1, -0.15),
    new THREE.Vector3(0.26, -0.14, -0.25),
    new THREE.Vector3(0.41, -0.02, -0.22),
    new THREE.Vector3(0.46, 0.18, -0.17),
    new THREE.Vector3(0.4, 0.35, -0.14),
    new THREE.Vector3(0.48, 0.46, -0.11),
  ];
  const tailCurve = new THREE.CatmullRomCurve3(tailPts);
  const tailMesh = new THREE.Mesh(
    makeSculptedTube(tailCurve, 0.06, 0.0085, 44, 14, 0x22998e, 0x7af5e4, {
      power: 0.9,
      scaleX: 0.95,
      scaleY: 1.06,
      tipCap: true,
    }),
    tailMat
  );
  tailMesh.castShadow = true;
  tailRoot.add(tailMesh);

  tailRoot.add(new THREE.Mesh(makeScallopedFinRibbon(tailCurve, 0.06, 0.0085, 48, 9), crestMat));

  const tipPos = tailPts[tailPts.length - 1];
  const tipDir = new THREE.Vector3().subVectors(tipPos, tailPts[tailPts.length - 2]).normalize();
  const tipSpade = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.092, 6), crestMat);
  tipSpade.position.copy(tipPos).addScaledVector(tipDir, 0.028);
  tipSpade.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tipDir);
  tipSpade.scale.set(0.55, 1, 1.25);
  tailRoot.add(tipSpade);

  // ── Celestial Azure Dragon Cloud Sash (청룡 운무 선녀 띠) ──
  const cloudSashCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, 0.56, -0.06),
    new THREE.Vector3(-0.32, 0.96, -0.22),
    new THREE.Vector3(0, 1.14, -0.28),
    new THREE.Vector3(0.32, 0.96, -0.22),
    new THREE.Vector3(0.34, 0.56, -0.06),
  ]);
  const cloudSashGeo = new THREE.TubeGeometry(cloudSashCurve, 32, 0.022, 8, false);
  const cloudSashMat = new THREE.MeshStandardMaterial({
    color: 0x8ef6e8,
    emissive: 0x2ec4b6,
    emissiveIntensity: theme === 'night' ? 0.62 : 0.34,
    transparent: true,
    opacity: 0.68,
    roughness: 0.22,
  });
  disposables.push(cloudSashGeo, cloudSashMat);
  const cloudSash = new THREE.Mesh(cloudSashGeo, cloudSashMat);
  group.add(cloudSash);

  // ── Hovering Glowing Jade Spirit Orb (여의주) + Dual Orbital Rings + Stars ──
  const orbGroup = new THREE.Group();
  orbGroup.position.set(-0.38, 1.02, 0.28);
  group.add(orbGroup);

  orbGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.072, 20, 16), orbCoreMat));
  orbGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.106, 20, 16), orbShellMat));
  const orbRing = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.007, 8, 36), orbRingMat);
  orbRing.rotation.set(Math.PI * 0.42, 0.35, 0);
  orbGroup.add(orbRing);

  const orbRing2Geo = new THREE.TorusGeometry(0.168, 0.0045, 8, 36);
  disposables.push(orbRing2Geo);
  const orbRing2 = new THREE.Mesh(orbRing2Geo, orbRingMat);
  orbRing2.rotation.set(-Math.PI * 0.34, -0.5, 0.25);
  orbGroup.add(orbRing2);

  const starGeo = makeFourPointStarGeo(0.032, 0.008);
  const stars = [0, 1, 2].map((i) => {
    const st = new THREE.Mesh(starGeo, starMat);
    orbGroup.add(st);
    return { mesh: st, phase: i * ((Math.PI * 2) / 3) };
  });

  // Soft jade point light radiating from the Spirit Orb onto Aria's face & outfit
  const orbLight = new THREE.PointLight(0x62f5e0, theme === 'night' ? 1.1 : 0.45, 2.6, 1.8);
  orbGroup.add(orbLight);

  // ── Runtime Animation State ──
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
  const headWorldTmp = new THREE.Vector3();

  function setTheme(nextTheme) {
    const isNight = nextTheme === 'night';
    outlineMat.color.setHex(isNight ? 0x0e1922 : 0x1a2530);
    hornMat.emissiveIntensity = isNight ? 0.95 : 0.48;
    tailMat.emissiveIntensity = isNight ? 0.55 : 0.24;
    crestMat.emissiveIntensity = isNight ? 0.85 : 0.48;
    orbLight.intensity = isNight ? 1.1 : 0.45;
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

  function getHeadWorldPosition(target = headWorldTmp) {
    head.getWorldPosition(target);
    return target;
  }

  function getStats() {
    let meshes = 0;
    let triangles = 0;
    group.traverse((o) => {
      if (o.isMesh && o.geometry) {
        meshes++;
        const idx = o.geometry.index;
        const pos = o.geometry.attributes?.position;
        if (idx) triangles += idx.count / 3;
        else if (pos) triangles += pos.count / 3;
      }
    });
    return { meshes, triangles: Math.round(triangles), kind: 'builtin-chibi' };
  }

  function dispose() {
    for (const d of disposables) d.dispose?.();
    group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
    });
  }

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

  return { group, getHeadWorldPosition, setTheme, update, dispose, getStats, setSpeechLevel, setVisemeWeights };
}
