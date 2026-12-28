// apps/yongyeon/src/renderers/web-play/stage-3d.js
// First-person 3D East Asian Ink-Wash (수묵화 / 山水畵) Yongyeon Sanctuary on Three.js r187.
// Hidden ancient dragon's pond inside misty black obsidian cliffs, mirror-like jade-green water
// glowing softly from beneath, stone stepping path, curling ink-wash mist, gnarled pine trees,
// drifting golden parchment lanterns, and slow grounded first-person walking movement.
// Follows r187 patterns: THREE.Timer (no-arg update), PCFShadowMap, ACESFilmicToneMapping, SRGBColorSpace.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createAriaAvatar } from './aria-avatar.js';
import { createAgentChibiAvatar, resolveAgentArchetype } from './agent-avatars.js';
import { updateAgentAvatarFrame } from './agent-avatar-frame.js';
import { loadExternalAvatar } from './vrm-avatar.js';

const glbTemplateCache = new Map();
const sharedGlbLoader = new GLTFLoader();

function shortestAngleDiff(from, to) {
  let d = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function loadGlbTemplate(url) {
  if (!glbTemplateCache.has(url)) {
    glbTemplateCache.set(
      url,
      sharedGlbLoader
        .loadAsync(url)
        .then((gltf) => {
          const root = gltf.scene;
          root.traverse((obj) => {
            if (obj.isMesh) {
              obj.castShadow = true;
              obj.receiveShadow = true;
            }
          });
          return root;
        })
        .catch(() => null)
    );
  }
  return glbTemplateCache.get(url);
}

function upgradeGroupWithGlb(group, url, { scale = 1, rotY = 0, yOffset = 0, tintColor = null, tintNames = [], keepChildren = [], inkContours = true } = {}) {
  loadGlbTemplate(url).then((tpl) => {
    if (!tpl) return;
    const inst = tpl.clone(true);
    inst.scale.setScalar(scale);
    inst.rotation.y = rotY;
    inst.position.y = yOffset;
    const col = tintColor && tintNames.length > 0 ? new THREE.Color(tintColor) : null;
    inst.traverse((obj) => {
      if (!obj.isMesh) return;
      if (col && tintNames.some((n) => obj.name.includes(n))) {
        const m = obj.material?.clone?.();
        if (m) {
          if (m.color) m.color.copy(col);
          if (m.emissive) m.emissive.copy(col);
          obj.material = m;
        }
      }
      // Subtle sumi-e ink-wash edge contour so Blender GLB props blend seamlessly with the ink-wash world
      if (inkContours && obj.geometry && !obj.userData.__yyContourAdded) {
        const posCount = obj.geometry.attributes?.position?.count || 0;
        if (posCount > 0 && posCount <= 4500) {
          addInkContours(obj, 0x111a1e, 34, 0.22);
          obj.userData.__yyContourAdded = true;
        }
      }
    });
    const keepSet = new Set(keepChildren);
    for (const child of [...group.children]) {
      if (!keepSet.has(child)) {
        group.remove(child);
      }
    }
    group.add(inst);
  });
}

const REDUCED_MOTION =
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

const PALETTES = {
  light: {
    skyTop: 0xd5dfdb,
    skyHorizon: 0xe6eeea,
    fog: 0xd8e3df,
    fogDensity: 0.022,
    mountFar: 0x7e918d,
    mountMid: 0x4b5e5d,
    obsidian: 0x222b30,
    obsidianDark: 0x161e22,
    inkEdge: 0x12191c,
    waterDeep: 0x072627,
    waterShallow: 0x1d6c64,
    waterJadeGlow: 0x62d8b4,
    waterMirror: 0xe4f1ec,
    stone: 0x9aa6a1,
    stoneDark: 0x2e393c,
    wood: 0x3b2f28,
    roof: 0x1b262b,
    pineBark: 0x2e2622,
    pineNeedle: 0x213d37,
    moon: 0xfff8e6,
    hemiSky: 0xebf2ee,
    hemiGround: 0x243836,
    keyColor: 0xf6f2e4,
    keyIntensity: 2.35,
    hemiIntensity: 1.0,
    lanternGlow: 0xf3c96b,
    lanternEmissive: 0xd99b2e,
    lanternIntensity: 1.35,
    mistColor: 0xe5efec,
    mistOpacity: 0.34,
  },
  night: {
    skyTop: 0x0a161c,
    skyHorizon: 0x162e36,
    fog: 0x11252c,
    fogDensity: 0.022,
    mountFar: 0x1d343b,
    mountMid: 0x15282e,
    obsidian: 0x162229,
    obsidianDark: 0x0f181f,
    inkEdge: 0x4b777e,
    waterDeep: 0x041618,
    waterShallow: 0x115851,
    waterJadeGlow: 0x44ebb5,
    waterMirror: 0x9cded2,
    stone: 0x4d5e5f,
    stoneDark: 0x202d32,
    wood: 0x352924,
    roof: 0x16242a,
    pineBark: 0x292321,
    pineNeedle: 0x1c3a34,
    moon: 0xf9f0d2,
    hemiSky: 0x52828e,
    hemiGround: 0x122629,
    keyColor: 0xcbe8f0,
    keyIntensity: 2.1,
    hemiIntensity: 0.92,
    lanternGlow: 0xffcf6e,
    lanternEmissive: 0xf0a630,
    lanternIntensity: 2.45,
    mistColor: 0x527d84,
    mistOpacity: 0.22,
  },
};

const ZONE_POS_3D = {
  pond: { x: 0, y: 0, z: 0, r: 4.1 },
  nest: { x: -11, y: 1.35, z: -9, r: 4.2 },
  archive: { x: 11, y: 1.5, z: -9, r: 4.2 },
  craft: { x: -12, y: 0.9, z: 7, r: 4.2 },
  observatory: { x: 12, y: 2.25, z: 7, r: 4.2 },
  courtyard: { x: 0, y: 0.52, z: 14.2, r: 3.9 },
};

const CAMERA_PRESETS = {
  walk: null, // handled by grounded first-person controller
  overview: { pos: new THREE.Vector3(0, 19, 21.5), target: new THREE.Vector3(0, 1.1, 0.8) },
  pond: { pos: new THREE.Vector3(0, 8.2, 12.2), target: new THREE.Vector3(0, 0.3, 0) },
  courtyard: { pos: new THREE.Vector3(6.8, 5.6, 20.5), target: new THREE.Vector3(0, 1.0, 14) },
  follow: null, // dynamically computed from Aria's 3D position
};

const WALK_CONSTANTS = {
  eyeHeight: 1.72,
  walkSpeed: 2.6,
  sprintSpeed: 3.8,
  maxRadius: 24.5,
  minPitch: -1.12,
  maxPitch: 0.96,
  bobVertAmp: 0.045,
  bobLatAmp: 0.015,
  bobFreq: 5.4,
  startPos: { x: 0, z: 10.6 },
  startYaw: 0,
  startPitch: -0.075,
  shoreRingRadius: 7.6,
};

function smoothFactor(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

function seededNoise(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function addInkContours(mesh, color = 0x12191c, threshold = 26, opacity = 0.42) {
  const edges = new THREE.EdgesGeometry(mesh.geometry, threshold);
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color, transparent: true, opacity })
  );
  mesh.add(line);
  return line;
}

