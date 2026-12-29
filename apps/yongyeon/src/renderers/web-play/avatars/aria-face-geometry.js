// apps/yongyeon/src/renderers/web-play/avatars/aria-face-geometry.js
// Cel-shaded toon gradient map, anime outline helper, head geometry, dynamic face CanvasTexture, and star shape for built-in chibi Aria.
// Re-exports shared dragon texture & tube/fin builders from dragon-geometry.js.

import * as THREE from 'three';
export {
  createDragonScaleTexture,
  makeOmbreTube,
  makeSculptedTube,
  makeScallopedFinRibbon,
} from './dragon-geometry.js';

export function createToonGradientMap() {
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

export function addAnimeOutline(mesh, thickness = 1.028, mat) {
  const outline = new THREE.Mesh(mesh.geometry, mat);
  outline.scale.setScalar(thickness);
  outline.castShadow = false;
  outline.receiveShadow = false;
  mesh.add(outline);
  return outline;
}

// Cute plump chibi-anime head with UV seam at -Z and front face squarely on +Z (u = 0.5)
export function createAnimeHeadGeometry(radius = 0.215) {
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

export function drawAnimeFace(ctx, { expression = 'idle', blink = 0, lookX = 0, lookY = 0, mouthOpen = 0 }) {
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

export function makeFourPointStarGeo(outerR = 0.04, innerR = 0.01) {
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
