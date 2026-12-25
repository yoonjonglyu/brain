// apps/yongyeon/src/renderers/web-play/stage-3d.js
// 3D East Asian Ink-Wash (수묵화 / 山水畵) Sansa-style Sanctuary Stage built on Three.js r187.
// Follows r187 patterns: THREE.Timer, PCFShadowMap, ACESFilmicToneMapping, SRGBColorSpace textures.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const REDUCED_MOTION =
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

const PALETTES = {
  light: {
    skyTop: 0xdce4df,
    skyHorizon: 0xf1f3ed,
    fog: 0xeaf0ec,
    fogDensity: 0.0155,
    mountFar: 0x9aa9a4,
    mountMid: 0x677976,
    mountNear: 0x3b4d4d,
    inkEdge: 0x1b282c,
    waterDeep: 0x17444e,
    waterShallow: 0x4b8e93,
    waterFoam: 0xeef5f2,
    stone: 0xd2d7d1,
    stoneDark: 0x7c8a86,
    wood: 0x5c4637,
    roof: 0x26353a,
    moon: 0xfff8e7,
    hemiSky: 0xf4f7f2,
    hemiGround: 0x4f615e,
    keyColor: 0xfff5e4,
    keyIntensity: 2.2,
    hemiIntensity: 1.05,
    lanternGlow: 0xf5b942,
    lanternIntensity: 0.9,
  },
  night: {
    skyTop: 0x061016,
    skyHorizon: 0x162f3a,
    fog: 0x0f242e,
    fogDensity: 0.019,
    mountFar: 0x1b343d,
    mountMid: 0x13262e,
    mountNear: 0x0b181f,
    inkEdge: 0x4e7985,
    waterDeep: 0x071b22,
    waterShallow: 0x1d5c66,
    waterFoam: 0x89cbd1,
    stone: 0x3e5256,
    stoneDark: 0x243337,
    wood: 0x3d2e25,
    roof: 0x152329,
    moon: 0xf9f1d8,
    hemiSky: 0x4a7b8c,
    hemiGround: 0x142228,
    keyColor: 0xcfe8f5,
    keyIntensity: 1.85,
    hemiIntensity: 0.72,
    lanternGlow: 0xffc65c,
    lanternIntensity: 2.4,
  },
};

const CAMERA_PRESETS = {
  overview: { pos: new THREE.Vector3(0, 18.5, 29), target: new THREE.Vector3(0, 1.2, 1.2) },
  pond: { pos: new THREE.Vector3(0, 8.8, 12.8), target: new THREE.Vector3(0, 0.3, 0) },
  courtyard: { pos: new THREE.Vector3(7.5, 6.2, 22.5), target: new THREE.Vector3(0, 1.1, 14) },
  follow: null, // dynamically computed from Aria's 3D position
};

function addInkContours(mesh, color = 0x1b282c, threshold = 26, opacity = 0.45) {
  const edges = new THREE.EdgesGeometry(mesh.geometry, threshold);
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color, transparent: true, opacity })
  );
  mesh.add(line);
  return line;
}

function makeZonePlatform(pos, radius, height, stoneMat, darkMat, inkColor) {
  const group = new THREE.Group();
  group.position.set(pos.x, 0, pos.z);

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.16, radius * 1.32, height + 0.55, 8),
    darkMat
  );
  base.position.y = (height - 0.55) / 2 - 0.15;
  base.receiveShadow = true;
  base.castShadow = true;
  addInkContours(base, inkColor, 28, 0.38);
  group.add(base);

  const top = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius * 1.06, 0.34, 8),
    stoneMat
  );
  top.position.y = height - 0.08;
  top.receiveShadow = true;
  top.castShadow = true;
  addInkContours(top, inkColor, 28, 0.42);
  group.add(top);

  return group;
}

