// apps/yongyeon/src/renderers/web-play/stage3d/environment-builders.js
// Pure Three.js scene builders for the East Asian Ink-Wash Yongyeon Sanctuary.

import * as THREE from 'three';
import { ZONE_POS_3D, WALK_CONSTANTS, seededNoise, addInkContours } from './constants.js';
import { loadGlbTemplate, upgradeGroupWithGlb } from './glb-loader.js';

export function createMistCanvasTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const puffs = [
    [128, 132, 102, 0.48],
    [82, 128, 72, 0.36],
    [176, 124, 76, 0.34],
    [118, 96, 62, 0.24],
    [146, 154, 68, 0.26],
  ];
  for (const [cx, cy, r, a] of puffs) {
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.55, `rgba(235,244,242,${a * 0.55})`);
    g.addColorStop(1, 'rgba(235,244,242,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 1.15, r * 0.72, 0.08, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createLanternGlowTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, 'rgba(255, 224, 140, 0.92)');
  g.addColorStop(0.32, 'rgba(243, 194, 88, 0.42)');
  g.addColorStop(0.7, 'rgba(218, 154, 48, 0.12)');
  g.addColorStop(1, 'rgba(218, 154, 48, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeZonePlatform(pos, radius, height, stoneMat, darkMat, inkColor) {
  const group = new THREE.Group();
  group.position.set(pos.x, 0, pos.z);

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.14, radius * 1.32, height + 0.65, 9),
    darkMat
  );
  base.position.y = (height - 0.65) / 2 - 0.15;
  base.receiveShadow = true;
  base.castShadow = true;
  addInkContours(base, inkColor, 26, 0.4);
  group.add(base);

  const top = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius * 1.06, 0.34, 9),
    stoneMat
  );
  top.position.y = height - 0.08;
  top.receiveShadow = true;
  top.castShadow = true;
  addInkContours(top, inkColor, 26, 0.44);
  group.add(top);

  return group;
}

export function makePavilion(roofMat, woodMat, lanternMat, inkColor, scale = 1) {
  const g = new THREE.Group();
  const s = scale;

  const pillarGeo = new THREE.CylinderGeometry(0.1 * s, 0.13 * s, 2.3 * s, 6);
  const offs = [
    [-1.15 * s, -1.15 * s],
    [1.15 * s, -1.15 * s],
    [-1.15 * s, 1.15 * s],
    [1.15 * s, 1.15 * s],
  ];
  for (const [px, pz] of offs) {
    const p = new THREE.Mesh(pillarGeo, woodMat);
    p.position.set(px, 1.15 * s, pz);
    p.castShadow = true;
    g.add(p);
  }

  const lowerRoof = new THREE.Mesh(
    new THREE.ConeGeometry(2.68 * s, 0.96 * s, 8),
    roofMat
  );
  lowerRoof.position.y = 2.65 * s;
  lowerRoof.rotation.y = Math.PI / 8;
  lowerRoof.castShadow = true;
  lowerRoof.receiveShadow = true;
  addInkContours(lowerRoof, inkColor, 18, 0.62);
  g.add(lowerRoof);

  const upperRoof = new THREE.Mesh(
    new THREE.ConeGeometry(1.52 * s, 0.86 * s, 8),
    roofMat
  );
  upperRoof.position.y = 3.26 * s;
  upperRoof.rotation.y = Math.PI / 8;
  upperRoof.castShadow = true;
  addInkContours(upperRoof, inkColor, 18, 0.66);
  g.add(upperRoof);

  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.16 * s, 10, 10), lanternMat);
  finial.position.y = 3.76 * s;
  g.add(finial);

  const lantern = new THREE.Mesh(new THREE.OctahedronGeometry(0.26 * s, 0), lanternMat);
  lantern.position.y = 1.94 * s;
  g.add(lantern);

  return { group: g, lantern };
}

