// apps/yongyeon/src/renderers/web-play/avatars/dragon-geometry.js
// Procedural dragon scale texture and sculpted organic tube/fin geometries for Aria VRM accessories.

import * as THREE from 'three';

export function createDragonScaleTexture() {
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

export function makeSculptedTube(curve, rStart, rEnd, tubularSegs, radialSegs, colStartHex, colEndHex, opts = {}) {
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

export function makeScallopedFinRibbon(curve, rStart, rEnd, steps = 56, peakCount = 10) {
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

export function makeOmbreTube(curve, rStart, rEnd, tubularSegs, radialSegs, colStartHex, colEndHex, emissiveRatio = 0.0) {
  return makeSculptedTube(curve, rStart, rEnd, tubularSegs, radialSegs, colStartHex, colEndHex, {
    emissiveRatio,
    tipCap: false,
  });
}