function makePavilion(roofMat, woodMat, lanternMat, inkColor, scale = 1) {
  const g = new THREE.Group();
  const s = scale;

  // Four wooden pillars
  const pillarGeo = new THREE.CylinderGeometry(0.11 * s, 0.13 * s, 2.3 * s, 6);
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

  // Lower flared Korean Giwa roof eave (처마)
  const lowerRoof = new THREE.Mesh(
    new THREE.ConeGeometry(2.65 * s, 0.95 * s, 8),
    roofMat
  );
  lowerRoof.position.y = 2.65 * s;
  lowerRoof.rotation.y = Math.PI / 8;
  lowerRoof.castShadow = true;
  lowerRoof.receiveShadow = true;
  addInkContours(lowerRoof, inkColor, 18, 0.6);
  g.add(lowerRoof);

  // Upper stepped roof peak (기와 용마루)
  const upperRoof = new THREE.Mesh(
    new THREE.ConeGeometry(1.5 * s, 0.85 * s, 8),
    roofMat
  );
  upperRoof.position.y = 3.25 * s;
  upperRoof.rotation.y = Math.PI / 8;
  upperRoof.castShadow = true;
  addInkContours(upperRoof, inkColor, 18, 0.65);
  g.add(upperRoof);

  // Finial (절병통)
  const finial = new THREE.Mesh(
    new THREE.SphereGeometry(0.16 * s, 10, 10),
    lanternMat
  );
  finial.position.y = 3.75 * s;
  g.add(finial);

  // Hanging lantern inside pavilion
  const lantern = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.28 * s, 0),
    lanternMat
  );
  lantern.position.y = 1.95 * s;
  g.add(lantern);

  return { group: g, lantern };
}

function makeInkPine(woodMat, foliageMat, inkColor, scale = 1) {
  const g = new THREE.Group();
  const s = scale;
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.4 * s, 1.3 * s, 0.1 * s),
    new THREE.Vector3(-0.2 * s, 2.7 * s, -0.2 * s),
    new THREE.Vector3(0.35 * s, 3.6 * s, 0.1 * s),
  ]);
  const trunk = new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 12, 0.2 * s, 6, false), woodMat);
  trunk.castShadow = true;
  g.add(trunk);

  const puffs = [
    { p: [0.6 * s, 2.2 * s, 0.1 * s], r: 1.05 * s, sy: 0.38 },
    { p: [-0.5 * s, 2.9 * s, -0.2 * s], r: 1.2 * s, sy: 0.36 },
    { p: [0.45 * s, 3.65 * s, 0.15 * s], r: 0.95 * s, sy: 0.35 },
  ];
  for (const pf of puffs) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(pf.r, 10, 8), foliageMat);
    cap.position.set(pf.p[0], pf.p[1], pf.p[2]);
    cap.scale.set(1.25, pf.sy, 1.05);
    cap.castShadow = true;
    addInkContours(cap, inkColor, 38, 0.25);
    g.add(cap);
  }
  return g;
}

function makeMountainRing(radius, baseHeight, peakVariance, segs, color, opacity = 0.95, seed = 1) {
  const geo = new THREE.CylinderGeometry(radius, radius * 1.18, 1, segs, 1, true);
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
      const h = baseHeight + Math.max(0, ridge + 0.55) * peakVariance;
      posAttr.setY(i, h);
    } else {
      posAttr.setY(i, -2.5);
    }
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({
    color,
    side: THREE.DoubleSide,
    transparent: opacity < 1,
    opacity,
    fog: true,
  });
  return new THREE.Mesh(geo, mat);
}

function createWaterShaderMaterial(palette) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uRipple: { value: 0.2 },
      uClarity: { value: 0.9 },
      uDeepColor: { value: new THREE.Color(palette.waterDeep) },
      uShallowColor: { value: new THREE.Color(palette.waterShallow) },
      uFoamColor: { value: new THREE.Color(palette.waterFoam) },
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
      uniform vec3 uFoamColor;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        float dist = length(vWorldPos.xz);
        float radialNorm = clamp(dist / 24.0, 0.0, 1.0);
        float wave1 = sin(dist * 1.45 - uTime * (1.2 + uRipple * 1.6));
        float wave2 = sin(dist * 0.68 - uTime * 0.72 + vWorldPos.x * 0.14);
        float ring = smoothstep(0.72, 0.99, wave1) * (0.18 + uRipple * 0.42) * (1.0 - smoothstep(2.0, 18.0, dist));

        float clarityMix = clamp(uClarity, 0.0, 1.0);
        vec3 base = mix(uDeepColor, uShallowColor, (1.0 - radialNorm) * (0.35 + clarityMix * 0.52) + wave2 * 0.06);
        vec3 inkWashShore = mix(base, uDeepColor * 0.72, smoothstep(14.0, 26.0, dist));
        vec3 col = mix(inkWashShore, uFoamColor, ring * 0.48);

        // Subtle moon/sky ink sheen across pond center
        float sheen = smoothstep(11.0, 0.0, abs(vWorldPos.x * 0.7 + vWorldPos.z * 0.3)) * 0.08;
        col += uFoamColor * sheen * clarityMix;

        float alpha = 1.0 - smoothstep(32.0, 44.0, dist);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: true,
  });
}

