// apps/yongyeon/src/renderers/web-play/agent-vrm-kit.js
// Bone-mounted 3D LLM-gijinka (모에화) signature accessory & proportion kit for VRM companion agents.
// Differentiates all 9 Yongyeon AI archetypes (Claude, Codex, Gemini, DeepSeek, Llama, Qwen, Mistral, Gemma, Grok)
// beyond texture recolors with distinct silhouette proportions, rim-light accents, and animated 3D props.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const AGENT_VRM_PROPORTIONS = Object.freeze({
  claude: { heightScale: 0.98, widthScale: 0.97, rimColor: 0xf5d5a7, accent: 0xd4a353 },
  codex: { heightScale: 0.95, widthScale: 0.97, rimColor: 0x93c5fd, accent: 0x3b82f6 },
  gemini: { heightScale: 0.94, widthScale: 0.96, rimColor: 0x5eead4, accent: 0x2dd4bf },
  deepseek: { heightScale: 0.94, widthScale: 0.96, rimColor: 0x93c5fd, accent: 0x38bdf8 },
  llama: { heightScale: 0.97, widthScale: 1.0, rimColor: 0xe2e8f0, accent: 0x6366f1 },
  qwen: { heightScale: 0.97, widthScale: 0.97, rimColor: 0xddd6fe, accent: 0x6366f1 },
  mistral: { heightScale: 0.94, widthScale: 0.95, rimColor: 0xfca5a5, accent: 0xdc2626 },
  gemma: { heightScale: 0.87, widthScale: 0.93, rimColor: 0x99f6e4, accent: 0x2dd4bf },
  grok: { heightScale: 0.92, widthScale: 0.97, rimColor: 0xf5d391, accent: 0xe5e0d9 },
});

// Distinct baseline VRM expression blend + idle stance personality per LLM archetype
export const AGENT_PERSONALITY_PROFILES = Object.freeze({
  claude: { stance: 'scribe_read', expr: { happy: 0.14, relaxed: 0.24, fun: 0.06 }, headTilt: 0.04 },
  codex: { stance: 'cyber_focus', expr: { happy: 0.02, relaxed: 0.08, fun: 0.0 }, headTilt: -0.01 },
  gemini: { stance: 'gemini_cheeky', expr: { happy: 0.56, relaxed: 0.06, fun: 0.44, aa: 0.2 }, headTilt: 0.1 },
  deepseek: { stance: 'abyssal_calm', expr: { happy: 0.34, relaxed: 0.16, fun: 0.24 }, headTilt: 0.06 },
  llama: { stance: 'wanderer_ease', expr: { happy: 0.2, relaxed: 0.24, fun: 0.14 }, headTilt: 0.03 },
  qwen: { stance: 'astral_poise', expr: { happy: 0.1, relaxed: 0.18, fun: 0.08 }, headTilt: -0.04 },
  mistral: { stance: 'zephyr_ready', expr: { happy: 0.28, relaxed: 0.08, fun: 0.26 }, headTilt: 0.06 },
  gemma: { stance: 'crystal_cheer', expr: { happy: 0.32, relaxed: 0.12, fun: 0.28 }, headTilt: 0.08 },
  grok: { stance: 'wanderer_ease', expr: { happy: 0.24, relaxed: 0.12, fun: 0.33 }, headTilt: -0.055 },
});

export function getAgentPersonality(archetypeId) {
  return AGENT_PERSONALITY_PROFILES[archetypeId] || AGENT_PERSONALITY_PROFILES.claude;
}

export function getAgentVrmProportion(archetypeId) {
  return AGENT_VRM_PROPORTIONS[archetypeId] || AGENT_VRM_PROPORTIONS.claude;
}

