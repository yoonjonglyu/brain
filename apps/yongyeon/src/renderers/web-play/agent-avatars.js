// apps/yongyeon/src/renderers/web-play/agent-avatars.js
// Built-in zero-download 3D chibi-anime preset pack for Yongyeon teammates & external AI agents.
// Preserves the canonical 8 LLM-gijinka (모에화) archetypes (Frontier + Open-Weight) with distinct
// hairstyles, outfit silhouettes, eye styles, cel-shaded anime outlines, and dragon-touched accessories.

import * as THREE from 'three';

export const AGENT_ARCHETYPES = [
  {
    id: 'claude',
    family: 'frontier',
    icon: '📖',
    ko: '클로드 (Claude)',
    en: 'Claude',
    color: '#d97757',
    hairTop: '#d7b896',
    hairTip: '#b58d67',
    eyeLeft: '#b87a3d',
    eyeRight: '#b87a3d',
    outfitMain: '#f2e8d9',
    outfitTrim: '#2b2528',
    accent: '#d4a353',
    accessory: 'claude_academic',
    hairStyle: 'long_wave_ribbon',
    outfitStyle: 'academic_vest',
    eyeStyle: 'smug_academic',
    scale: 0.98,
  },
  {
    id: 'codex',
    family: 'frontier',
    icon: '💠',
    ko: 'GPT (Codex)',
    en: 'GPT (Codex)',
    color: '#3b82f6',
    hairTop: '#eef2f6',
    hairTip: '#cbd5e1',
    eyeLeft: '#2563eb',
    eyeRight: '#3b82f6',
    outfitMain: '#f1f5f9',
    outfitTrim: '#0f172a',
    accent: '#3b82f6',
    accessory: 'gpt_earpiece',
    hairStyle: 'silver_bob',
    outfitStyle: 'techwear_crop',
    eyeStyle: 'deadpan_blue',
    scale: 0.95,
  },
  {
    id: 'gemini',
    family: 'frontier',
    icon: '✦',
    ko: '제미나이 (Gemini)',
    en: 'Gemini',
    color: '#2dd4bf',
    hairTop: '#f5d97e',
    hairTip: '#fb7185',
    eyeLeft: '#3b82f6',
    eyeRight: '#f472b6',
    outfitMain: '#f8fafc',
    outfitTrim: '#1e293b',
    accent: '#2dd4bf',
    accessory: 'gemini_ribbons',
    hairStyle: 'twin_tails',
    outfitStyle: 'school_suspender',
    eyeStyle: 'cheeky_star',
    scale: 0.94,
  },
  {
    id: 'deepseek',
    family: 'open',
    icon: '🐋',
    ko: '딥시크 (DeepSeek)',
    en: 'DeepSeek',
    color: '#3b82f6',
    hairTop: '#4a7be0',
    hairTip: '#7cc5f8',
    eyeLeft: '#2563eb',
    eyeRight: '#38bdf8',
    outfitMain: '#1e2444',
    outfitTrim: '#f8fafc',
    accent: '#56b4e9',
    accessory: 'deepseek_whale_maid',
    hairStyle: 'deep_wave',
    outfitStyle: 'whale_maid',
    eyeStyle: 'energetic',
    scale: 0.94,
  },
  {
    id: 'llama',
    family: 'open',
    icon: '🦙',
    ko: '라마 (Llama)',
    en: 'Llama',
    color: '#6366f1',
    hairTop: '#f8fafc',
    hairTip: '#cbd5e1',
    eyeLeft: '#b45309',
    eyeRight: '#b45309',
    outfitMain: '#1e293b',
    outfitTrim: '#e2e8f0',
    accent: '#6366f1',
    accessory: 'llama_coat_ears',
    hairStyle: 'fluffy_bob',
    outfitStyle: 'wanderer_poncho',
    eyeStyle: 'droopy_warm',
    scale: 0.97,
  },
  {
    id: 'qwen',
    family: 'open',
    icon: '🪭',
    ko: '큐원 (Qwen)',
    en: 'Qwen',
    color: '#6366f1',
    hairTop: '#5b4ce0',
    hairTip: '#8b7cf6',
    eyeLeft: '#d97706',
    eyeRight: '#d97706',
    outfitMain: '#312e81',
    outfitTrim: '#e0e7ff',
    accent: '#c4b5fd',
    accessory: 'qwen_fan_cap',
    hairStyle: 'astral_buns',
    outfitStyle: 'astral_sleeves',
    eyeStyle: 'sharp_cat',
    scale: 0.97,
  },
  {
    id: 'mistral',
    family: 'open',
    icon: '🧙‍♀️',
    ko: '미스트랄 (Mistral)',
    en: 'Mistral',
    color: '#dc2626',
    hairTop: '#f5c85c',
    hairTip: '#d99b26',
    eyeLeft: '#c2410c',
    eyeRight: '#f59e0b',
    outfitMain: '#b91c1c',
    outfitTrim: '#3b1d1e',
    accent: '#fbbf24',
    accessory: 'mistral_red_hat',
    hairStyle: 'wind_swept',
    outfitStyle: 'zephyr_jacket',
    eyeStyle: 'energetic',
    scale: 0.94,
  },
  {
    id: 'gemma',
    family: 'open',
    icon: '💎',
    ko: '젬마 (Gemma)',
    en: 'Gemma',
    color: '#2dd4bf',
    hairTop: '#f5d97e',
    hairTip: '#5eead4',
    eyeLeft: '#0d9488',
    eyeRight: '#0284c7',
    outfitMain: '#f8fafc',
    outfitTrim: '#1e293b',
    accent: '#2dd4bf',
    accessory: 'gemma_sister_ribbon',
    hairStyle: 'crystal_twins',
    outfitStyle: 'school_suspender',
    eyeStyle: 'jewel',
    scale: 0.87,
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

function addChibiOutline(mesh, outlineMat, scale = 1.032) {
  const outline = new THREE.Mesh(mesh.geometry, outlineMat);
  outline.scale.setScalar(scale);
  outline.castShadow = false;
  outline.receiveShadow = false;
  mesh.add(outline);
  return outline;
}

function drawFourPointStar(ctx, cx, cy, outerR, innerR) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i / 8) * Math.PI * 2;
    if (i === 0) ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    else ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
}