function createBridgeMesh(a, b, woodMat, stoneMat, inkColor, isPublic = false) {
  const g = new THREE.Group();
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(1, dir.length() - 4.2);
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const segs = 12;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-len / 2, 0, 0),
    new THREE.Vector3(0, 0.95, 0),
    new THREE.Vector3(len / 2, 0, 0),
  ]);
  const deckGeo = new THREE.TubeGeometry(curve, segs, 0.78, 4, false);
  deckGeo.scale(1, 0.2, 1);
  const deck = new THREE.Mesh(deckGeo, woodMat);
  deck.castShadow = true;
  deck.receiveShadow = true;
  addInkContours(deck, inkColor, 30, 0.45);
  g.add(deck);

  // Subtle side rails
  for (const rz of [-0.62, 0.62]) {
    const railCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-len / 2, 0.45, rz),
      new THREE.Vector3(0, 1.38, rz),
      new THREE.Vector3(len / 2, 0.45, rz),
    ]);
    const rail = new THREE.Mesh(new THREE.TubeGeometry(railCurve, 10, 0.06, 5, false), stoneMat);
    g.add(rail);
  }

  // Public courtyard Iljumun gate (일주문) marking the security boundary
  if (isPublic) {
    const gate = new THREE.Group();
    const pGeo = new THREE.CylinderGeometry(0.14, 0.16, 3.0, 6);
    const leftP = new THREE.Mesh(pGeo, woodMat);
    leftP.position.set(0, 1.5, -1.05);
    const rightP = new THREE.Mesh(pGeo, woodMat);
    rightP.position.set(0, 1.5, 1.05);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 2.9), woodMat);
    beam.position.set(0, 2.95, 0);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.22, 3.35), stoneMat);
    cap.position.set(0, 3.22, 0);
    addInkContours(cap, inkColor, 20, 0.55);
    gate.add(leftP, rightP, beam, cap);
    gate.position.y = 0.65;
    g.add(gate);
  }

  g.position.set(mid.x, Math.min(a.y, b.y) * 0.45 + 0.15, mid.z);
  g.rotation.y = -Math.atan2(dir.z, dir.x);
  return g;
}

