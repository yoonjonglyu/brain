// apps/yongyeon/src/renderers/web-play/agent-avatars.js
// Built-in zero-download 3D chibi-anime preset pack for Yongyeon teammates & external AI agents.
// Inspired by 2D AI-tan / model-gijinka community culture (frontier + open-weight archetypes),
// styled as original ink-wash / cyberpunk companions without trademarked logos.

import * as THREE from 'three';

export const AGENT_ARCHETYPES = [
  {
    id: 'claude',
    family: 'frontier',
    icon: '📚',
    ko: '서기관 (Claude)',
    en: 'Scribe (Claude)',
    color: '#d97757',
    hairTop: '#e89b78',
    hairTip: '#b85638',
    eyeLeft: '#c26a32',
    eyeRight: '#c26a32',
    outfitMain: '#e8dcc8',
    outfitTrim: '#3b2f2f',
    accent: '#f59e0b',
    accessory: 'glasses_spark',
    scale: 0.96,
  },
  {
    id: 'codex',
    family: 'frontier',
    icon: '🎧',
    ko: '코덱스 (GPT)',
    en: 'Codex (GPT)',
    color: '#10b981',
    hairTop: '#d7ebe5',
    hairTip: '#10b981',
    eyeLeft: '#059669',
    eyeRight: '#10b981',
    outfitMain: '#18242b',
    outfitTrim: '#10b981',
    accent: '#34d399',
    accessory: 'headset_visor',
    scale: 0.96,
  },
  {
    id: 'gemini',
    family: 'frontier',
    icon: '✦',
    ko: '성좌 (Gemini)',
    en: 'Starlight (Gemini)',
    color: '#6366f1',
    hairTop: '#7aa6ff',
    hairTip: '#7c3aed',
    eyeLeft: '#2563eb',
    eyeRight: '#06b6d4',
    outfitMain: '#1e2444',
    outfitTrim: '#a5b4fc',
    accent: '#38bdf8',
    accessory: 'star_prism',
    scale: 0.96,
  },
  {
    id: 'deepseek',
    family: 'open',
    icon: '🐋',
    ko: '심해 (DeepSeek)',
    en: 'Abyssal (DeepSeek)',
    color: '#2563eb',
    hairTop: '#3b82f6',
    hairTip: '#1d4ed8',
    eyeLeft: '#0284c7',
    eyeRight: '#0284c7',
    outfitMain: '#eff6ff',
    outfitTrim: '#1e3a8a',
    accent: '#38bdf8',
    accessory: 'whale_glasses',
    scale: 0.95,
  },
  {
    id: 'llama',
    family: 'open',
    icon: '🦙',
    ko: '유랑 (Llama)',
    en: 'Wanderer (Llama)',
    color: '#4f46e5',
    hairTop: '#f3efe6',
    hairTip: '#6366f1',
    eyeLeft: '#b45309',
    eyeRight: '#b45309',
    outfitMain: '#312e81',
    outfitTrim: '#e0e7ff',
    accent: '#818cf8',
    accessory: 'llama_ears_scarf',
    scale: 0.96,
  },
  {
    id: 'qwen',
    family: 'open',
    icon: '📜',
    ko: '천문 (Qwen)',
    en: 'Astral (Qwen)',
    color: '#7c3aed',
    hairTop: '#4c1d95',
    hairTip: '#8b5cf6',
    eyeLeft: '#d97706',
    eyeRight: '#d97706',
    outfitMain: '#2e1065',
    outfitTrim: '#fbbf24',
    accent: '#c084fc',
    accessory: 'scroll_collar',
    scale: 0.96,
  },
  {
    id: 'mistral',
    family: 'open',
    icon: '🌬️',
    ko: '질풍 (Mistral)',
    en: 'Zephyr (Mistral)',
    color: '#f97316',
    hairTop: '#fbbf24',
    hairTip: '#ea580c',
    eyeLeft: '#d97706',
    eyeRight: '#ea580c',
    outfitMain: '#292524',
    outfitTrim: '#f97316',
    accent: '#facc15',
    accessory: 'wind_scarf',
    scale: 0.95,
  },
  {
    id: 'gemma',
    family: 'open',
    icon: '💎',
    ko: '수정 (Gemma)',
    en: 'Crystal (Gemma)',
    color: '#14b8a6',
    hairTop: '#a7f3d0',
    hairTip: '#38bdf8',
    eyeLeft: '#0d9488',
    eyeRight: '#0284c7',
    outfitMain: '#ecfeff',
    outfitTrim: '#14b8a6',
    accent: '#5eead4',
    accessory: 'crystal_tiara',
    scale: 0.89,
  },
];