// Gnarled ancient East Asian ink-painting pine (노송)
export function makeGnarledPine(barkMat, needleMat, inkColor, scale = 1, lean = 1, seed = 1) {
  const rng = seededNoise(seed * 9137);
  const g = new THREE.Group();
  const s = scale;

  const trunkPts = [
    new THREE.Vector3(0, -0.1, 0),
    new THREE.Vector3(0.42 * lean * s, 1.1 * s, (rng() - 0.5) * 0.4 * s),
    new THREE.Vector3(-0.35 * lean * s, 2.25 * s, (rng() - 0.5) * 0.5 * s),
    new THREE.Vector3(0.55 * lean * s, 3.25 * s, 0.18 * s),
    new THREE.Vector3(1.15 * lean * s, 3.95 * s, -0.1 * s),
  ];
  const trunk = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trunkPts), 18, 0.19 * s, 7, false),
    barkMat
  );
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  g.add(trunk);

  const branchDefs = [
    [
      trunkPts[2].clone(),
      new THREE.Vector3(-1.15 * lean * s, 2.62 * s, 0.42 * s),
      new THREE.Vector3(-1.95 * lean * s, 2.48 * s, 0.25 * s),
    ],
    [
      trunkPts[3].clone(),
      new THREE.Vector3(1.38 * lean * s, 3.1 * s, -0.58 * s),
      new THREE.Vector3(2.15 * lean * s, 3.22 * s, -0.42 * s),
    ],
    [
      trunkPts[3].clone(),
      new THREE.Vector3(-0.25 * lean * s, 3.72 * s, -0.78 * s),
      new THREE.Vector3(-0.95 * lean * s, 3.85 * s, -0.92 * s),
    ],
  ];

  const foliageAnchors = [
    { pos: trunkPts[4].clone().add(new THREE.Vector3(0.15 * s, 0.18 * s, 0)), r: 1.05 * s },
    { pos: trunkPts[3].clone().add(new THREE.Vector3(-0.15 * s, 0.42 * s, 0.25 * s)), r: 0.92 * s },
  ];

  for (const pts of branchDefs) {
    const br = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.085 * s, 6, false),
      barkMat
    );
    br.castShadow = true;
    g.add(br);
    foliageAnchors.push({ pos: pts[2].clone().add(new THREE.Vector3(0, 0.12 * s, 0)), r: (0.85 + rng() * 0.25) * s });
  }

  for (const fa of foliageAnchors) {
    const pad1 = new THREE.Mesh(new THREE.SphereGeometry(fa.r, 10, 7), needleMat);
    pad1.position.copy(fa.pos);
    pad1.scale.set(1.42, 0.28, 1.16);
    pad1.castShadow = true;
    addInkContours(pad1, inkColor, 36, 0.28);
    g.add(pad1);

    const pad2 = new THREE.Mesh(new THREE.SphereGeometry(fa.r * 0.72, 9, 6), needleMat);
    pad2.position.copy(fa.pos).add(new THREE.Vector3(0.22 * lean * s, 0.24 * s, -0.1 * s));
    pad2.scale.set(1.28, 0.26, 1.08);
    pad2.castShadow = true;
    g.add(pad2);
  }

  return g;
}