function makeCurvedHornGeo(rStart, rEnd, height, bendBack, bendOut, segments = 14) {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(bendOut * 0.45, height * 0.48, bendBack * 0.38),
    new THREE.Vector3(bendOut, height, bendBack),
  ]);
  const geo = new THREE.TubeGeometry(curve, segments, 1, 8, false);
  const pos = geo.attributes.position;
  const center = new THREE.Vector3();
  const v = new THREE.Vector3();
  const stride = 9;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, center);
    const rad = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.82)) * (t > 0.9 ? Math.cos(((t - 0.9) / 0.1) * Math.PI * 0.46) : 1);
    for (let j = 0; j < stride; j++) {
      const idx = i * stride + j;
      v.fromBufferAttribute(pos, idx).sub(center).multiplyScalar(rad).add(center);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

export function attachAgentArchetypeKit(vrm, group, avatarHeight, basis, archetypeId = 'claude', theme = 'light') {
  if (!vrm || !archetypeId) return null;
  const { fwdZ, leftX } = basis;
  const spec = getAgentVrmProportion(archetypeId);
  const isNightInit = theme === 'night';

  const disposables = [];
  const emissiveMats = [];
  const track = (obj) => {
    if (obj?.isBufferGeometry || obj?.isMaterial || obj?.isTexture) disposables.push(obj);
    return obj;
  };
  const trackEmissive = (mat, dayIntensity, nightIntensity) => {
    track(mat);
    emissiveMats.push({ mat, dayIntensity, nightIntensity });
    mat.emissiveIntensity = isNightInit ? nightIntensity : dayIntensity;
    return mat;
  };

  const headNode = vrm.humanoid?.getNormalizedBoneNode?.('head');
  const chestNode =
    vrm.humanoid?.getNormalizedBoneNode?.('upperChest') ||
    vrm.humanoid?.getNormalizedBoneNode?.('chest') ||
    vrm.humanoid?.getNormalizedBoneNode?.('spine');
  const hipsNode = vrm.humanoid?.getNormalizedBoneNode?.('hips');

  const headAcc = new THREE.Group();
  headAcc.name = `agent-head-kit-${archetypeId}`;
  if (headNode) headNode.add(headAcc);

  const chestAcc = new THREE.Group();
  chestAcc.name = `agent-chest-kit-${archetypeId}`;
  if (chestNode) chestNode.add(chestAcc);

  const tailRoot = new THREE.Group();
  tailRoot.name = `agent-tail-kit-${archetypeId}`;
  if (hipsNode) {
    tailRoot.position.set(0, -0.02, -0.095 * fwdZ);
    hipsNode.add(tailRoot);
  }

  const floatRoot = new THREE.Group();
  floatRoot.name = `agent-float-kit-${archetypeId}`;
  const floatBaseY = avatarHeight * 0.72;
  floatRoot.position.set(0.36, floatBaseY, 0.14);
  group.add(floatRoot);

  // Shared Yongyeon Dragon-Oath Jade Brooch on chest (unifies all crew members in the sanctuary)
  const jadeMat = trackEmissive(
    new THREE.MeshPhysicalMaterial({
      color: 0x5eead4,
      emissive: new THREE.Color(0x14b8a6),
      roughness: 0.16,
      metalness: 0.15,
      clearcoat: 0.85,
    }),
    0.42,
    0.88
  );
  const goldMat = track(new THREE.MeshStandardMaterial({ color: 0xe6c373, roughness: 0.28, metalness: 0.78 }));
  const silverMat = track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.82 }));

  // All companions now use authentic LLM moe accessories rather than shared dragon-oath brooches

  const addGlasses = (frameMat) => {
    if (!headNode) return;
    const lensGeo = track(new THREE.TorusGeometry(0.029, 0.0032, 8, 20));
    for (const sx of [-1, 1]) {
      const ring = new THREE.Mesh(lensGeo, frameMat);
      ring.position.set(sx * 0.038 * leftX, 0.058, 0.108 * fwdZ);
      headAcc.add(ring);
    }
    const bridge = new THREE.Mesh(track(new THREE.BoxGeometry(0.022, 0.003, 0.003)), frameMat);
    bridge.position.set(0, 0.06, 0.109 * fwdZ);
    headAcc.add(bridge);
  };

  const addHornPair = (matL, matR, { x = 0.068, y = 0.155, z = 0.015, r0 = 0.015, r1 = 0.003, h = 0.088, bendBack = -0.032, bendOut = 0.032, branched = false } = {}) => {
    if (!headNode) return;
    for (const sx of [-1, 1]) {
      const m = sx < 0 ? matL : matR;
      const geo = track(makeCurvedHornGeo(r0, r1, h, bendBack * fwdZ, sx * bendOut * leftX));
      const horn = new THREE.Mesh(geo, m);
      horn.position.set(sx * x * leftX, y, z * fwdZ);
      headAcc.add(horn);
      if (branched) {
        const branchGeo = track(makeCurvedHornGeo(r0 * 0.58, r1 * 0.7, h * 0.55, bendBack * 0.5 * fwdZ, sx * (bendOut * 1.15) * leftX, 8));
        const tine = new THREE.Mesh(branchGeo, m);
        tine.position.set(sx * (x + bendOut * 0.45) * leftX, y + h * 0.45, (z + bendBack * 0.35) * fwdZ);
        headAcc.add(tine);
      }
    }
  };

  let orbitRing = null;
  let wingL = null;
  let wingR = null;
  let hasTail = false;
  let hasFloatProp = false;
  const secondaryOrbiters = [];
  const swayStrands = [];

  const makeVerticalGradientTex = (stops) => {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    for (const [offset, color] of stops) g.addColorStop(offset, color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 128);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    track(tex);
    return tex;
  };

  const addRibbonBow = (parent, mat, pos, scale = 1.0, withTails = false) => {
    const bow = new THREE.Group();
    const wingGeo = track(new THREE.ConeGeometry(0.022 * scale, 0.044 * scale, 6));
    for (const sx of [-1, 1]) {
      const wing = new THREE.Mesh(wingGeo, mat);
      wing.rotation.z = sx * (Math.PI * 0.52);
      wing.position.x = sx * 0.022 * scale;
      wing.scale.set(0.82, 1.0, 0.45);
      bow.add(wing);
      if (withTails) {
        const tailRibbon = new THREE.Mesh(track(new THREE.BoxGeometry(0.013 * scale, 0.056 * scale, 0.005 * scale)), mat);
        tailRibbon.position.set(sx * 0.015 * scale, -0.032 * scale, -0.002);
        tailRibbon.rotation.z = sx * 0.24;
        bow.add(tailRibbon);
      }
    }
    const knot = new THREE.Mesh(track(new THREE.SphereGeometry(0.012 * scale, 8, 8)), mat);
    bow.add(knot);
    bow.position.set(pos[0], pos[1], pos[2]);
    parent.add(bow);
    return bow;
  };

  if (archetypeId === 'claude') {
    // Claude (LLM Moe Big 3): thin-rim glasses, black hair ribbon, floating gold-embossed thick hardcover book (no horns)
    const thinFrameMat = track(new THREE.MeshStandardMaterial({ color: 0x3b2f2a, roughness: 0.3, metalness: 0.72 }));
    addGlasses(thinFrameMat);

    const blackRibbonMat = track(new THREE.MeshStandardMaterial({ color: 0x1e1b1f, roughness: 0.55 }));
    if (headNode) {
      addRibbonBow(headAcc, blackRibbonMat, [0.095 * leftX, 0.142, 0.018 * fwdZ], 1.15);
    }

    // Floating thick hardcover book with gold-foil emblem
    const coverMat = track(new THREE.MeshStandardMaterial({ color: 0x2b2326, roughness: 0.52 }));
    const pageMat = track(new THREE.MeshStandardMaterial({ color: 0xf7eed8, roughness: 0.85 }));
    const book = new THREE.Group();
    const cover = new THREE.Mesh(track(new THREE.BoxGeometry(0.115, 0.15, 0.032)), coverMat);
    const pages = new THREE.Mesh(track(new THREE.BoxGeometry(0.106, 0.142, 0.026)), pageMat);
    pages.position.x = 0.005;
    const emblem = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.022, 0)), goldMat);
    emblem.position.set(0, 0.01, 0.018);
    emblem.scale.set(0.85, 1.15, 0.2);
    const border = new THREE.Mesh(track(new THREE.BoxGeometry(0.092, 0.125, 0.003)), goldMat);
    border.position.set(0, 0, 0.016);
    book.add(cover, pages, border, emblem);
    book.rotation.set(0.12, -0.35, 0.1);
    floatRoot.add(book);
    hasFloatProp = true;
  } else if (archetypeId === 'codex') {
    // GPT / Codex (LLM Moe Big 3): sleek blue tech earpiece + minimal holographic blue ring (no horns, no tail)
    const techDarkMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.65 }));
    const techBlueMat = trackEmissive(
      new THREE.MeshStandardMaterial({ color: 0x3b82f6, emissive: new THREE.Color(0x2563eb), roughness: 0.2, metalness: 0.45 }),
      0.48,
      1.05
    );
    if (headNode) {
      const pod = new THREE.Mesh(track(new THREE.BoxGeometry(0.018, 0.044, 0.026)), techDarkMat);
      pod.position.set(-0.106 * leftX, 0.056, 0.012 * fwdZ);
      headAcc.add(pod);
      const led = new THREE.Mesh(track(new THREE.BoxGeometry(0.006, 0.032, 0.012)), techBlueMat);
      led.position.set(-0.115 * leftX, 0.056, 0.014 * fwdZ);
      headAcc.add(led);
    }

    // Minimal floating blue tech node + orbit ring
    const core = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.028, 0)), techBlueMat);
    orbitRing = new THREE.Mesh(track(new THREE.TorusGeometry(0.068, 0.0042, 8, 28)), techBlueMat);
    orbitRing.rotation.x = Math.PI * 0.38;
    floatRoot.add(core, orbitRing);
    hasFloatProp = true;
  } else if (archetypeId === 'gemini') {
    // Gemini (Dogdrip LLM Big 3): clean mint twin ribbons + mint neck bow + floating pastel rainbow 4-point sparkle
    // (No primitive hair cylinders or floating chest boxes that clip through VRoid geometry)
    const mintRibbonMat = track(new THREE.MeshStandardMaterial({ color: 0x2dd4bf, roughness: 0.4 }));
    if (headNode) {
      for (const sx of [-1, 1]) {
        const bow = addRibbonBow(headAcc, mintRibbonMat, [sx * 0.105 * leftX, 0.145, -0.01 * fwdZ], 1.12, true);
        bow.rotation.z = -sx * 0.26;
      }
    }
    if (chestNode) {
      addRibbonBow(chestAcc, mintRibbonMat, [0, 0.064, 0.098 * fwdZ], 1.1, true);
    }

    // Pastel rainbow 4-point Gemini sparkle emblem + 2 orbiting mini stars
    const rainbowTex = makeVerticalGradientTex([
      [0.0, '#93c5fd'],
      [0.35, '#c4b5fd'],
      [0.7, '#f9a8d4'],
      [1.0, '#5eead4'],
    ]);
    const pastelSparkMat = trackEmissive(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: rainbowTex || null,
        emissive: new THREE.Color(0x93c5fd),
        roughness: 0.14,
        clearcoat: 0.9,
      }),
      0.56,
      1.1
    );
    const pastelPinkMat = trackEmissive(
      new THREE.MeshPhysicalMaterial({ color: 0xf9a8d4, emissive: new THREE.Color(0xec4899), roughness: 0.14, clearcoat: 0.9 }),
      0.52,
      1.05
    );
    const sparkle = new THREE.Group();
    const sGeo = track(new THREE.OctahedronGeometry(0.044, 0));
    const s1 = new THREE.Mesh(sGeo, pastelSparkMat);
    s1.scale.set(0.36, 1.65, 0.26);
    const s2 = new THREE.Mesh(sGeo, pastelSparkMat);
    s2.scale.set(1.65, 0.36, 0.26);
    sparkle.add(s1, s2);
    floatRoot.add(sparkle);

    const miniStarGeo = track(new THREE.OctahedronGeometry(0.015, 0));
    for (let i = 0; i < 2; i++) {
      const ms = new THREE.Mesh(miniStarGeo, i === 0 ? pastelPinkMat : pastelSparkMat);
      ms.userData.orbitPhase = i * Math.PI;
      ms.userData.orbitRadius = 0.082;
      floatRoot.add(ms);
      secondaryOrbiters.push(ms);
    }
    hasFloatProp = true;
  } else if (archetypeId === 'deepseek') {
    // DeepSeek-chan (Whale Maid): white frilly maid headdress, curved ahoge, side whale-fin ears + sky-blue ribbon, smooth navy whale tail
    const laceMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 }));
    const whaleNavyMat = track(new THREE.MeshStandardMaterial({ color: 0x22294d, roughness: 0.36, metalness: 0.12 }));
    const whaleBellyMat = track(new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.55 }));
    const skyBowMat = track(new THREE.MeshStandardMaterial({ color: 0x56b4e9, roughness: 0.45 }));
    const hairBlueMat = track(new THREE.MeshStandardMaterial({ color: 0x3b6fd8, roughness: 0.55 }));

    if (headNode) {
      // White frilly maid headdress arch
      const band = new THREE.Mesh(track(new THREE.TorusGeometry(0.114, 0.013, 8, 24, Math.PI * 0.92)), laceMat);
      band.position.set(0, 0.105, 0.015 * fwdZ);
      band.rotation.z = Math.PI * 0.04;
      headAcc.add(band);
      const frillGeo = track(new THREE.SphereGeometry(0.014, 8, 6));
      for (let i = 0; i < 9; i++) {
        const ang = Math.PI * 0.12 + (i / 8) * Math.PI * 0.76;
        const frill = new THREE.Mesh(frillGeo, laceMat);
        frill.position.set(Math.cos(ang) * 0.125, 0.105 + Math.sin(ang) * 0.125, 0.024 * fwdZ);
        frill.scale.set(1.0, 1.0, 0.45);
        headAcc.add(frill);
      }

      // Curved blue ahoge on crown
      const ahogeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.21, 0.01 * fwdZ),
        new THREE.Vector3(-0.028 * leftX, 0.275, 0.01 * fwdZ),
        new THREE.Vector3(-0.068 * leftX, 0.255, 0.005 * fwdZ),
      ]);
      const ahoge = new THREE.Mesh(track(new THREE.TubeGeometry(ahogeCurve, 12, 0.0045, 6, false)), hairBlueMat);
      headAcc.add(ahoge);

      // Side whale-fin ears (navy top, pale underside) + sky-blue ribbon on left fin
      const finEarGeo = track(new THREE.ConeGeometry(0.032, 0.105, 8));
      for (const sx of [-1, 1]) {
        const finEar = new THREE.Mesh(finEarGeo, whaleNavyMat);
        finEar.position.set(sx * 0.115 * leftX, 0.112, 0.004 * fwdZ);
        finEar.rotation.z = -sx * 1.18 * leftX;
        finEar.scale.set(0.85, 1.0, 0.32);
        headAcc.add(finEar);
        const belly = new THREE.Mesh(finEarGeo, whaleBellyMat);
        belly.position.set(sx * 0.115 * leftX, 0.105, 0.01 * fwdZ);
        belly.rotation.z = -sx * 1.18 * leftX;
        belly.scale.set(0.62, 0.85, 0.18);
        headAcc.add(belly);
      }
      addRibbonBow(headAcc, skyBowMat, [0.105 * leftX, 0.132, 0.022 * fwdZ], 0.95);
    }

    if (chestNode) {
      addRibbonBow(chestAcc, whaleNavyMat, [0, 0.062, 0.096 * fwdZ], 1.15);
    }

    // Smooth curved navy whale tail with twin flukes
    const tailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.06, -0.16 * fwdZ),
      new THREE.Vector3(0.04 * leftX, 0.02, -0.3 * fwdZ),
      new THREE.Vector3(0.06 * leftX, 0.14, -0.35 * fwdZ),
    ]);
    const tailStem = new THREE.Mesh(track(new THREE.TubeGeometry(tailCurve, 16, 0.034, 10, false)), whaleNavyMat);
    tailRoot.add(tailStem);
    const flukeGeo = track(new THREE.ConeGeometry(0.056, 0.16, 8));
    for (const sx of [-1, 1]) {
      const fluke = new THREE.Mesh(flukeGeo, whaleNavyMat);
      fluke.position.set((0.06 + sx * 0.052) * leftX, 0.175, -0.35 * fwdZ);
      fluke.rotation.z = -sx * 0.72 * leftX;
      fluke.scale.set(1.0, 1.0, 0.28);
      tailRoot.add(fluke);
    }
    hasTail = true;
  } else if (archetypeId === 'llama') {
    // Llama-chan: fluffy white animal ears + cozy oversized coat scarf (no horns)
    const woolMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.82 }));
    const innerEarMat = track(new THREE.MeshStandardMaterial({ color: 0xfecdd3, roughness: 0.78 }));
    const earGeo = track(new THREE.ConeGeometry(0.036, 0.095, 10));
    const innerGeo = track(new THREE.ConeGeometry(0.02, 0.064, 8));
    if (headNode) {
      for (const sx of [-1, 1]) {
        const ear = new THREE.Mesh(earGeo, woolMat);
        ear.position.set(sx * 0.084 * leftX, 0.176, 0.004 * fwdZ);
        ear.rotation.z = -sx * 0.28 * leftX;
        ear.scale.set(0.95, 1.0, 0.55);
        headAcc.add(ear);
        const inner = new THREE.Mesh(innerGeo, innerEarMat);
        inner.position.set(sx * 0.084 * leftX, 0.172, 0.016 * fwdZ);
        inner.rotation.z = -sx * 0.28 * leftX;
        inner.scale.set(0.85, 1.0, 0.35);
        headAcc.add(inner);
      }
    }
    if (chestNode) {
      const scarfMat = track(new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.78 }));
      const collarRing = new THREE.Mesh(track(new THREE.TorusGeometry(0.092, 0.022, 8, 22)), scarfMat);
      collarRing.rotation.x = Math.PI / 2;
      collarRing.position.set(0, 0.095, 0.01 * fwdZ);
      chestAcc.add(collarRing);
      const tailCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.055 * leftX, 0.085, 0.075 * fwdZ),
        new THREE.Vector3(-0.065 * leftX, -0.02, 0.095 * fwdZ),
        new THREE.Vector3(-0.05 * leftX, -0.14, 0.088 * fwdZ),
      ]);
      chestAcc.add(new THREE.Mesh(track(new THREE.TubeGeometry(tailCurve, 12, 0.018, 8, false)), scarfMat));
    }
  } else if (archetypeId === 'qwen') {
    // Qwen-chan: round blue-purple Eastern cap/badge ornament + floating folding fan (no horns)
    const qwenPurpleMat = track(new THREE.MeshStandardMaterial({ color: 0x5b4ce0, roughness: 0.42, metalness: 0.18 }));
    const qwenLightMat = track(new THREE.MeshStandardMaterial({ color: 0xe0e7ff, roughness: 0.35 }));
    if (headNode) {
      // Round side cap ornament with geometric badge
      const cap = new THREE.Mesh(track(new THREE.CylinderGeometry(0.058, 0.064, 0.026, 18)), qwenPurpleMat);
      cap.position.set(-0.065 * leftX, 0.182, 0.015 * fwdZ);
      cap.rotation.z = 0.28 * leftX;
      headAcc.add(cap);
      const badge = new THREE.Mesh(track(new THREE.TorusGeometry(0.022, 0.005, 6, 6)), qwenLightMat);
      badge.position.set(-0.07 * leftX, 0.194, 0.055 * fwdZ);
      headAcc.add(badge);
    }

    // Floating Chinese-style folding fan (扇子)
    const fanGroup = new THREE.Group();
    const fanLeaf = new THREE.Mesh(
      track(new THREE.CircleGeometry(0.115, 16, Math.PI * 0.15, Math.PI * 0.7)),
      track(new THREE.MeshStandardMaterial({ color: 0x7c6cf0, roughness: 0.45, side: THREE.DoubleSide }))
    );
    const fanRim = new THREE.Mesh(
      track(new THREE.RingGeometry(0.098, 0.116, 16, 1, Math.PI * 0.15, Math.PI * 0.7)),
      track(new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.35, metalness: 0.5, side: THREE.DoubleSide }))
    );
    fanRim.position.z = 0.002;
    const handle = new THREE.Mesh(track(new THREE.CylinderGeometry(0.006, 0.008, 0.045, 8)), goldMat);
    handle.position.y = -0.015;
    fanGroup.add(fanLeaf, fanRim, handle);
    fanGroup.rotation.z = -0.22;
    floatRoot.add(fanGroup);
    hasFloatProp = true;
  } else if (archetypeId === 'mistral') {
    // Mistral-chan: red pointed witch/mage hat with gold band + floating crimson-gold arcane ring (no horns, no wings)
    const redHatMat = track(new THREE.MeshStandardMaterial({ color: 0xc81e1e, roughness: 0.52 }));
    const darkTrimMat = track(new THREE.MeshStandardMaterial({ color: 0x450a0a, roughness: 0.55 }));
    const mageGlowMat = trackEmissive(
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: new THREE.Color(0xdc2626), roughness: 0.25, metalness: 0.4 }),
      0.45,
      0.95
    );
    if (headNode) {
      const hat = new THREE.Group();
      const brim = new THREE.Mesh(track(new THREE.CylinderGeometry(0.195, 0.205, 0.012, 24)), redHatMat);
      const cone = new THREE.Mesh(track(new THREE.ConeGeometry(0.105, 0.23, 18)), redHatMat);
      cone.position.y = 0.115;
      cone.rotation.z = -0.14 * leftX;
      const band = new THREE.Mesh(track(new THREE.TorusGeometry(0.104, 0.012, 8, 22)), darkTrimMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = 0.016;
      const buckle = new THREE.Mesh(track(new THREE.BoxGeometry(0.028, 0.024, 0.012)), goldMat);
      buckle.position.set(0, 0.018, 0.106 * fwdZ);
      hat.add(brim, cone, band, buckle);
      hat.position.set(0, 0.175, -0.008 * fwdZ);
      hat.rotation.x = -0.08 * fwdZ;
      headAcc.add(hat);
    }
    orbitRing = new THREE.Mesh(track(new THREE.TorusGeometry(0.072, 0.0045, 8, 28)), mageGlowMat);
    orbitRing.rotation.x = Math.PI * 0.42;
    const starCore = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.022, 0)), mageGlowMat);
    floatRoot.add(orbitRing, starCore);
    hasFloatProp = true;
  } else if (archetypeId === 'gemma') {
    // Gemma-chan (Gemini's petite little sister): mint side ribbon + small jewel hairpin + mint school tie + 2 orbiting mini gems (no horns, no tail)
    const mintRibbonMat = track(new THREE.MeshStandardMaterial({ color: 0x2dd4bf, roughness: 0.42 }));
    const gemMat = trackEmissive(
      new THREE.MeshPhysicalMaterial({ color: 0x5eead4, emissive: new THREE.Color(0x0d9488), roughness: 0.12, clearcoat: 1.0, transparent: true, opacity: 0.9 }),
      0.48,
      1.02
    );
    if (headNode) {
      addRibbonBow(headAcc, mintRibbonMat, [-0.102 * leftX, 0.145, 0.018 * fwdZ], 1.0);
      const pinGem = new THREE.Mesh(track(new THREE.OctahedronGeometry(0.016, 0)), gemMat);
      pinGem.position.set(0.082 * leftX, 0.135, 0.068 * fwdZ);
      pinGem.scale.set(0.75, 1.2, 0.55);
      headAcc.add(pinGem);
    }
    if (chestNode) {
      addRibbonBow(chestAcc, mintRibbonMat, [0, 0.056, 0.095 * fwdZ], 0.95);
    }
    const miniGemGeo = track(new THREE.OctahedronGeometry(0.022, 0));
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Mesh(miniGemGeo, i === 0 ? gemMat : jadeMat);
      g.userData.orbitPhase = i * Math.PI;
      g.userData.orbitRadius = 0.064;
      floatRoot.add(g);
      secondaryOrbiters.push(g);
    }
    hasFloatProp = true;
  }

  // Optional Blender-crafted GLB upgrade slot: `/models/agent_kits/<archetypeId>.glb`
  // Supports named nodes: `HeadKit`, `ChestKit`, `TailKit`, `FloatKit`. Silently keeps procedural kit if absent.
  let lastIsNight = isNightInit;
  const registerGlbEmissive = (rootObj) => {
    if (!rootObj) return;
    rootObj.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && m.emissive && m.emissive.getHex() > 0 && typeof m.emissiveIntensity === 'number') {
          const base = Math.max(0.25, m.emissiveIntensity);
          const nightI = Math.min(2.1, base * 1.7);
          emissiveMats.push({ mat: m, dayIntensity: base, nightIntensity: nightI });
          m.emissiveIntensity = lastIsNight ? nightI : base;
        }
      }
    });
  };

  if (typeof fetch === 'function') {
    const kitLoader = new GLTFLoader();
    kitLoader
      .loadAsync(`/models/agent_kits/${encodeURIComponent(archetypeId)}.glb`)
      .then((kitGltf) => {
        if (!headAcc.parent && !chestAcc.parent && !tailRoot.parent && !floatRoot.parent) return;
        const rootScene = kitGltf?.scene;
        if (!rootScene) return;
        const swapSlot = (slotGroup, nodeName, flipBasis = false) => {
          const picked = rootScene.getObjectByName(nodeName)?.clone(true);
          if (!picked || !slotGroup.parent) return;
          for (const ch of [...slotGroup.children]) slotGroup.remove(ch);
          if (flipBasis) picked.scale.set(leftX, 1, fwdZ);
          slotGroup.add(picked);
          registerGlbEmissive(picked);
        };
        swapSlot(headAcc, 'HeadKit', true);
        swapSlot(chestAcc, 'ChestKit', true);
        swapSlot(tailRoot, 'TailKit', true);
        swapSlot(floatRoot, 'FloatKit', false);
      })
      .catch(() => {
        // Keep built-in procedural 3D signature kit when custom GLB kit is not installed
      });
  }

  return {
    archetypeId,
    proportion: spec,
    setTheme(isNight) {
      lastIsNight = Boolean(isNight);
      for (const entry of emissiveMats) {
        entry.mat.emissiveIntensity = isNight ? entry.nightIntensity : entry.dayIntensity;
      }
    },
    update(dt, elapsed, { isWalking = false, reducedMotion = false } = {}) {
      const motion = reducedMotion ? 0 : 1;
      if (hasTail && motion) {
        const rate = isWalking ? 3.8 : 1.75;
        tailRoot.rotation.y = Math.sin(elapsed * rate) * (isWalking ? 0.16 : 0.09);
      }
      if (wingL && wingR && motion) {
        const flap = Math.sin(elapsed * (isWalking ? 7.5 : 3.4)) * 0.24;
        wingL.rotation.y = -0.35 - flap;
        wingR.rotation.y = 0.35 + flap;
      }
      if (hasFloatProp) {
        floatRoot.position.y = floatBaseY + (motion ? Math.sin(elapsed * 1.9) * 0.045 : 0);
        if (motion) {
          floatRoot.rotation.y += dt * 0.65;
        }
      }
      if (orbitRing && motion) {
        orbitRing.rotation.z += dt * 1.45;
      }
      if (secondaryOrbiters.length > 0 && motion) {
        for (const orb of secondaryOrbiters) {
          const ang = elapsed * 1.8 + (orb.userData.orbitPhase || 0);
          const r = orb.userData.orbitRadius || 0.07;
          orb.position.set(Math.cos(ang) * r, Math.sin(ang * 1.4) * 0.035, Math.sin(ang) * r);
          orb.rotation.y += dt * 1.8;
        }
      }
      if (swayStrands.length > 0 && motion) {
        const rate = isWalking ? 5.2 : 2.1;
        const amp = isWalking ? 0.14 : 0.055;
        for (const st of swayStrands) {
          const side = st.userData.side || 1;
          st.rotation.z = Math.sin(elapsed * rate + side * 0.5) * amp;
          st.rotation.x = isWalking ? 0.12 + Math.cos(elapsed * rate) * 0.06 : Math.sin(elapsed * 1.4) * 0.03;
        }
      }
    },
    dispose() {
      headAcc.parent?.remove(headAcc);
      chestAcc.parent?.remove(chestAcc);
      tailRoot.parent?.remove(tailRoot);
      floatRoot.parent?.remove(floatRoot);
      for (const d of disposables) d.dispose?.();
    },
  };
}