const ARCHETYPE_BY_ID = new Map(AGENT_ARCHETYPES.map((a) => [a.id, a]));

export function getAgentArchetype(id) {
  return ARCHETYPE_BY_ID.get(id) || AGENT_ARCHETYPES[0];
}

export function resolveAgentArchetype(entity, overrideId = null) {
  if (overrideId && ARCHETYPE_BY_ID.has(overrideId)) {
    return ARCHETYPE_BY_ID.get(overrideId);
  }
  const hay = [
    entity?.id || '',
    entity?.name || '',
    entity?.state?.role || '',
    entity?.state?.bio || '',
    entity?.provenance || '',
  ]
    .join(' ')
    .toLowerCase();

  if (/\b(claude|anthropic|sonnet|opus|haiku)\b|클로드|서기관/.test(hay)) return ARCHETYPE_BY_ID.get('claude');
  if (/\b(codex|gpt|openai|chatgpt|o1|o3|o4)\b|코덱스/.test(hay)) return ARCHETYPE_BY_ID.get('codex');
  if (/\b(gemini|google|deepmind)\b|제미나이|제미니|성좌/.test(hay)) return ARCHETYPE_BY_ID.get('gemini');
  if (/\b(deepseek|r1)\b|딥시크|심해/.test(hay)) return ARCHETYPE_BY_ID.get('deepseek');
  if (/\b(llama|meta|ollama)\b|라마|유랑/.test(hay)) return ARCHETYPE_BY_ID.get('llama');
  if (/\b(qwen|tongyi|alibaba)\b|큐원|천문/.test(hay)) return ARCHETYPE_BY_ID.get('qwen');
  if (/\b(mistral|mixtral|codestral)\b|미스트랄|질풍/.test(hay)) return ARCHETYPE_BY_ID.get('mistral');
  if (/\b(gemma)\b|젬마|수정/.test(hay)) return ARCHETYPE_BY_ID.get('gemma');

  // Deterministic spread across the 8 archetypes for generic bots
  const seedStr = String(entity?.id || entity?.name || 'bot');
  let h = 0;
  for (let i = 0; i < seedStr.length; i++) h = (h * 31 + seedStr.charCodeAt(i)) >>> 0;
  return AGENT_ARCHETYPES[h % AGENT_ARCHETYPES.length];
}