// Sculpted black obsidian cliff amphitheater enclosing the hidden dragon's pond
export function buildObsidianCliffs(obsidianMat, obsidianDarkMat, inkColor) {
  const group = new THREE.Group();
  const rng = seededNoise(20261225);
  const cliffLedges = [];

  const wallSegs = 60;
  const wallGeo = new THREE.CylinderGeometry(28.5, 25.0, 1, wallSegs, 3, true);
  const posAttr = wallGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const angle = Math.atan2(z, x);
    const cleftDiff = Math.abs(Math.atan2(Math.sin(angle + 1.12), Math.cos(angle + 1.12)));
    const cleftOpen = THREE.MathUtils.smoothstep(cleftDiff, 0.12, 0.58);
    const ridge =
      Math.sin(angle * 4 + 0.6) * 0.42 +
      Math.sin(angle * 9 + 1.9) * 0.31 +
      Math.cos(angle * 15 - 0.8) * 0.22;
    const hRatio = y + 0.5;
    const maxH = (17 + Math.max(0, ridge + 0.65) * 16.5) * (0.28 + cleftOpen * 0.72);
    const radJitter = 1 + Math.sin(angle * 11 + hRatio * 2.5) * 0.08 - hRatio * 0.05;
    posAttr.setX(i, x * radJitter);
    posAttr.setZ(i, z * radJitter);
    posAttr.setY(i, -2.5 + hRatio * maxH);
  }
  wallGeo.computeVertexNormals();
  const wallMesh = new THREE.Mesh(wallGeo, obsidianDarkMat);
  wallMesh.material = obsidianDarkMat.clone();
  wallMesh.material.side = THREE.DoubleSide;
  wallMesh.receiveShadow = true;
  addInkContours(wallMesh, inkColor, 26, 0.32);
  group.add(wallMesh);

  const pillarCount = 46;
  for (let i = 0; i < pillarCount; i++) {
    const angle = (i / pillarCount) * Math.PI * 2 + (rng() - 0.5) * 0.09;
    const cleftDiff = Math.abs(Math.atan2(Math.sin(angle + 1.12), Math.cos(angle + 1.12)));
    if (cleftDiff < 0.24) continue;

    const dist = 23.0 + rng() * 5.8;
    const height = 10.5 + rng() * 21.0 * THREE.MathUtils.smoothstep(cleftDiff, 0.18, 0.75);
    const topR = 1.1 + rng() * 2.1;
    const botR = topR * (1.35 + rng() * 0.5);
    const sides = 5 + Math.floor(rng() * 3);
    const cragGeo = new THREE.CylinderGeometry(topR, botR, height, sides, 2);
    const p = cragGeo.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const py = p.getY(k);
      const jitter = 0.8 + rng() * 0.35;
      p.setX(k, p.getX(k) * jitter);
      p.setZ(k, p.getZ(k) * jitter);
      if (py > height * 0.42) p.setY(k, py + (rng() - 0.35) * 2.4);
    }
    cragGeo.computeVertexNormals();
    const crag = new THREE.Mesh(cragGeo, i % 2 === 0 ? obsidianMat : obsidianDarkMat);
    crag.position.set(Math.cos(angle) * dist, height / 2 - 1.8, Math.sin(angle) * dist);
    crag.rotation.y = rng() * Math.PI;
    crag.castShadow = true;
    crag.receiveShadow = true;
    addInkContours(crag, inkColor, 24, 0.36);
    if (i % 3 === 0) {
      const cragHolder = new THREE.Group();
      cragHolder.position.set(Math.cos(angle) * dist, -1.8, Math.sin(angle) * dist);
      cragHolder.rotation.y = crag.rotation.y;
      crag.position.set(0, height / 2, 0);
      crag.rotation.y = 0;
      cragHolder.add(crag);
      group.add(cragHolder);
      loadGlbTemplate('/models/obsidian_crag.glb').then((tpl) => {
        if (!tpl) return;
        const inst = tpl.clone(true);
        const xzScale = Math.max(0.75, topR / 1.15);
        inst.scale.set(xzScale, height / 10.0, xzScale);
        cragHolder.remove(crag);
        cragHolder.add(inst);
      });
    } else {
      group.add(crag);
    }

    if (i % 7 === 0 && height > 12 && height < 24) {
      cliffLedges.push({
        x: Math.cos(angle) * (dist - 1.6),
        y: height * 0.55 - 1.5,
        z: Math.sin(angle) * (dist - 1.6),
        lean: Math.cos(angle) > 0 ? -1 : 1,
      });
    }
  }

  return { group, cliffLedges, wallMesh };
}

export function makeMountainRing(radius, baseHeight, peakVariance, segs, color, opacity = 0.9, seed = 1) {
  const geo = new THREE.CylinderGeometry(radius, radius * 1.15, 1, segs, 1, true);
  const posAttr = geo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    if (y > 0) {
      const angle = Math.atan2(z, x);
      const ridge =
        Math.sin(angle * 3 + seed) * 0.45 +
        Math.sin(angle * 7 + seed * 1.7) * 0.32 +
        Math.sin(angle * 13 + seed * 2.3) * 0.23;
      posAttr.setY(i, baseHeight + Math.max(0, ridge + 0.55) * peakVariance);
    } else {
      posAttr.setY(i, -3);
    }
  }
  geo.computeVertexNormals();
  return new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: opacity < 1, opacity, fog: true })
  );
}

