// apps/yongyeon/src/renderers/web-play/avatars/agent-archetypes.js
// Canonical 9 LLM-gijinka archetype definitions, resolver, toon gradient, outline, and face CanvasTexture helpers.

import * as THREE from 'three';
import { t } from '../i18n.js';

export function getArchetypeLabel(archetypeOrId) {
  const id = typeof archetypeOrId === 'string' ? archetypeOrId : archetypeOrId?.id;
  if (!id) return '';
  const key = `archetype.${id}`;
  const label = t(key);
  return label === key ? id : label;
}

export const AGENT_ARCHETYPES = [
  {
    id: 'claude',
    family: 'frontier',
    icon: '📖',
    get ko() { return t('archetype.claude'); },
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
    get ko() { return t('archetype.gemini'); },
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
    get ko() { return t('archetype.deepseek'); },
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
    get ko() { return t('archetype.llama'); },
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
    get ko() { return t('archetype.qwen'); },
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
    get ko() { return t('archetype.mistral'); },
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
    get ko() { return t('archetype.gemma'); },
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
  {
    id: 'grok',
    family: 'frontier',
    icon: '✕',
    get ko() { return t('archetype.grok'); },
    en: 'Grok',
    color: '#c6a56e',
    hairTop: '#f5d391',
    hairTip: '#c99055',
    eyeLeft: '#7594bd',
    eyeRight: '#7594bd',
    outfitMain: '#26232d',
    outfitTrim: '#141218',
    accent: '#e5e0d9',
    accessory: 'grok_x_pin',
    hairStyle: 'long_wave_ribbon',
    outfitStyle: 'cyber_hood',
    eyeStyle: 'sharp_cat',
    scale: 0.92,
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
  if (/\b(grok|xai|x-ai)\b|그록/.test(hay)) return ARCHETYPE_BY_ID.get('grok');
  if (/\b(gemma)\b|젬마|수정/.test(hay)) return ARCHETYPE_BY_ID.get('gemma');

  // Preserve the legacy deterministic spread; Grok is selected explicitly or by provider name.
  const seedStr = String(entity?.id || entity?.name || 'bot');
  let h = 0;
  for (let i = 0; i < seedStr.length; i++) h = (h * 31 + seedStr.charCodeAt(i)) >>> 0;
  const fallback = AGENT_ARCHETYPES.filter((a) => a.id !== 'grok');
  return fallback[h % fallback.length];
}

let sharedToonGrad = null;
export function getToonGradientMap() {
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

export function addChibiOutline(mesh, outlineMat, scale = 1.032) {
  const outline = new THREE.Mesh(mesh.geometry, outlineMat);
  outline.scale.setScalar(scale);
  outline.castShadow = false;
  outline.receiveShadow = false;
  mesh.add(outline);
  return outline;
}

export function drawFourPointStar(ctx, cx, cy, outerR, innerR) {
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

export function createChibiFaceTexture(spec) {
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
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(eye.cx, eyeY, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      const ig = ctx.createLinearGradient(eye.cx, eyeY - ry, eye.cx, eyeY + ry);
      ig.addColorStop(0, '#191628');
      ig.addColorStop(0.36, eye.col);
      ig.addColorStop(0.82, '#e2f7ff');
      ig.addColorStop(1, '#ffffff');
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.ellipse(eye.cx, eyeY + 2, rx * 0.78, ry * 0.88, 0, 0, Math.PI * 2);
      ctx.fill();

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

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(eye.cx - 12, eyeY - ry * 0.38, 10.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(eye.cx + 12, eyeY + ry * 0.3, 5.5, 0, Math.PI * 2);
      ctx.fill();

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

      ctx.strokeStyle = spec.hairTip;
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.moveTo(eye.cx - 22, eyeY - ry - 16);
      ctx.quadraticCurveTo(eye.cx, eyeY - ry - 24, eye.cx + 22, eyeY - ry - 14);
      ctx.stroke();
    }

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