let sharedToonGrad = null;
function getToonGradientMap() {
  if (sharedToonGrad) return sharedToonGrad;
  const data = new Uint8Array([146, 150, 165, 255, 214, 218, 228, 255, 255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedToonGrad = tex;
  return tex;
}

function createChibiFaceTexture(spec) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const draw = (blink = 0) => {
    ctx.fillStyle = '#fff1e6';
    ctx.fillRect(0, 0, 256, 256);

    // Soft rosy cheek blush
    for (const cx of [78, 178]) {
      const g = ctx.createRadialGradient(cx, 154, 4, cx, 154, 24);
      g.addColorStop(0, 'rgba(255, 138, 155, 0.42)');
      g.addColorStop(1, 'rgba(255, 138, 155, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, 154, 24, 0, Math.PI * 2);
      ctx.fill();
    }

    // Large anime eyes (supports heterochromia!)
    const eyes = [
      { cx: 92, col: spec.eyeLeft },
      { cx: 164, col: spec.eyeRight },
    ];
    for (const eye of eyes) {
      if (blink > 0.72) {
        ctx.strokeStyle = '#2b2430';
        ctx.lineWidth = 4.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(eye.cx, 128, 17, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        continue;
      }
      const ry = 22 * (1 - blink * 0.75);
      // Sclera
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(eye.cx, 124, 20, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // Iris gradient
      const ig = ctx.createLinearGradient(eye.cx, 102, eye.cx, 146);
      ig.addColorStop(0, '#1e1b2e');
      ig.addColorStop(0.38, eye.col);
      ig.addColorStop(1, '#ffffff');
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.ellipse(eye.cx, 125, 15, ry * 0.86, 0, 0, Math.PI * 2);
      ctx.fill();

      // Pupil
      ctx.fillStyle = '#181426';
      ctx.beginPath();
      ctx.ellipse(eye.cx, 124, 6.5, ry * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();

      // Starry catchlights
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(eye.cx - 6, 115, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(eye.cx + 6, 132, 2.8, 0, Math.PI * 2);
      ctx.fill();

      // Upper lash line
      ctx.strokeStyle = '#231c2b';
      ctx.lineWidth = 4.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(eye.cx, 126, 20, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    }

    // Gentle smile
    ctx.strokeStyle = '#9c5b5b';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(128, 160, 9.5, 0.16 * Math.PI, 0.84 * Math.PI);
    ctx.stroke();
  };

  draw(0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return { tex, draw };
}

export function createAgentChibiAvatar(presetOrId, { theme = 'light' } = {}) {
  const spec = typeof presetOrId === 'string' ? getAgentArchetype(presetOrId) : (presetOrId || AGENT_ARCHETYPES[0]);
  const grad = getToonGradientMap();
  const group = new THREE.Group();
  const disposables = [];

  const trackMat = (mat) => {
    disposables.push(mat);
    return mat;
  };
  const trackGeo = (geo) => {
    disposables.push(geo);
    return geo;
  };

  const skinMat = trackMat(new THREE.MeshToonMaterial({ color: 0xfff1e6, gradientMap: grad }));
  const hairTopMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.hairTop), gradientMap: grad }));
  const hairTipMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.hairTip), gradientMap: grad }));
  const outfitMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.outfitMain), gradientMap: grad }));
  const trimMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.outfitTrim), gradientMap: grad }));
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(spec.accent),
      emissive: new THREE.Color(spec.accent),
      emissiveIntensity: theme === 'night' ? 0.55 : 0.25,
      roughness: 0.32,
      metalness: 0.2,
    })
  );

  const root = new THREE.Group();
  root.scale.setScalar(spec.scale || 0.96);
  group.add(root);

  // Legs & dainty boots
  const legGeo = trackGeo(new THREE.CapsuleGeometry(0.055, 0.24, 6, 10));
  const bootGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.09, 0.16));
  for (const sx of [-0.085, 0.085]) {
    const leg = new THREE.Mesh(legGeo, skinMat);
    leg.position.set(sx, 0.24, 0);
    leg.castShadow = true;
    root.add(leg);
    const boot = new THREE.Mesh(bootGeo, trimMat);
    boot.position.set(sx, 0.055, 0.02);
    boot.castShadow = true;
    root.add(boot);
  }

  // Torso (chibi flared coat/dress + collar trim)
  const body = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.145, 0.23, 0.44, 16)), outfitMat);
  body.position.y = 0.56;
  body.castShadow = true;
  root.add(body);

  const hem = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.228, 0.022, 8, 24)), trimMat);
  hem.rotation.x = Math.PI / 2;
  hem.position.y = 0.35;
  root.add(hem);

  const collar = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.135, 0.026, 8, 20)), trimMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.76;
  root.add(collar);

  const ribbon = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.055, 0)), accentMat);
  ribbon.position.set(0, 0.72, 0.145);
  ribbon.scale.set(1.25, 0.85, 0.6);
  root.add(ribbon);

  // Arms
  const armGeo = trackGeo(new THREE.CapsuleGeometry(0.048, 0.2, 6, 10));
  const lArm = new THREE.Mesh(armGeo, outfitMat);
  lArm.position.set(-0.21, 0.58, 0.02);
  lArm.rotation.z = 0.28;
  lArm.castShadow = true;
  root.add(lArm);

  const rArm = new THREE.Mesh(armGeo, outfitMat);
  rArm.position.set(0.21, 0.58, 0.02);
  rArm.rotation.z = -0.28;
  rArm.castShadow = true;
  root.add(rArm);

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.03, 0);
  root.add(headPivot);

  const faceTexObj = createChibiFaceTexture(spec);
  const headGeo = trackGeo(new THREE.SphereGeometry(0.275, 22, 18));
  const headMat = faceTexObj
    ? trackMat(new THREE.MeshToonMaterial({ map: faceTexObj.tex, gradientMap: grad }))
    : skinMat;
  if (faceTexObj) disposables.push(faceTexObj.tex);
  const head = new THREE.Mesh(headGeo, headMat);
  head.rotation.y = -Math.PI / 2;
  head.scale.set(1.02, 0.96, 0.98);
  head.castShadow = true;
  headPivot.add(head);

  // Hair cap + bangs + side locks + back bob
  const hairCap = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.292, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.62)),
    hairTopMat
  );
  hairCap.position.y = 0.02;
  hairCap.castShadow = true;
  headPivot.add(hairCap);

  const hairBack = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.285, 18, 14)), hairTipMat);
  hairBack.position.set(0, -0.05, -0.075);
  hairBack.scale.set(1.04, 1.08, 0.86);
  headPivot.add(hairBack);

  const bangGeo = trackGeo(new THREE.ConeGeometry(0.058, 0.18, 7));
  for (let i = -2; i <= 2; i++) {
    const bang = new THREE.Mesh(bangGeo, i % 2 === 0 ? hairTopMat : hairTipMat);
    bang.position.set(i * 0.068, 0.145, 0.235 - Math.abs(i) * 0.022);
    bang.rotation.x = Math.PI + 0.22;
    bang.rotation.z = -i * 0.12;
    headPivot.add(bang);
  }

  const sideLockGeo = trackGeo(new THREE.CapsuleGeometry(0.045, 0.22, 6, 8));
  for (const sx of [-0.24, 0.24]) {
    const lock = new THREE.Mesh(sideLockGeo, hairTipMat);
    lock.position.set(sx, -0.06, 0.08);
    lock.rotation.z = sx < 0 ? 0.12 : -0.12;
    headPivot.add(lock);
  }

  // Signature 2D-gijinka 3D accessories per archetype
  let floatingProp = null;
  const wireMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.7, roughness: 0.25 }));

  if (spec.accessory === 'glasses_spark' || spec.accessory === 'whale_glasses') {
    const ringGeo = trackGeo(new THREE.TorusGeometry(0.062, 0.009, 8, 20));
    for (const gx of [-0.082, 0.082]) {
      const lens = new THREE.Mesh(ringGeo, wireMat);
      lens.position.set(gx, 0.005, 0.268);
      headPivot.add(lens);
    }
    const bridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.045, 0.009, 0.009)), wireMat);
    bridge.position.set(0, 0.008, 0.268);
    headPivot.add(bridge);
  }

  if (spec.accessory === 'glasses_spark') {
    // 6-ray golden spark hairpin (Claude Scribe homage)
    const spark = new THREE.Group();
    const rayGeo = trackGeo(new THREE.BoxGeometry(0.095, 0.016, 0.016));
    for (let r = 0; r < 3; r++) {
      const ray = new THREE.Mesh(rayGeo, accentMat);
      ray.rotation.z = (r * Math.PI) / 3;
      spark.add(ray);
    }
    spark.position.set(0.21, 0.18, 0.16);
    headPivot.add(spark);
  } else if (spec.accessory === 'headset_visor') {
    // Over-ear developer headset + glowing emerald visor band (Codex homage)
    const band = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.305, 0.022, 8, 24, Math.PI)), trimMat);
    band.position.set(0, 0.04, 0.01);
    headPivot.add(band);
    const cupGeo = trackGeo(new THREE.CylinderGeometry(0.075, 0.075, 0.055, 14));
    for (const sx of [-0.295, 0.295]) {
      const cup = new THREE.Mesh(cupGeo, accentMat);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(sx, 0.02, 0.02);
      headPivot.add(cup);
    }
  } else if (spec.accessory === 'star_prism') {
    // 4-point star hair ornament + orbiting multimodal prism crystal (Gemini homage)
    const star = new THREE.Group();
    const sGeo = trackGeo(new THREE.OctahedronGeometry(0.055, 0));
    const s1 = new THREE.Mesh(sGeo, accentMat);
    s1.scale.set(0.45, 1.5, 0.35);
    const s2 = new THREE.Mesh(sGeo, accentMat);
    s2.scale.set(1.5, 0.45, 0.35);
    star.add(s1, s2);
    star.position.set(-0.2, 0.2, 0.16);
    headPivot.add(star);

    floatingProp = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.085, 0)), accentMat);
    floatingProp.position.set(0.36, 1.05, 0.12);
    root.add(floatingProp);
  } else if (spec.accessory === 'whale_glasses') {
    // Stylized whale-tail ribbon at back (DeepSeek homage)
    const tail = new THREE.Group();
    const finGeo = trackGeo(new THREE.ConeGeometry(0.085, 0.22, 6));
    for (const sx of [-1, 1]) {
      const fin = new THREE.Mesh(finGeo, accentMat);
      fin.position.set(sx * 0.075, 0.05, 0);
      fin.rotation.z = -sx * 0.65;
      tail.add(fin);
    }
    tail.position.set(0, 0.46, -0.22);
    root.add(tail);
    floatingProp = tail;
  } else if (spec.accessory === 'llama_ears_scarf') {
    // Fluffy llama ears + adventurer scarf (Llama homage)
    const earGeo = trackGeo(new THREE.CapsuleGeometry(0.048, 0.16, 6, 10));
    for (const sx of [-0.15, 0.15]) {
      const ear = new THREE.Mesh(earGeo, hairTopMat);
      ear.position.set(sx, 0.31, -0.02);
      ear.rotation.z = sx < 0 ? 0.22 : -0.22;
      headPivot.add(ear);
    }
    const scarfTail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.32, 0.045)), accentMat);
    scarfTail.position.set(-0.12, 0.56, -0.18);
    scarfTail.rotation.x = 0.25;
    root.add(scarfTail);
  } else if (spec.accessory === 'scroll_collar') {
    // Floating scholar scroll + golden crown bun (Qwen homage)
    const bun = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.095, 12, 10)), hairTopMat);
    bun.position.set(0, 0.31, -0.04);
    headPivot.add(bun);
    const pin = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.32, 8)), trimMat);
    pin.rotation.z = Math.PI / 2;
    pin.position.set(0, 0.31, -0.04);
    headPivot.add(pin);

    floatingProp = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.24, 10)), trimMat);
    floatingProp.rotation.z = 0.45;
    floatingProp.position.set(-0.36, 0.96, 0.12);
    root.add(floatingProp);
  } else if (spec.accessory === 'wind_scarf') {
    // Twin wind-pixel scarf tails + wing hairclip (Mistral homage)
    const scarf = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.34, 0.04)), accentMat);
    scarf.position.set(0.12, 0.55, -0.2);
    scarf.rotation.x = 0.38;
    scarf.rotation.z = -0.22;
    root.add(scarf);
    floatingProp = scarf;
  } else if (spec.accessory === 'crystal_tiara') {
    // Miniature pastel crystal tiara (Gemma homage)
    const gemGeo = trackGeo(new THREE.OctahedronGeometry(0.048, 0));
    for (let i = -1; i <= 1; i++) {
      const gem = new THREE.Mesh(gemGeo, accentMat);
      gem.position.set(i * 0.075, 0.285 - Math.abs(i) * 0.025, 0.14);
      gem.scale.set(0.7, i === 0 ? 1.35 : 0.95, 0.7);
      headPivot.add(gem);
    }
  }

  let nextBlinkAt = 1.5 + Math.random() * 3.0;
  let blinkPhase = 0;

  function update(dt, { elapsed = 0 } = {}) {
    const breath = Math.sin(elapsed * 2.2) * 0.016;
    root.position.y = breath;
    headPivot.rotation.z = Math.sin(elapsed * 1.15) * 0.035;
    lArm.rotation.z = 0.28 + Math.sin(elapsed * 1.9) * 0.05;
    rArm.rotation.z = -0.28 - Math.sin(elapsed * 1.9) * 0.05;

    if (floatingProp) {
      if (spec.accessory === 'star_prism' || spec.accessory === 'scroll_collar') {
        floatingProp.rotation.y += dt * 1.6;
        floatingProp.position.y = 0.98 + Math.sin(elapsed * 2.6) * 0.07;
      } else {
        floatingProp.rotation.x = 0.25 + Math.sin(elapsed * 3.1) * 0.12;
      }
    }

    if (faceTexObj) {
      if (elapsed >= nextBlinkAt) {
        blinkPhase += dt * 9.5;
        if (blinkPhase >= 2) {
          blinkPhase = 0;
          nextBlinkAt = elapsed + 2.4 + Math.random() * 3.2;
          faceTexObj.draw(0);
          faceTexObj.tex.needsUpdate = true;
        } else {
          const val = blinkPhase <= 1 ? blinkPhase : 2 - blinkPhase;
          faceTexObj.draw(val);
          faceTexObj.tex.needsUpdate = true;
        }
      }
    }
  }

  function dispose() {
    for (const d of disposables) {
      try { d.dispose?.(); } catch {}
    }
  }

  return {
    kind: 'chibi_preset',
    presetId: spec.id,
    spec,
    group,
    update,
    dispose,
  };
}