// Calm mirror-like jade-green water glowing softly from beneath (GLSL r187 compatible)
export function createWaterShaderMaterial(palette) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uRipple: { value: 0.18 },
      uClarity: { value: 0.9 },
      uDeepColor: { value: new THREE.Color(palette.waterDeep) },
      uShallowColor: { value: new THREE.Color(palette.waterShallow) },
      uJadeGlow: { value: new THREE.Color(palette.waterJadeGlow) },
      uMirrorColor: { value: new THREE.Color(palette.waterMirror) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uRipple;
      uniform float uClarity;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uJadeGlow;
      uniform vec3 uMirrorColor;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        float dist = length(vWorldPos.xz);
        float clarity = clamp(uClarity, 0.0, 1.0);
        float breath = 0.88 + 0.12 * sin(uTime * 0.55);

        float w1 = sin(dist * 1.35 - uTime * (0.85 + uRipple * 1.35));
        float w2 = sin(vWorldPos.x * 0.42 + vWorldPos.z * 0.36 - uTime * 0.45);
        float rippleLine = smoothstep(0.84, 0.995, w1) * (0.08 + uRipple * 0.28) * (1.0 - smoothstep(1.5, 16.0, dist));

        vec3 N = normalize(vec3(
          cos(dist * 1.35 - uTime * 0.85) * 0.018 * (0.5 + uRipple),
          1.0,
          cos(vWorldPos.z * 0.72 - uTime * 0.52) * 0.018 * (0.5 + uRipple)
        ));
        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.2);

        float abyssMask = smoothstep(19.5, 3.0, dist);
        vec3 baseCol = mix(uDeepColor, uShallowColor, abyssMask * (0.52 + clarity * 0.38) + w2 * 0.03);

        float coreGlow = exp(-dist * dist * 0.017) * (0.36 + clarity * 0.28) * breath;
        float veilSwirl = 0.5 + 0.5 * sin(vWorldPos.x * 0.25 + uTime * 0.22) * cos(vWorldPos.z * 0.27 - uTime * 0.18);
        float cA = sin(vWorldPos.x * 0.92 + vWorldPos.z * 0.64 + uTime * 0.52);
        float cB = sin(vWorldPos.x * -0.78 + vWorldPos.z * 0.88 - uTime * 0.44);
        float caustic = pow(clamp(0.5 + 0.5 * cA * cB, 0.0, 1.0), 4.0) * smoothstep(14.0, 1.5, dist) * (0.14 + clarity * 0.16);
        baseCol += uJadeGlow * (coreGlow * (0.78 + 0.32 * veilSwirl) + caustic);

        vec3 col = mix(baseCol, uMirrorColor, clamp(fresnel * 0.58, 0.0, 0.58));
        float moonStreak = smoothstep(4.2, 0.0, abs(vWorldPos.x * 0.82 - vWorldPos.z * 0.54 + 0.8))
          * smoothstep(16.0, 0.0, dist) * (0.11 + fresnel * 0.26);
        col += uMirrorColor * moonStreak;
        col = mix(col, uJadeGlow * 0.92 + uMirrorColor * 0.35, rippleLine);
        float shoreInk = smoothstep(16.5, 24.0, dist);
        col = mix(col, uDeepColor * 0.52, shoreInk * 0.55);

        float alpha = 1.0 - smoothstep(23.5, 29.0, dist);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: true,
  });
}

// Stone stepping slabs (디딤돌 길) & walkable causeway elevation records
export function buildSteppingPaths(stoneMat, stoneDarkMat, woodMat, inkColor) {
  const group = new THREE.Group();
  const slabs = [];
  const rng = seededNoise(7711);

  const addSlab = (x, z, r, y, rotY = 0) => {
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.08, r * 1.24, y + 0.38, 7),
      stoneDarkMat
    );
    base.position.set(x, (y - 0.38) / 2 - 0.12, z);
    base.rotation.y = rotY;
    base.receiveShadow = true;
    base.castShadow = true;
    addInkContours(base, inkColor, 28, 0.35);
    group.add(base);

    const top = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.96, r * 1.04, 0.14, 7),
      stoneMat
    );
    top.position.set(x, y - 0.02, z);
    top.rotation.y = rotY;
    top.receiveShadow = true;
    addInkContours(top, inkColor, 30, 0.42);
    group.add(top);

    slabs.push({ x, z, r: r * 1.15, y });
  };

  const ringR = WALK_CONSTANTS.shoreRingRadius;
  const ringCount = 24;
  for (let i = 0; i < ringCount; i++) {
    const a = (i / ringCount) * Math.PI * 2;
    const x = Math.cos(a) * (ringR + (rng() - 0.5) * 0.55);
    const z = Math.sin(a) * (ringR + (rng() - 0.5) * 0.55);
    addSlab(x, z, 0.78 + rng() * 0.24, 0.14 + rng() * 0.08, rng() * Math.PI);
  }

  addSlab(0, 10.6, 1.45, 0.24, 0.3);
  addSlab(0, 9.0, 0.95, 0.19, 1.1);
  addSlab(0, 12.1, 1.02, 0.34, 2.0);

  const causeways = [
    ['pond', 'nest', false],
    ['pond', 'archive', false],
    ['pond', 'craft', false],
    ['pond', 'observatory', false],
    ['pond', 'courtyard', true], // 일주문 (Iljumun security boundary gate)
  ];

  for (const [aId, bId, isPublic] of causeways) {
    const a = ZONE_POS_3D[aId];
    const b = ZONE_POS_3D[bId];
    const steps = isPublic ? 6 : 7;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = THREE.MathUtils.lerp(a.x, b.x, t);
      const sz = THREE.MathUtils.lerp(a.z, b.z, t);
      if (Math.hypot(sx, sz) < 2.2) continue;
      const arcY = Math.sin(t * Math.PI) * 0.22;
      const sy = THREE.MathUtils.lerp(Math.max(0.12, a.y), b.y, t) + arcY;
      addSlab(sx + (rng() - 0.5) * 0.22, sz + (rng() - 0.5) * 0.22, 0.78 + rng() * 0.2, sy, rng() * Math.PI);
    }

    if (isPublic) {
      const gate = new THREE.Group();
      const gx = (a.x + b.x) * 0.5;
      const gz = (a.z + b.z) * 0.5 + 3.4;
      const pGeo = new THREE.CylinderGeometry(0.13, 0.16, 3.05, 6);
      const leftP = new THREE.Mesh(pGeo, woodMat);
      leftP.position.set(-1.18, 1.52, 0);
      leftP.castShadow = true;
      const rightP = new THREE.Mesh(pGeo, woodMat);
      rightP.position.set(1.18, 1.52, 0);
      rightP.castShadow = true;
      const beam = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.32, 0.34), woodMat);
      beam.position.set(0, 2.98, 0);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(3.65, 0.22, 0.85), stoneDarkMat);
      cap.position.set(0, 3.24, 0);
      addInkContours(cap, inkColor, 20, 0.52);
      gate.add(leftP, rightP, beam, cap);
      gate.position.set(gx, 0.22, gz);
      upgradeGroupWithGlb(gate, '/models/iljumun.glb', { scale: 0.96, yOffset: -0.02 });
      group.add(gate);
    }
  }

  return { group, slabs };
}