function createMistCanvasTexture() {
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

function createLanternGlowTexture() {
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

function makeZonePlatform(pos, radius, height, stoneMat, darkMat, inkColor) {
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

function makePavilion(roofMat, woodMat, lanternMat, inkColor, scale = 1) {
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
function makeGnarledPine(barkMat, needleMat, inkColor, scale = 1, lean = 1, seed = 1) {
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
    // Layered flat sumi-e pine needle pads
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
function buildObsidianCliffs(obsidianMat, obsidianDarkMat, inkColor) {
  const group = new THREE.Group();
  const rng = seededNoise(20261225);
  const cliffLedges = [];

  // Continuous jagged outer canyon wall with a narrow north-east gorge cleft for moon/sky spill
  const wallSegs = 60;
  const wallGeo = new THREE.CylinderGeometry(28.5, 25.0, 1, wallSegs, 3, true);
  const posAttr = wallGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const angle = Math.atan2(z, x);
    // Gorge cleft centered around angle ~ -1.12 rad (north-east behind pond)
    const cleftDiff = Math.abs(Math.atan2(Math.sin(angle + 1.12), Math.cos(angle + 1.12)));
    const cleftOpen = THREE.MathUtils.smoothstep(cleftDiff, 0.12, 0.58);
    const ridge =
      Math.sin(angle * 4 + 0.6) * 0.42 +
      Math.sin(angle * 9 + 1.9) * 0.31 +
      Math.cos(angle * 15 - 0.8) * 0.22;
    const hRatio = y + 0.5; // 0..1 bottom to top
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

  // Dramatic clustered basalt/obsidian crag pillars framing the amphitheater
  const pillarCount = 46;
  for (let i = 0; i < pillarCount; i++) {
    const angle = (i / pillarCount) * Math.PI * 2 + (rng() - 0.5) * 0.09;
    const cleftDiff = Math.abs(Math.atan2(Math.sin(angle + 1.12), Math.cos(angle + 1.12)));
    if (cleftDiff < 0.24) continue; // keep narrow gorge cleft open for light & drifting lanterns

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

    // Record occasional mid-height cliff ledges for gnarled perched pines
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

function makeMountainRing(radius, baseHeight, peakVariance, segs, color, opacity = 0.9, seed = 1) {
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
function createWaterShaderMaterial(palette) {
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

        // Very subtle concentric ripples preserving mirror serenity
        float w1 = sin(dist * 1.35 - uTime * (0.85 + uRipple * 1.35));
        float w2 = sin(vWorldPos.x * 0.42 + vWorldPos.z * 0.36 - uTime * 0.45);
        float rippleLine = smoothstep(0.84, 0.995, w1) * (0.08 + uRipple * 0.28) * (1.0 - smoothstep(1.5, 16.0, dist));

        // Perturbed mirror normal for grazing Fresnel sheen
        vec3 N = normalize(vec3(
          cos(dist * 1.35 - uTime * 0.85) * 0.018 * (0.5 + uRipple),
          1.0,
          cos(vWorldPos.z * 0.72 - uTime * 0.52) * 0.018 * (0.5 + uRipple)
        ));
        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.2);

        // Deep obsidian perimeter transitioning into glowing jade-green pond heart
        float abyssMask = smoothstep(19.5, 3.0, dist);
        vec3 baseCol = mix(uDeepColor, uShallowColor, abyssMask * (0.52 + clarity * 0.38) + w2 * 0.03);

        // Soft subsurface jade luminescence & organic caustic web glowing beneath the dragon's pond
        float coreGlow = exp(-dist * dist * 0.017) * (0.36 + clarity * 0.28) * breath;
        float veilSwirl = 0.5 + 0.5 * sin(vWorldPos.x * 0.25 + uTime * 0.22) * cos(vWorldPos.z * 0.27 - uTime * 0.18);
        float cA = sin(vWorldPos.x * 0.92 + vWorldPos.z * 0.64 + uTime * 0.52);
        float cB = sin(vWorldPos.x * -0.78 + vWorldPos.z * 0.88 - uTime * 0.44);
        float caustic = pow(clamp(0.5 + 0.5 * cA * cB, 0.0, 1.0), 4.0) * smoothstep(14.0, 1.5, dist) * (0.14 + clarity * 0.16);
        baseCol += uJadeGlow * (coreGlow * (0.78 + 0.32 * veilSwirl) + caustic);

        // Quiet grazing mirror reflection & subtle moonlight path from the north-east cleft
        vec3 col = mix(baseCol, uMirrorColor, clamp(fresnel * 0.58, 0.0, 0.58));
        float moonStreak = smoothstep(4.2, 0.0, abs(vWorldPos.x * 0.82 - vWorldPos.z * 0.54 + 0.8))
          * smoothstep(16.0, 0.0, dist) * (0.11 + fresnel * 0.26);
        col += uMirrorColor * moonStreak;
        col = mix(col, uJadeGlow * 0.92 + uMirrorColor * 0.35, rippleLine);
        // Ink-wash shoreline darkening around the obsidian canyon rim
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
function buildSteppingPaths(stoneMat, stoneDarkMat, woodMat, inkColor) {
  const group = new THREE.Group();
  const slabs = []; // { x, z, r, y } used by getWalkGroundHeight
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

  // Shore stepping-stone ring around the dragon's pond (where the walker begins at south z ≈ 10.6)
  const ringR = WALK_CONSTANTS.shoreRingRadius;
  const ringCount = 24;
  for (let i = 0; i < ringCount; i++) {
    const a = (i / ringCount) * Math.PI * 2;
    const x = Math.cos(a) * (ringR + (rng() - 0.5) * 0.55);
    const z = Math.sin(a) * (ringR + (rng() - 0.5) * 0.55);
    addSlab(x, z, 0.78 + rng() * 0.24, 0.14 + rng() * 0.08, rng() * Math.PI);
  }

  // Southern arrival landing pad (default first-person start point)
  addSlab(0, 10.6, 1.45, 0.24, 0.3);
  addSlab(0, 9.0, 0.95, 0.19, 1.1);
  addSlab(0, 12.1, 1.02, 0.34, 2.0);

  // Stepping-stone causeways linking every sanctuary zone to the pond center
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

    // Iljumun wooden security gate framing the courtyard approach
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
function buildParchmentLanterns(lanternPaperMat, woodMat, glowTex) {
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

    const angle = (i / (isRising ? 10 : 10)) * Math.PI * 2 + rng() * 0.5;
    const radius = isRising ? 6.2 + rng() * 13.0 : 4.8 + rng() * 9.8;
    const baseY = isRising ? 2.8 + rng() * 14.0 : 2.3 + rng() * 1.9;

    let x = Math.cos(angle) * radius;
    let z = Math.sin(angle) * radius;
    // Keep floating lanterns clear of the first-person establishing camera corridor and pavilion interiors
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

export async function createStage3D(
  canvas,
  { onZoneClick, onZoneHover, onWalkZoneChange, onProximityPrompt, onAriaApproach, onFootstep, onBellRing, theme = 'light' } = {}
) {
  const isCompact =
    window.innerWidth <= 920 ||
    Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);

  const rendererAttempts = [
    { canvas, antialias: !isCompact, powerPreference: 'default', precision: isCompact ? 'mediump' : 'highp' },
    { canvas, antialias: false, powerPreference: 'low-power', precision: 'mediump' },
    { canvas, antialias: false, alpha: false, depth: true, stencil: false },
  ];
  let renderer = null;
  let lastGlErr = null;
  for (const opts of rendererAttempts) {
    try {
      renderer = new THREE.WebGLRenderer(opts);
      break;
    } catch (err) {
      lastGlErr = err;
    }
  }
  if (!renderer) {
    throw lastGlErr || new Error('WebGLRenderer initialization failed');
  }
  const onContextLost = (ev) => {
    ev.preventDefault();
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCompact ? 1.25 : 1.5));
  const maxTexSize = renderer.capabilities?.maxTextureSize ?? 4096;
  const shadowsSupported = maxTexSize >= 2048;
  renderer.shadowMap.enabled = shadowsSupported;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  let curTheme = theme === 'night' ? 'night' : 'light';
  let pal = PALETTES[curTheme];
  scene.background = new THREE.Color(pal.skyHorizon);
  scene.fog = new THREE.FogExp2(pal.fog, pal.fogDensity);

  const camera = new THREE.PerspectiveCamera(50, 16 / 10, 0.25, 220);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = 1.38;
  controls.minPolarAngle = 0.2;
  controls.minDistance = 2.6;
  controls.maxDistance = 38;
  controls.enabled = false; // default mode is 'walk' (first-person)

  // Lighting rig (physically based r187 intensities)
  const hemi = new THREE.HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(pal.keyColor, pal.keyIntensity);
  keyLight.position.set(16, 28, -22); // spilling through the north-east obsidian cleft
  keyLight.castShadow = shadowsSupported;
  keyLight.shadow.mapSize.set(isCompact ? 1024 : 2048, isCompact ? 1024 : 2048);
  const sc = keyLight.shadow.camera;
  sc.near = 4; sc.far = 78; sc.left = -26; sc.right = 26; sc.top = 26; sc.bottom = -26;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  // Cool moonlight/jade silhouette rim light opposite keyLight so VRM/GLB avatars pop against obsidian cliffs
  const rimLight = new THREE.DirectionalLight(curTheme === 'night' ? 0x8ef2e0 : 0xdceee8, curTheme === 'night' ? 1.15 : 0.65);
  rimLight.position.set(-14, 12, 18);
  scene.add(rimLight);

  // Subtle jade-green bounce light rising from the dragon's pond heart
  const pondGlowLight = new THREE.PointLight(pal.waterJadeGlow, curTheme === 'night' ? 3.2 : 1.6, 24);
  pondGlowLight.position.set(0, 1.35, 0);
  scene.add(pondGlowLight);

  // Shared materials
  const obsidianMat = new THREE.MeshStandardMaterial({ color: pal.obsidian, roughness: 0.48, metalness: 0.12 });
  const obsidianDarkMat = new THREE.MeshStandardMaterial({ color: pal.obsidianDark, roughness: 0.44, metalness: 0.14 });
  const stoneMat = new THREE.MeshStandardMaterial({ color: pal.stone, roughness: 0.88, metalness: 0.03 });
  const stoneDarkMat = new THREE.MeshStandardMaterial({ color: pal.stoneDark, roughness: 0.82, metalness: 0.06 });
  const woodMat = new THREE.MeshStandardMaterial({ color: pal.wood, roughness: 0.86, metalness: 0.03 });
  const roofMat = new THREE.MeshStandardMaterial({ color: pal.roof, roughness: 0.68, metalness: 0.09 });
  const barkMat = new THREE.MeshStandardMaterial({ color: pal.pineBark, roughness: 0.94, metalness: 0.02 });
  const needleMat = new THREE.MeshStandardMaterial({ color: pal.pineNeedle, roughness: 0.92, metalness: 0 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd8a852, roughness: 0.34, metalness: 0.72 });
  const lanternPaperMat = new THREE.MeshStandardMaterial({
    color: pal.lanternGlow,
    emissive: new THREE.Color(pal.lanternEmissive),
    emissiveIntensity: pal.lanternIntensity,
    roughness: 0.55,
  });

  // Procedural textures (sRGB color textures)
  const mistTex = createMistCanvasTexture();
  const glowTex = createLanternGlowTexture();

  // Moon framed above the obsidian gorge cleft + receding ink-wash mountain rings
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

  // Hidden black obsidian cliff amphitheater
  const cliffs = buildObsidianCliffs(obsidianMat, obsidianDarkMat, pal.inkEdge);
  scene.add(cliffs.group);

  // Mirror-like jade-green dragon pond surface (GLSL shader with Fresnel + subsurface glow)
  const waterMat = createWaterShaderMaterial(pal);
  const waterMesh = new THREE.Mesh(new THREE.CircleGeometry(30, 72), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.y = -0.18;
  waterMesh.receiveShadow = true;
  scene.add(waterMesh);

  // Floating lotus flowers near pond center (placed in open water clear of stepping stones)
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

  // Stone stepping path & Iljumun gate
  const paths = buildSteppingPaths(stoneMat, stoneDarkMat, woodMat, pal.inkEdge);
  scene.add(paths.group);

  const modWalkSlabs = [];

  // Ground height sampler for slow grounded first-person walking
  function getWalkGroundHeight(x, z) {
    let bestH = 0.08;
    // Zone platforms
    for (const [id, zp] of Object.entries(ZONE_POS_3D)) {
      const d = Math.hypot(x - zp.x, z - zp.z);
      const rad = id === 'pond' ? 2.6 : zp.r + 0.35;
      if (d < rad) {
        bestH = Math.max(bestH, id === 'pond' ? 0.16 : zp.y + 0.09);
      }
    }
    // Stepping-stone slabs (soft blend around edges)
    for (const s of paths.slabs) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d < s.r + 0.55) {
        const w = THREE.MathUtils.clamp(1 - Math.max(0, d - s.r * 0.7) / 0.85, 0, 1);
        bestH = Math.max(bestH, THREE.MathUtils.lerp(0.08, s.y, w));
      }
    }
    // Active mod zone platforms & stepping-stone bridges
    for (const s of modWalkSlabs) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d < s.r + 0.55) {
        const w = THREE.MathUtils.clamp(1 - Math.max(0, d - s.r * 0.7) / 0.85, 0, 1);
        bestH = Math.max(bestH, THREE.MathUtils.lerp(0.08, s.y, w));
      }
    }
    return bestH;
  }

  // Build 6 sanctuary zone platforms & landmarks
  const zoneRings = new Map();
  const hitMeshes = [];
  let armillaryGroup = null;
  let cronBellPivot = null;
  const relicsGroup = new THREE.Group();
  let lastBellCount = 0;
  let bellSwingEnergy = 0;
  const lanternLights = [];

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

  // Place gnarled pine trees along banks, zones, and perched obsidian cliff ledges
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

  // Curling ink-wash mist planes drifting over water and curling around cliff bases
  const mistMat = new THREE.SpriteMaterial({
    map: mistTex,
    color: pal.mistColor,
    transparent: true,
    opacity: pal.mistOpacity,
    depthWrite: false,
  });
  const mistLayers = [];
  const mistRng = seededNoise(55331);
  for (let i = 0; i < 28; i++) {
    const m = new THREE.Sprite(mistMat);
    const isLow = i < 16;
    const ang = (i / (isLow ? 16 : 12)) * Math.PI * 2 + mistRng() * 0.45;
    const rad = isLow ? 4.5 + mistRng() * 14.5 : 17.5 + mistRng() * 7.5;
    const baseY = isLow ? 0.55 + mistRng() * 1.45 : 3.2 + mistRng() * 7.5;
    const baseW = isLow ? 8.5 + mistRng() * 7.5 : 13.0 + mistRng() * 8.5;
    m.position.set(Math.cos(ang) * rad, baseY, Math.sin(ang) * rad);
    m.scale.set(baseW, baseW * 0.46, 1);
    scene.add(m);
    mistLayers.push({
      sprite: m,
      ang,
      rad,
      baseY,
      speed: (isLow ? 0.028 : 0.015) * (i % 2 === 0 ? 1 : -1),
      phase: mistRng() * Math.PI * 2,
    });
  }

  // Faint golden parchment lanterns drifting in quiet silence
  const lanternSet = buildParchmentLanterns(lanternPaperMat, woodMat, glowTex);
  scene.add(lanternSet.group);

  // Subtle ambient ink/rain/firefly motes
  const pCount = 200;
  const pPositions = new Float32Array(pCount * 3);
  const pRng = seededNoise(12889);
  for (let i = 0; i < pCount; i++) {
    pPositions[i * 3] = (pRng() - 0.5) * 44;
    pPositions[i * 3 + 1] = pRng() * 20 + 0.6;
    pPositions[i * 3 + 2] = (pRng() - 0.5) * 44;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
  const pMat = new THREE.PointsMaterial({
    color: pal.lanternGlow,
    map: glowTex,
    size: 0.34,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const particles = new THREE.Points(pGeo, pMat);
  scene.add(particles);

  // Single-draw-call jade/gold pond fireflies (paused under prefers-reduced-motion)
  const ffCount = 40;
  const ffBase = new Float32Array(ffCount * 3);
  const ffPos = new Float32Array(ffCount * 3);
  const ffPhase = new Float32Array(ffCount);
  const ffRng = seededNoise(99217);
  for (let i = 0; i < ffCount; i++) {
    const ang = ffRng() * Math.PI * 2;
    const rad = 2.6 + ffRng() * 14.5;
    ffBase[i * 3] = Math.cos(ang) * rad;
    ffBase[i * 3 + 1] = 0.8 + ffRng() * 3.4;
    ffBase[i * 3 + 2] = Math.sin(ang) * rad;
    ffPos[i * 3] = ffBase[i * 3];
    ffPos[i * 3 + 1] = ffBase[i * 3 + 1];
    ffPos[i * 3 + 2] = ffBase[i * 3 + 2];
    ffPhase[i] = ffRng() * Math.PI * 2;
  }
  const ffGeo = new THREE.BufferGeometry();
  ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
  const ffMat = new THREE.PointsMaterial({
    color: 0x9ef7d4,
    map: glowTex,
    size: 0.42,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const fireflies = new THREE.Points(ffGeo, ffMat);
  scene.add(fireflies);

  // Aria articulated cel-shaded 3D anime avatar (VRChat-style) + floating nameplate
  const nameplateTextures = new Set();

  function drawNameplateCanvas(canvasEl, title, subtitle, accentColor = '#62d8b4') {
    const ctx = canvasEl.getContext('2d');
    const w = canvasEl.width;
    const h = canvasEl.height;
    ctx.clearRect(0, 0, w, h);

    // Rounded translucent ink pill
    const padX = 14;
    const padY = 12;
    const rx = 20;
    ctx.fillStyle = 'rgba(10, 20, 24, 0.78)';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(padX, padY, w - padX * 2, h - padY * 2, rx);
    } else {
      ctx.rect(padX, padY, w - padX * 2, h - padY * 2);
    }
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f2faf7';
    ctx.font = '700 26px "Malgun Gothic", sans-serif';
    ctx.fillText(String(title || '').slice(0, 22), w / 2, subtitle ? h * 0.39 : h * 0.5);
    if (subtitle) {
      ctx.fillStyle = accentColor;
      ctx.font = '500 18px "Malgun Gothic", sans-serif';
      ctx.fillText(String(subtitle || '').slice(0, 28), w / 2, h * 0.68);
    }
  }

  function createNameplateSprite(title, subtitle, accentColor = '#62d8b4', scaleX = 2.9, scaleY = 0.76) {
    const c = document.createElement('canvas');
    c.width = 420;
    c.height = 110;
    drawNameplateCanvas(c, title, subtitle, accentColor);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    nameplateTextures.add(tex);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(scaleX * 0.68, scaleY * 0.68, 1);
    sp.userData = { canvas: c, tex, lastKey: `${title}|${subtitle}|${accentColor}` };
    return sp;
  }

  function updateNameplateSprite(sp, title, subtitle, accentColor = '#62d8b4') {
    const key = `${title}|${subtitle}|${accentColor}`;
    if (!sp?.userData?.canvas || sp.userData.lastKey === key) return;
    drawNameplateCanvas(sp.userData.canvas, title, subtitle, accentColor);
    sp.userData.tex.needsUpdate = true;
    sp.userData.lastKey = key;
  }

  let activeAvatar = createAriaAvatar({ theme: curTheme });
  activeAvatar.group.position.set(0, 0.24, 0);
  scene.add(activeAvatar.group);
  let activeAvatarKind = 'builtin';

  async function loadCustomAvatar(url, format = 'vrm') {
    const next = await loadExternalAvatar(url, { format, renderer, theme: curTheme });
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
    const next = createAriaAvatar({ theme: curTheme });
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

  // Per-agent custom VRM / GLB avatar slots
  const agentCustomAvatars = new Map();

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
        theme: curTheme,
        showDragonAccessories: false,
        archetypeId: botArchetypeId,
      });
      // Verify entry wasn't cleared or replaced while loading
      if (agentCustomAvatars.get(botId) !== entry) {
        next.dispose?.();
        return null;
      }
      const curMesh = entityMeshes.get(botId);
      if (!curMesh) {
        next.dispose?.();
        return null;
      }
      // Remove previous procedural/custom children while preserving the nameplate sprite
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
    // Preserve the currently displayed model until a replacement loads successfully.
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

  const agentPresetOverrides = new Map();

  function setAgentPreset(botId, presetId) {
    if (!botId || (agentPresetOverrides.get(botId) || null) === (presetId || null)) return;
    if (presetId) agentPresetOverrides.set(botId, presetId);
    else agentPresetOverrides.delete(botId);
    // If the bot currently has a custom VRM uploaded, keep the VRM active until reset;
    // otherwise swap its built-in chibi archetype immediately.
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

  const REACTION_COLORS = {
    thinking: 0x38bdf8,
    working: 0xfbbf24,
    speak: 0x62d8b4,
    wave: 0x5eead4,
    celebrate: 0xf3c96b,
    error: 0xfb7185,
  };

  function createBotSpeechBubble(text, accentHex = 0x62d8b4) {
    const clean = String(text || '').trim().slice(0, 96);
    if (!clean) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    const accent = '#' + (accentHex & 0xffffff).toString(16).padStart(6, '0');

    // Wrap into max 2 lines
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
      const mat = new THREE.LineBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.9,
      });
      const line = new THREE.Line(geo, mat);
      const orbGeo = new THREE.SphereGeometry(0.14, 10, 10);
      const orbMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 });
      const orb = new THREE.Mesh(orbGeo, orbMat);
      beamGroup.add(line);
      beamGroup.add(orb);
      collabBeams.push({ line, orb, curve, geo, mat, orbGeo, orbMat, age: 0, duration: 3.2 });
    }
  }

  function createAgentBotMesh(ent) {
    const g = new THREE.Group();
    const archetype = resolveAgentArchetype(ent, agentPresetOverrides.get(ent.id));
    const colorStr = archetype?.color || ent.state?.accentColor || '#7dd3fc';
    const chibi = createAgentChibiAvatar(archetype, { theme: curTheme });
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

  let currentWorld = null;
  let hoveredZoneId = null;
  let selectedZoneId = 'pond';
  let activePreset = 'walk';
  let cameraGoal = null;
  let currentRelicCount = 0;

  // First-person grounded walking state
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
  let walkGlide = null; // { x, z, lookX, lookZ }
  const virtualMove = { x: 0, z: 0 };
  const keysPressed = new Set();

  function setVirtualMove(rightVal = 0, forwardVal = 0) {
    virtualMove.x = THREE.MathUtils.clamp(Number(rightVal) || 0, -1, 1);
    virtualMove.z = THREE.MathUtils.clamp(Number(forwardVal) || 0, -1, 1);
  }

  // Apply initial first-person camera orientation immediately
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

  function applyTheme(nextTheme) {
    curTheme = nextTheme === 'night' ? 'night' : 'light';
    pal = PALETTES[curTheme];
    scene.background = new THREE.Color(pal.skyHorizon);
    scene.fog.color.setHex(pal.fog);
    scene.fog.density = pal.fogDensity;
    obsidianMat.color.setHex(pal.obsidian);
    obsidianDarkMat.color.setHex(pal.obsidianDark);
    if (cliffs.wallMesh?.material?.color) cliffs.wallMesh.material.color.setHex(pal.obsidianDark);
    stoneMat.color.setHex(pal.stone);
    stoneDarkMat.color.setHex(pal.stoneDark);
    woodMat.color.setHex(pal.wood);
    roofMat.color.setHex(pal.roof);
    barkMat.color.setHex(pal.pineBark);
    needleMat.color.setHex(pal.pineNeedle);
    moonMesh.material.color.setHex(pal.moon);
    farMountains.material.color.setHex(pal.mountFar);
    midMountains.material.color.setHex(pal.mountMid);
    waterMat.uniforms.uDeepColor.value.setHex(pal.waterDeep);
    waterMat.uniforms.uShallowColor.value.setHex(pal.waterShallow);
    waterMat.uniforms.uJadeGlow.value.setHex(pal.waterJadeGlow);
    waterMat.uniforms.uMirrorColor.value.setHex(pal.waterMirror);
    hemi.color.setHex(pal.hemiSky);
    hemi.groundColor.setHex(pal.hemiGround);
    hemi.intensity = pal.hemiIntensity;
    keyLight.color.setHex(pal.keyColor);
    keyLight.intensity = pal.keyIntensity;
    rimLight.color.setHex(curTheme === 'night' ? 0x8ef2e0 : 0xdceee8);
    rimLight.intensity = curTheme === 'night' ? 1.15 : 0.65;
    pondGlowLight.color.setHex(pal.waterJadeGlow);
    pondGlowLight.intensity = curTheme === 'night' ? 3.2 : 1.6;
    lanternPaperMat.color.setHex(pal.lanternGlow);
    lanternPaperMat.emissive.setHex(pal.lanternEmissive);
    lanternPaperMat.emissiveIntensity = pal.lanternIntensity;
    mistMat.color.setHex(pal.mistColor);
    mistMat.opacity = pal.mistOpacity;
    pMat.color.setHex(pal.lanternGlow);
    for (const lt of lanternLights) {
      lt.color.setHex(pal.lanternGlow);
      lt.intensity = curTheme === 'night' ? 2.4 : 1.35;
    }
    activeAvatar.setTheme(curTheme);
    for (const entry of agentCustomAvatars.values()) {
      entry?.avatar?.setTheme?.(curTheme);
    }
    for (const mesh of entityMeshes.values()) {
      mesh?.userData?.chibiAvatar?.setTheme?.(curTheme);
    }
  }

  function update(world) {
    currentWorld = world;
    if (!world) return;

    waterMat.uniforms.uRipple.value = world.atmosphere?.rippleIntensity ?? 0.18;
    waterMat.uniforms.uClarity.value = world.atmosphere?.pondClarity ?? 0.9;

    const aria = world.entities.find((e) => e.id === 'aria');
    if (aria) {
      // Mood-driven subtle atmosphere tinting (pond luminescence & lantern warmth)
      const expr = aria.state?.expression || 'idle';
      const baseJade = new THREE.Color(pal.waterJadeGlow);
      if (expr === 'working') {
        baseJade.lerp(new THREE.Color(0x3ad6e8), 0.35);
      } else if (expr === 'success') {
        baseJade.lerp(new THREE.Color(0x9ee08e), 0.32);
      } else if (expr === 'resting') {
        baseJade.lerp(new THREE.Color(0x1f6b73), 0.4);
      } else if (expr === 'sweating') {
        baseJade.lerp(new THREE.Color(0xd6a656), 0.35);
      }
      waterMat.uniforms.uJadeGlow.value.copy(baseJade);
      pondGlowLight.color.copy(baseJade);
      pondGlowLight.intensity = (curTheme === 'night' ? 3.2 : 1.6) * (expr === 'success' ? 1.25 : expr === 'resting' ? 0.72 : 1.0);
      selectedZoneId = aria.zoneId;
      const zp = ZONE_POS_3D[aria.zoneId] || ZONE_POS_3D.pond;
      const isPavilionZone = aria.zoneId === 'nest' || aria.zoneId === 'archive' || aria.zoneId === 'craft';
      // Stand cleanly on top of the octagonal pavilion plinth (height ~0.36m) and slightly forward of the hanging center lantern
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

    const bellObj = world.objects.find((o) => o.id === 'obs_cron_bell');
    const bellCount = bellObj?.state?.ringCount || 0;
    if (bellCount > lastBellCount) {
      lastBellCount = bellCount;
      bellSwingEnergy = 0.55;
      onBellRing?.(bellCount);
    }

    const crafted = world.objects.filter((o) => o.kind === 'relic' && o.id.startsWith('relic_')).length;
    syncRelicCrystals(crafted);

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

    function disposeObjectTree(root) {
      if (!root) return;
      root.traverse((obj) => {
        if (obj.userData?.tex) {
          nameplateTextures.delete(obj.userData.tex);
          try { obj.userData.tex.dispose(); } catch {}
        }
        if (obj.geometry) {
          try { obj.geometry.dispose(); } catch {}
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m?.map && nameplateTextures.has(m.map)) {
              nameplateTextures.delete(m.map);
              try { m.map.dispose(); } catch {}
            }
            try { m?.dispose?.(); } catch {}
          }
        }
      });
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

    syncModOverlay(world.modOverlay || null, disposeObjectTree);
  }

  // ── Declarative Mod World Overlay & Interactive Water Ripples ──
  const modOverlayGroup = new THREE.Group();
  scene.add(modOverlayGroup);
  const modHitMeshes = [];
  const modAnimNodes = [];
  const modInteractAnchors = [];
  let lastModOverlaySig = '';

  const rippleGroup = new THREE.Group();
  scene.add(rippleGroup);
  const waterRipples = [];

  function spawnWaterRipple(x, z, colorHex = 0x62d8b4, maxScale = 2.6) {
    if (REDUCED_MOTION) return;
    if (waterRipples.length > 18) {
      const oldest = waterRipples.shift();
      rippleGroup.remove(oldest.mesh);
      oldest.geo.dispose();
      oldest.mat.dispose();
    }
    const geo = new THREE.RingGeometry(0.28, 0.36, 36);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, -0.14, z);
    rippleGroup.add(mesh);
    waterRipples.push({ mesh, geo, mat, age: 0, duration: 1.35, maxScale, baseOpacity: 0.72 });
  }

  const MOD_PALETTES = {
    'jade-bamboo': { floor: 0x184852, trim: 0x2c6e73, accent: 0x62d8b4, light: 0x7be6c8, style: 'bamboo' },
    'bamboo-mist': { floor: 0x1b423f, trim: 0x326a5a, accent: 0x7ce3b0, light: 0x93f2c4, style: 'bamboo' },
    'moonlit-tea': { floor: 0x2c3645, trim: 0x5c4a38, accent: 0xf3c96b, light: 0xffd78c, style: 'tea' },
    'celestial-jade': { floor: 0x1c354c, trim: 0x3f6e86, accent: 0x7dd3fc, light: 0x93e1ff, style: 'academy' },
    'star-archive': { floor: 0x252d47, trim: 0x58537c, accent: 0xc4b5fd, light: 0xd8ccff, style: 'academy' },
    'observatory-gold': { floor: 0x2a2f3d, trim: 0x8f7141, accent: 0xfbbf24, light: 0xffd970, style: 'observatory' },
  };

  function getModVerbForObject(o) {
    return Array.isArray(o?.affordances) && o.affordances.includes('collect') ? 'collect' : 'interact';
  }

  function getModObjectIcon(o, isLit) {
    if (isLit) return '✨';
    switch (o?.kind) {
      case 'collectible': return '🍃';
      case 'tea_table': return '🍵';
      case 'wind_chime':
      case 'shrine_bell': return '🎐';
      case 'incense':
      case 'brazier': return '🪔';
      case 'astrolabe': return '🌐';
      case 'telescope': return '🔭';
      case 'lectern': return '📜';
      case 'seal_chest': return '🗝️';
      case 'stele':
      case 'altar': return '🪨';
      default: return '🕯️';
    }
  }

  function buildModPropMesh(o, isLit, modVerb, oIdx) {
    const g = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x34464e, roughness: 0.8 });
    const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x4b3629, roughness: 0.72 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc99c4a, roughness: 0.35, metalness: 0.65 });
    const jadeMat = new THREE.MeshStandardMaterial({
      color: isLit ? 0x99f6e4 : 0x2f8f83,
      emissive: isLit ? 0x14b8a6 : 0x0f3d39,
      emissiveIntensity: isLit ? 0.65 : 0.2,
      roughness: 0.35,
    });
    const glowMat = new THREE.MeshStandardMaterial({
      color: isLit ? 0xfef08a : 0x62d8b4,
      emissive: isLit ? 0xf59e0b : 0x134e4a,
      emissiveIntensity: isLit ? 1.4 : 0.45,
      roughness: 0.25,
    });

    const tag = (mesh) => {
      mesh.userData = { modTargetId: o.id, modVerb };
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      modHitMeshes.push(mesh);
      return mesh;
    };

    if (o.kind === 'astrolabe') {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.56, 0.58, 8), stoneMat);
      base.position.y = 0.29;
      g.add(tag(base));
      const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.045, 8, 28), brassMat);
      r1.position.y = 1.25;
      g.add(tag(r1));
      const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.036, 8, 24), jadeMat);
      r2.position.y = 1.25;
      r2.rotation.x = Math.PI / 3;
      g.add(tag(r2));
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 1), glowMat);
      core.position.y = 1.25;
      g.add(tag(core));
      modAnimNodes.push({ kind: 'spin', mesh: r1, speed: isLit ? 0.9 : 0.3 });
      modAnimNodes.push({ kind: 'spinTilt', mesh: r2, speed: isLit ? -1.1 : -0.35 });
      modAnimNodes.push({ kind: 'orb', mesh: core, baseY: 1.25, phase: oIdx * 1.1 });
    } else if (o.kind === 'tea_table') {
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.1, 8), darkWoodMat);
      top.position.y = 0.42;
      g.add(tag(top));
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 0.38, 6), darkWoodMat);
      leg.position.y = 0.19;
      g.add(leg);
      const pot = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), jadeMat);
      pot.position.set(0, 0.59, 0);
      g.add(tag(pot));
      for (const side of [-0.28, 0.28]) {
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.09, 8), glowMat);
        cup.position.set(side, 0.51, 0.14);
        g.add(cup);
      }
    } else if (o.kind === 'wind_chime' || o.kind === 'shrine_bell') {
      for (const side of [-0.42, 0.42]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 1.85, 6), darkWoodMat);
        post.position.set(side, 0.925, 0);
        g.add(post);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.11, 0.14), darkWoodMat);
      beam.position.y = 1.82;
      g.add(beam);
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.22, 0.42, 10), isLit ? glowMat : brassMat);
      bell.position.y = 1.38;
      g.add(tag(bell));
      modAnimNodes.push({ kind: 'sway', mesh: bell, phase: oIdx * 1.4, amp: isLit ? 0.18 : 0.06 });
    } else if (o.kind === 'incense' || o.kind === 'brazier') {
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.24, 0.44, 8), brassMat);
      bowl.position.y = 0.52;
      g.add(tag(bowl));
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 0.34, 6), stoneMat);
      ped.position.y = 0.17;
      g.add(ped);
      const ember = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 1), glowMat);
      ember.position.y = 0.88;
      g.add(tag(ember));
      modAnimNodes.push({ kind: 'orb', mesh: ember, baseY: 0.88, phase: oIdx * 0.9 });
    } else if (o.kind === 'telescope') {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 1.05, 6), stoneMat);
      ped.position.y = 0.525;
      g.add(ped);
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 1.15, 10), brassMat);
      tube.position.set(0, 1.28, 0.12);
      tube.rotation.x = Math.PI * 0.32;
      g.add(tag(tube));
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), glowMat);
      lens.position.set(0, 1.56, 0.58);
      g.add(tag(lens));
    } else if (o.kind === 'lectern') {
      const stand = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.92, 0.32), darkWoodMat);
      stand.position.y = 0.46;
      g.add(tag(stand));
      const desk = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.08, 0.52), darkWoodMat);
      desk.position.y = 0.98;
      desk.rotation.x = -0.38;
      g.add(tag(desk));
      const book = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.05, 0.32), isLit ? glowMat : jadeMat);
      book.position.set(0, 1.04, 0.02);
      book.rotation.x = -0.38;
      g.add(tag(book));
    } else if (o.kind === 'stele' || o.kind === 'altar') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.24, 0.58), stoneMat);
      base.position.y = 0.12;
      g.add(base);
      const slab = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.48, 0.22), stoneMat);
      slab.position.y = 0.96;
      g.add(tag(slab));
      const glyph = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.88, 0.25), glowMat);
      glyph.position.y = 1.0;
      g.add(tag(glyph));
    } else if (o.kind === 'seal_chest') {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.48, 0.52), darkWoodMat);
      box.position.y = 0.24;
      g.add(tag(box));
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.1, 0.56), brassMat);
      band.position.y = 0.42;
      g.add(band);
      const seal = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0), glowMat);
      seal.position.set(0, 0.42, 0.28);
      g.add(tag(seal));
    } else if (o.kind === 'collectible') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.035, 8, 20), jadeMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.18;
      g.add(ring);
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), glowMat);
      gem.position.y = 0.92;
      g.add(tag(gem));
      modAnimNodes.push({ kind: 'orb', mesh: gem, baseY: 0.92, phase: oIdx * 1.25 });
    } else {
      // Stone pagoda lantern / lamp default
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.22, 6), stoneMat);
      foot.position.y = 0.11;
      g.add(foot);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.88, 6), stoneMat);
      shaft.position.y = 0.64;
      g.add(tag(shaft));
      const chamber = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.34, 6), glowMat);
      chamber.position.y = 1.24;
      g.add(tag(chamber));
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.32, 6), stoneMat);
      roof.position.y = 1.56;
      g.add(tag(roof));
      modAnimNodes.push({ kind: 'orb', mesh: chamber, baseY: 1.24, phase: oIdx * 1.3 });
    }
    return g;
  }

  function buildModNpcFigure(n, nIdx) {
    const robeColors = {
      gemini: 0x2dd4bf,
      aria: 0x7dd3fc,
      claude: 0xc9a684,
      codex: 0x93c5fd,
      deepseek: 0x60a5fa,
    };
    const robeColor = robeColors[n.avatarArchetype] || 0x4fd1c5;
    const g = new THREE.Group();
    const robe = new THREE.Mesh(
      new THREE.ConeGeometry(0.36, 1.02, 10),
      new THREE.MeshStandardMaterial({ color: robeColor, emissive: robeColor, emissiveIntensity: 0.18, roughness: 0.65 })
    );
    robe.position.y = 0.54;
    robe.castShadow = true;
    robe.userData = { modTargetId: n.id, modVerb: 'talk' };
    g.add(robe);
    const sash = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.045, 8, 16),
      new THREE.MeshStandardMaterial({ color: 0xf3c96b, roughness: 0.4, metalness: 0.4 })
    );
    sash.rotation.x = Math.PI / 2;
    sash.position.y = 0.78;
    g.add(sash);
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xfde6d8, roughness: 0.7 })
    );
    head.position.y = 1.2;
    head.castShadow = true;
    head.userData = { modTargetId: n.id, modVerb: 'talk' };
    g.add(head);
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.3, 0.02, 6, 20),
      new THREE.MeshBasicMaterial({ color: robeColor, transparent: true, opacity: 0.65 })
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 1.5;
    g.add(halo);
    modHitMeshes.push(robe, head);
    modAnimNodes.push({ kind: 'npc', mesh: g, baseY: g.position.y, phase: nIdx * 1.7 + 0.5 });
    return g;
  }

  function addSteppingBridge(ax, az, ay, bx, bz, by, color = 0x2a4a50) {
    const dist = Math.hypot(bx - ax, bz - az);
    if (dist < 1.2) return;
    const steps = Math.max(2, Math.min(8, Math.round(dist / 1.9)));
    for (let s = 1; s <= steps; s++) {
      const frac = s / (steps + 1);
      const sx = THREE.MathUtils.lerp(ax, bx, frac);
      const sz = THREE.MathUtils.lerp(az, bz, frac);
      const sy = THREE.MathUtils.lerp(ay, by, frac);
      const slab = new THREE.Mesh(
        new THREE.CylinderGeometry(0.68, 0.78, 0.16, 7),
        new THREE.MeshStandardMaterial({ color, roughness: 0.82 })
      );
      slab.position.set(sx, sy - 0.06, sz);
      slab.receiveShadow = true;
      modOverlayGroup.add(slab);
      modWalkSlabs.push({ x: sx, z: sz, r: 0.85, y: sy + 0.04 });
    }
  }

  function syncModOverlay(modOverlay, disposeTree) {
    const sig = JSON.stringify({
      z: (modOverlay?.zones || []).map((z) => [z.id, z.visited, z.radius || 2.9]),
      o: (modOverlay?.objects || []).map((o) => [o.id, Boolean(o.state?.lit), o.state?.count || 0, o.meshAssetUrl || null]),
      n: (modOverlay?.npcs || []).map((n) => [n.id, n.state?.count || 0, n.pos3d?.x ?? null]),
      p: (modOverlay?.disabledPlaceholders || []).map((p) => [p.modId, p.completedQuests, p.inventoryCount]),
    });
    if (sig === lastModOverlaySig) return;
    lastModOverlaySig = sig;

    while (modOverlayGroup.children.length > 0) {
      const ch = modOverlayGroup.children[0];
      modOverlayGroup.remove(ch);
      disposeTree?.(ch);
    }
    modHitMeshes.length = 0;
    modAnimNodes.length = 0;
    modInteractAnchors.length = 0;
    modWalkSlabs.length = 0;
    if (!modOverlay) return;

    const zoneMap = new Map();
    for (const z of modOverlay.zones || []) {
      const zp = z.pos3d || { x: 16, y: 0.4, z: -12 };
      const zr = Number(z.radius) || 2.9;
      const pal = MOD_PALETTES[z.ambient?.palette] || MOD_PALETTES['jade-bamboo'];
      zoneMap.set(z.id, { z, pos: zp, radius: zr, pal });

      const plat = new THREE.Mesh(
        new THREE.CylinderGeometry(zr, zr + 0.34, 0.38, 12),
        new THREE.MeshStandardMaterial({ color: pal.floor, roughness: 0.72, metalness: 0.14 })
      );
      plat.position.set(zp.x, zp.y, zp.z);
      plat.receiveShadow = true;
      plat.userData = { modZoneId: z.id };
      modOverlayGroup.add(plat);
      modHitMeshes.push(plat);
      modWalkSlabs.push({ x: zp.x, z: zp.z, r: zr + 0.25, y: zp.y + 0.19 });

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(zr - 0.18, zr + 0.12, 36),
        new THREE.MeshBasicMaterial({ color: z.visited ? 0xf3c96b : pal.accent, side: THREE.DoubleSide, transparent: true, opacity: 0.62 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(zp.x, zp.y + 0.21, zp.z);
      modOverlayGroup.add(ring);

      // Themed perimeter props per ambient.palette
      const decorCount = pal.style === 'bamboo' ? 7 : 6;
      for (let d = 0; d < decorCount; d++) {
        const ang = -Math.PI * 0.85 + (d / Math.max(1, decorCount - 1)) * Math.PI * 1.1;
        const dx = zp.x + Math.cos(ang) * (zr - 0.32);
        const dz = zp.z + Math.sin(ang) * (zr - 0.32);
        if (pal.style === 'bamboo') {
          const h = 2.6 + (d % 3) * 0.7;
          const stalk = new THREE.Mesh(
            new THREE.CylinderGeometry(0.06, 0.085, h, 6),
            new THREE.MeshStandardMaterial({ color: d % 2 ? 0x3b7d5b : 0x2d664d, roughness: 0.72 })
          );
          stalk.position.set(dx, zp.y + 0.18 + h * 0.5, dz);
          modOverlayGroup.add(stalk);
        } else {
          const post = new THREE.Mesh(
            new THREE.CylinderGeometry(0.09, 0.12, pal.style === 'tea' ? 1.5 : 1.15, 6),
            new THREE.MeshStandardMaterial({ color: pal.trim, roughness: 0.65 })
          );
          post.position.set(dx, zp.y + (pal.style === 'tea' ? 0.92 : 0.74), dz);
          modOverlayGroup.add(post);
          if (d % 2 === 0) {
            const capGlow = new THREE.Mesh(
              new THREE.SphereGeometry(0.11, 8, 8),
              new THREE.MeshBasicMaterial({ color: pal.accent })
            );
            capGlow.position.set(dx, zp.y + (pal.style === 'tea' ? 1.72 : 1.38), dz);
            modOverlayGroup.add(capGlow);
          }
        }
      }

      if (pal.style === 'observatory' || pal.style === 'academy') {
        const skyRing = new THREE.Mesh(
          new THREE.TorusGeometry(zr * 0.68, 0.035, 6, 36),
          new THREE.MeshBasicMaterial({ color: pal.accent, transparent: true, opacity: 0.32 })
        );
        skyRing.rotation.x = Math.PI / 2;
        skyRing.position.set(zp.x, zp.y + 3.2, zp.z);
        modOverlayGroup.add(skyRing);
        modAnimNodes.push({ kind: 'spin', mesh: skyRing, speed: 0.12 });
      }

      const ptLight = new THREE.PointLight(pal.light, z.visited ? 1.8 : 1.1, zr * 2.8, 1.5);
      ptLight.position.set(zp.x, zp.y + 2.4, zp.z);
      modOverlayGroup.add(ptLight);

      const plate = createNameplateSprite(`🏮 ${z.name?.ko || z.id}`, z.visited ? '방문 완료' : '모드 구역', '#' + pal.accent.toString(16).padStart(6, '0'), 2.7, 0.62);
      plate.position.set(zp.x, zp.y + 2.85, zp.z);
      modOverlayGroup.add(plate);
    }

    // Deduplicated stepping-stone bridges (pond shore + inter-zone links)
    const bridgedPairs = new Set();
    for (const [id, info] of zoneMap.entries()) {
      const { z, pos: zp, radius: zr, pal } = info;
      for (const adj of z.adjacent || []) {
        if (adj === 'pond') {
          const distZ = Math.hypot(zp.x, zp.z);
          if (distZ > WALK_CONSTANTS.shoreRingRadius + zr * 0.8) {
            const startR = WALK_CONSTANTS.shoreRingRadius + 0.4;
            const endR = distZ - zr - 0.15;
            addSteppingBridge(
              (zp.x / distZ) * startR, (zp.z / distZ) * startR, 0.14,
              (zp.x / distZ) * endR, (zp.z / distZ) * endR, zp.y + 0.04,
              pal.trim
            );
          }
        } else if (zoneMap.has(adj)) {
          const key = id < adj ? `${id}|${adj}` : `${adj}|${id}`;
          if (bridgedPairs.has(key)) continue;
          bridgedPairs.add(key);
          const other = zoneMap.get(adj);
          const dx = other.pos.x - zp.x;
          const dz = other.pos.z - zp.z;
          const d = Math.hypot(dx, dz) || 1;
          addSteppingBridge(
            zp.x + (dx / d) * (zr + 0.1), zp.z + (dz / d) * (zr + 0.1), zp.y + 0.04,
            other.pos.x - (dx / d) * (other.radius + 0.1), other.pos.z - (dz / d) * (other.radius + 0.1), other.pos.y + 0.04,
            pal.trim
          );
        }
      }
    }

    const overlayEpoch = sig;
    (modOverlay.objects || []).forEach((o, oIdx) => {
      const zInfo = zoneMap.get(o.zoneId);
      const fallback = zInfo?.pos || { x: 16, y: 0.4, z: -12 };
      const op = o.pos3d || { x: fallback.x + 1.1, y: fallback.y, z: fallback.z + 0.8 };
      const isLit = Boolean(o.state?.lit);
      const modVerb = getModVerbForObject(o);
      const icon = getModObjectIcon(o, isLit);
      const group = new THREE.Group();
      group.position.set(op.x, op.y + 0.2, op.z);
      const fallbackGroup = buildModPropMesh(o, isLit, modVerb, oIdx);
      group.add(fallbackGroup);
      modInteractAnchors.push({
        targetId: o.id,
        verb: modVerb,
        zoneId: o.zoneId,
        x: op.x,
        z: op.z,
        label: `[E] ${icon} ${o.title?.ko || o.id}`,
      });

      // Load real creator .glb prop from content-addressed /api/mods/assets/:sha256 with procedural fallback
      if (o.meshAssetUrl && sharedGlbLoader) {
        sharedGlbLoader.load(
          o.meshAssetUrl,
          (gltf) => {
            if (lastModOverlaySig !== overlayEpoch || !gltf?.scene) return;
            const model = gltf.scene;
            const box = new THREE.Box3().setFromObject(model);
            const size = new THREE.Vector3();
            box.getSize(size);
            const maxDim = Math.max(size.x, size.y, size.z, 0.001);
            const scale = 1.4 / maxDim;
            model.scale.setScalar(scale);
            const scaledBox = new THREE.Box3().setFromObject(model);
            model.position.y -= scaledBox.min.y;
            model.traverse((node) => {
              if (node.isMesh) {
                node.castShadow = true;
                node.receiveShadow = true;
                node.userData = { modTargetId: o.id, modVerb };
                modHitMeshes.push(node);
              }
            });
            fallbackGroup.visible = false;
            group.add(model);
          },
          undefined,
          () => {}
        );
      }

      const sub = isLit ? (modVerb === 'collect' ? '수집됨' : '활성화됨') : modVerb === 'collect' ? '클릭해 수집' : '클릭해 상호작용';
      const plate = createNameplateSprite(`${icon} ${o.title?.ko || o.id}`, sub, isLit ? '#f3c96b' : '#7dd3fc', 2.35, 0.54);
      plate.position.y = 2.05;
      group.add(plate);
      modOverlayGroup.add(group);
    });

    (modOverlay.npcs || []).forEach((n, nIdx) => {
      const zInfo = zoneMap.get(n.zoneId);
      const zp = zInfo?.pos || { x: 16, y: 0.4, z: -12 };
      const np = n.pos3d || { x: zp.x - 1.3, y: zp.y, z: zp.z + 1.0 };
      const group = new THREE.Group();
      group.position.set(np.x, np.y + 0.2, np.z);
      const figure = buildModNpcFigure(n, nIdx);
      group.add(figure);
      modInteractAnchors.push({
        targetId: n.id,
        verb: 'talk',
        zoneId: n.zoneId,
        x: np.x,
        z: np.z,
        label: `[E] 💬 ${n.name?.ko || n.id}와 대화`,
      });
      const plate = createNameplateSprite(`💬 ${n.name?.ko || n.id}`, '클릭해 대화', '#a6f4dc', 2.4, 0.56);
      plate.position.y = 1.98;
      group.add(plate);
      modOverlayGroup.add(group);
    });

    // Safe placeholder pillar when a previously-progressed mod is disabled
    (modOverlay.disabledPlaceholders || []).forEach((ph, idx) => {
      const stone = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.55, 0.9, 6),
        new THREE.MeshStandardMaterial({ color: 0x64748b, transparent: true, opacity: 0.55 })
      );
      stone.position.set(16 + idx * 2.5, 0.6, -12);
      modOverlayGroup.add(stone);
      const plate = createNameplateSprite(`⏸️ ${ph.title?.ko || ph.modId}`, '비활성 자리표시자 (진행도 보존)', '#94a3b8', 2.8, 0.62);
      plate.position.set(16 + idx * 2.5, 1.75, -12);
      modOverlayGroup.add(plate);
    });
  }

  function computeLookYaw(fromX, fromZ, toX, toZ) {
    return Math.atan2(-(toX - fromX), -(toZ - fromZ));
  }

  function walkToZone(zoneId) {
    const zp = ZONE_POS_3D[zoneId] || ZONE_POS_3D.pond;
    const len = Math.hypot(zp.x, zp.z);
    // Stand comfortably on the pond-facing approach edge of the target platform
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
    const m = entityMeshes.get(entityId);
    if (!m) {
      const ent = currentWorld?.entities?.find((e) => e.id === entityId);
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
    for (const [orbId, mesh] of orbMeshes.entries()) {
      if (Math.hypot(walkPos.x - mesh.position.x, walkPos.z - mesh.position.z) < 3.4) {
        return { kind: 'orb', orbId, label: '[E] 여의주 빛 모으기 ✨' };
      }
    }
    // Check nearby active mod NPCs & objects in walk mode
    for (const anchor of modInteractAnchors) {
      if (Math.hypot(walkPos.x - anchor.x, walkPos.z - anchor.z) < 3.6) {
        return {
          kind: 'mod',
          targetId: anchor.targetId,
          zoneId: anchor.zoneId,
          label: anchor.label,
        };
      }
    }
    const dAria = Math.hypot(walkPos.x - activeAvatar.group.position.x, walkPos.z - activeAvatar.group.position.z);
    if (dAria < 3.6) {
      return { kind: 'aria', label: '[E] Aria에게 인사하기', emote: 'wave' };
    }
    // Check nearby hideout agent bots for VRChat-style 1:1 chat/collab
    for (const [id, mesh] of entityMeshes.entries()) {
      const ent = mesh.userData?.entity;
      if (ent?.kind !== 'agent_bot') continue;
      if (Math.hypot(walkPos.x - mesh.position.x, walkPos.z - mesh.position.z) < 3.5) {
        return {
          kind: 'bot',
          botId: id,
          botName: ent.name,
          label: `[E] ${ent.name}에게 말 걸기 · 협업`,
        };
      }
    }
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

  function setCameraPreset(preset) {
    activePreset = preset;
    if (preset === 'walk') {
      controls.enabled = false;
      cameraGoal = null;
      // Gently face inward toward the pond/Aria if returning from far away
      if (Math.hypot(walkPos.x, walkPos.z) > WALK_CONSTANTS.maxRadius) {
        walkPos.set(WALK_CONSTANTS.startPos.x, WALK_CONSTANTS.eyeHeight + 0.24, WALK_CONSTANTS.startPos.z);
      }
      camera.rotation.order = 'YXZ';
      return;
    }

    setVirtualMove(0, 0);
    walkGlide = null;
    controls.enabled = true;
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
    const modHoverHits = raycaster.intersectObjects(modHitMeshes, false);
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
    const modHits = raycaster.intersectObjects(modHitMeshes, false);
    if (modHits.length > 0) {
      const ud = modHits[0].object.userData || {};
      const pt = modHits[0].point;
      if (pt) spawnWaterRipple(pt.x, pt.z, 0x62d8b4, 2.2);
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
    // Interactive jade ink-wash water ripple when clicking the pond surface
    const waterHits = raycaster.intersectObject(waterMesh, false);
    if (waterHits.length > 0) {
      const wp = waterHits[0].point;
      spawnWaterRipple(wp.x, wp.z, pal.waterJadeGlow, 2.8);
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

  const resize = () => {
    const rect = canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect?.width || window.innerWidth));
    const h = Math.max(200, Math.floor(rect?.height || 460));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  };
  const ro = new ResizeObserver(resize);
  if (canvas.parentElement) ro.observe(canvas.parentElement);
  resize();

  const timer = new THREE.Timer();
  timer.connect(document);
  let elapsed = 0;

  const forwardVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();
  const moveInput = new THREE.Vector3();

  renderer.setAnimationLoop(() => {
    timer.update();
    if (document.hidden) return;
    const dt = Math.min(Math.max(timer.getDelta(), 0), 0.1);
    elapsed += REDUCED_MOTION ? 0 : dt;

    waterMat.uniforms.uTime.value = elapsed;

    if (activePreset === 'walk') {
      // Smooth yaw/pitch look
      const lookAlpha = smoothFactor(12, dt);
      yaw = THREE.MathUtils.lerp(yaw, targetYaw, lookAlpha);
      pitch = THREE.MathUtils.lerp(pitch, targetPitch, lookAlpha);

      // Horizontal WASD / Arrow + mobile touch thumbstick grounded movement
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

      // Clamp walker inside the misty obsidian basin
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

      // Warm contextual proximity greeting when player walks up to Aria (45s cooldown)
      const distAria = Math.hypot(
        walkPos.x - activeAvatar.group.position.x,
        walkPos.z - activeAvatar.group.position.z
      );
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

    // Active Aria avatar update (VRM SpringBone/Expressions/LookAt or GLB mixer or built-in cel-shaded rig)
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

    // Zone ring highlight
    const ringAlpha = smoothFactor(7, dt);
    for (const [zid, ring] of zoneRings.entries()) {
      const targetOp = zid === selectedZoneId ? 0.54 : zid === hoveredZoneId ? 0.42 : 0.12;
      ring.material.opacity = THREE.MathUtils.lerp(ring.material.opacity, targetOp, ringAlpha);
      ring.material.color.setHex(zid === selectedZoneId ? 0xf3c96b : 0x62d8b4);
    }

    // Observatory armillary & bronze cron bell
    // Only rotate ArmillaryRings (keep stone ArmillaryBase planted on the Observatory floor!)
    if (armillaryGroup && !REDUCED_MOTION) {
      const ringsNode = armillaryGroup.getObjectByName('ArmillaryRings');
      if (ringsNode) {
        ringsNode.rotation.y += dt * 0.35;
      } else {
        armillaryGroup.rotation.y += dt * 0.32;
      }
    }
    if (cronBellPivot) {
      bellSwingEnergy = Math.max(0, bellSwingEnergy - dt * 0.18);
      cronBellPivot.rotation.z = REDUCED_MOTION ? 0 : Math.sin(elapsed * 5.2) * bellSwingEnergy;
    }
    if (!REDUCED_MOTION) relicsGroup.rotation.y += dt * 0.38;

    // Gentle curling ink-wash mist drift
    if (!REDUCED_MOTION) {
      for (const m of mistLayers) {
        m.ang += m.speed * dt;
        m.sprite.position.x = Math.cos(m.ang) * m.rad;
        m.sprite.position.z = Math.sin(m.ang) * m.rad;
        m.sprite.position.y = m.baseY + Math.sin(elapsed * 0.38 + m.phase) * 0.22;
      }
    }

    // Faint golden parchment lanterns drifting quietly
    for (const l of lanternSet.lanterns) {
      if (!REDUCED_MOTION) {
        const swayX = Math.sin(elapsed * l.driftSpeed + l.phase) * (l.isRising ? 0.85 : 0.45);
        const swayZ = Math.cos(elapsed * l.driftSpeed * 0.8 + l.phase) * (l.isRising ? 0.85 : 0.45);
        let y = l.baseY;
        if (l.isRising) {
          y = 1.6 + ((l.baseY - 1.6 + elapsed * l.riseSpeed) % 18.5);
        } else {
          y = l.baseY + Math.sin(elapsed * 0.65 + l.phase) * 0.18;
        }
        l.mesh.position.set(l.baseX + swayX, y, l.baseZ + swayZ);
        l.mesh.rotation.y = elapsed * 0.12 + l.phase;
      }
      l.haloMat.opacity = (l.isRising ? 0.46 : 0.6) * (0.86 + 0.14 * Math.sin(elapsed * 1.4 + l.phase));
    }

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

        // Turn head/body toward lookAt target (camera/user, aria, or collaborating bot)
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
        // Place courtyard visitors gracefully beside the tea table so they never block the Iljumun gate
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

    // Weather motes / rain
    const isRain = currentWorld?.atmosphere?.weather === 'rain' || currentWorld?.atmosphere?.weather === 'storm';
    if (!REDUCED_MOTION) {
      const arr = pGeo.attributes.position.array;
      for (let i = 0; i < pCount; i++) {
        arr[i * 3 + 1] -= dt * (isRain ? 10.5 : 0.22);
        if (arr[i * 3 + 1] < 0.2) arr[i * 3 + 1] = 20.5;
      }
      pGeo.attributes.position.needsUpdate = true;

      // Gently drifting fireflies around the jade pond
      const fArr = ffGeo.attributes.position.array;
      for (let i = 0; i < ffCount; i++) {
        const ph = ffPhase[i];
        fArr[i * 3] = ffBase[i * 3] + Math.sin(elapsed * 0.65 + ph) * 0.75;
        fArr[i * 3 + 1] = ffBase[i * 3 + 1] + Math.sin(elapsed * 1.15 + ph * 1.7) * 0.42;
        fArr[i * 3 + 2] = ffBase[i * 3 + 2] + Math.cos(elapsed * 0.58 + ph) * 0.75;
      }
      ffGeo.attributes.position.needsUpdate = true;
      ffMat.opacity = (curTheme === 'night' ? 0.85 : 0.42) * (0.78 + 0.22 * Math.sin(elapsed * 2.1));

      // Animate collectible Jade Orbs
      for (const mesh of orbMeshes.values()) {
        mesh.rotation.y += dt * 1.8;
        mesh.position.y = mesh.userData.baseY + Math.sin(elapsed * 2.8 + mesh.position.x) * 0.22;
      }

      // Gently animate active mod lantern orbs & NPC spirits
      for (const node of modAnimNodes) {
        if (!node.mesh?.parent) continue;
        if (node.kind === 'orb') {
          node.mesh.rotation.y += dt * 1.15;
          node.mesh.position.y = node.baseY + Math.sin(elapsed * 2.1 + node.phase) * 0.08;
        } else if (node.kind === 'npc') {
          node.mesh.position.y = node.baseY + Math.sin(elapsed * 1.85 + node.phase) * 0.06;
        } else if (node.kind === 'spin') {
          node.mesh.rotation.z += dt * (node.speed || 0.4);
          node.mesh.rotation.y += dt * (node.speed || 0.4) * 0.6;
        } else if (node.kind === 'spinTilt') {
          node.mesh.rotation.x += dt * (node.speed || -0.5) * 0.7;
          node.mesh.rotation.y += dt * (node.speed || -0.5);
        } else if (node.kind === 'sway') {
          node.mesh.rotation.z = Math.sin(elapsed * 1.9 + node.phase) * (node.amp || 0.1);
        }
      }
    }

    // Animate interactive jade water ripples (click / mod interaction feedback)
    for (let i = waterRipples.length - 1; i >= 0; i--) {
      const r = waterRipples[i];
      r.age += dt;
      const p = r.age / r.duration;
      if (p >= 1) {
        rippleGroup.remove(r.mesh);
        r.geo.dispose();
        r.mat.dispose();
        waterRipples.splice(i, 1);
      } else {
        const s = 0.35 + p * r.maxScale;
        r.mesh.scale.set(s, s, 1);
        r.mat.opacity = (1 - p) * (1 - p) * r.baseOpacity;
      }
    }

    if (dt > 0.001) smoothedFps = smoothedFps * 0.9 + (1 / dt) * 0.1;
    renderer.render(scene, camera);
  });

  let liveFaceTracking = null;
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

  function captureScreenshot() {
    try {
      renderer.render(scene, camera);
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  const getWalkState = () => ({
    preset: activePreset,
    x: Number(walkPos.x.toFixed(2)),
    y: Number(walkPos.y.toFixed(2)),
    z: Number(walkPos.z.toFixed(2)),
    yaw: Number(yaw.toFixed(3)),
    pitch: Number(pitch.toFixed(3)),
    zoneId: lastWalkZoneId,
  });

  let smoothedFps = 60;
  function applyGraphicsSettings(opts = {}) {
    const quality = opts.quality || 'balanced';
    const dprCap = quality === 'low' ? 1.0 : quality === 'balanced' ? 1.5 : quality === 'high' ? 2.0 : Math.min(window.devicePixelRatio || 2, 3);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    if (typeof opts.shadows === 'boolean') {
      renderer.shadowMap.enabled = opts.shadows;
      renderer.shadowMap.needsUpdate = true;
    }
    if (typeof opts.particles === 'boolean') {
      particles.visible = opts.particles;
      fireflies.visible = opts.particles;
    }
    resize();
  }

  function getRenderStats() {
    return {
      fps: Math.round(smoothedFps),
      calls: renderer.info?.render?.calls || 0,
      triangles: renderer.info?.render?.triangles || 0,
    };
  }

  const COOP_BEACON_COORDS = {
    jade: { x: -3.4, z: -2.6, color: 0x44ebb5 },
    ink: { x: 3.4, z: -2.6, color: 0x60a5fa },
    gold: { x: -3.4, z: 2.6, color: 0xf3c96b },
    moon: { x: 3.4, z: 2.6, color: 0xc084fc },
  };

  function pulseCoopBeacon(beaconId) {
    const b = COOP_BEACON_COORDS[beaconId];
    if (!b) return;
    spawnWaterRipple(b.x, b.z, b.color, 3.8);
    spawnWaterRipple(b.x, b.z, 0xffffff, 2.1);
  }

  function setAtmospherePreset(mode = 'day') {
    const m = String(mode || 'day').toLowerCase();
    if (m === 'night') {
      applyTheme('night');
      scene.fog.density = 0.021;
      keyLight.color.setHex(0xcbe8f0);
      keyLight.intensity = 2.05;
      return;
    }
    if (m === 'dusk') {
      applyTheme('night');
      scene.fog.color.setHex(0x3a2538);
      scene.fog.density = 0.024;
      keyLight.color.setHex(0xffa970);
      keyLight.intensity = 2.35;
      hemiLight.color.setHex(0xf3b8a0);
      hemiLight.intensity = 1.05;
      return;
    }
    if (m === 'rain') {
      applyTheme('night');
      scene.fog.color.setHex(0x162932);
      scene.fog.density = 0.031;
      keyLight.color.setHex(0x9fc4d4);
      keyLight.intensity = 1.55;
      return;
    }
    applyTheme('light');
    scene.fog.density = 0.021;
  }

  // Expose handle for debugging / Playwright smoke checks
  window.__yongyeon3d = {
    renderer,
    scene,
    camera,
    controls,
    ariaAvatar: activeAvatar,
    getWalkState,
    walkToZone,
    walkToAria,
    walkToEntity,
    triggerCollabBeam,
    reactBot,
    pulseCoopBeacon,
    setAtmospherePreset,
    setVirtualMove,
    loadCustomAvatar,
    resetDefaultAvatar,
    loadAgentAvatar,
    resetAgentAvatar,
    setAgentPreset,
    applyGraphicsSettings,
    getRenderStats,
    setFaceTrackingFrame,
    playMotionClip,
    getMotionState,
    setSpeechLevel,
    setAriaVisemes,
    captureScreenshot,
  };

  return {
    mode: '3d',
    update,
    resize,
    setTheme: applyTheme,
    setCameraPreset,
    walkToZone,
    walkToAria,
    walkToEntity,
    triggerCollabBeam,
    reactBot,
    pulseCoopBeacon,
    setAtmospherePreset,
    setVirtualMove,
    loadCustomAvatar,
    resetDefaultAvatar,
    loadAgentAvatar,
    resetAgentAvatar,
    setAgentPreset,
    applyGraphicsSettings,
    getRenderStats,
    setFaceTrackingFrame,
    playMotionClip,
    getMotionState,
    setSpeechLevel,
    setAriaVisemes,
    captureScreenshot,
    destroy() {
      renderer.setAnimationLoop(null);
      timer.dispose();
      ro.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointerleave', onPointerCancel);
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      controls.dispose();
      mistTex.dispose();
      glowTex.dispose();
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
      for (const tex of nameplateTextures) tex.dispose();
      scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m.dispose();
        }
      });
      renderer.dispose();
    },
  };
}