function createChibiFaceTexture(spec) {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const eyeStyle = spec.eyeStyle || 'gentle';

  const draw = (blink = 0) => {
    ctx.fillStyle = '#fff1e6';
    ctx.fillRect(0, 0, size, size);

    // Soft rosy cheek blush
    for (const cx of [154, 358]) {
      const g = ctx.createRadialGradient(cx, 312, 8, cx, 312, 48);
      g.addColorStop(0, 'rgba(255, 134, 154, 0.44)');
      g.addColorStop(1, 'rgba(255, 134, 154, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, 312, 48, 0, Math.PI * 2);
      ctx.fill();
    }

    const eyes = [
      { cx: 184, col: spec.eyeLeft, side: -1 },
      { cx: 328, col: spec.eyeRight, side: 1 },
    ];

    for (const eye of eyes) {
      const eyeY = eyeStyle === 'jewel' ? 256 : 250;
      const rx = eyeStyle === 'jewel' ? 42 : eyeStyle === 'sharp_cat' ? 40 : 38;
      const ryBase = eyeStyle === 'jewel' ? 48 : eyeStyle === 'cyber_ring' ? 38 : eyeStyle === 'sharp_cat' ? 36 : 44;

      if (blink > 0.72) {
        ctx.strokeStyle = '#251e2c';
        ctx.lineWidth = 7.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(eye.cx, eyeY + 8, 32, 0.14 * Math.PI, 0.86 * Math.PI);
        ctx.stroke();
        continue;
      }

      const ry = ryBase * (1 - blink * 0.78);
      // Sclera
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(eye.cx, eyeY, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // Iris gradient
      const ig = ctx.createLinearGradient(eye.cx, eyeY - ry, eye.cx, eyeY + ry);
      ig.addColorStop(0, '#191628');
      ig.addColorStop(0.36, eye.col);
      ig.addColorStop(0.82, '#e2f7ff');
      ig.addColorStop(1, '#ffffff');
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.ellipse(eye.cx, eyeY + 2, rx * 0.78, ry * 0.88, 0, 0, Math.PI * 2);
      ctx.fill();

      // Archetype-distinct pupil & catchlight motif
      ctx.fillStyle = '#141022';
      ctx.beginPath();
      ctx.ellipse(eye.cx, eyeY + 2, rx * 0.34, ry * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();

      if (eyeStyle === 'cyber_ring' || eyeStyle === 'deadpan_blue') {
        ctx.strokeStyle = '#93c5fd';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(eye.cx, eyeY + 2, rx * 0.48, 0, Math.PI * 2);
        ctx.stroke();
      } else if (eyeStyle === 'starlight' || eyeStyle === 'cheeky_star') {
        ctx.fillStyle = '#ffffff';
        drawFourPointStar(ctx, eye.cx, eyeY + 2, 13, 4.5);
      } else if (eyeStyle === 'jewel') {
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.beginPath();
        ctx.moveTo(eye.cx, eyeY - 12);
        ctx.lineTo(eye.cx + 9, eyeY + 2);
        ctx.lineTo(eye.cx, eyeY + 16);
        ctx.lineTo(eye.cx - 9, eyeY + 2);
        ctx.closePath();
        ctx.fill();
      }

      // Main & secondary glossy catchlights
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(eye.cx - 12, eyeY - ry * 0.38, 10.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(eye.cx + 12, eyeY + ry * 0.3, 5.5, 0, Math.PI * 2);
      ctx.fill();

      // Upper lash line (tailored to personality)
      ctx.strokeStyle = '#1f1828';
      ctx.lineWidth = 8.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (eyeStyle === 'sharp_cat') {
        ctx.moveTo(eye.cx - eye.side * 34, eyeY - ry * 0.25);
        ctx.quadraticCurveTo(eye.cx, eyeY - ry * 1.08, eye.cx + eye.side * 44, eyeY - ry * 0.58);
      } else if (eyeStyle === 'droopy_warm') {
        ctx.moveTo(eye.cx - eye.side * 34, eyeY - ry * 0.55);
        ctx.quadraticCurveTo(eye.cx, eyeY - ry * 1.02, eye.cx + eye.side * 38, eyeY - ry * 0.12);
      } else {
        ctx.arc(eye.cx, eyeY + 4, rx, Math.PI * 1.12, Math.PI * 1.88);
      }
      ctx.stroke();

      // Eyebrow tinted to hairTip
      ctx.strokeStyle = spec.hairTip;
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.moveTo(eye.cx - 22, eyeY - ry - 16);
      ctx.quadraticCurveTo(eye.cx, eyeY - ry - 24, eye.cx + 22, eyeY - ry - 14);
      ctx.stroke();
    }

    // Personality-tuned mouth
    ctx.strokeStyle = '#9c565e';
    ctx.lineWidth = 5.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (eyeStyle === 'cheeky_star') {
      ctx.fillStyle = '#e57385';
      ctx.beginPath();
      ctx.arc(256, 325, 16, 0, Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (eyeStyle === 'deadpan_blue') {
      ctx.moveTo(242, 330);
      ctx.lineTo(270, 330);
      ctx.stroke();
    } else if (eyeStyle === 'smug_academic' || eyeStyle === 'sharp_cat') {
      ctx.moveTo(238, 330);
      ctx.quadraticCurveTo(256, 338, 274, 324);
      ctx.stroke();
    } else if (eyeStyle === 'energetic' || eyeStyle === 'jewel') {
      ctx.moveTo(234, 326);
      ctx.quadraticCurveTo(245, 340, 256, 332);
      ctx.quadraticCurveTo(267, 340, 278, 326);
      ctx.stroke();
    } else {
      ctx.arc(256, 322, 18, 0.16 * Math.PI, 0.84 * Math.PI);
      ctx.stroke();
    }
  };

  draw(0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return { tex, draw };
}

export function createAgentChibiAvatar(presetOrId, { theme = 'light' } = {}) {
  const spec = typeof presetOrId === 'string' ? getAgentArchetype(presetOrId) : (presetOrId || AGENT_ARCHETYPES[0]);
  const grad = getToonGradientMap();
  const group = new THREE.Group();
  const disposables = [];
  const emissiveEntries = [];

  const trackMat = (mat) => {
    disposables.push(mat);
    return mat;
  };
  const trackEmissive = (mat, dayI, nightI) => {
    disposables.push(mat);
    emissiveEntries.push({ mat, dayI, nightI });
    mat.emissiveIntensity = theme === 'night' ? nightI : dayI;
    return mat;
  };
  const trackGeo = (geo) => {
    disposables.push(geo);
    return geo;
  };

  const outlineMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: theme === 'night' ? 0x0d1822 : 0x1c2532,
      side: THREE.BackSide,
    })
  );

  const skinMat = trackMat(new THREE.MeshToonMaterial({ color: 0xfff1e6, gradientMap: grad }));
  const sockMat = trackMat(new THREE.MeshToonMaterial({ color: 0xf4f7fb, gradientMap: grad }));
  const hairTopMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.hairTop), gradientMap: grad }));
  const hairTipMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.hairTip), gradientMap: grad }));
  const outfitMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.outfitMain), gradientMap: grad }));
  const trimMat = trackMat(new THREE.MeshToonMaterial({ color: new THREE.Color(spec.outfitTrim), gradientMap: grad }));
  const accentMat = trackEmissive(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(spec.accent),
      emissive: new THREE.Color(spec.accent),
      roughness: 0.28,
      metalness: 0.24,
    }),
    0.26,
    0.68
  );

  const root = new THREE.Group();
  root.scale.setScalar(spec.scale || 0.96);
  group.add(root);

  // Rounded chibi legs, white socks & dainty rounded ankle boots
  const thighGeo = trackGeo(new THREE.CapsuleGeometry(0.052, 0.12, 6, 12));
  const sockGeo = trackGeo(new THREE.CapsuleGeometry(0.05, 0.12, 6, 12));
  const bootGeo = trackGeo(new THREE.SphereGeometry(0.068, 12, 10));
  for (const sx of [-0.082, 0.082]) {
    const thigh = new THREE.Mesh(thighGeo, skinMat);
    thigh.position.set(sx, 0.3, 0);
    thigh.castShadow = true;
    root.add(thigh);
    const sock = new THREE.Mesh(sockGeo, sockMat);
    sock.position.set(sx, 0.16, 0);
    sock.castShadow = true;
    root.add(sock);
    const boot = new THREE.Mesh(bootGeo, trimMat);
    boot.position.set(sx, 0.058, 0.025);
    boot.scale.set(0.92, 0.72, 1.32);
    boot.castShadow = true;
    addChibiOutline(boot, outlineMat, 1.05);
    root.add(boot);
  }

  // Torso (tailored to outfitStyle)
  const isDress = spec.outfitStyle === 'crystal_dress' || spec.outfitStyle === 'starlight_mantle';
  const body = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(isDress ? 0.135 : 0.145, isDress ? 0.26 : 0.22, 0.44, 18)),
    outfitMat
  );
  body.position.y = 0.56;
  body.castShadow = true;
  addChibiOutline(body, outlineMat, 1.03);
  root.add(body);

  const hem = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(isDress ? 0.255 : 0.218, 0.022, 8, 26)), trimMat);
  hem.rotation.x = Math.PI / 2;
  hem.position.y = 0.35;
  root.add(hem);

  // Archetype-distinct outfit silhouette accents
  if (spec.outfitStyle === 'academic_vest') {
    const vest = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.185, 0.24, 18)), trimMat);
    vest.position.y = 0.63;
    root.add(vest);
    const btnGeo = trackGeo(new THREE.SphereGeometry(0.014, 8, 8));
    for (const by of [0.67, 0.61, 0.55]) {
      const btn = new THREE.Mesh(btnGeo, accentMat);
      btn.position.set(0, by, 0.168);
      root.add(btn);
    }
  } else if (spec.outfitStyle === 'techwear_crop') {
    const highNeck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.138, 0.148, 0.12, 16)), trimMat);
    highNeck.position.y = 0.72;
    root.add(highNeck);
    const stripe = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.175, 0.016, 8, 22)), accentMat);
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = 0.57;
    root.add(stripe);
  } else if (spec.outfitStyle === 'school_suspender') {
    const skirt = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.17, 0.245, 0.22, 18)), trimMat);
    skirt.position.y = 0.45;
    root.add(skirt);
    const strapGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.24, 0.018));
    for (const sx of [-0.068, 0.068]) {
      const strap = new THREE.Mesh(strapGeo, trimMat);
      strap.position.set(sx, 0.66, 0.156);
      root.add(strap);
    }
    // Tiny golden stars along the navy mini-skirt hem
    const hemStarMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xfef08a }));
    const hemStarGeo = trackGeo(new THREE.OctahedronGeometry(0.016, 0));
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const st = new THREE.Mesh(hemStarGeo, hemStarMat);
      st.position.set(Math.sin(ang) * 0.238, 0.365, Math.cos(ang) * 0.238);
      root.add(st);
    }
  } else if (spec.outfitStyle === 'scribe_cape' || spec.outfitStyle === 'starlight_mantle' || spec.outfitStyle === 'wanderer_poncho') {
    const cape = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.16, 0.29, 0.24, 18, 1, true)),
      spec.outfitStyle === 'wanderer_poncho' ? accentMat : trimMat
    );
    cape.position.y = 0.67;
    cape.material.side = THREE.DoubleSide;
    root.add(cape);
  } else if (spec.outfitStyle === 'cyber_hood' || spec.outfitStyle === 'zephyr_jacket') {
    const hoodCollar = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.165, 0.042, 10, 22)), trimMat);
    hoodCollar.rotation.x = Math.PI * 0.44;
    hoodCollar.position.set(0, 0.76, -0.02);
    root.add(hoodCollar);
  } else if (spec.outfitStyle === 'whale_maid') {
    // White frilly maid apron over navy dress
    const apron = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.145, 0.23, 0.34, 16, 1, true, -0.95, 1.9)), trimMat);
    apron.position.set(0, 0.49, 0.015);
    apron.material.side = THREE.DoubleSide;
    root.add(apron);
    const bib = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.13, 0.02)), trimMat);
    bib.position.set(0, 0.69, 0.142);
    root.add(bib);
  } else if (spec.outfitStyle === 'sailor_collar') {
    const sailorFlap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.024, 0.16)), trimMat);
    sailorFlap.position.set(0, 0.74, -0.08);
    sailorFlap.rotation.x = 0.25;
    root.add(sailorFlap);
  } else if (spec.outfitStyle === 'crystal_dress') {
    const waistBow = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.175, 0.018, 8, 22)), accentMat);
    waistBow.rotation.x = Math.PI / 2;
    waistBow.position.y = 0.57;
    root.add(waistBow);
  }

  const collar = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.135, 0.024, 8, 20)), trimMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.76;
  root.add(collar);

  const ribbon = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.052, 0)), accentMat);
  ribbon.position.set(0, 0.72, 0.145);
  ribbon.scale.set(1.25, 0.85, 0.6);
  root.add(ribbon);

  // Shared Yongyeon Dragon-Oath Jade Brooch at chest center
  const jadeBroochMat = trackEmissive(
    new THREE.MeshPhysicalMaterial({
      color: 0x5ce4d2,
      emissive: new THREE.Color(0x26ad9d),
      roughness: 0.16,
      metalness: 0.22,
      clearcoat: 0.85,
    }),
    0.45,
    0.92
  );
  const jadeBrooch = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.025, 12, 10)), jadeBroochMat);
  jadeBrooch.position.set(0, 0.72, 0.178);
  root.add(jadeBrooch);
  const broochRim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.029, 0.005, 6, 16)), trimMat);
  broochRim.position.set(0, 0.72, 0.175);
  root.add(broochRim);

  // Arms + dainty hands (wider sleeves for Qwen astral_sleeves)
  const isWideSleeve = spec.outfitStyle === 'astral_sleeves';
  const armGeo = trackGeo(
    isWideSleeve
      ? new THREE.CylinderGeometry(0.044, 0.092, 0.26, 12)
      : new THREE.CapsuleGeometry(0.046, 0.19, 6, 10)
  );
  const handGeo = trackGeo(new THREE.SphereGeometry(0.04, 10, 8));
  const lArm = new THREE.Group();
  lArm.position.set(-0.205, 0.68, 0.015);
  const lArmMesh = new THREE.Mesh(armGeo, outfitMat);
  lArmMesh.position.y = -0.1;
  lArmMesh.castShadow = true;
  lArm.add(lArmMesh);
  const lHand = new THREE.Mesh(handGeo, skinMat);
  lHand.position.y = -0.23;
  lArm.add(lHand);
  lArm.rotation.z = 0.28;
  root.add(lArm);

  const rArm = new THREE.Group();
  rArm.position.set(0.205, 0.68, 0.015);
  const rArmMesh = new THREE.Mesh(armGeo, outfitMat);
  rArmMesh.position.y = -0.1;
  rArmMesh.castShadow = true;
  rArm.add(rArmMesh);
  const rHand = new THREE.Mesh(handGeo, skinMat);
  rHand.position.y = -0.23;
  rArm.add(rHand);
  rArm.rotation.z = -0.28;
  root.add(rArm);

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.03, 0);
  root.add(headPivot);

  const faceTexObj = createChibiFaceTexture(spec);
  const headGeo = trackGeo(new THREE.SphereGeometry(0.275, 24, 20));
  const headMat = faceTexObj
    ? trackMat(new THREE.MeshToonMaterial({ map: faceTexObj.tex, gradientMap: grad }))
    : skinMat;
  if (faceTexObj) disposables.push(faceTexObj.tex);
  const head = new THREE.Mesh(headGeo, headMat);
  head.rotation.y = -Math.PI / 2;
  head.scale.set(1.02, 0.96, 0.98);
  head.castShadow = true;
  addChibiOutline(head, outlineMat, 1.026);
  headPivot.add(head);

  // Hair cap
  const hairCap = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.292, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.62)),
    hairTopMat
  );
  hairCap.position.y = 0.022;
  hairCap.castShadow = true;
  addChibiOutline(hairCap, outlineMat, 1.025);
  headPivot.add(hairCap);

  // Bangs (tailored by hairStyle)
  const bangGeo = trackGeo(new THREE.ConeGeometry(0.056, 0.185, 8));
  for (let i = -2; i <= 2; i++) {
    const bang = new THREE.Mesh(bangGeo, i % 2 === 0 ? hairTopMat : hairTipMat);
    const sweep = spec.hairStyle === 'wind_swept' ? 0.28 : spec.hairStyle === 'cyber_short' ? -0.14 : 0;
    bang.position.set(i * 0.068 + sweep * 0.08, 0.148, 0.236 - Math.abs(i) * 0.022);
    bang.rotation.x = Math.PI + 0.22;
    bang.rotation.z = -i * 0.12 + sweep;
    headPivot.add(bang);
  }

  // Distinct 8-Archetype Hair Silhouettes (so every LLM companion is instantly recognizable!)
  const sideLockGeo = trackGeo(new THREE.CapsuleGeometry(0.044, 0.22, 6, 10));
  for (const sx of [-0.24, 0.24]) {
    const lock = new THREE.Mesh(sideLockGeo, hairTipMat);
    const lockLen = spec.hairStyle === 'deep_wave' || spec.hairStyle === 'astral_buns' ? 1.35 : spec.hairStyle === 'cyber_short' ? 0.68 : 1.0;
    lock.scale.set(1, lockLen, 1);
    lock.position.set(sx, -0.06 - (lockLen - 1) * 0.08, 0.08);
    lock.rotation.z = sx < 0 ? 0.12 : -0.12;
    headPivot.add(lock);
  }

  if (spec.hairStyle === 'long_wave_ribbon') {
    const longWave = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.31, 0.58, 18)), hairTopMat);
    longWave.position.set(0, -0.24, -0.12);
    longWave.rotation.x = 0.14;
    addChibiOutline(longWave, outlineMat, 1.03);
    headPivot.add(longWave);
  } else if (spec.hairStyle === 'silver_bob') {
    const bob = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.285, 18, 14)), hairTopMat);
    bob.position.set(0, -0.04, -0.06);
    bob.scale.set(1.04, 0.94, 0.92);
    addChibiOutline(bob, outlineMat, 1.025);
    headPivot.add(bob);
  } else if (spec.hairStyle === 'side_ponytail') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.275, 18, 14)), hairTipMat);
    back.position.set(0, -0.05, -0.075);
    headPivot.add(back);
    const pony = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.11, 0.42, 12)), hairTipMat);
    pony.position.set(-0.24, -0.18, -0.16);
    pony.rotation.set(0.35, 0, 0.42);
    addChibiOutline(pony, outlineMat, 1.03);
    headPivot.add(pony);
  } else if (spec.hairStyle === 'cyber_short') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.268, 16, 12)), hairTopMat);
    back.position.set(0, -0.01, -0.065);
    back.scale.set(1.02, 0.92, 0.88);
    headPivot.add(back);
    const spikeGeo = trackGeo(new THREE.ConeGeometry(0.052, 0.16, 6));
    for (let i = -2; i <= 2; i++) {
      const sp = new THREE.Mesh(spikeGeo, hairTipMat);
      sp.position.set(i * 0.085, -0.12, -0.22);
      sp.rotation.x = -0.85;
      headPivot.add(sp);
    }
  } else if (spec.hairStyle === 'twin_tails') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.272, 16, 12)), hairTopMat);
    back.position.set(0, -0.03, -0.068);
    headPivot.add(back);
    const tailGeo = trackGeo(new THREE.ConeGeometry(0.095, 0.48, 12));
    for (const sx of [-1, 1]) {
      const tt = new THREE.Mesh(tailGeo, hairTipMat);
      tt.position.set(sx * 0.29, -0.16, -0.1);
      tt.rotation.z = sx * 0.34;
      tt.rotation.x = 0.16;
      addChibiOutline(tt, outlineMat, 1.03);
      headPivot.add(tt);
    }
  } else if (spec.hairStyle === 'deep_wave') {
    const longBack = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.32, 0.56, 16)), hairTipMat);
    longBack.position.set(0, -0.24, -0.12);
    longBack.rotation.x = 0.16;
    addChibiOutline(longBack, outlineMat, 1.03);
    headPivot.add(longBack);
  } else if (spec.hairStyle === 'fluffy_bob') {
    const puff = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.315, 20, 16)), hairTopMat);
    puff.position.set(0, -0.06, -0.08);
    puff.scale.set(1.12, 1.05, 0.92);
    addChibiOutline(puff, outlineMat, 1.025);
    headPivot.add(puff);
  } else if (spec.hairStyle === 'astral_buns') {
    const longBack = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.28, 0.5, 16)), hairTipMat);
    longBack.position.set(0, -0.22, -0.12);
    headPivot.add(longBack);
    const bunGeo = trackGeo(new THREE.SphereGeometry(0.09, 12, 10));
    for (const sx of [-0.19, 0.19]) {
      const b = new THREE.Mesh(bunGeo, hairTopMat);
      b.position.set(sx, 0.25, -0.04);
      addChibiOutline(b, outlineMat, 1.04);
      headPivot.add(b);
    }
  } else if (spec.hairStyle === 'wind_swept') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.27, 16, 12)), hairTopMat);
    back.position.set(0, -0.03, -0.07);
    headPivot.add(back);
    const swept = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.115, 0.42, 10)), hairTipMat);
    swept.position.set(0.14, -0.02, -0.26);
    swept.rotation.set(-0.95, 0, -0.45);
    addChibiOutline(swept, outlineMat, 1.03);
    headPivot.add(swept);
  } else if (spec.hairStyle === 'crystal_twins') {
    const back = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.275, 18, 14)), hairTipMat);
    back.position.set(0, -0.05, -0.07);
    headPivot.add(back);
    const bunGeo = trackGeo(new THREE.SphereGeometry(0.085, 12, 10));
    for (const sx of [-0.24, 0.24]) {
      const b = new THREE.Mesh(bunGeo, hairTopMat);
      b.position.set(sx, 0.14, -0.06);
      headPivot.add(b);
    }
  }

  // Signature 2D-gijinka + Yongyeon Dragon-Touched 3D accessories per archetype
  let floatingProp = null;
  let dragonTail = null;
  let miniWings = null;
  let orbitRing = null;
  const wireMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.72, roughness: 0.22 }));

  const addMiniHornPair = (matLeft, matRight, { x = 0.135, y = 0.265, z = 0.05, r = 0.026, h = 0.115, tiltZ = 0.34, tiltX = -0.18, branched = false } = {}) => {
    const hGeo = trackGeo(new THREE.ConeGeometry(r, h, 8));
    const bGeo = branched ? trackGeo(new THREE.ConeGeometry(r * 0.56, h * 0.55, 6)) : null;
    for (const sx of [-1, 1]) {
      const m = sx < 0 ? matLeft : matRight;
      const horn = new THREE.Mesh(hGeo, m);
      horn.position.set(sx * x, y, z);
      horn.rotation.z = -sx * tiltZ;
      horn.rotation.x = tiltX;
      headPivot.add(horn);
      if (branched && bGeo) {
        const tine = new THREE.Mesh(bGeo, m);
        tine.position.set(sx * (x + 0.032), y + 0.022, z - 0.01);
        tine.rotation.z = -sx * (tiltZ + 0.55);
        tine.rotation.x = tiltX - 0.15;
        headPivot.add(tine);
      }
    }
  };

  if (spec.accessory === 'claude_academic' || spec.accessory === 'whale_glasses') {
    const ringGeo = trackGeo(new THREE.TorusGeometry(0.062, 0.007, 8, 20));
    for (const gx of [-0.082, 0.082]) {
      const lens = new THREE.Mesh(ringGeo, wireMat);
      lens.position.set(gx, 0.005, 0.268);
      headPivot.add(lens);
    }
    const bridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.045, 0.007, 0.007)), wireMat);
    bridge.position.set(0, 0.008, 0.268);
    headPivot.add(bridge);
  }

  if (spec.accessory === 'claude_academic') {
    // Black hair ribbon + floating gold-embossed thick hardcover book
    const ribWingGeo = trackGeo(new THREE.ConeGeometry(0.045, 0.09, 6));
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(ribWingGeo, trimMat);
      w.position.set(0.2 + sx * 0.04, 0.22, 0.08);
      w.rotation.z = sx * (Math.PI * 0.52);
      headPivot.add(w);
    }
    const book = new THREE.Group();
    const cover = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.18, 0.042)), trimMat);
    const emblem = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.028, 0)), accentMat);
    emblem.position.set(0, 0, 0.024);
    emblem.scale.set(0.85, 1.15, 0.2);
    book.add(cover, emblem);
    book.position.set(0.35, 0.96, 0.12);
    root.add(book);
    floatingProp = book;
  } else if (spec.accessory === 'gpt_earpiece') {
    // Sleek blue tech earpiece + minimal floating blue tech ring
    const pod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.036, 0.09, 0.052)), trimMat);
    pod.position.set(-0.275, 0.01, 0.02);
    headPivot.add(pod);
    const led = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.014, 0.068, 0.024)), accentMat);
    led.position.set(-0.295, 0.01, 0.025);
    headPivot.add(led);

    floatingProp = new THREE.Group();
    floatingProp.add(new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.048, 0)), accentMat));
    orbitRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.105, 0.008, 8, 28)), accentMat);
    orbitRing.rotation.x = Math.PI * 0.4;
    floatingProp.add(orbitRing);
    floatingProp.position.set(0.35, 1.0, 0.12);
    root.add(floatingProp);
  } else if (spec.accessory === 'gemini_ribbons') {
    // Twin mint hair ribbons with hanging tails + pastel pink-blue 4-point sparkle
    const ribWingGeo = trackGeo(new THREE.ConeGeometry(0.048, 0.1, 6));
    const ribTailGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.095, 0.01));
    for (const side of [-1, 1]) {
      for (const sx of [-1, 1]) {
        const w = new THREE.Mesh(ribWingGeo, accentMat);
        w.position.set(side * 0.26 + sx * 0.04, 0.2, -0.02);
        w.rotation.z = sx * (Math.PI * 0.52);
        headPivot.add(w);
        const rt = new THREE.Mesh(ribTailGeo, accentMat);
        rt.position.set(side * 0.26 + sx * 0.025, 0.145, -0.02);
        rt.rotation.z = sx * 0.22;
        headPivot.add(rt);
      }
    }
    const pinkSparkMat = trackEmissive(
      new THREE.MeshStandardMaterial({ color: 0xf9a8d4, emissive: new THREE.Color(0xec4899), roughness: 0.2 }),
      0.4,
      0.95
    );
    floatingProp = new THREE.Group();
    const sGeo = trackGeo(new THREE.OctahedronGeometry(0.068, 0));
    const s1 = new THREE.Mesh(sGeo, accentMat);
    s1.scale.set(0.38, 1.55, 0.3);
    const s2 = new THREE.Mesh(sGeo, pinkSparkMat);
    s2.scale.set(1.55, 0.38, 0.3);
    floatingProp.add(s1, s2);
    floatingProp.position.set(0.36, 1.05, 0.12);
    root.add(floatingProp);
  } else if (spec.accessory === 'deepseek_whale_maid') {
    // White frilly maid headdress + side whale-fin ears + sky-blue ribbon + curved navy whale tail
    const band = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.295, 0.028, 8, 22, Math.PI * 0.9)), trimMat);
    band.position.set(0, 0.08, 0.02);
    band.rotation.z = Math.PI * 0.05;
    headPivot.add(band);

    const finEarGeo = trackGeo(new THREE.ConeGeometry(0.065, 0.19, 8));
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(finEarGeo, outfitMat);
      ear.position.set(sx * 0.285, 0.09, 0.01);
      ear.rotation.z = -sx * 1.18;
      ear.scale.set(0.85, 1.0, 0.35);
      headPivot.add(ear);
    }
    const bow = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.042, 0)), accentMat);
    bow.position.set(0.24, 0.17, 0.08);
    bow.scale.set(1.3, 0.8, 0.5);
    headPivot.add(bow);

    const tail = new THREE.Group();
    const tailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.05, -0.18),
      new THREE.Vector3(0.08, 0.12, -0.34),
    ]);
    tail.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(tailCurve, 12, 0.045, 8, false)), outfitMat));
    const flukeGeo = trackGeo(new THREE.ConeGeometry(0.085, 0.21, 8));
    for (const sx of [-1, 1]) {
      const fin = new THREE.Mesh(flukeGeo, outfitMat);
      fin.position.set(0.08 + sx * 0.075, 0.18, -0.34);
      fin.rotation.z = -sx * 0.7;
      fin.scale.set(1.0, 1.0, 0.3);
      tail.add(fin);
    }
    tail.position.set(0, 0.42, -0.18);
    root.add(tail);
    dragonTail = tail;
  } else if (spec.accessory === 'llama_coat_ears') {
    // White animal ears + cozy coat scarf (no horns)
    const earGeo = trackGeo(new THREE.ConeGeometry(0.075, 0.18, 10));
    for (const sx of [-0.165, 0.165]) {
      const ear = new THREE.Mesh(earGeo, hairTopMat);
      ear.position.set(sx, 0.305, 0.01);
      ear.rotation.z = sx < 0 ? 0.28 : -0.28;
      ear.scale.set(0.95, 1.0, 0.55);
      headPivot.add(ear);
    }
    const scarfTail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.28, 0.045)), outfitMat);
    scarfTail.position.set(-0.11, 0.56, 0.14);
    scarfTail.rotation.x = -0.12;
    root.add(scarfTail);
  } else if (spec.accessory === 'qwen_fan_cap') {
    // Round blue-purple cap ornament + floating folding fan (no horns)
    const cap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.11, 0.12, 0.05, 16)), hairTopMat);
    cap.position.set(-0.11, 0.31, 0.02);
    cap.rotation.z = 0.28;
    headPivot.add(cap);

    const fan = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(0.16, 14, Math.PI * 0.15, Math.PI * 0.7)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x7c6cf0, roughness: 0.45, side: THREE.DoubleSide }))
    );
    fan.position.set(-0.36, 0.96, 0.12);
    root.add(fan);
    floatingProp = fan;
  } else if (spec.accessory === 'mistral_red_hat') {
    // Red pointed mage hat with gold band + floating arcane ring (no horns, no wings)
    const hat = new THREE.Group();
    const brim = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.38, 0.4, 0.025, 22)), outfitMat);
    const cone = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.21, 0.42, 16)), outfitMat);
    cone.position.y = 0.21;
    cone.rotation.z = -0.14;
    const band = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.21, 0.022, 8, 20)), accentMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.03;
    hat.add(brim, cone, band);
    hat.position.set(0, 0.29, -0.01);
    headPivot.add(hat);

    floatingProp = new THREE.Group();
    orbitRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.105, 0.009, 8, 24)), accentMat);
    orbitRing.rotation.x = Math.PI * 0.42;
    floatingProp.add(orbitRing);
    floatingProp.position.set(0.35, 0.98, 0.12);
    root.add(floatingProp);
  } else if (spec.accessory === 'gemma_sister_ribbon') {
    // Gemini little sister: mint side ribbon + small jewel hairpin + floating mini gem (no horns, no tail)
    const ribWingGeo = trackGeo(new THREE.ConeGeometry(0.04, 0.08, 6));
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(ribWingGeo, accentMat);
      w.position.set(-0.22 + sx * 0.035, 0.2, 0.04);
      w.rotation.z = sx * (Math.PI * 0.52);
      headPivot.add(w);
    }
    const pinGem = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.036, 0)), accentMat);
    pinGem.position.set(0.18, 0.21, 0.16);
    headPivot.add(pinGem);

    floatingProp = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.055, 0)), accentMat);
    floatingProp.position.set(0.34, 0.96, 0.12);
    root.add(floatingProp);
  }

  let nextBlinkAt = 1.5 + Math.random() * 3.0;
  let blinkPhase = 0;

  function setTheme(nextTheme) {
    const isNight = nextTheme === 'night';
    outlineMat.color.setHex(isNight ? 0x0d1822 : 0x1c2532);
    for (const entry of emissiveEntries) {
      entry.mat.emissiveIntensity = isNight ? entry.nightI : entry.dayI;
    }
  }

  function update(dt, { elapsed = 0 } = {}) {
    const breath = Math.sin(elapsed * 2.2) * 0.016;
    root.position.y = breath;
    headPivot.rotation.z = Math.sin(elapsed * 1.15) * 0.035;
    lArm.rotation.z = 0.28 + Math.sin(elapsed * 1.9) * 0.05;
    rArm.rotation.z = -0.28 - Math.sin(elapsed * 1.9) * 0.05;

    if (dragonTail) {
      dragonTail.rotation.y = Math.sin(elapsed * 2.8) * 0.22;
    }
    if (miniWings) {
      const flap = Math.sin(elapsed * 5.2) * 0.14;
      miniWings.children[0].rotation.y = flap;
      miniWings.children[1].rotation.y = -flap;
    }
    if (orbitRing) {
      orbitRing.rotation.z += dt * 2.2;
    }

    if (floatingProp) {
      floatingProp.rotation.y += dt * 1.4;
      floatingProp.position.y = 0.98 + Math.sin(elapsed * 2.4) * 0.065;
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
    setTheme,
    update,
    dispose,
  };
}