// Golden parchment lanterns drifting quietly over water and up through the obsidian mist
export function buildParchmentLanterns(lanternPaperMat, woodMat, glowTex) {
  const group = new THREE.Group();
  const lanterns = [];
  const rng = seededNoise(99441);

  const count = 20;
  for (let i = 0; i < count; i++) {
    const isRising = i >= 10;
    const lg = new THREE.Group();
    const scale = 0.78 + rng() * 0.42;

    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22 * scale, 0.18 * scale, 0.5 * scale, 6),
      lanternPaperMat
    );
    lg.add(body);

    const rimTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25 * scale, 0.24 * scale, 0.06 * scale, 6),
      woodMat
    );
    rimTop.position.y = 0.26 * scale;
    lg.add(rimTop);

    const rimBot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2 * scale, 0.22 * scale, 0.06 * scale, 6),
      woodMat
    );
    rimBot.position.y = -0.26 * scale;
    lg.add(rimBot);

    const haloMat = new THREE.SpriteMaterial({
      map: glowTex,
      transparent: true,
      opacity: isRising ? 0.48 : 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.set(2.3 * scale, 2.3 * scale, 1);
    lg.add(halo);

    const angle = (i / 10) * Math.PI * 2 + rng() * 0.5;
    const radius = isRising ? 6.2 + rng() * 13.0 : 4.8 + rng() * 9.8;
    const baseY = isRising ? 2.8 + rng() * 14.0 : 2.3 + rng() * 1.9;

    let x = Math.cos(angle) * radius;
    let z = Math.sin(angle) * radius;
    if (z > 9.5 && Math.abs(x) < 4.5) {
      x += x >= 0 ? 4.8 : -4.8;
    }
    lg.position.set(x, baseY, z);
    upgradeGroupWithGlb(lg, '/models/lantern.glb', { scale, keepChildren: [halo] });
    group.add(lg);

    lanterns.push({
      mesh: lg,
      haloMat,
      isRising,
      baseX: x,
      baseZ: z,
      baseY,
      phase: rng() * Math.PI * 2,
      driftSpeed: 0.14 + rng() * 0.18,
      riseSpeed: 0.18 + rng() * 0.22,
    });
  }

  return { group, lanterns };
}