export async function createStage3D(canvas, { onZoneClick, onZoneHover, theme = 'light' } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'default' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;

  const scene = new THREE.Scene();
  let curTheme = theme === 'night' ? 'night' : 'light';
  let pal = PALETTES[curTheme];
  scene.background = new THREE.Color(pal.skyHorizon);
  scene.fog = new THREE.FogExp2(pal.fog, pal.fogDensity);

  const camera = new THREE.PerspectiveCamera(46, 16 / 10, 0.5, 220);
  camera.position.copy(CAMERA_PRESETS.overview.pos);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = 1.36;
  controls.minPolarAngle = 0.22;
  controls.minDistance = 9;
  controls.maxDistance = 42;
  controls.target.copy(CAMERA_PRESETS.overview.target);

  // Lighting rig (physically based r187 intensities)
  const hemi = new THREE.HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(pal.keyColor, pal.keyIntensity);
  keyLight.position.set(16, 26, 18);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  const sc = keyLight.shadow.camera;
  sc.near = 2; sc.far = 72; sc.left = -24; sc.right = 24; sc.top = 24; sc.bottom = -24;
  scene.add(keyLight);

  // Shared materials (mutated smoothly when switching light/night ink-wash themes)
  const stoneMat = new THREE.MeshStandardMaterial({ color: pal.stone, roughness: 0.9, metalness: 0.02 });
  const stoneDarkMat = new THREE.MeshStandardMaterial({ color: pal.stoneDark, roughness: 0.95, metalness: 0.02 });
  const woodMat = new THREE.MeshStandardMaterial({ color: pal.wood, roughness: 0.85, metalness: 0.03 });
  const roofMat = new THREE.MeshStandardMaterial({ color: pal.roof, roughness: 0.72, metalness: 0.08 });
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0x2e4e4a, roughness: 0.92, metalness: 0 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4a24c, roughness: 0.35, metalness: 0.72 });
  const lanternMat = new THREE.MeshStandardMaterial({
    color: pal.lanternGlow,
    emissive: new THREE.Color(pal.lanternGlow),
    emissiveIntensity: pal.lanternIntensity,
    roughness: 0.4,
  });

  // Ink-wash moon & layered mountain backdrop
  const moonMesh = new THREE.Mesh(
    new THREE.CircleGeometry(4.2, 32),
    new THREE.MeshBasicMaterial({ color: pal.moon, fog: false })
  );
  moonMesh.position.set(-22, 24, -52);
  moonMesh.lookAt(0, 6, 0);
  scene.add(moonMesh);

  const farMountains = makeMountainRing(62, 10, 14, 48, pal.mountFar, 0.9, 1.1);
  const midMountains = makeMountainRing(46, 6.2, 11, 42, pal.mountMid, 0.95, 2.7);
  const nearMountains = makeMountainRing(34, 2.8, 6.5, 36, pal.mountNear, 0.96, 4.3);
  scene.add(farMountains, midMountains, nearMountains);

  // Dragon Pond water surface (GLSL ink-jade shader)
  const waterMat = createWaterShaderMaterial(pal);
  const waterMesh = new THREE.Mesh(new THREE.CircleGeometry(46, 64), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.y = -0.18;
  waterMesh.receiveShadow = true;
  scene.add(waterMesh);

  // Floating lotus flowers on pond
  const lotusGroup = new THREE.Group();
  const padMat = new THREE.MeshStandardMaterial({ color: 0x2f6b63, roughness: 0.8 });
  const petalMat = new THREE.MeshStandardMaterial({ color: 0xf4e3e6, roughness: 0.65, emissive: 0x2a1418, emissiveIntensity: 0.15 });
  const lotusCoords = [
    [-2.8, 1.4], [3.2, -1.6], [1.6, 3.1], [-3.4, -2.2], [4.1, 1.8], [-1.1, -3.5],
  ];
  for (const [lx, lz] of lotusCoords) {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.72, 0.06, 12), padMat);
    pad.position.set(lx, -0.1, lz);
    lotusGroup.add(pad);
    const bloom = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.38, 6), petalMat);
    bloom.rotation.x = Math.PI;
    bloom.position.set(lx, 0.14, lz);
    lotusGroup.add(bloom);
  }
  scene.add(lotusGroup);

  // Weather particle system (mist motes / rain / starlight)
  const pCount = 240;
  const pPositions = new Float32Array(pCount * 3);
  for (let i = 0; i < pCount; i++) {
    pPositions[i * 3] = (Math.random() - 0.5) * 60;
    pPositions[i * 3 + 1] = Math.random() * 24 + 0.5;
    pPositions[i * 3 + 2] = (Math.random() - 0.5) * 56;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
  const pMat = new THREE.PointsMaterial({ color: pal.waterFoam, size: 0.22, transparent: true, opacity: 0.55 });
  const particles = new THREE.Points(pGeo, pMat);
  scene.add(particles);

  // Build 6 sanctuary islands & landmarks
  const zoneGroups = new Map();
  const zoneRings = new Map();
  const hitMeshes = [];
  const zonePos3d = {
    pond: { x: 0, y: 0, z: 0 },
    nest: { x: -11, y: 1.4, z: -9 },
    archive: { x: 11, y: 1.6, z: -9 },
    craft: { x: -12, y: 0.9, z: 7 },
    observatory: { x: 12, y: 2.6, z: 7 },
    courtyard: { x: 0, y: 0.5, z: 14 },
  };
  let armillaryGroup = null;
  let cronBellPivot = null;
  let relicsGroup = new THREE.Group();
  let lastBellCount = 0;
  let bellSwingEnergy = 0;
  let lanternLights = [];

  const registerHit = (mesh, zoneId) => {
    mesh.userData.zoneId = zoneId;
    hitMeshes.push(mesh);
  };

  for (const [id, p] of Object.entries(zonePos3d)) {
    const r = id === 'pond' ? 4.4 : id === 'courtyard' ? 3.9 : 4.2;
    const h = id === 'pond' ? 0.25 : p.y;
    const grp = id === 'pond' ? new THREE.Group() : makeZonePlatform(p, r, h, stoneMat, stoneDarkMat, pal.inkEdge);
    if (id === 'pond') grp.position.set(0, 0, 0);
    grp.userData.zoneId = id;
    scene.add(grp);
    zoneGroups.set(id, grp);

    // Selection / hover glowing ring
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r * 0.92, r * 1.08, 32),
      new THREE.MeshBasicMaterial({ color: 0x56cfe1, side: THREE.DoubleSide, transparent: true, opacity: 0.16 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(p.x, id === 'pond' ? -0.11 : h + 0.12, p.z);
    scene.add(ring);
    zoneRings.set(id, ring);

    // Hit cylinder for reliable raycasting
    const hit = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.1, r * 1.1, 4.5, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(p.x, Math.max(0.5, h) + 1.2, p.z);
    registerHit(hit, id);
    scene.add(hit);

    if (id === 'nest') {
      const pav = makePavilion(roofMat, woodMat, lanternMat, pal.inkEdge, 0.86);
      pav.group.position.set(0, h, 0);
      grp.add(pav.group);
      const pine = makeInkPine(woodMat, foliageMat, pal.inkEdge, 1.12);
      pine.position.set(-2.3, h, -1.6);
      grp.add(pine);
      const lt = new THREE.PointLight(pal.lanternGlow, 1.6, 12);
      lt.position.set(p.x, h + 2.2, p.z);
      scene.add(lt);
      lanternLights.push(lt);
    } else if (id === 'archive') {
      const pav = makePavilion(roofMat, woodMat, lanternMat, pal.inkEdge, 0.98);
      pav.group.position.set(0, h, 0);
      grp.add(pav.group);
      const lt = new THREE.PointLight(pal.lanternGlow, 1.7, 13);
      lt.position.set(p.x, h + 2.4, p.z);
      scene.add(lt);
      lanternLights.push(lt);
    } else if (id === 'craft') {
      const pav = makePavilion(roofMat, woodMat, lanternMat, pal.inkEdge, 0.92);
      pav.group.position.set(0, h, 0);
      grp.add(pav.group);
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.55, 0.85), woodMat);
      bench.position.set(0, h + 0.35, 1.3);
      bench.castShadow = true;
      grp.add(bench);
      relicsGroup.position.set(p.x, h + 1.3, p.z);
      scene.add(relicsGroup);
      const lt = new THREE.PointLight(pal.lanternGlow, 1.6, 12);
      lt.position.set(p.x, h + 2.2, p.z);
      scene.add(lt);
      lanternLights.push(lt);
    } else if (id === 'observatory') {
      // Rotating golden Armillary Sphere (혼천의)
      armillaryGroup = new THREE.Group();
      armillaryGroup.position.set(0, h + 2.2, 0);
      for (let k = 0; k < 3; k++) {
        const torus = new THREE.Mesh(new THREE.TorusGeometry(1.25 - k * 0.14, 0.055, 8, 36), goldMat);
        torus.rotation.set(k * 0.9, k * 0.65, 0);
        armillaryGroup.add(torus);
      }
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), lanternMat);
      armillaryGroup.add(core);
      grp.add(armillaryGroup);

      // Temple Cron Bell (범종) on stand
      cronBellPivot = new THREE.Group();
      cronBellPivot.position.set(-1.95, h + 2.35, 1.35);
      const standBar = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.18, 0.25), woodMat);
      standBar.position.set(-1.95, h + 2.42, 1.35);
      const sL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6), woodMat);
      sL.position.set(-2.55, h + 1.2, 1.35);
      const sR = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6), woodMat);
      sR.position.set(-1.35, h + 1.2, 1.35);
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.56, 1.05, 16), goldMat);
      bell.position.y = -0.78;
      bell.castShadow = true;
      cronBellPivot.add(bell);
      grp.add(standBar, sL, sR, cronBellPivot);
    } else if (id === 'pond') {
      // Central Mirror Stone (수면 거울 돌)
      const mirrorStone = new THREE.Mesh(new THREE.DodecahedronGeometry(1.05, 0), stoneDarkMat);
      mirrorStone.scale.set(1.3, 0.45, 1.15);
      mirrorStone.position.set(0, 0.08, 0);
      addInkContours(mirrorStone, pal.inkEdge, 22, 0.5);
      grp.add(mirrorStone);
    } else if (id === 'courtyard') {
      // Timber pier + tea table
      const teaTable = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.85, 0.36, 8), woodMat);
      teaTable.position.set(0, h + 0.28, 0);
      addInkContours(teaTable, pal.inkEdge, 24, 0.45);
      grp.add(teaTable);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.11, 0.18, 10), stoneMat);
      cup.position.set(0.28, h + 0.54, 0.1);
      grp.add(cup);
      const guestbook = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.72), lanternMat);
      guestbook.position.set(-0.35, h + 0.5, -0.15);
      grp.add(guestbook);
    }
  }

  // Curved arched wooden bridges connecting sanctuary zones
  const bridgePairs = [
    ['nest', 'pond', false],
    ['archive', 'pond', false],
    ['craft', 'pond', false],
    ['observatory', 'pond', false],
    ['courtyard', 'pond', true], // 일주문 (Iljumun security gate)
  ];
  for (const [aId, bId, isPublic] of bridgePairs) {
    const a = zonePos3d[aId];
    const b = zonePos3d[bId];
    scene.add(
      createBridgeMesh(
        new THREE.Vector3(a.x, a.y, a.z),
        new THREE.Vector3(b.x, b.y, b.z),
        woodMat,
        stoneMat,
        pal.inkEdge,
        isPublic
      )
    );
  }

  // Aria 3D sprite (sRGB texture + soft halo ring)
  const texLoader = new THREE.TextureLoader();
  const spriteTextures = new Map();
  const loadAriaTex = (expr) => {
    const key = expr || 'idle';
    if (!spriteTextures.has(key)) {
      const tex = texLoader.load(`/api/assets/aria/${key}.png`);
      tex.colorSpace = THREE.SRGBColorSpace;
      spriteTextures.set(key, tex);
    }
    return spriteTextures.get(key);
  };
  const ariaMat = new THREE.SpriteMaterial({ map: loadAriaTex('idle'), transparent: true });
  const ariaSprite = new THREE.Sprite(ariaMat);
  ariaSprite.scale.set(3.2, 3.2, 1);
  ariaSprite.position.set(0, 2.0, 0);
  scene.add(ariaSprite);

  const ariaTarget = new THREE.Vector3(0, 2.0, 0);
  const ariaHalo = new THREE.Mesh(
    new THREE.RingGeometry(0.9, 1.15, 24),
    new THREE.MeshBasicMaterial({ color: 0x56cfe1, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
  );
  ariaHalo.rotation.x = -Math.PI / 2;
  scene.add(ariaHalo);

  // Dynamic spirits & visitors containers
  const entityMeshes = new Map();
  const entityGroup = new THREE.Group();
  scene.add(entityGroup);

  let currentWorld = null;
  let hoveredZoneId = null;
  let selectedZoneId = 'pond';
  let activePreset = 'overview';
  let cameraGoal = null;
  let currentRelicCount = 0;

  function syncRelicCrystals(count) {
    if (count === currentRelicCount) return;
    currentRelicCount = count;
    while (relicsGroup.children.length > 0) relicsGroup.remove(relicsGroup.children[0]);
    const cap = Math.min(8, count);
    for (let i = 0; i < cap; i++) {
      const ang = (i / Math.max(1, cap)) * Math.PI * 2;
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), lanternMat);
      crystal.position.set(Math.cos(ang) * 1.9, 0.25 + (i % 2) * 0.35, Math.sin(ang) * 1.9);
      relicsGroup.add(crystal);
    }
  }

  function applyTheme(nextTheme) {
    curTheme = nextTheme === 'night' ? 'night' : 'light';
    pal = PALETTES[curTheme];
    scene.background = new THREE.Color(pal.skyHorizon);
    scene.fog.color.setHex(pal.fog);
    scene.fog.density = pal.fogDensity;
    stoneMat.color.setHex(pal.stone);
    stoneDarkMat.color.setHex(pal.stoneDark);
    woodMat.color.setHex(pal.wood);
    roofMat.color.setHex(pal.roof);
    moonMesh.material.color.setHex(pal.moon);
    farMountains.material.color.setHex(pal.mountFar);
    midMountains.material.color.setHex(pal.mountMid);
    nearMountains.material.color.setHex(pal.mountNear);
    waterMat.uniforms.uDeepColor.value.setHex(pal.waterDeep);
    waterMat.uniforms.uShallowColor.value.setHex(pal.waterShallow);
    waterMat.uniforms.uFoamColor.value.setHex(pal.waterFoam);
    hemi.color.setHex(pal.hemiSky);
    hemi.groundColor.setHex(pal.hemiGround);
    hemi.intensity = pal.hemiIntensity;
    keyLight.color.setHex(pal.keyColor);
    keyLight.intensity = pal.keyIntensity;
    lanternMat.color.setHex(pal.lanternGlow);
    lanternMat.emissive.setHex(pal.lanternGlow);
    lanternMat.emissiveIntensity = pal.lanternIntensity;
    pMat.color.setHex(pal.waterFoam);
    for (const lt of lanternLights) {
      lt.color.setHex(pal.lanternGlow);
      lt.intensity = curTheme === 'night' ? 2.8 : 1.1;
    }
  }

  function update(world) {
    currentWorld = world;
    if (!world) return;

    waterMat.uniforms.uRipple.value = world.atmosphere?.rippleIntensity ?? 0.2;
    waterMat.uniforms.uClarity.value = world.atmosphere?.pondClarity ?? 0.9;

    const aria = world.entities.find((e) => e.id === 'aria');
    if (aria) {
      selectedZoneId = aria.zoneId;
      const zp = zonePos3d[aria.zoneId] || zonePos3d.pond;
      const baseH = aria.zoneId === 'pond' ? 0.3 : zp.y;
      ariaTarget.set(zp.x, baseH + 1.95, zp.z);
      const nextTex = loadAriaTex(aria.state?.expression);
      if (ariaMat.map !== nextTex) {
        ariaMat.map = nextTex;
        ariaMat.needsUpdate = true;
      }
    }

    // Ring cron bell if count incremented
    const bellObj = world.objects.find((o) => o.id === 'obs_cron_bell');
    const bellCount = bellObj?.state?.ringCount || 0;
    if (bellCount > lastBellCount) {
      lastBellCount = bellCount;
      bellSwingEnergy = 0.55;
    }

    // Update orbiting relics in craft workshop
    const crafted = world.objects.filter((o) => o.kind === 'relic' && o.id.startsWith('relic_')).length;
    syncRelicCrystals(crafted);

    // Sync spirit & visitor meshes
    const aliveIds = new Set();
    for (const e of world.entities) {
      if (e.id === 'aria') continue;
      aliveIds.add(e.id);
      let mesh = entityMeshes.get(e.id);
      if (!mesh) {
        if (e.kind === 'spirit') {
          mesh = new THREE.Mesh(
            new THREE.SphereGeometry(0.42, 12, 12),
            new THREE.MeshBasicMaterial({ color: 0xf6c453 })
          );
          const halo = new THREE.Mesh(
            new THREE.SphereGeometry(0.72, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0xf6c453, transparent: true, opacity: 0.22 })
          );
          mesh.add(halo);
        } else {
          const isPending = Boolean(e.state?.pendingApproval);
          mesh = new THREE.Mesh(
            new THREE.CapsuleGeometry(0.36, 0.72, 6, 12),
            new THREE.MeshStandardMaterial({
              color: isPending ? 0xe5a13b : 0x3ea67d,
              emissive: isPending ? 0x6b4300 : 0x0d3b29,
              emissiveIntensity: 0.45,
            })
          );
        }
        entityMeshes.set(e.id, mesh);
        entityGroup.add(mesh);
      } else if (e.kind === 'visitor' && mesh.material?.color) {
        const isPending = Boolean(e.state?.pendingApproval);
        mesh.material.color.setHex(isPending ? 0xe5a13b : 0x3ea67d);
      }
      mesh.userData = { entity: e, zoneId: e.zoneId };
    }

    for (const [id, mesh] of Array.from(entityMeshes.entries())) {
      if (!aliveIds.has(id)) {
        entityGroup.remove(mesh);
        entityMeshes.delete(id);
      }
    }
  }

  function setCameraPreset(preset) {
    activePreset = preset;
    if (preset === 'follow') {
      cameraGoal = {
        pos: new THREE.Vector3(ariaTarget.x + 6, ariaTarget.y + 5.8, ariaTarget.z + 9.5),
        target: ariaTarget.clone(),
      };
    } else if (CAMERA_PRESETS[preset]) {
      cameraGoal = {
        pos: CAMERA_PRESETS[preset].pos.clone(),
        target: CAMERA_PRESETS[preset].target.clone(),
      };
    }
  }

  // Raycaster for click & hover
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pointerDownPos = { x: 0, y: 0 };

  const getPointerNDC = (ev) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    pointer.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
  };

  const onPointerDown = (ev) => { pointerDownPos = { x: ev.clientX, y: ev.clientY }; cameraGoal = null; };
  const onPointerMove = (ev) => {
    getPointerNDC(ev);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(hitMeshes, false);
    const nextHover = hits[0]?.object?.userData?.zoneId || null;
    if (nextHover !== hoveredZoneId) {
      hoveredZoneId = nextHover;
      canvas.style.cursor = hoveredZoneId ? 'pointer' : 'grab';
      onZoneHover?.(hoveredZoneId, ev);
    }
  };
  const onPointerUp = (ev) => {
    if (Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y) > 6) return;
    getPointerNDC(ev);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(hitMeshes, false);
    const zoneId = hits[0]?.object?.userData?.zoneId;
    if (zoneId) onZoneClick?.(zoneId);
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);

  // ResizeObserver handles hidden-tab -> visible-tab transitions reliably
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

  renderer.setAnimationLoop(() => {
    timer.update();
    const dt = Math.min(Math.max(timer.getDelta(), 0), 0.1);
    elapsed += REDUCED_MOTION ? 0 : dt;

    waterMat.uniforms.uTime.value = elapsed;

    // Smooth camera preset transition
    if (cameraGoal) {
      camera.position.lerp(cameraGoal.pos, Math.min(1, dt * 4.5));
      controls.target.lerp(cameraGoal.target, Math.min(1, dt * 4.5));
      if (camera.position.distanceTo(cameraGoal.pos) < 0.08) cameraGoal = null;
    }

    // Smooth Aria glide & subtle breathing motion
    ariaSprite.position.lerp(ariaTarget, Math.min(1, dt * 3.8));
    const bob = REDUCED_MOTION ? 0 : Math.sin(elapsed * 2.1) * 0.12;
    ariaSprite.position.y = THREE.MathUtils.lerp(ariaSprite.position.y, ariaTarget.y + bob, 0.25);
    ariaHalo.position.set(ariaSprite.position.x, ariaSprite.position.y - 1.55 - bob, ariaSprite.position.z);

    // Zone ring highlight
    for (const [zid, ring] of zoneRings.entries()) {
      const targetOp = zid === selectedZoneId ? 0.62 : zid === hoveredZoneId ? 0.45 : 0.14;
      ring.material.opacity = THREE.MathUtils.lerp(ring.material.opacity, targetOp, 0.12);
      ring.material.color.setHex(zid === selectedZoneId ? 0xf6c453 : 0x56cfe1);
    }

    // Observatory armillary & temple cron bell
    if (armillaryGroup && !REDUCED_MOTION) {
      armillaryGroup.rotation.y += dt * 0.35;
      armillaryGroup.children[0].rotation.x += dt * 0.22;
    }
    if (cronBellPivot) {
      bellSwingEnergy = Math.max(0, bellSwingEnergy - dt * 0.18);
      cronBellPivot.rotation.z = REDUCED_MOTION ? 0 : Math.sin(elapsed * 5.2) * bellSwingEnergy;
    }
    if (!REDUCED_MOTION) {
      relicsGroup.rotation.y += dt * 0.4;
    }

    // Animate spirits & visitors smoothly
    let idx = 0;
    for (const mesh of entityMeshes.values()) {
      idx++;
      const ent = mesh.userData.entity;
      const zp = zonePos3d[ent?.zoneId] || zonePos3d.pond;
      const baseH = ent?.zoneId === 'pond' ? 0.4 : zp.y;
      if (ent?.kind === 'spirit') {
        const orbitAng = elapsed * 0.8 + idx * 1.9;
        mesh.position.set(
          zp.x + Math.cos(orbitAng) * (ent.zoneId === 'pond' ? 3.2 : 2.3),
          baseH + 2.2 + Math.sin(elapsed * 2.4 + idx) * 0.35,
          zp.z + Math.sin(orbitAng) * (ent.zoneId === 'pond' ? 3.2 : 2.3)
        );
      } else {
        mesh.position.set(
          zp.x + Math.sin(idx * 1.4) * 1.4,
          baseH + 0.85,
          zp.z + Math.cos(idx * 1.4) * 1.1
        );
      }
    }

    // Ambient weather drift
    const isRain = currentWorld?.atmosphere?.weather === 'rain' || currentWorld?.atmosphere?.weather === 'storm';
    if (!REDUCED_MOTION) {
      const arr = pGeo.attributes.position.array;
      for (let i = 0; i < pCount; i++) {
        arr[i * 3 + 1] -= dt * (isRain ? 11.5 : 0.28);
        if (arr[i * 3 + 1] < 0.2) arr[i * 3 + 1] = 24;
      }
      pGeo.attributes.position.needsUpdate = true;
    }

    controls.update();
    renderer.render(scene, camera);
  });

  // Expose handle for debugging / Playwright smoke checks
  window.__yongyeon3d = { renderer, scene, camera, controls };

  return {
    mode: '3d',
    update,
    resize,
    setTheme: applyTheme,
    setCameraPreset,
    destroy() {
      renderer.setAnimationLoop(null);
      timer.dispose();
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      renderer.dispose();
    },
  };
}