// Assemble the static sanctuary terrain, water, lotus, lanterns, 6 zone landmarks, and pine trees
export function buildSanctuaryWorld({ scene, pal, materials }) {
  const {
    obsidianMat, obsidianDarkMat, stoneMat, stoneDarkMat,
    woodMat, roofMat, barkMat, needleMat, goldMat, lanternPaperMat,
  } = materials;

  const moonMesh = new THREE.Mesh(
    new THREE.CircleGeometry(4.4, 32),
    new THREE.MeshBasicMaterial({ color: pal.moon, fog: false })
  );
  moonMesh.position.set(16, 25, -48);
  moonMesh.lookAt(0, 4, 0);
  scene.add(moonMesh);

  const farMountains = makeMountainRing(62, 16, 18, 44, pal.mountFar, 0.86, 1.3);
  const midMountains = makeMountainRing(44, 11, 14, 38, pal.mountMid, 0.92, 2.9);
  scene.add(farMountains, midMountains);

  const cliffs = buildObsidianCliffs(obsidianMat, obsidianDarkMat, pal.inkEdge);
  scene.add(cliffs.group);

  const waterMat = createWaterShaderMaterial(pal);
  const waterMesh = new THREE.Mesh(new THREE.CircleGeometry(30, 72), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.y = -0.18;
  waterMesh.receiveShadow = true;
  scene.add(waterMesh);

  // Floating lotus flowers near pond center
  const padMat = new THREE.MeshStandardMaterial({ color: 0x265c52, roughness: 0.82 });
  const petalMat = new THREE.MeshStandardMaterial({ color: 0xf1e2e4, roughness: 0.65, emissive: 0x201015, emissiveIntensity: 0.14 });
  const lotusCoords = [[-2.75, 4.45], [2.75, 4.35], [-5.25, -0.65], [5.25, -0.65], [-0.45, -4.65], [2.25, -5.05]];
  lotusCoords.forEach(([lx, lz], idx) => {
    const lotusGroup = new THREE.Group();
    lotusGroup.position.set(lx, -0.14, lz);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.7, 0.05, 12), padMat);
    pad.position.set(0, 0.04, 0);
    lotusGroup.add(pad);
    const bloom = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.35, 6), petalMat);
    bloom.rotation.x = Math.PI;
    bloom.position.set(0, 0.26, 0);
    lotusGroup.add(bloom);
    upgradeGroupWithGlb(lotusGroup, '/models/lotus.glb', { scale: 0.88 + (idx % 3) * 0.12, rotY: idx * 1.15 });
    scene.add(lotusGroup);
  });

  // 4 sentinel granite stone lanterns framing the Iljumun gate & courtyard approach
  const stoneLanternCoords = [
    [-2.35, 0.12, 7.6],
    [2.35, 0.12, 7.6],
    [-2.15, 0.16, 12.8],
    [2.15, 0.16, 12.8],
  ];
  stoneLanternCoords.forEach(([sx, sy, sz], idx) => {
    const slGroup = new THREE.Group();
    slGroup.position.set(sx, sy, sz);
    const fallbackShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 1.4, 6), stoneMat);
    fallbackShaft.position.y = 0.7;
    slGroup.add(fallbackShaft);
    const fallbackGlow = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), lanternPaperMat);
    fallbackGlow.position.y = 1.25;
    slGroup.add(fallbackGlow);
    upgradeGroupWithGlb(slGroup, '/models/stone_lantern.glb', { scale: 0.96, rotY: idx % 2 === 0 ? 0.3 : -0.3 });
    scene.add(slGroup);
  });

  const paths = buildSteppingPaths(stoneMat, stoneDarkMat, woodMat, pal.inkEdge);
  scene.add(paths.group);

  // 6 sanctuary zone platforms & landmarks
  const zoneRings = new Map();
  const hitMeshes = [];
  let armillaryGroup = null;
  let cronBellPivot = null;
  const relicsGroup = new THREE.Group();
  const lanternLights = [];
  let currentRelicCount = 0;

  for (const [id, p] of Object.entries(ZONE_POS_3D)) {
    const grp = id === 'pond' ? new THREE.Group() : makeZonePlatform(p, p.r, p.y, stoneMat, stoneDarkMat, pal.inkEdge);
    if (id === 'pond') grp.position.set(0, 0, 0);
    grp.userData.zoneId = id;
    scene.add(grp);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(p.r * 0.92, p.r * 1.04, 36),
      new THREE.MeshBasicMaterial({ color: 0x62d8b4, side: THREE.DoubleSide, transparent: true, opacity: 0.14 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(p.x, id === 'pond' ? -0.11 : p.y + 0.12, p.z);
    scene.add(ring);
    zoneRings.set(id, ring);

    const hit = new THREE.Mesh(
      new THREE.CylinderGeometry(p.r * 1.08, p.r * 1.08, 4.4, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(p.x, Math.max(0.5, p.y) + 1.2, p.z);
    hit.userData.zoneId = id;
    hitMeshes.push(hit);
    scene.add(hit);

    if (id === 'nest') {
      const pav = makePavilion(roofMat, woodMat, lanternPaperMat, pal.inkEdge, 0.86);
      pav.group.position.set(0, p.y, 0);
      upgradeGroupWithGlb(pav.group, '/models/pavilion.glb', { scale: 0.86 });
      grp.add(pav.group);
      const lt = new THREE.PointLight(pal.lanternGlow, 1.5, 13);
      lt.position.set(p.x, p.y + 2.1, p.z);
      scene.add(lt);
      lanternLights.push(lt);
    } else if (id === 'archive') {
      const pav = makePavilion(roofMat, woodMat, lanternPaperMat, pal.inkEdge, 0.96);
      pav.group.position.set(0, p.y, 0);
      upgradeGroupWithGlb(pav.group, '/models/pavilion.glb', { scale: 0.96 });
      grp.add(pav.group);
      const scrollRackGroup = new THREE.Group();
      scrollRackGroup.position.set(0, p.y + 0.36, -0.82);
      const rackFallback = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.25, 0.32), woodMat);
      rackFallback.position.y = 0.625;
      scrollRackGroup.add(rackFallback);
      upgradeGroupWithGlb(scrollRackGroup, '/models/scroll_rack.glb', { scale: 0.78 });
      grp.add(scrollRackGroup);
      const lt = new THREE.PointLight(pal.lanternGlow, 1.55, 14);
      lt.position.set(p.x, p.y + 2.3, p.z);
      scene.add(lt);
      lanternLights.push(lt);
    } else if (id === 'craft') {
      const pav = makePavilion(roofMat, woodMat, lanternPaperMat, pal.inkEdge, 0.9);
      pav.group.position.set(0, p.y, 0);
      upgradeGroupWithGlb(pav.group, '/models/pavilion.glb', { scale: 0.9 });
      grp.add(pav.group);
      const benchGroup = new THREE.Group();
      benchGroup.position.set(0, p.y + 0.08, 1.3);
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.55, 0.85), woodMat);
      bench.position.set(0, 0.27, 0);
      bench.castShadow = true;
      benchGroup.add(bench);
      upgradeGroupWithGlb(benchGroup, '/models/craft_bench.glb', { scale: 0.95 });
      grp.add(benchGroup);
      relicsGroup.position.set(p.x, p.y + 1.35, p.z);
      scene.add(relicsGroup);
      const lt = new THREE.PointLight(pal.lanternGlow, 1.5, 13);
      lt.position.set(p.x, p.y + 2.2, p.z);
      scene.add(lt);
      lanternLights.push(lt);
    } else if (id === 'observatory') {
      armillaryGroup = new THREE.Group();
      armillaryGroup.position.set(0, p.y + 2.2, 0);
      for (let k = 0; k < 3; k++) {
        const torus = new THREE.Mesh(new THREE.TorusGeometry(1.22 - k * 0.14, 0.055, 8, 36), goldMat);
        torus.rotation.set(k * 0.9, k * 0.65, 0);
        armillaryGroup.add(torus);
      }
      armillaryGroup.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), lanternPaperMat));
      grp.add(armillaryGroup);
      upgradeGroupWithGlb(armillaryGroup, '/models/armillary.glb', { scale: 1.0, yOffset: -1.95 });

      const bellTowerGroup = new THREE.Group();
      bellTowerGroup.position.set(-1.95, p.y, 1.35);
      cronBellPivot = new THREE.Group();
      cronBellPivot.position.set(-1.95, p.y + 2.30, 1.35);
      const standBar = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.18, 0.25), woodMat);
      standBar.position.set(0, 2.42, 0);
      const sL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6), woodMat);
      sL.position.set(-0.6, 1.2, 0);
      const sR = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6), woodMat);
      sR.position.set(0.6, 1.2, 0);
      bellTowerGroup.add(standBar, sL, sR);
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.56, 1.05, 16), goldMat);
      bell.position.y = -0.78;
      bell.castShadow = true;
      cronBellPivot.add(bell);
      grp.add(bellTowerGroup, cronBellPivot);
      loadGlbTemplate('/models/bell_tower.glb').then((tpl) => {
        if (!tpl) return;
        const inst = tpl.clone(true);
        const bellNode = inst.getObjectByName('BellBody');
        if (bellNode) {
          bellNode.parent?.remove(bellNode);
          bellNode.position.set(0, 0, 0);
          while (cronBellPivot.children.length > 0) cronBellPivot.remove(cronBellPivot.children[0]);
          cronBellPivot.add(bellNode);
        }
        while (bellTowerGroup.children.length > 0) bellTowerGroup.remove(bellTowerGroup.children[0]);
        bellTowerGroup.add(inst);
      });
    } else if (id === 'pond') {
      const mirrorGroup = new THREE.Group();
      mirrorGroup.position.set(0, -0.08, 0);
      const mirrorStone = new THREE.Mesh(new THREE.DodecahedronGeometry(1.08, 0), stoneDarkMat);
      mirrorStone.scale.set(1.38, 0.44, 1.2);
      mirrorStone.position.set(0, 0.14, 0);
      mirrorStone.receiveShadow = true;
      addInkContours(mirrorStone, pal.inkEdge, 22, 0.5);
      mirrorGroup.add(mirrorStone);
      upgradeGroupWithGlb(mirrorGroup, '/models/mirror_stone.glb', { scale: 1.0 });
      grp.add(mirrorGroup);
    } else if (id === 'courtyard') {
      const teaGroup = new THREE.Group();
      teaGroup.position.set(0, p.y + 0.08, 0);
      const teaTable = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.85, 0.36, 8), woodMat);
      teaTable.position.set(0, 0.2, 0);
      addInkContours(teaTable, pal.inkEdge, 24, 0.45);
      teaGroup.add(teaTable);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.11, 0.18, 10), stoneMat);
      cup.position.set(0.28, 0.46, 0.1);
      teaGroup.add(cup);
      const guestbook = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.72), lanternPaperMat);
      guestbook.position.set(-0.35, 0.42, -0.15);
      teaGroup.add(guestbook);
      upgradeGroupWithGlb(teaGroup, '/models/tea_set.glb', { scale: 1.0 });
      grp.add(teaGroup);
    }
  }

  // Gnarled pine trees along banks and perched obsidian cliff ledges
  const bankPines = [
    { x: -13.6, y: 1.25, z: -10.8, s: 1.22, lean: 1, seed: 1 },
    { x: 13.8, y: 1.4, z: -10.5, s: 1.15, lean: -1, seed: 2 },
    { x: -14.8, y: 0.82, z: 8.6, s: 1.08, lean: 1, seed: 3 },
    { x: -6.2, y: 0.05, z: 12.2, s: 1.1, lean: 1, seed: 4 },
    { x: 6.4, y: 0.08, z: 11.8, s: 1.0, lean: -1, seed: 5 },
  ];
  for (const bp of bankPines) {
    const pine = makeGnarledPine(barkMat, needleMat, pal.inkEdge, bp.s, bp.lean, bp.seed);
    pine.position.set(bp.x, bp.y, bp.z);
    upgradeGroupWithGlb(pine, '/models/pine.glb', { scale: bp.s, rotY: bp.lean < 0 ? Math.PI : bp.seed * 0.65 });
    scene.add(pine);
  }
  cliffs.cliffLedges.slice(0, 3).forEach((ledge, idx) => {
    const pine = makeGnarledPine(barkMat, needleMat, pal.inkEdge, 1.35, ledge.lean, 20 + idx);
    pine.position.set(ledge.x, ledge.y, ledge.z);
    upgradeGroupWithGlb(pine, '/models/pine.glb', { scale: 1.3, rotY: ledge.lean < 0 ? Math.PI : idx * 1.1 });
    scene.add(pine);
  });

  function syncRelicCrystals(count) {
    if (count === currentRelicCount) return;
    currentRelicCount = count;
    while (relicsGroup.children.length > 0) relicsGroup.remove(relicsGroup.children[0]);
    const cap = Math.min(8, count);
    for (let i = 0; i < cap; i++) {
      const ang = (i / Math.max(1, cap)) * Math.PI * 2;
      const rGrp = new THREE.Group();
      rGrp.position.set(Math.cos(ang) * 1.9, 0.25 + (i % 2) * 0.35, Math.sin(ang) * 1.9);
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), lanternPaperMat);
      rGrp.add(crystal);
      upgradeGroupWithGlb(rGrp, '/models/relic_jade.glb', { scale: 0.85, rotY: ang });
      relicsGroup.add(rGrp);
    }
  }

  return {
    moonMesh,
    farMountains,
    midMountains,
    cliffs,
    waterMat,
    waterMesh,
    paths,
    zoneRings,
    hitMeshes,
    armillaryGroup,
    cronBellPivot,
    relicsGroup,
    lanternLights,
    syncRelicCrystals,
  };
}
